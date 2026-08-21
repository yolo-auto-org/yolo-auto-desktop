'use strict';

// Dependency-free syntax highlighting for chat code blocks. Kept in its own
// file so it can be unit-tested in plain Node and reused by the renderer.
// Loaded before app.js; exposes window.YoloHighlight (and module.exports).

(function (global) {
  const HIGHLIGHT_LANGS = {
    js: buildHighlighter({
      lineComment: '//',
      blockComment: ['/*', '*/'],
      keywords: ['async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else', 'export', 'extends', 'finally', 'for', 'from', 'function', 'get', 'if', 'implements', 'import', 'in', 'instanceof', 'interface', 'let', 'new', 'of', 'private', 'protected', 'public', 'return', 'set', 'static', 'super', 'switch', 'this', 'throw', 'try', 'type', 'typeof', 'var', 'void', 'while', 'yield', 'as', 'satisfies', 'enum', 'namespace', 'declare'],
      literals: ['true', 'false', 'null', 'undefined', 'NaN'],
      fnCall: true
    }),
    python: buildHighlighter({
      lineComment: '#',
      blockComment: null,
      keywords: ['and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield', 'match', 'case'],
      literals: ['True', 'False', 'None', 'self', 'cls'],
      fnCall: true
    }),
    bash: buildHighlighter({
      lineComment: '#',
      blockComment: null,
      keywords: ['if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'do', 'done', 'case', 'esac', 'function', 'in', 'select', 'until', 'return', 'local', 'export', 'set', 'unset', 'readonly', 'declare', 'shift', 'source', 'trap', 'exit'],
      literals: ['true', 'false'],
      fnCall: false
    }),
    json: buildHighlighter({
      lineComment: null,
      blockComment: null,
      keywords: [],
      literals: ['true', 'false', 'null'],
      jsonKeys: true,
      fnCall: false
    }),
    css: buildHighlighter({
      lineComment: null,
      blockComment: ['/*', '*/'],
      keywords: ['important'],
      literals: [],
      fnCall: false
    })
  };

  const HIGHLIGHT_LANG_ALIASES = {
    js: 'js', javascript: 'js', jsx: 'js', ts: 'js', tsx: 'js', typescript: 'js', mjs: 'js', cjs: 'js', node: 'js',
    python: 'python', py: 'python', python3: 'python',
    bash: 'bash', sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash', terminal: 'bash',
    json: 'json', jsonc: 'json',
    css: 'css', scss: 'css'
  };

  function buildHighlighter({ lineComment, blockComment, keywords, literals, jsonKeys = false, fnCall = false }) {
    const parts = [];
    if (blockComment) parts.push(`(?<com>${escapeRe(blockComment[0])}[\\s\\S]*?${escapeRe(blockComment[1])})`);
    if (lineComment) parts.push(`(?<com>${escapeRe(lineComment)}[^\\n]*)`);
    if (jsonKeys) parts.push('(?<key>"(?:\\\\.|[^"\\\\])*"(?=\\s*:))');
    parts.push('(?<str>"(?:\\\\.|[^"\\\\\\n])*")', "(?<str>'(?:\\\\.|[^'\\\\\\n])*')", '(?<str>`(?:\\\\.|[^`\\\\])*`)');
    parts.push('(?<num>\\b\\d[\\d_]*(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b)');
    if (keywords?.length) parts.push(`(?<kw>\\b(?:${keywords.map(escapeRe).join('|')})\\b)`);
    if (literals?.length) parts.push(`(?<kw>\\b(?:${literals.map(escapeRe).join('|')})\\b)`);
    if (fnCall) parts.push('(?<fn>\\b[A-Za-z_$][\\w$]*(?=\\s*\\())');
    return new RegExp(parts.join('|'), 'g');
  }

  function escapeRe(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>'"]/g, (char) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      "'": '&#39;',
      '"': '&quot;'
    })[char]);
  }

  // Returns HTML with tok-* spans; every emitted fragment is escaped, so
  // token content can never inject markup.
  function highlightCode(code, lang) {
    const alias = HIGHLIGHT_LANG_ALIASES[String(lang || '').toLowerCase()];
    const matcher = alias ? HIGHLIGHT_LANGS[alias] : null;
    const text = String(code || '');
    if (!matcher) return escapeHtml(text);

    let result = '';
    let last = 0;
    matcher.lastIndex = 0;
    let match;
    while ((match = matcher.exec(text)) !== null) {
      if (match[0] === '') {
        matcher.lastIndex += 1;
        continue;
      }
      result += escapeHtml(text.slice(last, match.index));
      const groups = match.groups || {};
      const cls = Object.keys(groups).find((name) => groups[name] !== undefined) || 'num';
      result += `<span class="tok-${cls}">${escapeHtml(match[0])}</span>`;
      last = match.index + match[0].length;
    }
    result += escapeHtml(text.slice(last));
    return result;
  }

  const api = { highlightCode, buildHighlighter, escapeHtml };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.YoloHighlight = api;
})(typeof window !== 'undefined' ? window : globalThis);
