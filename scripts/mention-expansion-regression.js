#!/usr/bin/env node
/*
 * Regression harness for @mention prompt expansion: user prompts that mention
 * @path get the file's current content appended as an <attached-files> block,
 * and that block is stripped again when rendering session history.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { PiSdkSessionManager, __testing } = require('../src/main/pi-sdk-session-manager');

async function main() {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'yolo-mention-regression-'));
  const workspaceRoot = path.join(tempRoot, 'workspace');
  await fs.mkdir(workspaceRoot, { recursive: true });
  await fs.writeFile(path.join(workspaceRoot, 'notes.md'), '# Notes\n\nAttach me.\n', 'utf8');
  await fs.writeFile(path.join(workspaceRoot, 'src', 'app.js'), 'console.log("hi");\n', 'utf8').catch(async () => {
    await fs.mkdir(path.join(workspaceRoot, 'src'), { recursive: true });
    await fs.writeFile(path.join(workspaceRoot, 'src', 'app.js'), 'console.log("hi");\n', 'utf8');
  });
  await fs.writeFile(path.join(workspaceRoot, 'logo.png'), Buffer.from([0x89, 0x50, 0x00, 0x0d]), 'binary');
  await fs.writeFile(path.join(workspaceRoot, 'missing-ref.txt'), 'x', 'utf8').then(() => fs.rm(path.join(workspaceRoot, 'missing-ref.txt')));

  const manager = new PiSdkSessionManager({
    userDataDir: path.join(tempRoot, 'user-data'),
    agentDir: path.join(tempRoot, 'agent'),
    getSettings: () => ({}),
    getDefaultWorkspaceRoot: () => workspaceRoot,
    emit: () => {},
    requestCommandApproval: async () => false,
    log: () => {}
  });

  const session = await manager.createSession({ workspaceRoot, thinkingLevel: 'none' });
  const runtime = manager.runtimes.get(session.id);
  assert.ok(runtime, 'runtime exists after createSession');

  // Basic expansion.
  const expanded = await manager.expandPromptMentions(runtime, 'Review @notes.md and summarize');
  assert.notEqual(expanded, 'Review @notes.md and summarize');
  assert.ok(expanded.includes('<attached-files>'), 'attachment block appended');
  assert.ok(expanded.includes('<file path="notes.md">'), 'relative path used in block');
  assert.ok(expanded.includes('# Notes'), 'file content included');
  assert.ok(expanded.startsWith('Review @notes.md and summarize'), 'original prompt preserved up front');

  // Nested path + multiple mentions dedupe.
  const multi = await manager.expandPromptMentions(runtime, 'Compare @src/app.js with @src/app.js and @notes.md');
  assert.equal((multi.match(/<file path=/g) || []).length, 2, 'duplicate mentions attach once');

  // Missing files, binaries, and commands are left untouched.
  assert.equal(await manager.expandPromptMentions(runtime, 'Nothing to see for @missing.txt'), 'Nothing to see for @missing.txt');
  assert.equal(await manager.expandPromptMentions(runtime, 'Skip binaries @logo.png'), 'Skip binaries @logo.png');
  assert.equal(await manager.expandPromptMentions(runtime, '!ls -la'), '!ls -la');
  assert.equal(await manager.expandPromptMentions(runtime, '/goals-set ship it'), '/goals-set ship it');
  assert.equal(await manager.expandPromptMentions(runtime, 'no mentions here'), 'no mentions here');

  // Display stripping.
  const strip = __testing.stripAttachedFilesBlock;
  assert.equal(strip('Review this\n\n<attached-files>\n<file path="a">\ncontent\n</file>\n</attached-files>'), 'Review this');
  assert.equal(strip('plain message'), 'plain message');
  assert.equal(strip('unclosed <attached-files>\n<file path="a">x'), 'unclosed');

  await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  console.log('mention expansion regression passed');
}

main().catch((error) => {
  console.error(error?.stack || error);
  process.exit(1);
});
