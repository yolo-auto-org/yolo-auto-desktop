#!/usr/bin/env node
/*
 * Regression harness for the git panel plumbing (src/main/git-ops.js).
 *
 * Builds throwaway repositories in a temp dir and exercises status parsing
 * (staged/unstaged/untracked/branch/ahead/behind, NUL-separated porcelain
 * with rename records), diff stats (with and without HEAD), log formatting,
 * and the agent-proposed commit path. Skips cleanly when git is missing.
 */

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const gitOps = require('../src/main/git-ops.js');

const tempDirs = [];

function makeTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function write(dir, name, content) {
  fs.writeFileSync(path.join(dir, name), content);
}

// Run git and insist on success — harness scaffolding failures should abort.
async function git(cwd, ...args) {
  const result = await runGitRaw(cwd, args);
  assert.equal(
    result.code,
    0,
    `scaffolding git ${args.join(' ')} failed (${result.code}): ${result.stderr.trim()}`
  );
  return result;
}

async function runGitRaw(cwd, args) {
  return gitOps.runGit(cwd, args);
}

async function initRepo(dir) {
  await git(dir, 'init', '-q');
  await git(dir, 'config', '--local', 'user.name', 'Regression Bot');
  await git(dir, 'config', '--local', 'user.email', 'regression@example.com');
}

async function shortHead(dir) {
  return (await git(dir, 'rev-parse', '--short', 'HEAD')).stdout.trim();
}

function assertClean(status) {
  assert.deepEqual(status.staged, [], 'staged must be empty');
  assert.deepEqual(status.unstaged, [], 'unstaged must be empty');
  assert.deepEqual(status.untracked, [], 'untracked must be empty');
}

async function testExports() {
  for (const name of [
    'runGit',
    'isRepo',
    'gitStatus',
    'gitDiffStat',
    'gitLog',
    'commitFiles',
    'getCurrentBranch'
  ]) {
    assert.equal(typeof gitOps[name], 'function', `missing export: ${name}`);
  }
}

async function testNonRepo(plainDir) {
  assert.equal(await gitOps.isRepo(plainDir), false, 'plain dir must not be a repo');
  assert.equal(await gitOps.gitStatus(plainDir), null, 'gitStatus on non-repo must be null');
  assert.deepEqual(await gitOps.gitLog(plainDir), [], 'gitLog on non-repo must be []');
  assert.equal(await gitOps.getCurrentBranch(plainDir), null);
  assert.deepEqual(await gitOps.gitDiffStat(plainDir), { files: 0, insertions: 0, deletions: 0 });
  const rejected = await gitOps.commitFiles(plainDir, { message: 'not a repo here', files: 'all' });
  assert.equal(rejected.ok, false, 'commitFiles outside a repo must fail');
  assert.ok(typeof rejected.error === 'string' && rejected.error.length > 0);
}

async function testRepoBasics(repoA) {
  await initRepo(repoA);
  assert.equal(await gitOps.isRepo(repoA), true, 'fresh init must be a repo');
  const branch = await gitOps.getCurrentBranch(repoA);
  assert.ok(typeof branch === 'string' && branch.length > 0, 'branch readable before first commit');

  // Untracked files land only in the untracked bucket.
  write(repoA, 'a.txt', 'alpha\n');
  write(repoA, 'b.txt', 'beta\n');
  let status = await gitOps.gitStatus(repoA);
  assert.ok(status.untracked.includes('a.txt'));
  assert.ok(status.untracked.includes('b.txt'));
  assert.deepEqual(status.staged, []);
  assert.deepEqual(status.unstaged, []);
  assert.equal(status.branch, branch);
  assert.equal(status.ahead, 0);
  assert.equal(status.behind, 0);
  return branch;
}

