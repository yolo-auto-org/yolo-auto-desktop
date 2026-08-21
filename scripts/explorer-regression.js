#!/usr/bin/env node
/*
 * Regression harness for the explorer backend (src/main/explorer.js):
 * directory listing order/filters, path-escape protection, and file reads
 * with size/binary guards.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { listDir, readWorkspaceFile } = require('../src/main/explorer.js');

function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yolo-explorer-'));

  fs.mkdirSync(path.join(root, 'src', 'deep'), { recursive: true });
  fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true });
  fs.writeFileSync(path.join(root, 'README.md'), '# hi\n');
  fs.writeFileSync(path.join(root, 'src', 'app.js'), 'const a = 1;\nconst b = 2;\n');
  fs.writeFileSync(path.join(root, 'src', 'zz.css'), 'body {}\n');
  fs.writeFileSync(path.join(root, 'src', 'deep', 'nested.txt'), 'deep\n');
  fs.writeFileSync(path.join(root, 'node_modules', 'hidden.js'), 'x\n');
  fs.writeFileSync(path.join(root, 'blob.png'), Buffer.from([0x89, 0x50, 0x00, 0x0d]));

  // Root listing: dirs first, case-insensitive alphabetical, ignored dirs hidden.
  const rootListing = listDir(root, '');
  assert.equal(rootListing.ok, true);
  assert.deepEqual(
    rootListing.entries.map((entry) => `${entry.kind}:${entry.name}`),
    ['dir:src', 'file:blob.png', 'file:README.md']
  );
  assert.equal(rootListing.entries[0].path, 'src');

  // Nested listing and paths.
  const srcListing = listDir(root, 'src');
  assert.deepEqual(
    srcListing.entries.map((entry) => `${entry.kind}:${entry.path}`),
    ['dir:src/deep', 'file:src/app.js', 'file:src/zz.css']
  );
  assert.equal(listDir(root, 'src/deep').entries[0].path, 'src/deep/nested.txt');

  // Backslash normalization + dot safety.
  assert.equal(listDir(root, 'src\\deep').ok, true);
  assert.equal(listDir(root, '.').entries.length, 3);

  // Path escapes are rejected.
  assert.equal(listDir(root, '../').ok, false);
  assert.equal(listDir(root, '..').ok, false);
  assert.match(listDir(root, `..${path.sep}etc`).error, /escapes/);
  assert.equal(readWorkspaceFile(root, '../../etc/passwd').ok, false);

  // Reads: text ok with line count, binary rejected, missing reported.
  const file = readWorkspaceFile(root, 'src/app.js');
  assert.equal(file.ok, true);
  assert.equal(file.lines, 2);
  assert.ok(file.text.includes('const a = 1;'));
  assert.equal(readWorkspaceFile(root, 'blob.png').ok, false, 'binary rejected');
  assert.equal(readWorkspaceFile(root, 'nope.txt').ok, false);
  assert.equal(readWorkspaceFile(root, 'src').ok, false, 'directory rejected');

  // Oversize guard.
  const big = path.join(root, 'big.txt');
  fs.writeFileSync(big, 'x'.repeat(300 * 1024));
  assert.match(readWorkspaceFile(root, 'big.txt').error, /256KB/);

  fs.rmSync(root, { recursive: true, force: true });
  console.log('explorer regression passed');
}

try {
  main();
} catch (error) {
  console.error(error?.stack || error);
  process.exit(1);
}
