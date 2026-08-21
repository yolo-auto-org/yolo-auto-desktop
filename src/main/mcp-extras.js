'use strict';

// MCP resources & prompts helpers that operate on a CONNECTED client
// instance shaped like McpClient from src/main/mcp-client.js (it needs
// request(method, params, opts) and ensureInitialized()). The client itself
// only speaks tools today; these wrappers add resources/list,
// resources/read, prompts/list and prompts/get on top of it without
// touching the client. Every helper is best-effort: the list helpers
// return [] on any failure, the read/get helpers return { ok: false, error }
// instead of throwing.

async function listResources(client) {
  if (!isClient(client)) return [];
  try {
    await ensureReady(client);
    const result = await client.request('resources/list', {});
    const resources = Array.isArray(result?.resources) ? result.resources : [];
    return resources.map((resource) => ({
      uri: resource?.uri,
      name: resource?.name,
      mimeType: resource?.mimeType,
      description: resource?.description
    }));
  } catch {
    return [];
  }
}

async function readResource(client, uri) {
  if (!isClient(client)) return { ok: false, error: 'MCP client is not connected.' };
  try {
    await ensureReady(client);
    const result = await client.request('resources/read', { uri: String(uri ?? '') });
    const rawContents = Array.isArray(result?.contents) ? result.contents : [];
    return { ok: true, contents: rawContents.map(toContentEntry) };
  } catch (error) {
    return { ok: false, error: describeError(error) };
  }
}

async function listPrompts(client) {
  if (!isClient(client)) return [];
  try {
    await ensureReady(client);
    const result = await client.request('prompts/list', {});
    const prompts = Array.isArray(result?.prompts) ? result.prompts : [];
    return prompts.map((prompt) => ({
      name: prompt?.name,
      description: prompt?.description
    }));
  } catch {
    return [];
  }
}

async function getPrompt(client, name, args = {}) {
  if (!isClient(client)) return { ok: false, error: 'MCP client is not connected.' };
  try {
    await ensureReady(client);
    const result = await client.request('prompts/get', {
      name: String(name ?? ''),
      arguments: args || {}
    });
    const messages = Array.isArray(result?.messages) ? result.messages : [];
    return { ok: true, messages };
  } catch (error) {
    return { ok: false, error: describeError(error) };
  }
}

// Text resources keep their text; anything else (blob/binary) is flagged so
// callers never assume a text field exists.
function toContentEntry(part) {
  if (part && typeof part.text === 'string') {
    return { uri: part.uri, text: part.text, mimeType: part.mimeType };
  }
  return { uri: part?.uri, mimeType: part?.mimeType, blob: true };
}

function isClient(client) {
  return Boolean(client) && typeof client.request === 'function';
}

// ensureInitialized is awaited when present; a stub client without it still works.
async function ensureReady(client) {
  if (typeof client.ensureInitialized === 'function') {
    await client.ensureInitialized();
  }
}

function describeError(error) {
  return error?.message || String(error);
}

module.exports = {
  listResources,
  readResource,
  listPrompts,
  getPrompt
};