async function testCommitExplicitList(repoA) {
  // Padding verifies the message is trimmed before validation/commit.
  const result = await gitOps.commitFiles(repoA, {
    message: '  feat: add starter files  ',
    files: ['a.txt', 'b.txt']
  });
  assert.equal(result.ok, true, `explicit-list commit failed: ${result.error}`);
  assert.equal(result.hash, await shortHead(repoA), 'returned hash must match rev-parse HEAD');

  const status = await gitOps.gitStatus(repoA);
  assertClean(status);

  const log = await gitOps.gitLog(repoA);
  assert.equal(log.length, 1);
  assert.equal(log[0].subject, 'feat: add starter files');
}

async function testUnstagedAndDiffStat(repoA) {
  write(repoA, 'a.txt', 'alpha\nalpha2\nalpha3\n'); // +2 lines vs HEAD
  const status = await gitOps.gitStatus(repoA);
  assert.deepEqual(status.unstaged, [{ path: 'a.txt', status: 'modified' }]);
  assert.deepEqual(status.staged, []);

  assert.deepEqual(await gitOps.gitDiffStat(repoA), { files: 1, insertions: 2, deletions: 0 });

  // Staging the change keeps it counted against HEAD.
  await git(repoA, 'add', 'a.txt');
  assert.deepEqual(await gitOps.gitDiffStat(repoA), { files: 1, insertions: 2, deletions: 0 });
}

async function testCommitAll(repoA) {
  write(repoA, 'b.txt', 'beta\nbeta2\n');
  write(repoA, 'c.txt', 'gamma\n');
  const result = await gitOps.commitFiles(repoA, { message: 'chore: update everything', files: 'all' });
  assert.equal(result.ok, true, `'all' commit failed: ${result.error}`);
  assert.equal(result.hash, await shortHead(repoA));
  assertClean(await gitOps.gitStatus(repoA));
}

async function testLog(repoA) {
  const log = await gitOps.gitLog(repoA);
  assert.equal(log.length, 2);
  const [top] = log;
  assert.equal(top.subject, 'chore: update everything');
  assert.equal(top.author, 'Regression Bot');
  assert.ok(top.hash.length >= 7, 'short hash expected');
  assert.equal(top.hash, await shortHead(repoA));
  assert.match(top.date, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/, 'ISO 8601 date expected');

  assert.equal((await gitOps.gitLog(repoA, { limit: 1 })).length, 1);
  assert.equal((await gitOps.gitLog(repoA, {})).length, 2);
}

async function testRejections(repoA) {
  assert.equal((await gitOps.commitFiles(repoA, { message: 'ab', files: 'all' })).ok, false, 'too-short message rejected');
  assert.equal((await gitOps.commitFiles(repoA, { message: '   ', files: 'all' })).ok, false, 'whitespace-only message rejected');
  assert.equal(
    (await gitOps.commitFiles(repoA, { message: 'x'.repeat(501), files: 'all' })).ok,
    false,
    'too-long message rejected'
  );
  assert.equal((await gitOps.commitFiles(repoA, { message: 'valid message', files: [] })).ok, false, 'empty file list rejected');
  assert.equal((await gitOps.commitFiles(repoA, { message: 'valid message' })).ok, false, 'missing files rejected');

  // Clean tree -> git commit exits non-zero -> { ok: false, error }.
  const nothing = await gitOps.commitFiles(repoA, { message: 'nothing new to commit', files: 'all' });
  assert.equal(nothing.ok, false, 'nothing-to-commit must fail');
  assert.ok(typeof nothing.error === 'string' && nothing.error.length > 0);
}

async function testRenameParsing(repoA) {
  await git(repoA, 'mv', 'a.txt', 'z.txt');
  const status = await gitOps.gitStatus(repoA);
  // -z porcelain emits `R  z.txt\0a.txt`; the old-path record must be consumed.
  assert.deepEqual(status.staged, [{ path: 'z.txt', status: 'renamed' }]);
  assert.deepEqual(status.unstaged, []);
  assert.deepEqual(status.untracked, []);
  await git(repoA, 'reset', '--hard', '-q', 'HEAD');
}

