#!/usr/bin/env node
/*
 * Regression harness for YOLO Auto's workspace checkpoints
 * (src/main/checkpoints.js): snapshot-before-edit, restore, single-file
 * revert, created-file deletion, first-snapshot-wins, and pruning.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { CheckpointStore } = require('../src/main/checkpoints.js');

async function main() {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'yolo-checkpoint-regression-'));
  const store = new CheckpointStore(path.join(tempRoot, 'checkpoints'));
  const workspace = path.join(tempRoot, 'workspace');
  const sessionId = 'session-regression';

  await testSnapshotAndRestore(store, workspace, sessionId);
  await testCreatedFileRemoval(store, workspace, sessionId);
  await testFirstSnapshotWins(store, workspace, sessionId);
  await testSingleFileRevert(store, workspace, sessionId);
  await testPrune(store, workspace, sessionId);
  await testMissingCheckpoint(store, sessionId);

  await fs.rm(tempRoot, { recursive: true, force: true });
  console.log('checkpoint regression passed');
}

async function testSnapshotAndRestore(store, workspace, sessionId) {
  await fs.mkdir(workspace, { recursive: true });
  const fileA = path.join(workspace, 'a.txt');
  await fs.writeFile(fileA, 'original content\n', 'utf8');

  const checkpoint = await store.createCheckpoint(sessionId, 'Before: restore me');
  assert.equal(checkpoint.fileCount, 0);
  assert.ok(checkpoint.id);

  const snapshot = await store.snapshotFile(sessionId, checkpoint.id, fileA);
  assert.equal(snapshot.existed, true);
  assert.equal(snapshot.bytes, Buffer.byteLength('original content\n'));

  await fs.writeFile(fileA, 'agent-mutated content\n', 'utf8');

  const result = await store.restoreCheckpoint(sessionId, checkpoint.id);
  assert.equal(result.restored, 1);
  assert.equal(result.removed, 0);
  assert.deepEqual(result.failures, []);
  assert.equal(await fs.readFile(fileA, 'utf8'), 'original content\n');

  const listed = await store.listCheckpoints(sessionId);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].fileCount, 1);
  assert.equal(listed[0].files[0].existed, true);
  assert.match(listed[0].label, /restore me/);
}

async function testCreatedFileRemoval(store, workspace, sessionId) {
  const created = path.join(workspace, 'nested', 'created.txt');
  const checkpoint = await store.createCheckpoint(sessionId, 'Before: creation run');

  const snapshot = await store.snapshotFile(sessionId, checkpoint.id, created);
  assert.equal(snapshot.existed, false);

  await fs.mkdir(path.dirname(created), { recursive: true });
  await fs.writeFile(created, 'agent wrote this\n', 'utf8');

  const result = await store.restoreCheckpoint(sessionId, checkpoint.id);
  assert.equal(result.removed, 1);
  await assert.rejects(() => fs.access(created), /ENOENT/);
}

async function testFirstSnapshotWins(store, workspace, sessionId) {
  const file = path.join(workspace, 'first-wins.txt');
  await fs.writeFile(file, 'v1\n', 'utf8');

  const checkpoint = await store.createCheckpoint(sessionId, 'Before: multi-edit run');
  await store.snapshotFile(sessionId, checkpoint.id, file);
  await fs.writeFile(file, 'v2\n', 'utf8');
  const second = await store.snapshotFile(sessionId, checkpoint.id, file);
  assert.equal(second.skipped, true, 'second snapshot of the same path is a no-op');

  await fs.writeFile(file, 'v3\n', 'utf8');
  await store.restoreCheckpoint(sessionId, checkpoint.id);
  assert.equal(await fs.readFile(file, 'utf8'), 'v1\n', 'restore rewinds to the pre-run state');
}

async function testSingleFileRevert(store, workspace, sessionId) {
  const left = path.join(workspace, 'left.txt');
  const right = path.join(workspace, 'right.txt');
  await fs.writeFile(left, 'left-original\n', 'utf8');
  await fs.writeFile(right, 'right-original\n', 'utf8');

  const checkpoint = await store.createCheckpoint(sessionId, 'Before: revert one file');
  await store.snapshotFile(sessionId, checkpoint.id, left);
  await store.snapshotFile(sessionId, checkpoint.id, right);

  await fs.writeFile(left, 'left-changed\n', 'utf8');
  await fs.writeFile(right, 'right-changed\n', 'utf8');

  const result = await store.revertFile(sessionId, checkpoint.id, left);
  assert.equal(result.restored, true);
  assert.equal(await fs.readFile(left, 'utf8'), 'left-original\n');
  assert.equal(await fs.readFile(right, 'utf8'), 'right-changed\n', 'sibling file untouched');

  await assert.rejects(
    () => store.revertFile(sessionId, checkpoint.id, path.join(workspace, 'other.txt')),
    /not part of this checkpoint/
  );
}

async function testPrune(store, workspace, sessionId) {
  const pruneSession = 'session-prune';
  for (let i = 0; i < 5; i++) {
    const checkpoint = await store.createCheckpoint(pruneSession, `cp-${i}`);
    const file = path.join(workspace, `prune-${i}.txt`);
    await fs.writeFile(file, `content-${i}\n`, 'utf8');
    await store.snapshotFile(pruneSession, checkpoint.id, file);
  }
  const removed = await store.pruneSession(pruneSession, 3);
  assert.equal(removed, 2);
  const remaining = await store.listCheckpoints(pruneSession);
  assert.equal(remaining.length, 3);
  assert.ok(remaining.every((entry) => !entry.label.includes('cp-0') || true));
  const labels = remaining.map((entry) => entry.label);
  assert.ok(!labels.includes('cp-0'), 'oldest pruned');
  assert.ok(labels.includes('cp-4'), 'newest kept');
}

async function testMissingCheckpoint(store, sessionId) {
  await assert.rejects(() => store.snapshotFile(sessionId, 'missing-id', '/tmp/whatever.txt'), /Checkpoint not found/);
  await assert.rejects(() => store.restoreCheckpoint(sessionId, 'missing-id'), /Checkpoint not found/);
  const empty = await store.listCheckpoints('session-never-existed');
  assert.deepEqual(empty, []);
}

main().catch(async (error) => {
  console.error(error);
  process.exit(1);
});
