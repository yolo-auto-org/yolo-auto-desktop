#!/usr/bin/env node
/*
 * Regression harness for YOLO Auto's change sets (src/main/changesets.js):
 * the per-run edit ledger, latest-wins re-records, first-sighting `created`,
 * deep-copied summaries, post-state hashing, and conflict detection for
 * checkpoint restores (modified-after-run / deleted-after-run).
 */

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { ChangeSetTracker, sha256File } = require('../src/main/changesets.js');

async function main() {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'yolo-changeset-regression-'));
  try {
    await testLedgerFlow(tempRoot);
    await testConflictDetection(tempRoot);
    await testEdgeCases(tempRoot);
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
  console.log('changeset regression passed');
}

async function testLedgerFlow(tempRoot) {
  const workspace = path.join(tempRoot, 'ledger');
  await fs.mkdir(workspace, { recursive: true });
  const createdFile = path.join(workspace, 'created.txt');
  const modifiedFile = path.join(workspace, 'modified.txt');
  await fs.writeFile(createdFile, 'brand new file\n', 'utf8');
  await fs.writeFile(modifiedFile, 'changed contents\n', 'utf8');

  const tracker = new ChangeSetTracker();
  tracker.beginRun('run-1', 'Ledger run');

  tracker.record('run-1', {
    absolutePath: createdFile,
    path: 'created.txt',
    created: true,
    added: 10,
    removed: 0
  });
  tracker.record('run-1', {
    absolutePath: modifiedFile,
    path: 'modified.txt',
    created: false,
    added: 5,
    removed: 3
  });

  let summary = tracker.summarize('run-1');
  assert.equal(summary.label, 'Ledger run');
  assert.equal(summary.files.length, 2);

  // Re-recording the same path updates in place: no duplicate entry,
  // added/removed take the latest values, `created` keeps first sighting.
  tracker.record('run-1', {
    absolutePath: createdFile,
    path: 'created.txt',
    created: false,
    added: 12,
    removed: 2,
    reviewDecision: 'approved'
  });

  summary = tracker.summarize('run-1');
  assert.equal(summary.files.length, 2, 're-record must not duplicate the entry');
  const createdEntry = summary.files.find((f) => f.absolutePath === createdFile);
  const modifiedEntry = summary.files.find((f) => f.absolutePath === modifiedFile);
  assert.equal(createdEntry.created, true, 'created keeps its first-sighting value');
  assert.equal(createdEntry.added, 12);
  assert.equal(createdEntry.removed, 2);
  assert.equal(createdEntry.reviewDecision, 'approved');
  assert.equal(modifiedEntry.created, false);
  assert.equal(modifiedEntry.added, 5);
  assert.equal(modifiedEntry.removed, 3);
  assert.deepEqual(summary.totals, { files: 2, added: 17, removed: 5 });

  // Summaries are deep copies: mutating one must not affect the tracker.
  summary.files[0].added = 999;
  summary.files[0].created = false;
  summary.totals.added = 999;
  summary.label = 'mutated';
  const fresh = tracker.summarize('run-1');
  assert.equal(fresh.label, 'Ledger run');
  assert.equal(fresh.files.length, 2);
  assert.equal(fresh.files[0].added, 12);
  assert.equal(fresh.files[0].created, true);
  assert.deepEqual(fresh.totals, { files: 2, added: 17, removed: 5 });

  await tracker.recordPostState('run-1', createdFile);
  await tracker.recordPostState('run-1', modifiedFile);
  assert.deepEqual(await tracker.findConflicts('run-1'), [], 'nothing changed after the run');
}

async function testConflictDetection(tempRoot) {
  const workspace = path.join(tempRoot, 'conflicts');
  await fs.mkdir(workspace, { recursive: true });
  const fileA = path.join(workspace, 'a.txt');
  const fileB = path.join(workspace, 'b.txt');
  await fs.writeFile(fileA, 'post-run state A\n', 'utf8');
  await fs.writeFile(fileB, 'post-run state B\n', 'utf8');

  const tracker = new ChangeSetTracker();
  tracker.beginRun('run-2', 'Conflict run');
  tracker.record('run-2', { absolutePath: fileA, path: 'a.txt', created: false, added: 2, removed: 1 });
  tracker.record('run-2', { absolutePath: fileB, path: 'b.txt', created: true, added: 8, removed: 0 });
  await tracker.recordPostState('run-2', fileA);
  await tracker.recordPostState('run-2', fileB);
  assert.deepEqual(await tracker.findConflicts('run-2'), []);

  // Outside-the-app modification: exactly that file conflicts.
  await fs.writeFile(fileA, 'user edited this afterwards\n', 'utf8');
  let conflicts = await tracker.findConflicts('run-2');
  assert.equal(conflicts.length, 1, 'only the modified file conflicts');
  assert.deepEqual(conflicts[0], {
    absolutePath: fileA,
    path: 'a.txt',
    reason: 'modified-after-run'
  });

  // Rewind the outside change: no conflicts again.
  await fs.writeFile(fileA, 'post-run state A\n', 'utf8');
  assert.deepEqual(await tracker.findConflicts('run-2'), []);

  // Outside-the-app deletion.
  await fs.rm(fileB);
  conflicts = await tracker.findConflicts('run-2');
  assert.equal(conflicts.length, 1, 'only the deleted file conflicts');
  assert.deepEqual(conflicts[0], {
    absolutePath: fileB,
    path: 'b.txt',
    reason: 'deleted-after-run'
  });
}

async function testEdgeCases(tempRoot) {
  const workspace = path.join(tempRoot, 'edges');
  await fs.mkdir(workspace, { recursive: true });

  // sha256File: null for missing paths, correct hex digest for real ones.
  assert.equal(await sha256File(path.join(workspace, 'does-not-exist.txt')), null);
  const realFile = path.join(workspace, 'real.txt');
  await fs.writeFile(realFile, 'hash me\n', 'utf8');
  const digest = await sha256File(realFile);
  assert.match(digest, /^[0-9a-f]{64}$/);
  assert.equal(digest, createHash('sha256').update('hash me\n').digest('hex'));

  const tracker = new ChangeSetTracker();

  // Unknown runs.
  assert.equal(tracker.summarize('never-begun'), null);
  assert.deepEqual(await tracker.findConflicts('never-begun'), []);

  // A null post-state (file already missing at record time) is skipped.
  const ghost = path.join(workspace, 'ghost.txt');
  tracker.beginRun('run-3', 'Ghost run');
  tracker.record('run-3', { absolutePath: ghost, path: 'ghost.txt', created: true, added: 1, removed: 0 });
  await tracker.recordPostState('run-3', ghost);
  assert.deepEqual(await tracker.findConflicts('run-3'), [], 'null stored hash is skipped');

  // beginRun overwrites any previous run with the same id.
  tracker.beginRun('run-3', 'Restarted');
  const restarted = tracker.summarize('run-3');
  assert.equal(restarted.label, 'Restarted');
  assert.equal(restarted.files.length, 0);

  // forget clears the run.
  tracker.record('run-3', { absolutePath: realFile, path: 'real.txt', created: false, added: 1, removed: 1 });
  await tracker.recordPostState('run-3', realFile);
  tracker.forget('run-3');
  assert.equal(tracker.summarize('run-3'), null);
  assert.deepEqual(await tracker.findConflicts('run-3'), []);
  tracker.forget('run-3'); // forgetting twice is a no-op
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
