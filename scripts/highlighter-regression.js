#!/usr/bin/env node
/*
 * Regression harness for the chat code-block highlighter
 * (src/renderer/highlight.js): token classes per language, HTML escaping,
 * unknown-language fallback, and bounded runtime on degenerate input.
 */

const assert = require('node:assert/strict');
const { highlightCode } = require('../src/renderer/highlight.js');

function main() {
  const js = highlightCode('const x = "hi // there"; // real comment\nreturn foo(42, null);', 'js');
  for (const cls of ['tok-kw', 'tok-str', 'tok-com', 'tok-num', 'tok-fn']) {
    assert.ok(js.includes(cls), `js sample missing ${cls}`);
  }
  assert.ok(js.includes('<span class="tok-kw">const</span>'), 'keyword token wrapped');

  const py = highlightCode('def main():\n    return "yes"  # done', 'python');
  assert.ok(py.includes('tok-kw') && py.includes('tok-str') && py.includes('tok-com'), 'python tokens present');

  const bash = highlightCode('#!/bin/bash\nexport PATH=/usr/bin\n', 'bash');
  assert.ok(bash.includes('tok-com') && bash.includes('tok-kw'), 'bash tokens present');

  const json = highlightCode('{"name": "yolo", "count": 3}', 'json');
  assert.ok(json.includes('tok-key'), 'json keys highlighted');
  assert.ok(!'"name"'.includes('tok'), 'sanity');

  // Aliases resolve to the same highlighter family.
  assert.equal(highlightCode('const a = 1;', 'javascript'), highlightCode('const a = 1;', 'js'));

  // Unknown languages render as escaped plain text.
  assert.equal(highlightCode('<weird & lang>', 'brainfuck'), '&lt;weird &amp; lang&gt;');

  // Every emitted fragment is escaped: no raw markup can survive.
  const hostile = highlightCode('const s = "</span><img src=x onerror=alert(1)>";', 'js');
  assert.ok(!hostile.includes('<img'), 'html in strings is escaped');

  // Degenerate input terminates quickly (no catastrophic backtracking).
  const started = Date.now();
  highlightCode(`${'x'.repeat(50_000)} "unclosed string`, 'js');
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 2000, `degenerate input took ${elapsed}ms`);

  // Empty input.
  assert.equal(highlightCode('', 'js'), '');

  console.log('highlighter regression passed');
}

try {
  main();
} catch (error) {
  console.error(error?.stack || error);
  process.exit(1);
}
