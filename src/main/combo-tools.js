'use strict';

// Zero-token-architecture combo tools: fuse the multi-call chains small
// models fumble (grep → read chunk → pull the interesting bit) into single
// calls that return pre-digested, context-windowed snippets. Everything is
// bounded and pure — no dependencies, never throws.

const fs = require('node:fs');
const path = require('node:path');
const { SKIP_DIRS } = require('./workspace-tree');
const { extractSymbols } = require('./symbols');

const MAX_FILE_BYTES = 512 * 1024;
const MAX_FILES = 1500;
const SKIP_SUFFIXES = ['.min.js', '.min.css', '.map', '.lock', '.pyc', '.log', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.gz', '.node', '.dylib', '.exe'];

// grep + chunk + pull in one pass: returns matching regions with merged
// context windows, numbered per file, ready for the model to use directly.
function searchCode(cwd, { pattern, glob = '', caseSensitive = false, contextLines = 4, maxMatches = 20 } = {}) {
  const root = path.resolve(String(cwd || '.'));
  const needle = String(pattern || '');
  if (!needle || !fs.existsSync(root)) {
    return { ok: false, error: 'pattern and a valid workspace are required', matches: 0, files: 0, snippets: [] };
  }

  const matcher = buildMatcher(needle, { caseSensitive });
  const globTest = buildGlobTest(glob);
  const results = [];
  let visited = 0;
  let truncated = false;

  const walk = (dir, rel, depth) => {
    if (truncated || depth > 8 || results.length >= maxMatches) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (truncated || results.length >= maxMatches) return;
      if (SKIP_DIRS.has(entry.name)) continue;
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(path.join(dir, entry.name), relPath, depth + 1);
      } else if (entry.isFile()) {
        if (SKIP_SUFFIXES.some((suffix) => entry.name.endsWith(suffix))) continue;
        if (globTest && !globTest(relPath)) continue;
        visited += 1;
        if (visited > MAX_FILES) { truncated = true; return; }
        const hit = scanFile(path.join(dir, entry.name), relPath, matcher, contextLines, maxMatches - results.length);
        if (hit) results.push(hit);
      }
    }
  };

  walk(root, '', 0);
  if (results.length === 0) {
    return { ok: true, matches: 0, files: 0, snippets: [], truncated };
  }

  const totalMatches = results.reduce((sum, file) => sum + file.matches.length, 0);
  return {
    ok: true,
    matches: totalMatches,
    files: results.length,
    truncated,
    snippets: results.map((file) => ({
      path: file.relPath,
      regions: file.regions.map((region) => ({
        startLine: region.startLine,
        endLine: region.endLine,
        hitLines: region.hitLines,
        text: region.text
      }))
    }))
  };
}

function scanFile(absPath, relPath, matcher, contextLines, budget) {
  let stat;
  try {
    stat = fs.statSync(absPath);
  } catch {
    return null;
  }
  if (stat.size > MAX_FILE_BYTES || stat.size === 0) return null;

  let raw;
  try {
    raw = fs.readFileSync(absPath);
  } catch {
    return null;
  }
  if (raw.includes(0)) return null;
  const lines = raw.toString('utf8').replace(/\r\n/g, '\n').split('\n');

  const hitLines = [];
  for (let index = 0; index < lines.length && hitLines.length < budget; index++) {
    if (matcher(lines[index])) hitLines.push(index);
  }
  if (hitLines.length === 0) return null;

  // Merge hits whose context windows overlap into single regions.
  const regions = [];
  for (const hit of hitLines) {
    const start = Math.max(0, hit - contextLines);
    const end = Math.min(lines.length - 1, hit + contextLines);
    const last = regions[regions.length - 1];
    if (last && start <= last.endLine + 1) {
      last.endLine = Math.max(last.endLine, end + 1);
      last.hitLines.push(hit + 1);
    } else {
      regions.push({ startLine: start + 1, endLine: end + 1, hitLines: [hit + 1], text: '' });
    }
  }
  for (const region of regions) {
    region.text = lines.slice(region.startLine - 1, region.endLine).join('\n');
  }
  return { relPath, matches: hitLines, regions };
}

function buildMatcher(needle, { caseSensitive }) {
  const target = caseSensitive ? needle : needle.toLowerCase();
  return (line) => (caseSensitive ? line : line.toLowerCase()).includes(target);
}

