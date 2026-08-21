#!/usr/bin/env node
/*
 * Regression harness for YOLO Auto's lightweight symbol index
 * (src/main/symbols.js): regex extraction for tricky JS/Python/Markdown,
 * bounded directory indexing with skip rules, and ranked symbol search.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  extractSymbols,
  buildSymbolIndex,
  searchSymbols,
  SKIP_DIRS
} = require('../src/main/symbols.js');

async function main() {
  testSkipDirsExport();
  testExtractJs();
  testExtractPython();
  testExtractMarkdown();
  testPerFileCap();
  await testBuildIndex();
  testSearchRanking();
  testNonAbsoluteCwd();
  console.log('symbols regression passed');
}

function testSkipDirsExport() {
  for (const dir of ['node_modules', '.git', 'vendor', '__pycache__', 'dist', 'Pods']) {
    assert.ok(SKIP_DIRS.has(dir), `SKIP_DIRS must contain ${dir}`);
  }
  assert.ok(!SKIP_DIRS.has('src'), 'SKIP_DIRS must not contain src');
}

function testExtractJs() {
  const jsLines = [
    "import fs from 'node:fs';",
    '',
    'export default async function runTask(ctx) {',
    '  const helper = async (a, b) => a + b;',
    '  return helper(1, 2);',
    '}',
    '',
    'export function makeWidget(size) {',
    '  class Widget {',
    '    constructor(size) {',
    '      this.size = size;',
    '    }',
    '    doubled = () => this.size * 2;',
    '    async resize(next) {',
    '      this.size = next;',
    '    }',
    '    static fromJSON(raw) {',
    '      return new Widget(raw.size);',
    '    }',
    '  }',
    '  return new Widget(size);',
    '}',
    '',
    'const MAX_ITEMS = 40;',
    'const adder = function (a, b) {',
    '  return a + b;',
    '};',
    '',
    'function* gen() {',
    '  yield 1;',
    '}',
    '',
    'let mutable = 5;',
    'module.exports = { runTask, makeWidget };',
    'if (true) { console.log("no symbol here"); }',
    'const broken = (unstoppable syntax error'
  ];
  const source = jsLines.join('\n');
  // 1-based line oracle computed from the fixture itself.
  const lineOf = (text) => jsLines.indexOf(text) + 1;

  const symbols = extractSymbols(source, 'tricky.js');
  assert.ok(Array.isArray(symbols));
  const byName = new Map(symbols.map((sym) => [sym.name, sym]));

  const expect = (name, kind, line) => {
    const sym = byName.get(name);
    assert.ok(sym, `expected symbol ${name}`);
    assert.equal(sym.kind, kind, `${name} kind`);
    assert.equal(sym.line, line, `${name} line`);
  };

  expect('runTask', 'function', lineOf('export default async function runTask(ctx) {'));
  expect('makeWidget', 'function', lineOf('export function makeWidget(size) {'));
  expect('Widget', 'class', lineOf('  class Widget {'));
  expect('constructor', 'method', lineOf('    constructor(size) {'));
  expect('doubled', 'method', lineOf('    doubled = () => this.size * 2;'));
  expect('resize', 'method', lineOf('    async resize(next) {'));
  expect('fromJSON', 'method', lineOf('    static fromJSON(raw) {'));
  expect('helper', 'function', lineOf('  const helper = async (a, b) => a + b;'));
  expect('MAX_ITEMS', 'const', lineOf('const MAX_ITEMS = 40;'));
  expect('adder', 'function', lineOf('const adder = function (a, b) {'));
  expect('gen', 'function', lineOf('function* gen() {'));
  expect('mutable', 'const', lineOf('let mutable = 5;'));
  // The malformed trailing line still indexes without throwing.
  expect('broken', 'const', lineOf('const broken = (unstoppable syntax error'));

  for (const noise of ['console', 'module', 'broken2']) {
    assert.ok(!byName.has(noise), `${noise} must not be indexed`);
  }
  for (const sym of symbols) {
    assert.ok(['function', 'class', 'method', 'const', 'define', 'heading'].includes(sym.kind));
    assert.ok(sym.line >= 1, 'lines must be 1-based');
  }
  assert.equal(symbols.length, 13);

  // Unknown extensions are ignored, and malformed input never throws.
  assert.deepEqual(extractSymbols(source, 'noext'), []);
  assert.deepEqual(extractSymbols(source, null), []);
  assert.doesNotThrow(() => extractSymbols('function {{{ broken', 'bad.js'));
}

function testExtractPython() {
  const pyLines = [
    'import os',
    '',
    "@app.route('/api')",
    'def handler(req):',
    '    return 1',
    '',
    'class Service(Base):',
    '    def run(self):',
    '        pass',
    '',
    'async def main():',
    '    pass',
    '',
    '# def commented_out('
  ];
  const symbols = extractSymbols(pyLines.join('\n'), 'service.py');
  const byName = new Map(symbols.map((sym) => [sym.name, sym]));

  const expect = (name, kind, line) => {
    const sym = byName.get(name);
    assert.ok(sym, `expected symbol ${name}`);
    assert.equal(sym.kind, kind, `${name} kind`);
    assert.equal(sym.line, line, `${name} line`);
  };

  // Decorator above def tolerated; leading whitespace skipped.
  expect('handler', 'define', 4);
  expect('Service', 'class', 7);
  expect('run', 'define', 8);
  expect('main', 'define', 11);
  assert.ok(!byName.has('commented_out'), 'commented defs must be skipped');
  assert.equal(symbols.length, 4);
}

function testExtractMarkdown() {
  const mdLines = [
    '# Project Title',
    '',
    '## Setup Notes',
    'Some text with # inline hash',
    '###NoSpace',
    '#### Quoting `code`',
    '',
    '```js',
    '# not a heading inside fence',
    '```',
    '',
    '## Closing # Notes ##'
  ];
  const symbols = extractSymbols(mdLines.join('\n'), 'README.md');
  const names = symbols.map((sym) => sym.name);

  assert.deepEqual(names, ['Project Title', 'Setup Notes', 'Quoting `code`', 'Closing # Notes']);
  for (const sym of symbols) {
    assert.equal(sym.kind, 'heading');
    assert.equal(typeof sym.line, 'number');
  }
  assert.equal(symbols[0].line, 1, 'first heading is on line 1');
  assert.equal(symbols[3].line, 12, 'trailing hashes stripped, line preserved');
}

function testPerFileCap() {
  const source = Array.from({ length: 500 }, (_, i) => `function f${i}() {}`).join('\n');
  const symbols = extractSymbols(source, 'big.js');
  assert.equal(symbols.length, 400, 'per-file symbol cap is 400');
  assert.equal(symbols[399].name, 'f399');
}

async function testBuildIndex() {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'yolo-symbols-regression-'));
  try {
    const write = async (relative, content) => {
      const target = path.join(tempRoot, relative);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, content, 'utf8');
    };

    await write('app.js', 'function alpha() {}\n');
    await write('lib/util.py', 'def beta():\n    pass\n');
    await write('docs/readme.md', '# Guide\n');
    await write('a/b/c/d/deep.js', 'function deepFn() {}\n');
    // Everything below must be skipped by dir rules, suffix rules, or extension.
    await write('node_modules/dep.js', 'function hiddenDep() {}\n');
    await write('.git/hook.js', 'function hiddenGit() {}\n');
    await write('vendor/lib.js', 'function hiddenVendor() {}\n');
    await write('bundle.min.js', 'function hiddenMinified(){}\n');
    await write('styles.css', 'body { color: red; }\n');
    await write('data.json', '{"a":1}\n');
    await write('__pycache__/junk.pyc', 'garbage');

    const index = buildSymbolIndex(tempRoot);
    assert.equal(index.files, 4, 'exactly the four eligible files are scanned');
    const byName = new Map(index.symbols.map((sym) => [sym.name, sym]));

    assert.equal(byName.get('alpha').path, 'app.js');
    assert.equal(byName.get('beta').path, 'lib/util.py');
    assert.equal(byName.get('deepFn').path, 'a/b/c/d/deep.js', 'deep tree is walked');
    assert.equal(byName.get('Guide').kind, 'heading');
    assert.equal(byName.get('Guide').path, 'docs/readme.md');

    for (const hidden of ['hiddenDep', 'hiddenGit', 'hiddenVendor', 'hiddenMinified']) {
      assert.ok(!byName.has(hidden), `${hidden} must be skipped`);
    }
    for (const sym of index.symbols) {
      assert.ok(!path.isAbsolute(sym.path), 'paths must be relative to cwd');
      assert.ok(!sym.path.includes('\\'), 'paths must use forward slashes');
      assert.ok(sym.line >= 1);
    }

    const cappedFiles = buildSymbolIndex(tempRoot, { maxFiles: 1 });
    assert.equal(cappedFiles.files, 1, 'maxFiles bound stops the walk early');
    assert.ok(cappedFiles.symbols.length >= 1);
    assert.ok(cappedFiles.symbols.every((sym) => sym.path === 'a/b/c/d/deep.js'));

    const cappedSymbols = buildSymbolIndex(tempRoot, { maxSymbols: 1 });
    assert.equal(cappedSymbols.symbols.length, 1, 'maxSymbols bound is respected exactly');
    assert.equal(cappedSymbols.files, 1);
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
}

function testSearchRanking() {
  const index = {
    files: 8,
    symbols: [
      { name: 'getUser', kind: 'function', line: 1, path: 'a.js' },
      { name: 'getUserById', kind: 'method', line: 2, path: 'a.js' },
      { name: 'user_prefs', kind: 'const', line: 3, path: 'b.py' },
      { name: 'myUserUtils', kind: 'const', line: 4, path: 'c.js' },
      { name: 'grab_user', kind: 'function', line: 5, path: 'd.ts' },
      { name: 'budget_tracker', kind: 'const', line: 6, path: 'e.js' },
      { name: 'logger', kind: 'const', line: 7, path: 'f.js' },
      { name: 'enduser_report', kind: 'function', line: 8, path: 'g.js' }
    ]
  };

  // Exact beats prefix.
  const exact = searchSymbols(index, 'getUser');
  assert.equal(exact[0].name, 'getUser');
  assert.equal(exact[0].score, 100);
  assert.equal(exact[1].name, 'getUserById');
  assert.equal(exact[1].score, 75);

  // Prefix beats plain substring, ties broken by name.
  const prefix = searchSymbols(index, 'get');
  assert.deepEqual(
    prefix.map((r) => r.name),
    ['getUser', 'getUserById', 'budget_tracker']
  );
  assert.equal(prefix[2].score, 35);

  // Word-boundary (underscore + camelCase humps) beats plain substring.
  // 'user_prefs' is a true prefix; 'getUser' only matches at a hump boundary.
  const boundary = searchSymbols(index, 'user');
  assert.deepEqual(
    boundary.map((r) => r.name),
    ['user_prefs', 'getUser', 'getUserById', 'grab_user', 'myUserUtils', 'enduser_report']
  );
  assert.equal(boundary[0].score, 75);
  assert.equal(boundary[1].score, 55);
  assert.equal(boundary[4].score, 55);
  assert.equal(boundary[5].score, 35);

  // Substring beats fuzzy subsequence.
  const substring = searchSymbols(index, 'ger');
  assert.deepEqual(
    substring.map((r) => r.name),
    ['logger', 'budget_tracker', 'getUser', 'getUserById', 'grab_user']
  );
  assert.equal(substring[0].score, 35);
  assert.equal(substring[1].score, 10);

  // Case-insensitive matching.
  const upper = searchSymbols(index, 'GETUSER');
  assert.equal(upper[0].name, 'getUser');
  assert.equal(upper[0].score, 100);

  // Result shape and limit.
  const limited = searchSymbols(index, 'user', { limit: 2 });
  assert.equal(limited.length, 2);
  assert.deepEqual(
    limited.map((r) => r.name),
    ['user_prefs', 'getUser']
  );
  assert.deepEqual(
    Object.keys(searchSymbols(index, 'getUser', { limit: 1 })[0]).sort(),
    ['kind', 'line', 'name', 'path', 'score']
  );

  // Empty query returns the first `limit` symbols in index order.
  const empty = searchSymbols(index, '', { limit: 3 });
  assert.deepEqual(
    empty.map((r) => r.name),
    ['getUser', 'getUserById', 'user_prefs']
  );
  assert.ok(empty.every((r) => r.score === 0));

  // No match and defensive inputs.
  assert.deepEqual(searchSymbols(index, 'zzzzz'), []);
  assert.deepEqual(searchSymbols({}, 'user'), []);
  assert.deepEqual(searchSymbols(null, 'user'), []);
  assert.deepEqual(searchSymbols(index, 'user', { limit: 0 }), []);
}

function testNonAbsoluteCwd() {
  assert.deepEqual(buildSymbolIndex('relative/path'), { files: 0, symbols: [] });
  assert.deepEqual(buildSymbolIndex(''), { files: 0, symbols: [] });
  assert.deepEqual(buildSymbolIndex(null), { files: 0, symbols: [] });
  assert.deepEqual(buildSymbolIndex(path.join(os.tmpdir(), 'yolo-symbols-no-such-dir')), {
    files: 0,
    symbols: []
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
