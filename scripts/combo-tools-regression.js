#!/usr/bin/env node
/*
 * Regression harness for the zero-token combo tools (src/main/combo-tools.js):
 * grep-chunk-pull region merging, glob filters, symbol sections, and
 * find-and-read heads.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { searchCode, readSection, findAndRead } = require('../src/main/combo-tools.js');

function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yolo-combo-'));

  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  const lines = [];
  for (let i = 1; i <= 30; i++) lines.push(`line ${i}${i === 10 || i === 12 ? ' NEEDLE' : ''}`);
  fs.writeFileSync(path.join(root, 'src', 'a.js'), lines.join('\n'));
  fs.writeFileSync(path.join(root, 'src', 'b.js'), 'const other = 1; // no match here\n');
  fs.writeFileSync(path.join(root, 'notes.md'), 'NEEDLE in markdown\n');
  fs.mkdirSync(path.join(root, 'node_modules', 'junk'), { recursive: true });
  fs.writeFileSync(path.join(root, 'node_modules', 'junk', 'x.js'), 'NEEDLE\n');
  fs.writeFileSync(path.join(root, 'skip-me.png'), Buffer.from([0x89, 0x50, 0x00]));

  // searchCode: hits with merged context regions (hits on 10 and 12 merge
  // into ONE region with ±4 context), skip-dirs and binaries excluded.
  const search = searchCode(root, { pattern: 'NEEDLE', contextLines: 4 });
  assert.equal(search.ok, true);
  assert.equal(search.matches, 3, 'two in a.js + one in notes.md');
  const aFile = search.snippets.find((snippet) => snippet.path === 'src/a.js');
  assert.ok(aFile, 'src/a.js present');
  assert.equal(aFile.regions.length, 1, 'nearby hits merge into one region');
  assert.equal(aFile.regions[0].startLine, 6);
  assert.equal(aFile.regions[0].endLine, 16);
  assert.deepEqual(aFile.regions[0].hitLines.sort((a, b) => a - b), [10, 12]);
  assert.ok(!search.snippets.some((snippet) => snippet.path.includes('node_modules')), 'skip dirs honored');
  assert.ok(!search.snippets.some((snippet) => snippet.path.includes('.png')), 'binary files skipped');

  // Glob filter narrows to markdown only.
  const mdOnly = searchCode(root, { pattern: 'NEEDLE', glob: '*.md' });
  assert.equal(mdOnly.files, 1);
  assert.equal(mdOnly.snippets[0].path, 'notes.md');

  // Case-insensitive by default, sensitive when asked.
  fs.writeFileSync(path.join(root, 'src', 'case.js'), 'Has needle\nHAS NEEDLE\n');
  assert.equal(searchCode(root, { pattern: 'Has needle', glob: 'case.js' }).matches, 2);
  assert.equal(searchCode(root, { pattern: 'Has needle', glob: 'case.js', caseSensitive: true }).matches, 1);

  // readSection by symbol: jumps to the function with context, stops before
  // the next symbol.
  fs.writeFileSync(path.join(root, 'symbols.js'), [
    'const header = 1;',
    '',
    'function first() {',
    '  return 1;',
    '}',
    '',
    'function second() {',
    '  return 2;',
    '}',
    ''
  ].join('\n'));
  const section = readSection(root, { path: 'symbols.js', symbol: 'second', contextLines: 1 });
  assert.equal(section.ok, true);
  assert.equal(section.startLine, 6);
  assert.ok(section.text.includes('function second()'));
  assert.ok(!section.text.includes('function first()'), 'stops before the previous symbol region');

  const missing = readSection(root, { path: 'symbols.js', symbol: 'nope' });
  assert.equal(missing.ok, false);
  assert.ok(Array.isArray(missing.symbols), 'unknown symbol returns the symbol list as a hint');

  const range = readSection(root, { path: 'symbols.js', startLine: 3, endLine: 4 });
  assert.equal(range.ok, true);
  assert.equal(range.text, 'function first() {\n  return 1;');

  assert.equal(readSection(root, { path: '../escape' }).ok, false, 'path escape rejected');

  // findAndRead: name matches, heads read, junk skipped.
  const found = findAndRead(root, { pattern: 'a.js', readTop: 2, maxCharsPerFile: 500 });
  assert.equal(found.ok, true);
  assert.ok(found.files.some((file) => file.path === 'src/a.js'));
  assert.ok(found.files.every((file) => typeof file.text === 'string'));
  assert.ok(!found.files.some((file) => file.path.includes('junk')));

  assert.equal(findAndRead(root, { pattern: 'zzz-nothing' }).files.length, 0);
  assert.equal(findAndRead(root, {}).ok, false);

  fs.rmSync(root, { recursive: true, force: true });
  console.log('combo tools regression passed');
}

try {
  main();
} catch (error) {
  console.error(error?.stack || error);
  process.exit(1);
}