function buildGlobTest(glob) {
  const text = String(glob || '').trim();
  if (!text) return null;
  // Support a simple suffix glob ("*.js") and plain substrings ("src/").
  if (text.startsWith('*')) {
    const suffix = text.slice(1);
    return (relPath) => relPath.endsWith(suffix);
  }
  return (relPath) => relPath.includes(text);
}

// read + jump: returns just the section around a symbol (function/class) or
// an explicit line range — instead of streaming the whole file back.
function readSection(cwd, { path: filePath, symbol = '', startLine = 0, endLine = 0, contextLines = 6 } = {}) {
  const root = path.resolve(String(cwd || '.'));
  const target = path.resolve(root, String(filePath || ''));
  if (!target.startsWith(root)) return { ok: false, error: 'path escapes the workspace' };

  let raw;
  try {
    const stat = fs.statSync(target);
    if (stat.size > MAX_FILE_BYTES) return { ok: false, error: 'file too large to section' };
    raw = fs.readFileSync(target);
  } catch {
    return { ok: false, error: 'file not found' };
  }
  if (raw.includes(0)) return { ok: false, error: 'binary file' };
  const lines = raw.toString('utf8').replace(/\r\n/g, '\n').split('\n');

  let from = Number(startLine) > 0 ? Number(startLine) : 0;
  let to = Number(endLine) > 0 ? Number(endLine) : 0;

  const symbolName = String(symbol || '').trim();
  if (symbolName) {
    const symbols = extractSymbols(lines.join('\n'), target);
    const found = symbols.find((entry) => entry.name === symbolName)
      || symbols.find((entry) => entry.name.toLowerCase() === symbolName.toLowerCase());
    if (!found) return { ok: false, error: `symbol "${symbolName}" not found`, symbols: symbols.slice(0, 20) };
    const next = symbols.find((entry) => entry.line > found.line);
    from = Math.max(1, found.line - contextLines);
    to = next ? Math.min(lines.length, next.line - 1 + 1) : Math.min(lines.length, found.line + 200);
    if (!startLine) to = Math.min(to, from + 220);
  }

  if (!from) {
    if (!to) return { ok: false, error: 'provide a symbol or startLine/endLine' };
    from = Math.max(1, to - 40);
  }
  if (!to) to = Math.min(lines.length, from + 120);

  return {
    ok: true,
    path: String(filePath),
    startLine: from,
    endLine: to,
    totalLines: lines.length,
    text: lines.slice(from - 1, to).join('\n')
  };
}

// find + read: locate files by name and stream back their heads in one call.
function findAndRead(cwd, { pattern, readTop = 3, maxCharsPerFile = 4000 } = {}) {
  const root = path.resolve(String(cwd || '.'));
  const needle = String(pattern || '').toLowerCase();
  if (!needle || !fs.existsSync(root)) {
    return { ok: false, error: 'pattern and a valid workspace are required', files: [] };
  }

  const found = [];
  let visited = 0;
  const walk = (dir, rel, depth) => {
    if (found.length >= 20 || depth > 8 || visited > MAX_FILES) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (found.length >= 20) return;
      if (SKIP_DIRS.has(entry.name)) continue;
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(path.join(dir, entry.name), relPath, depth + 1);
      } else if (!SKIP_SUFFIXES.some((suffix) => entry.name.endsWith(suffix)) && entry.name.toLowerCase().includes(needle)) {
        visited += 1;
        found.push(relPath);
      }
    }
  };
  walk(root, '', 0);
  if (found.length === 0) return { ok: true, files: [] };

  const top = Math.max(1, Math.min(Number(readTop) || 3, found.length));
  const files = found.slice(0, top).map((relPath) => {
    try {
      const abs = path.join(root, relPath);
      const stat = fs.statSync(abs);
      if (stat.size > MAX_FILE_BYTES) return { path: relPath, skipped: 'too large' };
      const raw = fs.readFileSync(abs);
      if (raw.includes(0)) return { path: relPath, skipped: 'binary' };
      const text = raw.toString('utf8');
      return {
        path: relPath,
        bytes: stat.size,
        text: text.length > maxCharsPerFile ? `${text.slice(0, maxCharsPerFile)}\n… (truncated)` : text
      };
    } catch {
      return { path: relPath, skipped: 'unreadable' };
    }
  });

  return { ok: true, matches: found.length, read: files.length, files };
}

module.exports = { searchCode, readSection, findAndRead };
