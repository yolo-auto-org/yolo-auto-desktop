'use strict';

// Auto-discovery of MCP (Model Context Protocol) servers already configured
// on this machine. YOLO Auto reads — never writes — other apps' config files,
// normalizes the definitions, and dedupes them. Connecting to a server only
// happens after the user enables it in Settings → MCP.

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const MAX_CONFIG_BYTES = 2 * 1024 * 1024;

function discoveredSources(homeDir = os.homedir()) {
  const sources = [];

  // Claude Desktop
  sources.push({
    id: 'claude-desktop',
    label: 'Claude Desktop',
    scope: 'user',
    files: [path.join(homeDir, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')]
  });

  // Claude Code (global user config keeps top-level mcpServers)
  sources.push({
    id: 'claude-code',
    label: 'Claude Code',
    scope: 'user',
    files: [path.join(homeDir, '.claude.json')],
    serversKey: 'mcpServers'
  });

  // Cursor (user scope)
  sources.push({
    id: 'cursor',
    label: 'Cursor',
    scope: 'user',
    files: [path.join(homeDir, '.cursor', 'mcp.json')]
  });

  // VS Code (user scope; platform-dependent location)
  sources.push({
    id: 'vscode',
    label: 'VS Code',
    scope: 'user',
    files: [
      path.join(homeDir, 'Library', 'Application Support', 'Code', 'User', 'mcp.json'),
      path.join(homeDir, '.config', 'Code', 'User', 'mcp.json'),
      path.join(homeDir, 'AppData', 'Roaming', 'Code', 'User', 'mcp.json')
    ],
    serversKey: 'servers'
  });

  // Windsurf
  sources.push({
    id: 'windsurf',
    label: 'Windsurf',
    scope: 'user',
    files: [path.join(homeDir, '.codeium', 'windsurf', 'mcp_config.json')]
  });

  // Generic user-level config
  sources.push({
    id: 'generic',
    label: 'User config',
    scope: 'user',
    files: [path.join(homeDir, '.mcp.json')]
  });

  return sources;
}

function projectSources(workspaceRoot) {
  return [
    { id: 'claude-code', label: 'Claude Code', scope: 'project', files: [path.join(workspaceRoot, '.mcp.json')] },
    { id: 'cursor', label: 'Cursor', scope: 'project', files: [path.join(workspaceRoot, '.cursor', 'mcp.json')] },
    { id: 'vscode', label: 'VS Code', scope: 'project', files: [path.join(workspaceRoot, '.vscode', 'mcp.json')], serversKey: 'servers' }
  ].filter((source) => source.files[0] && path.resolve(source.files[0]).startsWith(path.resolve(workspaceRoot)));
}

// Scan all known config locations and return normalized server definitions.
// Project-scope configs win over user-scope on name collisions.
async function discoverMcpServers({ homeDir, workspaceRoot } = {}) {
  const home = homeDir || os.homedir();
  const all = [...projectSources(workspaceRoot || home), ...discoveredSources(home)];
  const byName = new Map();
  const foundFiles = [];

  for (const source of all) {
    for (const file of source.files) {
      let config;
      try {
        const stat = await fs.stat(file);
        if (!stat.isFile() || stat.size > MAX_CONFIG_BYTES) continue;
        config = JSON.parse(await fs.readFile(file, 'utf8'));
        foundFiles.push(file);
      } catch {
        continue;
      }
      const servers = extractServers(config, source.serversKey || 'mcpServers');
      for (const [name, raw] of Object.entries(servers || {})) {
        const def = normalizeServer(String(name), raw, source, file);
        if (!def) continue;
        const existing = byName.get(def.name);
        if (!existing) {
          byName.set(def.name, def);
          continue;
        }
        if (!existing.sources.some((entry) => entry.id === source.id && entry.scope === source.scope)) {
          existing.sources.push({ id: source.id, label: source.label, scope: source.scope, file });
        }
      }
    }
  }

  const servers = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  return { servers, scannedFiles: foundFiles };
}

function extractServers(config, serversKey) {
  if (!config || typeof config !== 'object') return {};
  const servers = config[serversKey];
  return servers && typeof servers === 'object' && !Array.isArray(servers) ? servers : {};
}

function normalizeServer(name, raw, source, file) {
  if (!raw || typeof raw !== 'object') return null;
  const sanitized = sanitizeServerName(name);

  if (typeof raw.url === 'string' && /^https?:\/\//i.test(raw.url)) {
    const transport = String(raw.transport || (raw.type === 'sse' ? 'sse' : 'http')).toLowerCase();
    return {
      name: sanitized,
      originalName: name,
      transport: transport === 'sse' ? 'sse' : 'http',
      url: raw.url,
      headers: sanitizeStringMap(raw.headers),
      sources: [{ id: source.id, label: source.label, scope: source.scope, file }],
      command: '',
      args: []
    };
  }

  if (typeof raw.command === 'string' && raw.command.trim()) {
    return {
      name: sanitized,
      originalName: name,
      transport: 'stdio',
      command: raw.command.trim(),
      args: Array.isArray(raw.args) ? raw.args.map((arg) => String(arg)) : [],
      env: sanitizeStringMap(raw.env),
      cwd: typeof raw.cwd === 'string' && raw.cwd.trim() ? raw.cwd.trim() : undefined,
      sources: [{ id: source.id, label: source.label, scope: source.scope, file }],
      url: '',
      headers: {}
    };
  }

  return null;
}

function sanitizeStringMap(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out = {};
  for (const [key, raw] of Object.entries(value)) {
    if (typeof raw !== 'string') continue;
    out[key] = expandEnvRefs(raw);
  }
  return out;
}

// Expands ${VAR} and $VAR references from the current environment. Unresolved
// refs are kept verbatim so the Settings UI can surface them.
function expandEnvRefs(value) {
  return String(value || '').replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (match, braced, plain) => {
    const name = braced || plain;
    const resolved = process.env[name];
    return resolved !== undefined ? resolved : match;
  });
}

function hasUnresolvedEnvRefs(def) {
  const values = [...Object.values(def.env || {}), ...(def.transport === 'stdio' ? [def.command, ...def.args] : Object.values(def.headers || {}))];
  return values.some((value) => /\$\{?[A-Za-z_][A-Za-z0-9_]*\}?/.test(String(value || '')));
}

function sanitizeServerName(name) {
  return String(name || '').trim().replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'server';
}

// Renderer-safe view of a definition: no env/header values ever cross the IPC
// bridge — only the key names, with secret-looking keys flagged.
function toRendererServer(def, { enabled = false } = {}) {
  return {
    name: def.name,
    transport: def.transport,
    url: def.transport === 'stdio' ? '' : def.url,
    command: def.transport === 'stdio' ? def.command : '',
    argsPreview: def.transport === 'stdio' ? def.args.slice(0, 6).join(' ') : '',
    envKeys: Object.keys(def.env || {}),
    headerKeys: Object.keys(def.headers || {}),
    hasSecrets: looksSecretyKeys([...Object.keys(def.headers || {}), ...Object.keys(def.env || {})]) || looksSecretyValues([...Object.values(def.headers || {}), ...Object.values(def.env || {})]),
    unresolvedEnv: hasUnresolvedEnvRefs(def),
    sources: (def.sources || []).map((source) => ({ id: source.id, label: source.label, scope: source.scope })),
    enabled
  };
}

function looksSecretyKeys(keys) {
  return keys.some((key) => /key|token|secret|auth|password/i.test(String(key || '')));
}

function looksSecretyValues(values) {
  return values.some((value) => /^sk-[A-Za-z0-9]{8,}/.test(String(value || '').trim()));
}

function serverDefinitionFileHints(servers) {
  const files = new Set();
  for (const server of servers) {
    for (const source of server.sources || []) files.add(source.file);
  }
  return [...files];
}

module.exports = {
  discoverMcpServers,
  discoveredSources,
  projectSources,
  normalizeServer,
  sanitizeServerName,
  sanitizeStringMap,
  expandEnvRefs,
  hasUnresolvedEnvRefs,
  toRendererServer
};
