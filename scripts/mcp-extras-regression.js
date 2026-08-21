#!/usr/bin/env node
'use strict';
/*
 * Regression harness for MCP resources & prompts helpers (src/main/mcp-extras.js).
 * Generates a fixture stdio MCP server that serves resources and prompts,
 * connects the REAL McpClient to it, and round-trips list/read/get plus the
 * nullability and error paths.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { McpClient } = require('../src/main/mcp-client.js');
const { listResources, readResource, listPrompts, getPrompt } = require('../src/main/mcp-extras.js');

const FIXTURE_SERVER = `
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin });
const reply = (id, payload) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...payload }) + '\\n');
rl.on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (!msg || msg.id === undefined) return;
  if (msg.method === 'initialize') {
    reply(msg.id, { result: { protocolVersion: '2025-06-18', capabilities: { tools: {}, resources: {}, prompts: {} }, serverInfo: { name: 'fixture-resources', version: '1.0.0' } } });
  } else if (msg.method === 'tools/list') {
    reply(msg.id, { result: { tools: [] } });
  } else if (msg.method === 'resources/list') {
    reply(msg.id, { result: { resources: [
      { uri: 'file:///project/notes.md', name: 'notes.md', mimeType: 'text/markdown', description: 'Project notes' },
      { uri: 'file:///project/logo.png', name: 'logo.png', mimeType: 'image/png', description: 'Project logo' }
    ] } });
  } else if (msg.method === 'resources/read') {
    const uri = msg.params?.uri || '';
    if (uri === 'file:///project/notes.md') {
      reply(msg.id, { result: { contents: [{ uri: uri, mimeType: 'text/markdown', text: '# Notes\\nfixture body' }] } });
    } else if (uri === 'file:///project/logo.png') {
      reply(msg.id, { result: { contents: [{ uri: uri, mimeType: 'image/png', blob: 'aGVsbG8=' }] } });
    } else {
      reply(msg.id, { error: { code: -32002, message: 'resource not found: ' + uri } });
    }
  } else if (msg.method === 'prompts/list') {
    reply(msg.id, { result: { prompts: [
      { name: 'review', description: 'Review code changes' },
      { name: 'summarize', description: 'Summarize a document' }
    ] } });
  } else if (msg.method === 'prompts/get') {
    if (msg.params?.name === 'review') {
      reply(msg.id, { result: { messages: [{ role: 'user', content: { type: 'text', text: 'Review this ' + (msg.params.arguments?.language || 'code') + ' carefully.' } }] } });
    } else {
      reply(msg.id, { error: { code: -32602, message: 'unknown prompt: ' + (msg.params?.name || '') } });
    }
  } else {
    reply(msg.id, { error: { code: -32601, message: 'method not found' } });
  }
});
`;

async function main() {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'yolo-mcp-extras-'));
  const serverScript = path.join(tempRoot, 'fixture-mcp-server.cjs');
  await fs.writeFile(serverScript, FIXTURE_SERVER, 'utf8');

  const client = new McpClient({
    name: 'fixture',
    transport: 'stdio',
    command: process.execPath,
    args: [serverScript]
  });

  try {
    // resources/list round-trip through the real client.
    const resources = await listResources(client);
    assert.deepEqual(resources, [
      { uri: 'file:///project/notes.md', name: 'notes.md', mimeType: 'text/markdown', description: 'Project notes' },
      { uri: 'file:///project/logo.png', name: 'logo.png', mimeType: 'image/png', description: 'Project logo' }
    ]);

    // resources/read: text content passes through verbatim.
    const notes = await readResource(client, 'file:///project/notes.md');
    assert.equal(notes.ok, true);
    assert.deepEqual(notes.contents, [{ uri: 'file:///project/notes.md', text: '# Notes\nfixture body', mimeType: 'text/markdown' }]);

    // resources/read: binary content is flagged instead of exposing text.
    const logo = await readResource(client, 'file:///project/logo.png');
    assert.equal(logo.ok, true);
    assert.deepEqual(logo.contents, [{ uri: 'file:///project/logo.png', mimeType: 'image/png', blob: true }]);

    // resources/read: server-side JSON-RPC errors become { ok: false }.
    const boom = await readResource(client, 'file:///does-not-exist.txt');
    assert.equal(boom.ok, false);
    assert.match(boom.error, /resource not found/u);

    // prompts/list round-trip.
    const prompts = await listPrompts(client);
    assert.deepEqual(prompts, [
      { name: 'review', description: 'Review code changes' },
      { name: 'summarize', description: 'Summarize a document' }
    ]);

    // prompts/get: messages come back raw, arguments reach the server.
    const review = await getPrompt(client, 'review', { language: 'zig' });
    assert.equal(review.ok, true);
    assert.equal(review.messages.length, 1);
    assert.equal(review.messages[0].role, 'user');
    assert.match(review.messages[0].content.text, /Review this zig carefully\./u);

    // prompts/get: unknown prompt errors become { ok: false }.
    const missing = await getPrompt(client, 'nope');
    assert.equal(missing.ok, false);
    assert.match(missing.error, /unknown prompt/u);
  } finally {
    client.close();
  }

  // Null / missing clients degrade to empty results, never throws.
  assert.deepEqual(await listResources(null), []);
  assert.deepEqual(await listPrompts(null), []);
  assert.equal((await readResource(null, 'file:///x')).ok, false);
  assert.equal((await getPrompt(null, 'x')).ok, false);

  // A client whose request throws degrades the same way.
  const broken = {
    request: async () => {
      throw new Error('connection gone');
    },
    ensureInitialized: async () => {}
  };
  assert.deepEqual(await listResources(broken), []);
  assert.deepEqual(await listPrompts(broken), []);
  assert.equal((await readResource(broken, 'file:///x')).ok, false);
  assert.equal((await getPrompt(broken, 'x')).ok, false);

  // A minimal client without ensureInitialized still works (guarded call).
  const minimal = {
    request: async () => ({ resources: [{ uri: 'mem://x', name: 'x' }] })
  };
  const minimalResources = await listResources(minimal);
  assert.equal(minimalResources.length, 1);
  assert.equal(minimalResources[0].uri, 'mem://x');
  assert.equal(minimalResources[0].name, 'x');

  await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  console.log('mcp extras regression passed');
}

main().catch((error) => {
  console.error(error?.stack || error);
  process.exit(1);
});
