#!/usr/bin/env node
/*
 * Regression harness for YOLO Auto's persistent shell session
 * (src/main/shell-session.js): marker-based runCommand completion,
 * failure exit codes, cwd persistence across commands, fake/partial
 * marker safety, large-output chunking, raw writes, timeout recovery,
 * and dispose semantics.
 */

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { ShellSession } = require('../src/main/shell-session.js');

const STEP_TIMEOUT_MS = 15_000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout(promise, ms, label) {
  let timer = null;
  const guard = new Promise((resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`timed out after ${ms}ms waiting for ${label}`)),
      ms
    );
  });
  timer.unref();
  return Promise.race([promise, guard]).finally(() => clearTimeout(timer));
}

async function waitFor(predicate, ms, label) {
  const deadline = Date.now() + ms;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error(`timed out after ${ms}ms waiting for ${label}`);
    }
    await sleep(25);
  }
}

async function main() {
  // macOS temp dirs live behind a /var -> /private/var symlink; resolve it so
  // `pwd` comparisons are exact.
  const tempRoot = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'yolo-shell-session-regression-'))
  );
  let session = null;
  try {
    let streamOutput = '';
    let exitCalls = 0;
    let exitCodeSeen = null;
    session = new ShellSession({
      cwd: tempRoot,
      onOutput: (chunk) => {
        streamOutput += chunk;
      },
      onExit: (code) => {
        exitCalls += 1;
        exitCodeSeen = code;
      },
    });

    await testEchoHello(session, () => streamOutput);
    await testFailureExitCode(session);
    await testCwdPersistence(session, tempRoot);
    await testFakeAndPartialMarkers(session);
    await testLargeOutput(session);
    await testRawWrite(session, () => streamOutput);
    await testTimeoutRecovery(session);
    await testDispose(session, () => exitCalls, () => exitCodeSeen);
  } finally {
    if (session) {
      session.dispose();
      try {
        await waitFor(() => !session.alive, 3000, 'session teardown');
      } catch {
        // Best-effort cleanup; failures already surfaced in testDispose.
      }
    }
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
  console.log('shell session regression passed');
}

async function testEchoHello(session, getStream) {
  const result = await withTimeout(session.runCommand('echo hello'), STEP_TIMEOUT_MS, 'echo hello');
  assert.equal(result.exitCode, 0, `echo hello exitCode, got ${JSON.stringify(result)}`);
  assert.ok(result.output.includes('hello'), `output should include hello, got ${JSON.stringify(result.output)}`);
  assert.equal(result.timedOut, undefined);
  assert.equal(session.alive, true);
  assert.ok(getStream().includes('hello'), 'onOutput stream should include command output');
}

async function testFailureExitCode(session) {
  const result = await withTimeout(session.runCommand('false'), STEP_TIMEOUT_MS, 'false');
  assert.equal(result.exitCode, 1, `false exitCode, got ${JSON.stringify(result)}`);
  assert.equal(session.alive, true);
}

async function testCwdPersistence(session, tempRoot) {
  await fs.mkdir(path.join(tempRoot, 'sub'), { recursive: true });
  const cd = await withTimeout(session.runCommand('cd sub'), STEP_TIMEOUT_MS, 'cd sub');
  assert.equal(cd.exitCode, 0);
  const pwd = await withTimeout(session.runCommand('pwd'), STEP_TIMEOUT_MS, 'pwd after cd');
  assert.equal(pwd.exitCode, 0);
  // Path display is OS-native (Git Bash prints /c/... on Windows, POSIX
  // shells print /tmp/...), so compare the trailing segments instead of the
  // full string: the session must be inside <tempRoot>/sub.
  const lines = pwd.output.split(/\r?\n/).map((l) => l.replace(/^§\s*/, '').trim());
  const cwdLine = lines.find((l) => {
    const segments = l.split(/[\\/]+/).filter(Boolean);
    return segments.length >= 2 && segments[segments.length - 1] === 'sub' && segments[segments.length - 2] === path.basename(tempRoot);
  });
  assert.ok(
    cwdLine,
    `pwd should preserve cwd across runCommand calls, expected .../${path.basename(tempRoot)}/sub in ${JSON.stringify(pwd.output)}`
  );
}

