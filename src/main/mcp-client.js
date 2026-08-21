'use strict';

// Minimal MCP client speaking JSON-RPC 2.0 over stdio (newline-delimited)
// and streamable HTTP. Implements just enough of the protocol for tool use:
// initialize → initialized → tools/list → tools/call. No external deps.

const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const PROTOCOL_VERSION = '2025-06-18';
const LEGACY_PROTOCOL_VERSION = '2024-11-05';
const DEFAULT_INIT_TIMEOUT_MS = 20_000;
const DEFAULT_CALL_TIMEOUT_MS = 120_000;
const MAX_TOOL_RESULT_CHARS = 60_000;
const STDERR_TAIL_BYTES = 4000;

class McpClient {
  constructor(definition, { log = () => {}, clientVersion = '' } = {}) {
    this.definition = definition || {};
    this.name = this.definition.name || 'mcp-server';
    this.log = log;
    this.clientVersion = clientVersion;
    this.nextId = 1;
    this.pending = new Map();
    this.tools = [];
    this.sessionId = null;
    this.child = null;
    this.buffer = '';
    this.stderrTail = '';
    this.closing = false;
    this.initialized = false;
    this.initPromise = null;
  }

  get transport() {
    return this.definition.transport === 'http' ? 'http' : this.definition.transport === 'sse' ? 'sse' : 'stdio';
  }

  async ensureInitialized() {
    if (this.initialized) return;
    if (!this.initPromise) {
      this.initPromise = this.initialize().then(() => {
        this.initialized = true;
      });
    }
    await this.initPromise;
  }

  async initialize() {
    const initRequest = {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'yolo-auto-desktop', version: String(this.clientVersion || '0') }
    };

    if (this.transport === 'stdio' || this.transport === 'sse') {
      if (this.transport === 'sse') {
        throw new Error(`Server "${this.name}" uses the legacy SSE transport, which is not supported yet. Ask the server to enable streamable HTTP.`);
      }
      await this.spawnStdio();
    }

    let response;
    try {
      response = await this.request('initialize', initRequest, { timeoutMs: DEFAULT_INIT_TIMEOUT_MS });
    } catch (error) {
      this.close();
      throw new Error(`MCP "${this.name}" failed to initialize: ${describeError(error)}`);
    }

    this.serverInfo = response?.serverInfo || null;
    this.negotiatedProtocolVersion = response?.protocolVersion || PROTOCOL_VERSION;
    await this.notify('notifications/initialized').catch((error) => {
      this.log('warn', 'mcp:initialized-notify-failed', { server: this.name, error: describeError(error) });
    });

