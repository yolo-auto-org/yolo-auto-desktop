#!/usr/bin/env node
/*
 * Regression harness for the workspace tree map (src/main/workspace-tree.js):
 * skip lists, .gitignore names, depth/entry/char caps, and empty handling.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildWorkspaceTree } = require('../src/main/workspace-tree.js');

function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yolo-tree-regression-'));

  // Real project shape.
  fs.mkdirSync(path.join(root, 'src', 'main'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src', 'renderer'), { recursive: true });
  fs.mkdirSync(path.join(root, 'tests', 'fixtures'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), '{}');
  fs.writeFileSync(path.join(root, 'README.md'), '# x');
  fs.writeFileSync(path.join(root, 'src', 'main', 'index.js'), '');
  fs.writeFileSync(path.join(root, 'src', 'renderer', 'app.js'), '');
  fs.writeFileSync(path.join(root, 'tests', 'fixtures', 'data.json'), '');

  // Must be skipped: heavy dirs and generated files.
  fs.mkdirSync(path.join(root, 'node_modules', 'left-pad'), { recursive: true });
  fs.writeFileSync(path.join(root, 'node_modules', 'left-pad', 'x.js'), '');
  fs.mkdirSync(path.join(root, '.git', 'objects'), { recursive: true });
  fs.writeFileSync(path.join(root, '.git', 'HEAD'), '');
  fs.writeFileSync(path.join(root, 'bundle.min.js'), '');
  fs.writeFileSync(path.join(root, 'app.log'), '');

  // .gitignore plain names are honored.
  fs.writeFileSync(path.join(root, '.gitignore'), ['node_modules\n', '# comment\n', 'dist/\n', '*.log\n', '!keep\n', 'ignored-dir\n'].join(''));
  fs.mkdirSync(path.join(root, 'ignored-dir'), { recursive: true });
  fs.writeFileSync(path.join(root, 'ignored-dir', 'secret.txt'), '');
  fs.mkdirSync(path.join(root, 'dist'), { recursive: true });

  const tree = buildWorkspaceTree(root);
  assert.ok(/^\s{2}main\/$/m.test(tree), 'directories are listed indented with a trailing slash');
  assert.ok(/^\s{4}index\.js$/m.test(tree), 'nested files are indented one level deeper');
  assert.ok(tree.includes('package.json'), 'root files listed');
  assert.ok(!tree.includes('node_modules'), 'node_modules skipped');
  assert.ok(!tree.includes('.git/'), '.git skipped');
  assert.ok(!tree.includes('bundle.min.js'), 'minified files skipped');
  assert.ok(!tree.includes('app.log'), 'log files skipped');
  assert.ok(!tree.includes('ignored-dir'), '.gitignore names skipped');
  assert.ok(!tree.includes('dist/'), '.gitignore dist skipped');
  assert.ok(tree.length <= 4100, `tree respects char cap (${tree.length})`);

  // Dirs sort before files, alphabetically.
  const srcIndex = tree.indexOf('src/');
  const pkgIndex = tree.indexOf('package.json');
  assert.ok(srcIndex !== -1 && pkgIndex !== -1 && srcIndex < pkgIndex, 'dirs listed before files');

  // Entry cap: many files → truncation marker, bounded output.
  const wide = fs.mkdtempSync(path.join(os.tmpdir(), 'yolo-tree-wide-'));
  for (let i = 0; i < 600; i++) fs.writeFileSync(path.join(wide, `file-${i}.txt`), '');
  const wideTree = buildWorkspaceTree(wide);
  assert.ok(wideTree.includes('tree truncated at'), 'wide trees are truncated with a hint');
  assert.ok(wideTree.length < 4100);

  // Depth cap: deep nesting gets a not-expanded note instead of full walk.
  const deep = fs.mkdtempSync(path.join(os.tmpdir(), 'yolo-tree-deep-'));
  let deepDir = deep;
  for (let i = 0; i < 9; i++) {
    deepDir = path.join(deepDir, `level-${i}`);
    fs.mkdirSync(deepDir, { recursive: true });
    fs.writeFileSync(path.join(deepDir, `file-${i}.txt`), '');
  }
  const deepTree = buildWorkspaceTree(deep);
  assert.ok(!deepTree.includes('level-7'), 'beyond max depth is not expanded');
  assert.ok(deepTree.includes('not expanded'), 'depth cap leaves a note');

  // Edge cases.
  assert.equal(buildWorkspaceTree(path.join(root, 'does-not-exist')), '');
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'yolo-tree-empty-'));
  assert.equal(buildWorkspaceTree(empty), '');
  assert.equal(buildWorkspaceTree(''), '');

  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(wide, { recursive: true, force: true });
  fs.rmSync(deep, { recursive: true, force: true });
  fs.rmSync(empty, { recursive: true, force: true });
  console.log('workspace tree regression passed');
}

try {
  main();
} catch (error) {
  console.error(error?.stack || error);
  process.exit(1);
}