async function testFakeAndPartialMarkers(session) {
  // A partial marker in command output must not complete the run: the
  // completion below only happens via the real id-scoped marker.
  const partial = await withTimeout(
    session.runCommand('echo §§DONE:zz'),
    STEP_TIMEOUT_MS,
    'echo fake partial marker'
  );
  assert.equal(partial.exitCode, 0, JSON.stringify(partial));
  assert.ok(partial.output.includes('§§DONE:zz'), 'fake partial marker text is real command output');

  // A fully-formed marker with the WRONG id must not falsely complete the
  // run or misreport the exit code (9 here would be a false completion).
  const fake = await withTimeout(
    session.runCommand("printf '§§DONE:not-my-id:9§§'"),
    STEP_TIMEOUT_MS,
    'printf fake complete marker'
  );
  assert.equal(fake.exitCode, 0, JSON.stringify(fake));
  assert.ok(fake.output.includes('not-my-id'), 'fake marker text is real command output');

  const after = await withTimeout(session.runCommand('echo after-fake'), STEP_TIMEOUT_MS, 'echo after-fake');
  assert.equal(after.exitCode, 0);
  assert.ok(after.output.includes('after-fake'));
  assert.ok(!after.output.includes('§§DONE'), `later runs must not inherit marker text, got ${JSON.stringify(after.output)}`);
}

async function testLargeOutput(session) {
  // Enough output to span multiple stream chunks; markers may split across
  // chunk boundaries and must still resolve.
  const result = await withTimeout(session.runCommand('seq 1 3000'), STEP_TIMEOUT_MS, 'seq 1 3000');
  assert.equal(result.exitCode, 0);
  assert.ok(result.output.includes('1'), 'seq output should include 1');
  assert.ok(result.output.includes('3000'), 'seq output should include 3000');
}

async function testRawWrite(session, getStream) {
  const accepted = session.write('echo typed-via-write\n');
  assert.equal(accepted, true);
  await sleep(400);
  assert.ok(
    getStream().includes('typed-via-write'),
    'raw write should execute and stream its output'
  );
  const probe = await withTimeout(
    session.runCommand('echo probe-after-write'),
    STEP_TIMEOUT_MS,
    'runCommand after raw write'
  );
  assert.equal(probe.exitCode, 0);
}

async function testTimeoutRecovery(session) {
  const timedOut = await withTimeout(
    session.runCommand('sleep 1', 250),
    5000,
    'timed-out runCommand'
  );
  assert.equal(timedOut.exitCode, -1, JSON.stringify(timedOut));
  assert.equal(timedOut.timedOut, true);

  // The session must still be usable: the marker of the abandoned run arrives
  // while this command executes and must be stripped from its output.
  const recovered = await withTimeout(
    session.runCommand('echo recovered'),
    STEP_TIMEOUT_MS,
    'recovery after timeout'
  );
  assert.equal(recovered.exitCode, 0);
  assert.ok(recovered.output.includes('recovered'));
  assert.ok(
    !recovered.output.includes('§§DONE'),
    `stale marker from the timed-out run must be stripped, got ${JSON.stringify(recovered.output)}`
  );
  assert.equal(session.alive, true);
}

async function testDispose(session, getExitCalls, getExitCode) {
  assert.equal(session.alive, true);
  session.dispose();
  session.dispose(); // idempotent
  await waitFor(() => !session.alive, 3000, 'dispose to stop the shell');
  assert.equal(session.alive, false);
  assert.equal(getExitCalls(), 1, 'onExit should fire exactly once');
  assert.equal(typeof getExitCode(), 'number');

  const after = await withTimeout(
    session.runCommand('echo nope'),
    2000,
    'runCommand after dispose'
  );
  assert.equal(after.exitCode, -1);
  assert.equal(after.exited, true);
}

setTimeout(() => {
  console.error('shell session regression FAILED: global 20s watchdog tripped');
  process.exit(1);
}, 20_000).unref();

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
