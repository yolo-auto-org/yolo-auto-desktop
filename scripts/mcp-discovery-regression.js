#!/usr/bin/env node
/*
 * Regression harness for MCP auto-discovery (src/main/mcp-discovery.js).
 * Builds a fake HOME + workspace with configs from several apps and verifies
 * normalization, dedupe, env expansion, and renderer masking.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  discoverMcpServers,
  normalizeServer,
  sanitizeServerName,
  expandEnvRefs,
  toRendererServer
} = require('../src/main/mcp-discovery.js');

async function main() {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'yolo-mcp-discovery-'));
  const home = path.join(tempRoot, 'home');
  const workspace = path.join(tempRoot, 'workspace');
  await setupFixtures(home, workspace);

  process.env.YOLO_MCP_TEST_TOKEN = 'tok-12345';
  try {
    const { servers } = await discoverMcpServers({ homeDir: home, workspaceRoot: workspace });
    const byName = new Map(servers.map((server) => [server.name, server]));

    // One server per distinct name across five different apps' configs.
    assert.equal(servers.length, 7, `expected 7 servers, got ${servers.map((s) => s.name).join(', ')}`);
    assert.ok(byName.get('vscode-http'), 'vscode servers-key format is discovered');

    const fsx = byName.get('filesystem');
    assert.ok(fsx, 'claude desktop stdio server found');
    assert.equal(fsx.transport, 'stdio');
    assert.equal(fsx.command, 'npx');
    assert.deepEqual(fsx.args, ['-y', '@modelcontextprotocol/server-filesystem', '/tmp']);
    assert.equal(fsx.sources[0].label, 'Claude Desktop');

    const github = byName.get('github');
    assert.ok(github, 'claude code user config server found');
    assert.equal(github.transport, 'http');
    assert.equal(github.url, 'https://api.githubcopilot.com/mcp');
    assert.ok(github.sources.some((source) => source.label === 'Claude Code'));

    const shared = byName.get('shared-server');
    assert.ok(shared, 'same server in two apps is deduped');
    assert.equal(shared.sources.length, 2, 'both sources are recorded');
    assert.equal(shared.transport, 'stdio');

    const project = byName.get('project-tool');
    assert.ok(project, 'project-scope .mcp.json is discovered');
    assert.ok(project.sources.some((source) => source.scope === 'project'));

    const windsurf = byName.get('windsurf-server');
    assert.ok(windsurf, 'windsurf config is discovered');

    // Env expansion: resolved when set…
    const expanded = byName.get('env-server');
    assert.ok(expanded, 'env server found');
    assert.equal(expanded.env.GITHUB_TOKEN, 'tok-12345');
    assert.equal(expanded.env.KEEP_ME, '$UNSET_VAR_YOLO', 'unresolved refs stay verbatim');

    // Renderer masking: no env or header values cross the bridge.
    const view = toRendererServer(expanded, { enabled: false });
    assert.equal(view.name, 'env-server');
    assert.deepEqual(view.envKeys.sort(), ['GITHUB_TOKEN', 'KEEP_ME']);
    assert.equal(view.hasSecrets, true, 'secret-looking keys are flagged');
    assert.equal(view.unresolvedEnv, true, 'unresolved refs are flagged');
    const serialized = JSON.stringify(view);
    assert.ok(!serialized.includes('tok-12345'), 'no secret values leak');

    // Http header values are masked from the renderer view too.
    const githubView = toRendererServer(github, { enabled: true });
    assert.equal(githubView.enabled, true);
    assert.deepEqual(githubView.headerKeys, ['Authorization']);
    assert.ok(!JSON.stringify(githubView).includes('Bearer'));

    // Malformed and non-server configs are ignored without throwing.
    const empty = await discoverMcpServers({ homeDir: path.join(tempRoot, 'empty-home'), workspaceRoot: path.join(tempRoot, 'empty-ws') });
    assert.deepEqual(empty.servers, []);
  } finally {
    delete process.env.YOLO_MCP_TEST_TOKEN;
    await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  }

  testNormalizeEdges();
  console.log('mcp discovery regression passed');
}

async function setupFixtures(home, workspace) {
  const claudeDesktopDir = path.join(home, 'Library', 'Application Support', 'Claude');
  await fs.mkdir(claudeDesktopDir, { recursive: true });
  await fs.writeFile(path.join(claudeDesktopDir, 'claude_desktop_config.json'), JSON.stringify({
    mcpServers: {
      filesystem: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp'] },
      broken: { nope: true }
    }
  }));

  await fs.mkdir(home, { recursive: true });
  await fs.writeFile(path.join(home, '.claude.json'), JSON.stringify({
    mcpServers: {
      github: { url: 'https://api.githubcopilot.com/mcp', headers: { Authorization: 'Bearer gh-secret' } },
      'shared-server': { command: 'uvx', args: ['shared-tool'] }
    }
  }));

  const cursorDir = path.join(home, '.cursor');
  await fs.mkdir(cursorDir, { recursive: true });
  await fs.writeFile(path.join(cursorDir, 'mcp.json'), JSON.stringify({
    mcpServers: {
      'shared-server': { command: 'uvx', args: ['shared-tool'] },
      'env-server': { command: 'npx', args: ['-y', 'env-tool'], env: { GITHUB_TOKEN: '${YOLO_MCP_TEST_TOKEN}', KEEP_ME: '$UNSET_VAR_YOLO' } }
    }
  }));

  const windsurfDir = path.join(home, '.codeium', 'windsurf');
  await fs.mkdir(windsurfDir, { recursive: true });
  await fs.writeFile(path.join(windsurfDir, 'mcp_config.json'), JSON.stringify({
    mcpServers: { 'windsurf-server': { command: 'npx', args: ['-y', 'windsurf-tool'] } }
  }));

  await fs.mkdir(workspace, { recursive: true });
  await fs.writeFile(path.join(workspace, '.mcp.json'), JSON.stringify({
    mcpServers: { 'project-tool': { command: 'node', args: ['tools/project.js'] } }
  }));

  await fs.mkdir(path.join(workspace, '.vscode'), { recursive: true });
  await fs.writeFile(path.join(workspace, '.vscode', 'mcp.json'), JSON.stringify({
    servers: { 'vscode-http': { type: 'http', url: 'https://mcp.example.com/sse' } }
  }));

  // Malformed files that must be skipped quietly.
  await fs.writeFile(path.join(home, '.mcp.json'), '{not json at all');
}

function testNormalizeEdges() {
  assert.equal(sanitizeServerName('My Server! 2'), 'My-Server-2');
  assert.equal(expandEnvRefs('$HOME/x'), `${process.env.HOME}/x`);
  assert.equal(expandEnvRefs('${NOPE_UNDEFINED}/x'), '${NOPE_UNDEFINED}/x');

  const sse = normalizeServer('legacy', { type: 'sse', url: 'https://example.com/sse' }, { id: 'x', label: 'X', scope: 'user' }, '/tmp/x');
  assert.equal(sse.transport, 'sse');

  assert.equal(normalizeServer('empty', {}, {}, ''), null);
}

main().catch((error) => {
  console.error(error?.stack || error);
  process.exit(1);
});
