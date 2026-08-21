#!/usr/bin/env node
/*
 * Regression harness for YOLO Auto's structured line diff (src/main/diff.js).
 *
 * Validates hunks, line numbers, stats, context splitting, truncation caps,
 * and binary detection so the renderer's diff cards stay well-formed.
 */

const assert = require('node:assert/strict');
const { computeFileChange, diffOps, diffStats, looksBinary, splitLines } = require('../src/main/diff.js');

async function main() {
  testCreation();
  testModification();
  testDeletion();
  testContextSplitting();
  testStatsAndLineNumbers();
  testTruncation();
  testBinary();
  testIdenticalContent();
  testEmptyFiles();
  testLargeFileFallback();
  console.log('diff regression passed');
}

function testCreation() {
  const change = computeFileChange(null, 'const a = 1;\nconst b = 2;\n');
  assert.equal(change.created, true);
  assert.equal(change.binary, false);
  assert.equal(change.added, 2);
  assert.equal(change.removed, 0);
  assert.equal(change.hunks.length, 1);
  const lines = change.hunks[0].lines;
  assert.equal(lines.length, 2);
  assert.ok(lines.every((line) => line.type === 'add'));
  assert.equal(lines[0].newNumber, 1);
  assert.equal(lines[0].oldNumber, null);
  assert.match(change.hunks[0].header, /@@ -0,0 \+1,2 @@/);
}

function testModification() {
  const before = 'alpha\nbeta\ngamma\ndelta\n';
  const after = 'alpha\nBETA!\ngamma\ndelta\n';
  const change = computeFileChange(before, after);
  assert.equal(change.created, false);
  assert.equal(change.added, 1);
  assert.equal(change.removed, 1);
  const lines = change.hunks[0].lines;
  const del = lines.find((line) => line.type === 'del');
  const add = lines.find((line) => line.type === 'add');
  assert.equal(del.text, 'beta');
  assert.equal(add.text, 'BETA!');
  assert.equal(del.oldNumber, 2);
  assert.equal(add.newNumber, 2);
  // Context around the change.
  assert.equal(lines[0].type, 'ctx');
  assert.equal(lines[0].text, 'alpha');
}

function testDeletion() {
  const before = 'one\ntwo\nthree\n';
  const after = 'one\nthree\n';
  const change = computeFileChange(before, after);
  assert.equal(change.removed, 1);
  assert.equal(change.added, 0);
  const del = change.hunks.flatMap((hunk) => hunk.lines).find((line) => line.type === 'del');
  assert.equal(del.text, 'two');
}

function testContextSplitting() {
  const before = Array.from({ length: 20 }, (_, i) => `line-${i}`).join('\n');
  const after = before.replace('line-1\n', 'CHANGED-1\n').replace('line-16\n', 'CHANGED-16\n');
  const change = computeFileChange(before, after);
  assert.equal(change.hunks.length, 2, 'changes separated by >6 context lines must split into two hunks');
  assert.equal(change.added, 2);
  assert.equal(change.removed, 2);
  for (const hunk of change.hunks) {
    const context = hunk.lines.filter((line) => line.type === 'ctx').length;
    assert.ok(context <= 6, `hunk keeps at most 2*context lines, saw ${context}`);
  }
}

function testStatsAndLineNumbers() {
  const ops = diffOps('a\nb\nc\n', 'a\nx\nc\n');
  const stats = diffStats([{ lines: ops.filter((op) => op.type !== 'ctx') }]);
  assert.equal(stats.added, 1);
  assert.equal(stats.removed, 1);
  assert.deepEqual(splitLines('x\ny\n'), ['x', 'y']);
  assert.deepEqual(splitLines(''), []);
}

function testTruncation() {
  const before = '';
  const after = Array.from({ length: 100 }, (_, i) => `line-${i}`).join('\n');
  const change = computeFileChange(before, after, { cap: { maxLines: 10, maxLineChars: 500 } });
  assert.equal(change.truncated, true);
  assert.equal(change.added, 100);
  const rendered = change.hunks.reduce((sum, hunk) => sum + hunk.lines.length, 0);
  assert.equal(rendered, 10);
  // No cap: everything renders.
  const full = computeFileChange(before, after);
  assert.equal(full.truncated, false);
  assert.equal(full.hunks[0].lines.length, 100);
}

function testBinary() {
  const binary = Buffer.from([0x61, 0x00, 0x62]).toString('latin1');
  const change = computeFileChange(binary, 'text');
  assert.equal(change.binary, true);
  assert.deepEqual(change.hunks, []);
  assert.equal(looksBinary('plain text'), false);
  assert.equal(looksBinary(null), false);
}

function testIdenticalContent() {
  const change = computeFileChange('same\n', 'same\n');
  assert.equal(change.added, 0);
  assert.equal(change.removed, 0);
  assert.equal(change.hunks.length, 0);
}

function testEmptyFiles() {
  const emptied = computeFileChange('content\n', '');
  assert.equal(emptied.removed, 1);
  assert.equal(emptied.hunks.length, 1);
}

function testLargeFileFallback() {
  const big = Array.from({ length: 5000 }, (_, i) => `row-${i}`).join('\n');
  const edited = `${big}\nextra-tail`;
  const change = computeFileChange(big, edited);
  assert.equal(change.added + change.removed > 0, true);
  assert.equal(change.hunks.length >= 1, true);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
