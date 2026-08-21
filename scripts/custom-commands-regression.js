#!/usr/bin/env node
'use strict';
/*
 * Regression harness for user-defined slash commands (src/main/custom-commands.js).
 * Builds temp command directories with frontmatter, filename-derived names,
 * invalid names, cross-directory duplicates and a missing directory, then
 * exercises template expansion.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { loadCustomCommands, expandCommand } = require('../src/main/custom-commands.js');

async function main() {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'yolo-custom-commands-'));
  const userDir = path.join(tempRoot, 'user');
  const projectDir = path.join(tempRoot, 'project');
  const nestedDir = path.join(userDir, 'subdir');
  await fs.mkdir(userDir, { recursive: true });
  await fs.mkdir(projectDir, { recursive: true });
  await fs.mkdir(nestedDir, { recursive: true });

  await fs.writeFile(
    path.join(userDir, 'explain.md'),
    ['---', 'name: explain', 'description: Explain a concept simply', '---', 'Explain the following concept in plain language:', '', '{{args}}'].join('\n'),
    'utf8'
  );

  // No frontmatter: the name must come from the filename.
  await fs.writeFile(
    path.join(userDir, 'Deploy Notes.md'),
    'Deploy the service described below:\n\n{{args}}\n',
    'utf8'
  );

  // Invalid name (uppercase + underscore): skipped with a diagnostic.
  await fs.writeFile(
    path.join(userDir, 'broken-name.md'),
    '---\nname: Bad_Name\ndescription: nope\n---\nNever seen.\n',
    'utf8'
  );

  // Nested files must not be discovered (scan is not recursive).
  await fs.writeFile(
    path.join(nestedDir, 'hidden.md'),
    '---\nname: hidden\n---\nShould stay hidden.\n',
    'utf8'
  );

  // Same command name in a later directory: the first directory wins.
  await fs.writeFile(
    path.join(projectDir, 'explain.md'),
    '---\nname: explain\ndescription: Project override\n---\nPROJECT TEMPLATE {{args}}\n',
    'utf8'
  );

  try {
    const { commands, diagnostics } = loadCustomCommands([
      userDir,
      projectDir,
      path.join(tempRoot, 'does-not-exist')
    ]);

    const byName = new Map(commands.map((command) => [command.name, command]));
    assert.equal(commands.length, 2, `expected 2 commands, got ${commands.map((c) => c.name).join(', ')}`);

    const explain = byName.get('explain');
    assert.ok(explain, 'frontmatter command is loaded');
    assert.equal(explain.description, 'Explain a concept simply');
    assert.equal(explain.sourceDir, userDir, 'first directory wins over the project duplicate');
    assert.equal(explain.path, path.join(userDir, 'explain.md'));
    assert.equal(explain.template, 'Explain the following concept in plain language:\n\n{{args}}');
    assert.ok(!explain.template.includes('PROJECT'), 'project duplicate did not leak in');

    const deploy = byName.get('deploy-notes');
    assert.ok(deploy, 'missing name falls back to the filename');
    assert.equal(deploy.description, '', 'description defaults to empty');
    assert.equal(deploy.sourceDir, userDir);
    assert.equal(deploy.path, path.join(userDir, 'Deploy Notes.md'));
    assert.equal(deploy.template, 'Deploy the service described below:\n\n{{args}}');

    assert.equal(diagnostics.length, 1, 'exactly one diagnostic (missing dir is silent, duplicate is silent)');
    assert.equal(diagnostics[0].path, path.join(userDir, 'broken-name.md'));
    assert.match(diagnostics[0].message, /Bad_Name/u);

    assert.ok(!byName.has('hidden'), 'nested markdown files are not discovered');
    assert.ok(!byName.has('broken-name'), 'invalid names are skipped');

    // Degenerate inputs never throw.
    assert.deepEqual(loadCustomCommands([]), { commands: [], diagnostics: [] });
    assert.deepEqual(loadCustomCommands(null), { commands: [], diagnostics: [] });

    // ---- expandCommand ----
    assert.equal(expandCommand('Summarize: {{args}}', '  zigzag  '), 'Summarize: zigzag', 'args are trimmed into the placeholder');
    assert.equal(expandCommand('first {{args}} then {{args}}', 'x'), 'first x then x', 'every placeholder is replaced');
    assert.equal(expandCommand('Say {{args}}', ''), 'Say ', 'empty args still expand the placeholder');
    assert.equal(
      expandCommand('Static prompt.', 'hello'),
      'Static prompt.\n\n<user_input>\nhello\n</user_input>',
      'args without a placeholder are appended in a user_input block'
    );
    assert.equal(expandCommand('Static prompt.', '   '), 'Static prompt.', 'whitespace-only args leave the template alone');
    assert.equal(expandCommand('', 'just args'), 'just args', 'empty template passes args through');
    assert.equal(expandCommand('   ', 'trimmed args'), 'trimmed args', 'whitespace-only template counts as empty');
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  }

  console.log('custom commands regression passed');
}

main().catch((error) => {
  console.error(error?.stack || error);
  process.exit(1);
});