    const result = await this.request('tools/list', {}, { timeoutMs: DEFAULT_INIT_TIMEOUT_MS }).catch((error) => {
      this.close();
      throw new Error(`MCP "${this.name}" failed to list tools: ${describeError(error)}`);
    });
    this.tools = Array.isArray(result?.tools) ? result.tools : [];
    this.log('info', 'mcp:initialized', {
      server: this.name,
      tools: this.tools.length,
      protocol: this.negotiatedProtocolVersion,
      serverName: this.serverInfo?.name || ''
    });
  }

  async listTools() {
    await this.ensureInitialized();
    return this.tools;
  }

  async callTool(toolName, args = {}, { timeoutMs = DEFAULT_CALL_TIMEOUT_MS } = {}) {
    await this.ensureInitialized();
    const result = await this.request('tools/call', { name: String(toolName), arguments: args || {} }, { timeoutMs });
    return summarizeToolResult(this.name, toolName, result);
  }

  // ---- stdio transport ----

  async spawnStdio() {
    const { command, args = [], env = {}, cwd } = this.definition;
    if (!command) throw new Error(`MCP "${this.name}" has no command.`);

    await new Promise((resolve, reject) => {
      try {
        this.child = spawn(command, args, {
          cwd: cwd || undefined,
          env: { ...process.env, ...env },
          stdio: ['pipe', 'pipe', 'pipe']
        });
      } catch (error) {
        reject(new Error(`MCP "${this.name}" failed to spawn ${command}: ${describeError(error)}`));
        return;
      }

      this.child.on('error', (error) => this.failAllPending(new Error(`MCP "${this.name}" process error: ${describeError(error)}`)));
      this.child.on('exit', (code, signal) => {
        const detail = this.stderrTail ? `\nServer stderr (tail):\n${this.stderrTail}` : '';
        this.failAllPending(new Error(`MCP "${this.name}" exited (code ${code ?? '?'}${signal ? `, signal ${signal}` : ''}).${detail}`));
        this.child = null;
      });

      this.child.stdout.setEncoding('utf8');
      this.child.stdout.on('data', (chunk) => this.onStdoutChunk(chunk));
      this.child.stderr.setEncoding('utf8');
      this.child.stderr.on('data', (chunk) => {
        this.stderrTail = `${this.stderrTail}${chunk}`.slice(-STDERR_TAIL_BYTES);
      });
      resolve();
    });
  }

  onStdoutChunk(chunk) {
    this.buffer += chunk;
    let newline = this.buffer.indexOf('\n');
    while (newline !== -1) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (line) this.handleMessage(line);
      newline = this.buffer.indexOf('\n');
    }
  }

  handleMessage(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      this.log('warn', 'mcp:unparseable-line', { server: this.name, line: line.slice(0, 200) });
      return;
    }
    if (message && message.id !== undefined && (message.result !== undefined || message.error !== undefined)) {
      const pending = this.pending.get(message.id);
      if (pending) {
        this.pending.delete(message.id);
        clearTimeout(pending.timer);
        if (message.error) pending.reject(new Error(rpcErrorMessage(message.error)));
        else pending.resolve(message.result);
      }
    }
    // Notifications and server→client requests are ignored; tool use only
    // needs the client side of the protocol.
  }

  // ---- request plumbing ----

  request(method, params, { timeoutMs = DEFAULT_CALL_TIMEOUT_MS } = {}) {
    const id = this.nextId++;
    const payload = { jsonrpc: '2.0', id, method, params: params || {} };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP "${this.name}" timed out after ${Math.round(timeoutMs / 1000)}s on ${method}.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.sendPayload(payload).catch((error) => {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  async notify(method, params) {
    const payload = { jsonrpc: '2.0', method, params: params || {} };
    await this.sendPayload(payload, { expectResponse: false });
  }

  async sendPayload(payload, { expectResponse = payload.id !== undefined } = {}) {
    if (this.transport === 'stdio') {
      if (!this.child || !this.child.stdin || this.child.killed) {
        throw new Error(`MCP "${this.name}" is not connected (stdio process is gone).`);
      }
      await new Promise((resolve, reject) => {
        this.child.stdin.write(`${JSON.stringify(payload)}\n`, (error) => (error ? reject(error) : resolve()));
      });
      return;
    }
    await this.httpPost(payload, { expectResponse });
  }

  async httpPost(payload, { expectResponse = true } = {}) {
    const headers = {
      'content-type': 'application/json',
      accept: expectResponse ? 'application/json, text/event-stream' : 'application/json',
      ...(this.definition.headers || {})
    };
    if (this.sessionId) headers['mcp-session-id'] = this.sessionId;

    let response;
    try {
      response = await fetch(this.definition.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(expectResponse ? DEFAULT_INIT_TIMEOUT_MS : 10_000)
      });
    } catch (error) {
      throw new Error(`MCP "${this.name}" HTTP request failed: ${describeError(error)}`);
    }

    const sessionHeader = response.headers.get('mcp-session-id');
    if (sessionHeader) this.sessionId = sessionHeader;

    if (!expectResponse) {
      // Accepted notifications may carry an empty body.
      await response.arrayBuffer().catch(() => {});
      if (!response.ok && response.status !== 202) {
        throw new Error(`MCP "${this.name}" notification ${methodOf(payload)} returned HTTP ${response.status}.`);
      }
      return;
    }

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(`MCP "${this.name}" HTTP ${response.status} on ${methodOf(payload)}: ${body.slice(0, 300)}`);
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('text/event-stream')) {
      const text = await response.text();
      const message = messageFromSse(text, payload.id);
      if (!message) throw new Error(`MCP "${this.name}" stream ended without a response to ${methodOf(payload)}.`);
      if (message.error) throw new Error(rpcErrorMessage(message.error));
      return message.result;
    }

    const message = await response.json().catch(() => null);
    if (!message) throw new Error(`MCP "${this.name}" returned a non-JSON response to ${methodOf(payload)}.`);
    if (message.error) throw new Error(rpcErrorMessage(message.error));
    return message.result;
  }

  failAllPending(error) {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
    this.initialized = false;
    this.initPromise = null;
  }

  close() {
    this.closing = true;
    this.failAllPending(new Error(`MCP "${this.name}" was closed.`));
    if (this.child) {
      try {
        this.child.stdin?.end();
        this.child.kill();
      } catch {}
      this.child = null;
    }
  }
}

function messageFromSse(text, requestId) {
  let message = null;
  for (const block of text.split(/\n\n+/)) {
    for (const line of block.split('\n')) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      try {
        const parsed = JSON.parse(data);
        if (parsed.id === requestId) message = parsed;
      } catch {
        // ignore keepalives/comments
      }
    }
  }
  return message;
}

function methodOf(payload) {
  return payload?.method || 'request';
}

function rpcErrorMessage(error) {
  const parts = [`MCP error ${error?.code ?? '?'}: ${error?.message || 'unknown error'}`];
  if (error?.data) parts.push(typeof error.data === 'string' ? error.data : JSON.stringify(error.data).slice(0, 500));
  return parts.join(' — ');
}

function describeError(error) {
  return error?.message || String(error);
}

// Flattens an MCP tools/call result into agent-readable text, capped so one
// chatty server tool cannot flood the model context.
function summarizeToolResult(serverName, toolName, result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const textParts = [];
  for (const part of content) {
    if (part?.type === 'text' && part.text) textParts.push(part.text);
    else if (part?.type === 'resource' && part.resource?.text) textParts.push(part.resource.text);
    else if (part?.type === 'image') textParts.push(`[image: ${part.mimeType || 'unknown'} omitted]`);
    else if (part?.type === 'audio') textParts.push(`[audio: ${part.mimeType || 'unknown'} omitted]`);
  }

  let text = textParts.join('\n');
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    const serialized = JSON.stringify(result.structuredContent, null, 2);
    if (serialized && serialized !== '{}') text += `\n${text ? '\n' : ''}${serialized}`;
  }
  if (!text) text = '(empty result)';

  const truncated = text.length > MAX_TOOL_RESULT_CHARS;
  if (truncated) text = `${text.slice(0, MAX_TOOL_RESULT_CHARS)}\n… (result truncated)`;

  return {
    ok: !result?.isError,
    text,
    truncated,
    serverName,
    toolName
  };
}

module.exports = {
  McpClient,
  summarizeToolResult,
  PROTOCOL_VERSION,
  LEGACY_PROTOCOL_VERSION
};
