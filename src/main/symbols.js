'use strict';

// Lightweight, dependency-free symbol index for code search. Plain-regex
// extraction only (no AST parser): it must survive arbitrary broken input
// without throwing, and every scan is bounded so a hostile workspace cannot
// blow up the main process. Sync because it can be used during system prompt
// assembly.

const fs = require('node:fs');
const path = require('node:path');

const SKIP_DIRS = new Set([
  '.git', '.hg', '.svn', 'node_modules', 'bower_components', '.pi', '.yolo',
  '.venv', 'venv', 'env', '__pycache__', '.mypy_cache', '.pytest_cache',
  '.next', '.nuxt', '.turbo', '.cache', 'target', 'build', 'dist', 'out',
  'bin', 'obj', 'vendor', 'coverage', '.gradle', '.idea', '.vscode', 'Pods',
  'DerivedData', 'release', '.electron', '.dart_tool'
]);

const SKIP_FILE_SUFFIXES = ['.min.js', '.min.css', '.map', '.lock', '.pyc', '.log'];
const JS_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx']);
const SCAN_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.md']);

const MAX_SYMBOLS_PER_FILE = 400;
const MAX_LINES_PER_FILE = 30000;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_FILES = 2000;
const DEFAULT_MAX_SYMBOLS = 20000;
const DEFAULT_SEARCH_LIMIT = 30;

const SCORE_EXACT = 100;
const SCORE_PREFIX = 75;
const SCORE_WORD_BOUNDARY = 55;
const SCORE_SUBSTRING = 35;
const SCORE_SUBSEQUENCE = 10;

// --- JS / TS / JSX / TSX patterns -------------------------------------------
// All applied to a single trimmed line; `export`/`default`/`async`/TS
// visibility prefixes are tolerated so named exports still resolve.

const JS_FUNCTION_RE = /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*(?:<[^<>]*>)?\s*\(/;
const JS_CLASS_RE = /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/;
const JS_DECL_RE = /^(?:export\s+)?(?:declare\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=;]+?)?=\s*(.*)$/;
const JS_METHOD_RE = /^(?:static\s+)?(?:override\s+)?(?:public\s+|private\s+|protected\s+)?(?:readonly\s+)?(?:async\s+)?(?:get\s+|set\s+)?\*?\s*([A-Za-z_$][\w$]*)\s*(?:<[^<>]*>)?\s*\([^()]*\)\s*(?::\s*[^{;]+?)?\{/;
const JS_ASSIGN_FUNCTION_RE = /^([A-Za-z_$][\w$]*)\s*(?::\s*[^=;]+?)?=\s*(?:async\s+)?function\b/;
const JS_ASSIGN_ARROW_RE = /^([A-Za-z_$][\w$]*)\s*(?::\s*[^=;]+?)?=\s*(?:async\s+)?(?:<[^<>]*>\s*)?(?:\([^()]*\)|[A-Za-z_$][\w$]*)\s*=>/;
const JS_ARROW_INIT_RE = /^(?:async\s+)?(?:<[^<>]*>\s*)?(?:\([^()]*\)|[A-Za-z_$][\w$]*)\s*=>/;

// Statement keywords that could otherwise look like a method name when a
// class body contains malformed code.
const JS_METHOD_KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'else', 'do',
  'try', 'new', 'delete', 'typeof', 'void', 'in', 'of', 'instanceof', 'throw',
  'case', 'break', 'continue', 'const', 'let', 'var', 'class', 'export',
  'import', 'default', 'await', 'yield', 'this', 'super'
]);

// --- Python patterns ---------------------------------------------------------