async function testAheadBehind(repoA) {
  const cloneDir = makeTempDir('git-ops-clone-'); // empty dir; clone fills it
  await git(os.tmpdir(), 'clone', '-q', repoA, cloneDir);
  await git(cloneDir, 'config', '--local', 'user.name', 'Regression Bot');
  await git(cloneDir, 'config', '--local', 'user.email', 'regression@example.com');

  write(cloneDir, 'd.txt', 'delta\n');
  const localCommit = await gitOps.commitFiles(cloneDir, {
    message: 'feat: clone-local change',
    files: 'all'
  });
  assert.equal(localCommit.ok, true);

  let status = await gitOps.gitStatus(cloneDir);
  assert.equal(status.ahead, 1, 'clone with one local commit is ahead 1');
  assert.equal(status.behind, 0);
  assert.equal(status.branch, await gitOps.getCurrentBranch(cloneDir));

  // Upstream advances; after fetch the clone is ahead 1 and behind 1.
  write(repoA, 'e.txt', 'epsilon\n');
  const upstreamCommit = await gitOps.commitFiles(repoA, {
    message: 'chore: upstream change',
    files: 'all'
  });
  assert.equal(upstreamCommit.ok, true);
  await git(cloneDir, 'fetch', '-q');
  status = await gitOps.gitStatus(cloneDir);
  assert.equal(status.ahead, 1, 'branch line [ahead 1, behind 1] must parse ahead');
  assert.equal(status.behind, 1, 'branch line [ahead 1, behind 1] must parse behind');
}

async function testNoHeadRepo(repoB) {
  await initRepo(repoB);

  write(repoB, 'x.txt', 'one\n');
  await git(repoB, 'add', 'x.txt');
  write(repoB, 'x.txt', 'one\ntwo\n'); // staged 'A' + unstaged 'M'

  assert.deepEqual(await gitOps.gitLog(repoB), [], 'repo without commits logs []');

  const status = await gitOps.gitStatus(repoB);
  assert.deepEqual(status.staged, [{ path: 'x.txt', status: 'added' }]);
  assert.deepEqual(status.unstaged, [{ path: 'x.txt', status: 'modified' }]);
  assert.deepEqual(status.untracked, []);
  assert.equal(status.branch, await gitOps.getCurrentBranch(repoB));

  // No HEAD: `git diff --numstat HEAD` fails, fallback counts worktree vs index.
  assert.deepEqual(await gitOps.gitDiffStat(repoB), { files: 1, insertions: 1, deletions: 0 });

  const first = await gitOps.commitFiles(repoB, { message: 'chore: initial commit', files: 'all' });
  assert.equal(first.ok, true, `first commit in HEAD-less repo failed: ${first.error}`);
  assert.deepEqual(await gitOps.gitDiffStat(repoB), { files: 0, insertions: 0, deletions: 0 });
  assert.equal((await gitOps.gitLog(repoB)).length, 1);
}

async function main() {
  const probe = await gitOps.runGit(os.tmpdir(), ['--version']);
  if (probe.code === 127 || probe.stderr.includes('git not found')) {
    console.log('git not available — skipping');
    return;
  }
  assert.equal(probe.code, 0);
  assert.match(probe.stdout, /git version/);

  await testExports();

  const plainDir = makeTempDir('git-ops-plain-');
  await testNonRepo(plainDir);

  const repoA = makeTempDir('git-ops-a-');
  await testRepoBasics(repoA);
  await testCommitExplicitList(repoA);
  await testUnstagedAndDiffStat(repoA);
  await testCommitAll(repoA);
  await testLog(repoA);
  await testRejections(repoA);
  await testRenameParsing(repoA);
  await testAheadBehind(repoA);

  const repoB = makeTempDir('git-ops-b-');
  await testNoHeadRepo(repoB);

  console.log('git ops regression passed');
}

(async () => {
  try {
    await main();
  } finally {
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
