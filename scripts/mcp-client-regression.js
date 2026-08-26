#!/usr/bin/env node
/*
 * Regression harness for the MCP client (src/main/mcp-client.js).
 * Spawns a real fixture MCP server over stdio and drives the full
 * initialize → tools/list → tools/call handshake, plus failure paths.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { McpClient, summarizeToolResult } = require('../src/main/mcp-client.js');

const FIXTURE_SERVER = `
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin });
const reply = (id, payload) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...payload }) + '\\n');
rl.on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (!msg || msg.id === undefined) return;
  if (msg.method === 'initialize') {
    reply(msg.id, { result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fixture-mcp', version: '1.0.0' } } });
  } else if (msg.method === 'tools/list') {
    reply(msg.id, { result: { tools: [
      { name: 'echo', description: 'Echo text back', inputSchema: { type: 'object', properties: { text: { type: 'string', description: 'the text' } }, required: ['text'] } },
      { name: 'boom', description: 'Always errors', inputSchema: { type: 'object' } }
    ] } });
  } else if (msg.method === 'tools/call') {
    if (msg.params.name === 'boom') reply(msg.id, { result: { content: [{ type: 'text', text: 'kaboom' }], isError: true } });
    else reply(msg.id, { result: { content: [{ type: 'text', text: 'echo: ' + (msg.params.arguments?.text || '') }, { type: 'image', data: 'x', mimeType: 'image/png' }], structuredContent: { ok: true } } });
  } else {
    reply(msg.id, { error: { code: -32601, message: 'method not found' } });
  }
});
`;

async function main() {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'yolo-mcp-client-'));
  const serverScript = path.join(tempRoot, 'fixture-mcp-server.cjs');
  await fs.writeFile(serverScript, FIXTURE_SERVER, 'utf8');

  const logs = [];
  const log = (level, message, meta) => logs.push({ level, message, meta });
  const client = new McpClient({
    name: 'fixture',
    transport: 'stdio',
    command: process.execPath,
    args: [serverScript]
  }, { log });

  try {
    const tools = await client.listTools();
    assert.equal(tools.length, 2);
    assert.equal(tools[0].name, 'echo');
    assert.deepEqual(tools[0].inputSchema.required, ['text']);
    assert.equal(client.serverInfo.name, 'fixture-mcp');

    const echo = await client.callTool('echo', { text: 'hello mcp' });
    assert.equal(echo.ok, true);
    assert.ok(echo.text.includes('echo: hello mcp'), `unexpected text: ${echo.text}`);
    assert.ok(echo.text.includes('"ok": true'), 'structuredContent is merged into text');
    assert.ok(echo.text.includes('[image: image/png omitted]'), 'binary parts are noted, not dumped');

    const boom = await client.callTool('boom', {});
    assert.equal(boom.ok, false, 'isError results report ok:false');

    // describeError surfaces server text so the agent layer can throw it.
    assert.ok(boom.text.includes('kaboom'));
  } finally {
    client.close();
  }

  // A server that exits mid-session rejects pending and future calls cleanly.
  const shortLived = new McpClient({
    name: 'short-lived',
    transport: 'stdio',
    command: process.execPath,
    args: ['-e', 'process.exit(3)']
  }, { log });
  await assert.rejects(() => shortLived.ensureInitialized(), /failed to initialize/u);

  // A missing binary fails fast with a process error.
  const missing = new McpClient({
    name: 'missing',
    transport: 'stdio',
    command: path.join(tempRoot, 'definitely-not-a-binary')
  }, { log });
  await assert.rejects(() => missing.ensureInitialized(), /failed to initialize/u);

  // Legacy SSE transport is refused with a clear message instead of hanging.
  const sse = new McpClient({ name: 'legacy-sse', transport: 'sse', url: 'https://example.invalid/sse' }, { log });
  await assert.rejects(() => sse.ensureInitialized(), /legacy SSE/u);

  testSummarize();
  await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  console.log('mcp client regression passed');
}

function testSummarize() {
  const huge = summarizeToolResult('srv', 'big', { content: [{ type: 'text', text: 'x'.repeat(80_000) }] });
  assert.equal(huge.truncated, true);
  assert.ok(huge.text.length < 70_000);
  assert.ok(huge.text.includes('(result truncated)'));

  const empty = summarizeToolResult('srv', 'empty', { content: [] });
  assert.equal(empty.text, '(empty result)');
  assert.equal(empty.ok, true);
}

main().catch((error) => {
  console.error(error?.stack || error);
  process.exit(1);
});