const PY_DEF_RE = /^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/;
const PY_CLASS_RE = /^class\s+([A-Za-z_]\w*)\s*(?:\(|:)/;

// --- Markdown patterns -------------------------------------------------------

const MD_FENCE_RE = /^ {0,3}(```|~~~)/;
const MD_HEADING_RE = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*#*[ \t]*$/;

function languageForPath(filePath) {
  const ext = path.extname(String(filePath == null ? '' : filePath)).toLowerCase();
  if (ext === '.py') return 'python';
  if (ext === '.md' || ext === '.markdown') return 'markdown';
  if (JS_EXTENSIONS.has(ext)) return 'js';
  return null;
}

// Blank out string literal contents so braces/quotes inside them cannot
// corrupt brace counting or produce phantom symbols.
function stripJsStrings(line) {
  return line
    .replace(/`(?:\\.|[^`\\])*`/g, '``')
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, "''");
}

function braceDelta(line) {
  let delta = 0;
  for (let i = 0; i < line.length; i++) {
    if (line.charCodeAt(i) === 123) delta += 1; // {
    else if (line.charCodeAt(i) === 125) delta -= 1; // }
  }
  return delta;
}

function classifyInitializer(rest) {
  const value = String(rest == null ? '' : rest).trim();
  if (/^(?:async\s+)?function\b/.test(value)) return 'function';
  if (/^(?:async\s+)?class\b/.test(value)) return 'class';
  if (JS_ARROW_INIT_RE.test(value)) return 'function';
  return 'const';
}

function extractJsSymbols(lines, push) {
  let depth = 0;
  let inBlockComment = false;
  const classFrames = [];

  for (let i = 0; i < lines.length; i++) {
    if (push.count() >= MAX_SYMBOLS_PER_FILE) return;
    const lineNo = i + 1;

    let code = stripJsStrings(lines[i]);
    if (inBlockComment) {
      const end = code.indexOf('*/');
      if (end === -1) {
        code = '';
      } else {
        inBlockComment = false;
        code = code.slice(end + 2);
      }
    }
    const open = code.indexOf('/*');
    if (open !== -1) {
      const close = code.indexOf('*/', open);
      if (close === -1) {
        inBlockComment = true;
        code = code.slice(0, open);
      } else {
        code = code.slice(0, open) + ' '.repeat(close + 2 - open) + code.slice(close + 2);
      }
    }
    code = code.replace(/\/\/.*$/, '');

    const trimmed = code.trim();
    const preDepth = depth;
    const postDepth = depth + braceDelta(code);
    depth = postDepth;
    if (!trimmed) continue;

    const classMatch = JS_CLASS_RE.exec(trimmed);
    if (classMatch) {
      push(classMatch[1], 'class', lineNo);
      classFrames.push({ baseDepth: postDepth, awaitingBody: !trimmed.includes('{') });
      continue;
    }

    // `class Foo` with the body brace on its own line.
    const pending = classFrames[classFrames.length - 1];
    if (pending && pending.awaitingBody && trimmed.startsWith('{')) {
      pending.baseDepth = postDepth;
      pending.awaitingBody = false;
    }
    while (classFrames.length && postDepth < classFrames[classFrames.length - 1].baseDepth) {
      classFrames.pop();
    }

    // Direct members of a class body (depth == the body's brace depth).
    const frame = classFrames[classFrames.length - 1];
    if (frame && !frame.awaitingBody && preDepth === frame.baseDepth) {
      const methodMatch = JS_METHOD_RE.exec(trimmed);
      if (methodMatch && !JS_METHOD_KEYWORDS.has(methodMatch[1])) {
        push(methodMatch[1], 'method', lineNo);
        continue;
      }
      const fieldArrow = JS_ASSIGN_ARROW_RE.exec(trimmed);
      if (fieldArrow && !JS_METHOD_KEYWORDS.has(fieldArrow[1])) {
        push(fieldArrow[1], 'method', lineNo);
        continue;
      }
    }

    const fnMatch = JS_FUNCTION_RE.exec(trimmed);
    if (fnMatch) {
      push(fnMatch[1], 'function', lineNo);
      continue;
    }

    const declMatch = JS_DECL_RE.exec(trimmed);
    if (declMatch) {
      push(declMatch[1], classifyInitializer(declMatch[2]), lineNo);
      continue;
    }

    const assignFn = JS_ASSIGN_FUNCTION_RE.exec(trimmed);
    if (assignFn) {
      push(assignFn[1], 'function', lineNo);
      continue;
    }

    const assignArrow = JS_ASSIGN_ARROW_RE.exec(trimmed);
    if (assignArrow) {
      push(assignArrow[1], 'function', lineNo);
    }
  }
}

function extractPythonSymbols(lines, push) {
  for (let i = 0; i < lines.length; i++) {
    if (push.count() >= MAX_SYMBOLS_PER_FILE) return;
    // Leading whitespace is ignored and decorators/comments are tolerated,
    // so the def/class lines themselves can sit at any indent depth.
    const line = lines[i].trim();
    if (!line || line.startsWith('#') || line.startsWith('@')) continue;
    const defMatch = PY_DEF_RE.exec(line);
    if (defMatch) {
      push(defMatch[1], 'define', i + 1);
      continue;
    }
    const classMatch = PY_CLASS_RE.exec(line);
    if (classMatch) push(classMatch[1], 'class', i + 1);
  }
}

function extractMarkdownSymbols(lines, push) {
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    if (push.count() >= MAX_SYMBOLS_PER_FILE) return;
    const line = lines[i];
    if (MD_FENCE_RE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = MD_HEADING_RE.exec(line);
    if (!match) continue;
    const name = String(match[2] == null ? '' : match[2]).trim();
    if (!name) continue;
    push(name, 'heading', i + 1);
  }
}

function extractSymbols(sourceText, filePath) {
  const symbols = [];
  try {
    const text = typeof sourceText === 'string' ? sourceText : String(sourceText == null ? '' : sourceText);
    const language = languageForPath(filePath);
    if (!language) return symbols;

    const lines = text.split(/\r?\n/).slice(0, MAX_LINES_PER_FILE);
    const push = (name, kind, line) => {
      symbols.push({ name, kind, line });
    };
    push.count = () => symbols.length;

    if (language === 'js') extractJsSymbols(lines, push);
    else if (language === 'python') extractPythonSymbols(lines, push);
    else extractMarkdownSymbols(lines, push);

    if (symbols.length > MAX_SYMBOLS_PER_FILE) {
      return symbols.slice(0, MAX_SYMBOLS_PER_FILE);
    }
  } catch {
    // A regex scan must never throw on malformed input; keep what we found.
  }
  return symbols;
}

function buildSymbolIndex(cwd, options = {}) {
  const empty = { files: 0, symbols: [] };
  const maxFiles = clampBound(options.maxFiles, DEFAULT_MAX_FILES);
  const maxSymbols = clampBound(options.maxSymbols, DEFAULT_MAX_SYMBOLS);

  const raw = String(cwd == null ? '' : cwd).trim();
  // Only index real session workspaces — a relative input must never fall
  // back to the process cwd.
  if (!raw || !path.isAbsolute(raw)) return empty;
  const root = path.resolve(raw);

  let rootStat;
  try {
    rootStat = fs.statSync(root);
  } catch {
    return empty;
  }
  if (!rootStat.isDirectory()) return empty;

  const symbols = [];
  let files = 0;
  const budgetExhausted = () => files >= maxFiles || symbols.length >= maxSymbols;

  const walk = (dir) => {
    if (budgetExhausted()) return;
    let dirents;
    try {
      dirents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    dirents.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of dirents) {
      if (budgetExhausted()) return;
      const isDirectory = entry.isDirectory(); // symlinks report false: never followed
      if (isDirectory) {
        if (SKIP_DIRS.has(entry.name)) continue;
        walk(path.join(dir, entry.name));
        continue;
      }
      if (!entry.isFile()) continue;
      const name = entry.name;
      if (!SCAN_EXTENSIONS.has(path.extname(name).toLowerCase())) continue;
      if (SKIP_FILE_SUFFIXES.some((suffix) => name.endsWith(suffix))) continue;

      const absolute = path.join(dir, name);
      let source;
      try {
        if (fs.statSync(absolute).size > MAX_FILE_BYTES) continue;
        source = fs.readFileSync(absolute, 'utf8');
      } catch {
        continue;
      }
      files += 1;
      const relative = path.relative(root, absolute).split(path.sep).join('/');
      for (const symbol of extractSymbols(source, name)) {
        if (symbols.length >= maxSymbols) break;
        symbols.push({ name: symbol.name, kind: symbol.kind, line: symbol.line, path: relative });
      }
    }
  };

  walk(root);
  return { files, symbols };
}

function clampBound(value, fallback) {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0, Math.floor(value));
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 'getUserById' -> 'get user by id' so camelCase humps act as word boundaries.
function camelSpace(name) {
  return String(name).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
}

function isSubsequence(needle, haystack) {
  let cursor = 0;
  for (let i = 0; i < haystack.length && cursor < needle.length; i++) {
    if (haystack.charCodeAt(i) === needle.charCodeAt(cursor)) cursor += 1;
  }
  return cursor === needle.length;
}

function searchSymbols(index, query, options = {}) {
  const limit = clampBound(options.limit, DEFAULT_SEARCH_LIMIT);
  const symbols = index && Array.isArray(index.symbols) ? index.symbols : [];
  if (limit === 0 || symbols.length === 0) return [];

  const toResult = (symbol, score) => ({
    name: symbol.name,
    kind: symbol.kind,
    path: symbol.path,
    line: symbol.line,
    score
  });

  const q = String(query == null ? '' : query).trim().toLowerCase();
  if (!q) return symbols.slice(0, limit).map((symbol) => toResult(symbol, 0));

  const boundaryRe = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(q)}(?:$|[^a-z0-9])`);
  const results = [];
  for (const symbol of symbols) {
    const name = String(symbol.name == null ? '' : symbol.name);
    if (!name) continue;
    const hay = name.toLowerCase();
    let score = 0;
    if (hay === q) score = SCORE_EXACT;
    else if (hay.startsWith(q)) score = SCORE_PREFIX;
    else if (boundaryRe.test(camelSpace(name))) score = SCORE_WORD_BOUNDARY;
    else if (hay.includes(q)) score = SCORE_SUBSTRING;
    else if (isSubsequence(q, hay)) score = SCORE_SUBSEQUENCE;
    if (score > 0) results.push(toResult(symbol, score));
  }

  results.sort((a, b) => b.score - a.score || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return results.slice(0, limit);
}

module.exports = {
  extractSymbols,
  buildSymbolIndex,
  searchSymbols,
  SKIP_DIRS
};
