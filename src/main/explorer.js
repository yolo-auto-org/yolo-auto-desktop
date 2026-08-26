'use strict';

// Explorer panel backend: workspace-relative directory listing and file
// reading with path-escape protection and size caps. Pure and testable;
// the IPC layer is a thin wrapper.

const fs = require('node:fs');
const path = require('node:path');
const { SKIP_DIRS } = require('./workspace-tree');

const HIDDEN_DIRS = new Set(SKIP_DIRS);
const MAX_READ_BYTES = 256 * 1024;
const MAX_ENTRIES = 500;

function resolveInsideRoot(root, relativePath = '') {
  const base = path.resolve(String(root || '.'));
  const target = path.resolve(base, String(relativePath || '.'));
  if (target !== base && !target.startsWith(`${base}${path.sep}`)) {
    return null;
  }
  return { base, target };
}

// One level of a directory: dirs first, then files, both alphabetical.
// Ignored dirs are hidden to match the workspace tree map.
function listDir(root, relativePath = '') {
  const clean = normalizeRelative(relativePath);
  const resolved = resolveInsideRoot(root, clean);
  if (!resolved) return { ok: false, error: 'path escapes the workspace' };

  let entries;
  try {
    entries = fs.readdirSync(resolved.target, { withFileTypes: true });
  } catch (error) {
    return { ok: false, error: error?.code === 'ENOTDIR' ? 'not a directory' : 'unreadable' };
  }

  const dirs = [];
  const files = [];
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (HIDDEN_DIRS.has(entry.name)) continue;
      dirs.push(entry.name);
    } else if (entry.isFile()) {
      files.push(entry.name);
    }
  }
  if (dirs.length + files.length > MAX_ENTRIES) {
    files.length = Math.max(0, MAX_ENTRIES - dirs.length);
  }
  dirs.sort((a, b) => a.localeCompare(b));
  files.sort((a, b) => a.localeCompare(b));

  return {
    ok: true,
    path: clean,
    entries: [
      ...dirs.map((name) => ({ name, path: clean ? `${clean}/${name}` : name, kind: 'dir' })),
      ...files.map((name) => ({ name, path: clean ? `${clean}/${name}` : name, kind: 'file' }))
    ]
  };
}

function readWorkspaceFile(root, relativePath = '') {
  const clean = normalizeRelative(relativePath);
  const resolved = resolveInsideRoot(root, clean);
  if (!resolved) return { ok: false, error: 'path escapes the workspace' };

  let stat;
  try {
    stat = fs.statSync(resolved.target);
  } catch {
    return { ok: false, error: 'not found' };
  }
  if (!stat.isFile()) return { ok: false, error: 'not a file' };
  if (stat.size > MAX_READ_BYTES) {
    return { ok: false, error: 'file is larger than 256KB — open it externally' };
  }

  let raw;
  try {
    raw = fs.readFileSync(resolved.target);
  } catch {
    return { ok: false, error: 'unreadable' };
  }
  if (raw.includes(0)) return { ok: false, error: 'binary file' };

  const text = raw.toString('utf8');
  const split = text.replace(/\r\n/g, '\n').split('\n');
  if (split.length > 1 && split[split.length - 1] === '') split.pop();
  return {
    ok: true,
    path: clean,
    bytes: stat.size,
    lines: split.length,
    truncated: false,
    text
  };
}

function normalizeRelative(value) {
  return String(value || '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
}

module.exports = { listDir, readWorkspaceFile, resolveInsideRoot };
