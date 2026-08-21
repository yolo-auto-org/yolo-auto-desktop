'use strict';

// Compact workspace tree for the system prompt. Gives the model a map of the
// project at session start so it stops paying a find/ls tax on every run.
// Bounded in entries and characters; sync because it is built during system
// prompt assembly.

const fs = require('node:fs');
const path = require('node:path');

const SKIP_DIRS = new Set([
  '.git', '.hg', '.svn', 'node_modules', 'bower_components', '.pi', '.yolo',
  '.venv', 'venv', 'env', '__pycache__', '.mypy_cache', '.pytest_cache',
  '.next', '.nuxt', '.turbo', '.cache', '.parcel-cache', 'target', 'build',
  'dist', 'out', 'bin', 'obj', 'vendor', 'coverage', '.nyc_output',
  '.gradle', '.idea', '.vscode', '.DS_Store', 'Pods', 'DerivedData',
  'release', '.electron', '.dart_tool'
]);

const SKIP_FILE_SUFFIXES = ['.min.js', '.min.css', '.map', '.lock', '.pyc', '.log'];
const MAX_ENTRIES = 400;
const MAX_DEPTH = 6;
const MAX_CHARS = 4000;
const GITIGNORE_LINE_BUDGET = 200;

function buildWorkspaceTree(cwd, options = {}) {
  const raw = String(cwd || '').trim();
  // Only map real session workspaces — an empty/relative input must never
  // fall back to the process cwd.
  if (!raw || !path.isAbsolute(raw)) return '';
  const root = path.resolve(raw);
  if (!fs.existsSync(root)) return '';

  const maxEntries = options.maxEntries ?? MAX_ENTRIES;
  const maxDepth = options.maxDepth ?? MAX_DEPTH;
  const maxChars = options.maxChars ?? MAX_CHARS;

  const ignoredNames = collectIgnoredNames(root);
  const lines = [];
  let entries = 0;
  let truncated = false;

  const walk = (dir, depth, prefix) => {
    if (truncated) return;
    let dirents;
    try {
      dirents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    const visible = dirents
      .filter((entry) => !SKIP_DIRS.has(entry.name))
      .filter((entry) => !ignoredNames.has(entry.name))
      .filter((entry) => entry.isFile()
        ? !SKIP_FILE_SUFFIXES.some((suffix) => entry.name.endsWith(suffix))
        : true)
      .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));

    for (const entry of visible) {
      if (entries >= maxEntries) {
        truncated = true;
        return;
      }
      entries += 1;
      const isDir = entry.isDirectory();
      lines.push(`${prefix}${entry.name}${isDir ? '/' : ''}`);
      if (isDir && depth + 1 < maxDepth) {
        walk(path.join(dir, entry.name), depth + 1, `${prefix}  `);
      } else if (isDir) {
        // Depth cap reached: note the branch exists but was not expanded.
        let count = 0;
        try {
          count = fs.readdirSync(path.join(dir, entry.name)).length;
        } catch {}
        if (count > 0) lines.push(`${prefix}  … ${count} entr${count === 1 ? 'y' : 'ies'} (not expanded)`);
      }
    }
  };

  walk(root, 0, '');

  if (entries === 0) return '';
  let tree = lines.join('\n');
  if (truncated) {
    tree += `\n… (tree truncated at ${maxEntries} entries — use ls/find for the rest)`;
  }
  if (tree.length > maxChars) {
    tree = `${tree.slice(0, maxChars)}\n… (tree truncated at ${maxChars} characters)`;
  }
  return tree;
}

// Cheap .gitignore support: plain name/dir lines only (no globs/negation) —
// enough to hide the big obvious build artifacts a repo declares.
function collectIgnoredNames(root) {
  const ignored = new Set();
  let gitignore;
  try {
    gitignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
  } catch {
    return ignored;
  }

  for (const rawLine of gitignore.split('\n').slice(0, GITIGNORE_LINE_BUDGET)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('!') || line.includes('*') || line.includes('?')) continue;
    const name = line.replace(/^\/+|\/+$/g, '');
    if (!name || name.includes('/')) continue;
    ignored.add(name);
  }
  return ignored;
}

module.exports = { buildWorkspaceTree, SKIP_DIRS };
