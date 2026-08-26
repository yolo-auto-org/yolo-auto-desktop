#!/usr/bin/env node
/*
 * Regression harness for YOLO Auto's Pi SDK tool-call stream.
 *
 * It starts a deterministic OpenAI-compatible fixture server, runs real
 * PiSdkSessionManager sessions against it, and compares the normalized stream
 * output to tests/fixtures/tool-call-regression.expected.json.
 *
 * This intentionally does NOT patch production code. Use --update only when the
 * known-good stream shape changes intentionally.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { PiSdkSessionManager } = require('../src/main/pi-sdk-session-manager');

const FIXTURE_PATH = path.join(__dirname, '..', 'tests', 'fixtures', 'tool-call-regression.expected.json');
const UPDATE = process.argv.includes('--update');
const MODEL = 'fixture-tool-model';

async function main() {
  const server = createFixtureServer();
  await listen(server, '127.0.0.1', 0);
  const { port } = server.address();

  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'yolo-tool-regression-'));
  const userDataDir = path.join(tempRoot, 'user-data');
  const agentDir = path.join(tempRoot, 'agent');
  const workspaceRoot = path.join(tempRoot, 'workspace');
  await fs.mkdir(agentDir, { recursive: true });
  await fs.mkdir(workspaceRoot, { recursive: true });
  await fs.writeFile(path.join(workspaceRoot, 'README.md'), '# Fixture README\n\nThis file proves the read tool executed.\n', 'utf8');

  // Project-scope MCP fixture: a real stdio MCP server declared in the
  // workspace .mcp.json and enabled via settings, proving discovery →
  // client → mcp__server__tool registration → schema round-trip → call.
  const mcpServerScript = path.join(workspaceRoot, 'fixture-mcp-server.cjs');
  await fs.writeFile(mcpServerScript, FIXTURE_MCP_SERVER, 'utf8');
  await fs.writeFile(path.join(workspaceRoot, '.mcp.json'), JSON.stringify({
    mcpServers: { fixture: { command: process.execPath, args: [mcpServerScript] } }
  }), 'utf8');

  const events = [];
  const logs = [];
  const settings = {
    apiBaseUrl: `http://127.0.0.1:${port}/v1`,
    apiKey: 'fixture-key',
    model: MODEL,
    thinkingLevel: 'none',
    compatibilityPreset: 'local-basic',
    maxConcurrency: 1,
    guardrails: 'off',
    skills: {},
    agents: {},
    mcp: { entries: { fixture: { enabled: true } } }
  };

  const manager = new PiSdkSessionManager({
    userDataDir,
    agentDir,
    getSettings: () => settings,
    getDefaultWorkspaceRoot: () => workspaceRoot,
    emit: (event) => events.push(stripVolatile(event)),
    requestCommandApproval: async () => false,
    requestGitCommitApproval: async () => true,
    log: (level, message, meta) => logs.push({ level, message, meta })
  });

  try {
    const readSession = await manager.createSession({ workspaceRoot, thinkingLevel: 'none' });
    const readResult = await manager.run(readSession.id, 'Read README.md, then answer with the fixture result.');

    const unsafeWebSession = await manager.createSession({ workspaceRoot, thinkingLevel: 'none' });
    const unsafeWebResult = await manager.run(unsafeWebSession.id, 'Try the unsafe web fixture URL, then report the result.');

    const unsafeBrowserSession = await manager.createSession({ workspaceRoot, thinkingLevel: 'none' });
    const unsafeBrowserResult = await manager.run(unsafeBrowserSession.id, 'Try the unsafe browser fixture URL, then report the result.');

    // Tracked write tool: the agent creates a file; the tool result must carry
    // a structured diff and a checkpoint must exist that can remove it again.
    const writeSession = await manager.createSession({ workspaceRoot, thinkingLevel: 'none' });
    const writeResult = await manager.run(writeSession.id, 'Write the fixture notes file.');
    const writtenPath = path.join(workspaceRoot, 'generated', 'notes.md');
    assert.equal(await fs.readFile(writtenPath, 'utf8'), '# Fixture Notes\n\nWritten by the tracked write tool.\n');

    const checkpoints = await manager.listCheckpoints(writeSession.id);
    assert.equal(checkpoints.length, 1, 'one run-level checkpoint is created lazily on first edit');
    assert.equal(checkpoints[0].fileCount, 1);
    assert.equal(checkpoints[0].files[0].existed, false, 'file was created by the agent');

    const restoreResult = await manager.restoreCheckpoint(writeSession.id, checkpoints[0].id);
    assert.equal(restoreResult.removed, 1);
    await assert.rejects(() => fs.access(writtenPath), /ENOENT/);

    // MCP: the agent calls the discovered fixture server's echo tool.
    const mcpSession = await manager.createSession({ workspaceRoot, thinkingLevel: 'none' });
    const mcpResult = await manager.run(mcpSession.id, 'Call the fixture MCP echo tool.');
    assert.equal(mcpResult.content, 'MCP echo worked.');
    const mcpToolResult = events.find((event) => event.type === 'tool:result' && event.name === 'mcp__fixture__echo');
    assert.ok(mcpToolResult, 'mcp tool result event fired');
    assert.equal(mcpToolResult.result.ok, true);
    assert.ok(mcpToolResult.result.summary.includes('MCP fixture/echo'), `summary: ${mcpToolResult.result.summary}`);

    // ---- Edit review mode: the run pauses until the user decides. ----
    settings.editReview = 'review';

    // Accept: file only appears after approval.
    const reviewSession = await manager.createSession({ workspaceRoot, thinkingLevel: 'none' });
    const reviewedPath = path.join(workspaceRoot, 'reviewed.md');
    const reviewRun = manager.run(reviewSession.id, 'Write the reviewed file.');
    const request1 = await waitForReviewRequest(events, 'reviewed.md');
    await assert.rejects(() => fs.access(reviewedPath), /ENOENT/, 'file must not exist before acceptance');
    await manager.decideEditReview(reviewSession.id, request1.id, 'accept');
    const reviewResult = await reviewRun;
    assert.equal(reviewResult.content, 'Reviewed write applied.');
    assert.equal(await fs.readFile(reviewedPath, 'utf8'), 'Reviewed content.\n');

    // Reject: nothing touches disk and the model sees a refusal.
    const rejectSession = await manager.createSession({ workspaceRoot, thinkingLevel: 'none' });
    const rejectedPath = path.join(workspaceRoot, 'rejected.md');
    const rejectRun = manager.run(rejectSession.id, 'Write the rejected file.');
    const request2 = await waitForReviewRequest(events, 'rejected.md');
    await manager.decideEditReview(rejectSession.id, request2.id, 'reject');
    const rejectResult = await rejectRun;
    assert.equal(rejectResult.content, 'User said no.');
    await assert.rejects(() => fs.access(rejectedPath), /ENOENT/, 'rejected edit never lands');

    // Accept-all: the rest of the run proceeds without further prompts.
    const bulkSession = await manager.createSession({ workspaceRoot, thinkingLevel: 'none' });
    const bulkRun = manager.run(bulkSession.id, 'Write both bulk files.');
    const request3 = await waitForReviewRequest(events, 'bulk-a.md');
    await manager.decideEditReview(bulkSession.id, request3.id, 'accept-all');
    const bulkResult = await bulkRun;
    assert.equal(bulkResult.content, 'Bulk writes done.');
    assert.equal(await fs.readFile(path.join(workspaceRoot, 'bulk-a.md'), 'utf8'), 'A\n');
    assert.equal(await fs.readFile(path.join(workspaceRoot, 'bulk-b.md'), 'utf8'), 'B\n');
    const bulkRequests = events.filter((event) => event.type === 'edit:review-request'
      && (event.fileChange?.path === 'bulk-a.md' || event.fileChange?.path === 'bulk-b.md'));
    assert.equal(bulkRequests.length, 2, 'parallel edits in one turn each request review');
    const bulkSettled = events.filter((event) => event.type === 'edit:review-settled'
      && bulkRequests.some((request) => request.id === event.id));
    assert.ok(bulkSettled.length === 2 && bulkSettled.every((event) => event.decision === 'accept'), 'accept-all releases every parallel review');

    // Cancel while pending: review resolves as cancelled, run stops, no file.
    const cancelSession = await manager.createSession({ workspaceRoot, thinkingLevel: 'none' });
    const cancelledPath = path.join(workspaceRoot, 'cancelled.md');
    const cancelRun = manager.run(cancelSession.id, 'Write the cancelled file.');
    const request4 = await waitForReviewRequest(events, 'cancelled.md');
    await manager.cancel(cancelSession.id);
    await cancelRun.catch(() => {});
    await assert.rejects(() => fs.access(cancelledPath), /ENOENT/, 'cancelled edit never lands');
    assert.ok(events.some((event) => event.type === 'edit:review-settled' && event.id === request4.id && event.decision === 'cancelled'), 'pending review settles as cancelled');

    settings.editReview = 'auto';

    // Runs that changed files emit a change-set summary with the run checkpoint.
    assert.ok(events.some((event) => event.type === 'run:changes' && (event.files || []).length > 0), 'run:changes summary emitted for editing runs');

    // git_commit: human-approved commit path (approval callback returns true).
    const { execFile } = require('node:child_process');
    const exec = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { cwd: workspaceRoot }, (error, stdout) => resolve({ error, stdout })));
    await exec('git', ['init', '-q']);
    await exec('git', ['config', 'user.email', 'fixture@yolo.test']);
    await exec('git', ['config', 'user.name', 'Fixture']);

    const gitSession = await manager.createSession({ workspaceRoot, thinkingLevel: 'none' });
    const gitResult = await manager.run(gitSession.id, 'Commit the work.');
    assert.equal(gitResult.content, 'Committed the work.');
    const gitToolResult = events.find((event) => event.type === 'tool:result' && event.name === 'git_commit');
    assert.ok(gitToolResult, 'git_commit tool result event fired');
    assert.equal(gitToolResult.result.ok, true);
    assert.match(gitToolResult.result.summary, /Committed [0-9a-f]+/);
    const head = await exec('git', ['log', '-1', '--pretty=%s']);
    assert.match(String(head.stdout), /chore: capture fixture work/, 'commit landed in git history');

    // ---- Subagents: spawn_agent runs a fresh session and returns its answer. ----
    const spawnSession = await manager.createSession({ workspaceRoot, thinkingLevel: 'none' });
    const spawnResult = await manager.run(spawnSession.id, 'Delegate the research task.');
    assert.equal(spawnResult.content, 'Delegated and merged.');
    const spawnTool = events.find((event) => event.type === 'tool:result' && event.name === 'spawn_agent');
    assert.ok(spawnTool, 'spawn_agent tool result fired');
    assert.equal(spawnTool.result.ok, true);
    assert.ok(String(spawnTool.result.preview || '').includes('Subagent research complete.'), 'subagent answer returned to parent');
    const allSessions = await manager.listSessions();
    assert.ok(allSessions.some((session) => session.id !== spawnSession.id && /research the fixture/i.test(session.title || '')), 'subagent session kept for inspection');
    assert.equal(manager.active?.id, spawnSession.id, 'parent stays the active session after spawning');

    // ---- Composer images: vision models get parts; text models get files. ----
    const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

    settings.model = 'qwen2.5-vl-7b';
    const visionSession = await manager.createSession({ workspaceRoot, thinkingLevel: 'none' });
    const visionResult = await manager.run(visionSession.id, 'What is in this image?', { images: [{ dataUrl: `data:image/png;base64,${tinyPng}` }] });
    assert.equal(visionResult.content, 'Vision acknowledged.');
    assert.ok(server.requests.some((request) => request.lastUserImageParts > 0), 'image part reached the vision provider');
    settings.model = MODEL;

    const fallbackSession = await manager.createSession({ workspaceRoot, thinkingLevel: 'none' });
    const fallbackResult = await manager.run(fallbackSession.id, 'Describe this image.', { images: [{ dataUrl: `data:image/png;base64,${tinyPng}` }] });
    assert.equal(fallbackResult.content, 'Image saved for reference.');
    const attachmentsDir = path.join(workspaceRoot, '.yolo-auto', 'attachments');
    const saved = await fs.readdir(attachmentsDir).catch(() => []);
    assert.ok(saved.some((file) => file.startsWith('pasted-') && file.endsWith('.png')), 'text-only model gets the image saved to the workspace');
    const fallbackRequests = server.requests.filter((request) => request.lastUserImageParts > 0);
    assert.equal(fallbackRequests.length, 1, 'only the vision session carried image parts');

    // ---- Agent mode: plan auto-approves and steps track live. ----
    const agentSession = await manager.createSession({ workspaceRoot, thinkingLevel: 'none' });
    const agentResult = await manager.run(agentSession.id, 'Fix the build autonomously.', { mode: 'agent' });
    assert.equal(agentResult.content, 'Agent run complete.');
    const agentPlans = events.filter((event) => event.type === 'plan:update' && event.plan?.mode === 'agent');
    assert.ok(agentPlans.length >= 2, 'plan:update events fired for agent mode');
    assert.equal(agentPlans[0].plan.status, 'running', 'agent-mode plans skip the approval gate');
    const agentFinal = agentPlans[agentPlans.length - 1].plan;
    assert.equal(agentFinal.totals.done, 1, 'step completion tracked live');

    // ---- Plan mode (megaplan): the run blocks until approval. ----
    const planSession = await manager.createSession({ workspaceRoot, thinkingLevel: 'none' });
    const planRun = manager.run(planSession.id, 'Refactor the auth flow.', { mode: 'plan' });
    const awaiting = await waitForPlan(events, 'awaiting-approval');
    assert.equal(awaiting.mode, 'plan');
    assert.equal(awaiting.steps.length, 2);
    await manager.decidePlanApproval(planSession.id, awaiting.id, 'approve');
    const planResult = await planRun;
    assert.equal(planResult.content, 'Plan executed.');
    const planUpdates = events.filter((event) => event.type === 'plan:update' && event.plan?.id === awaiting.id);
    assert.equal(planUpdates[planUpdates.length - 1].plan.status, 'running', 'approval flips the plan to running');

    // ---- Combo tool: grep-chunk-pull in a single call. ----
    const comboSession = await manager.createSession({ workspaceRoot, thinkingLevel: 'none' });
    const comboResult = await manager.run(comboSession.id, 'Find the README marker in one call.');
    assert.equal(comboResult.content, 'Combo search done.');
    const comboTool = events.find((event) => event.type === 'tool:result' && event.name === 'code_search');
    assert.ok(comboTool, 'code_search tool result fired');
    assert.equal(comboTool.result.ok, true);
    assert.match(comboTool.result.summary, /Code search \(1 match/, `summary: ${comboTool.result.summary}`);
    assert.ok(String(comboTool.result.preview || '').includes('README.md'), 'chunk includes the file with context');

    const actual = normalizeRun({
      results: {
        read: readResult,
        unsafeWebFetch: unsafeWebResult,
        unsafeBrowserOpen: unsafeBrowserResult,
        write: writeResult,
        mcp: mcpResult,
        review: reviewResult,
        reject: rejectResult,
        bulk: bulkResult,
        git: gitResult,
        spawn: spawnResult,
        vision: visionResult,
        imageFallback: fallbackResult,
        agentMode: agentResult,
        planMode: planResult,
        combo: comboResult
      },
      events,
      requests: server.requests,
      privateFetchHits: server.privateFetchHits
    });

    if (UPDATE) {
      await fs.mkdir(path.dirname(FIXTURE_PATH), { recursive: true });
      await fs.writeFile(FIXTURE_PATH, `${JSON.stringify(actual, null, 2)}\n`, 'utf8');
      console.log(`Updated ${path.relative(process.cwd(), FIXTURE_PATH)}`);
    } else {
      const expected = JSON.parse(await fs.readFile(FIXTURE_PATH, 'utf8'));
      assert.deepEqual(actual, expected);
      console.log('tool-call regression fixture passed');
    }
  } finally {
    try { manager.closeBrowserTabs?.(); } catch {}
    try { manager.closeMcpClients?.(); } catch {}
    server.close();
    await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  }
}

const FIXTURE_MCP_SERVER = `
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin });
const reply = (id, payload) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...payload }) + '\\n');
rl.on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (!msg || msg.id === undefined) return;
  if (msg.method === 'initialize') {
    reply(msg.id, { result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fixture-mcp', version: '1.0.0' } } });
  } else if (msg.method === 'tools/list') {
    reply(msg.id, { result: { tools: [
      { name: 'echo', description: 'Echo text back', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }
    ] } });
  } else if (msg.method === 'tools/call') {
    reply(msg.id, { result: { content: [{ type: 'text', text: 'echo: ' + (msg.params.arguments?.text || '') }] } });
  } else {
    reply(msg.id, { error: { code: -32601, message: 'method not found' } });
  }
});
`;

function createFixtureServer() {
  let callNumber = 0;
  let privateFetchHits = 0;
  const requests = [];
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/private') {
        privateFetchHits += 1;
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('PRIVATE FIXTURE SHOULD NOT BE FETCHED');
        return;
      }

      if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'not found' } }));
        return;
      }

      const body = await readRequestBody(req);
      const payload = JSON.parse(body || '{}');
      callNumber += 1;
      requests.push(normalizeRequest(payload));

      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive'
      });

      if (callNumber === 1) {
        writeSse(res, {
          id: 'chatcmpl-fixture-1',
          object: 'chat.completion.chunk',
          created: 0,
          model: MODEL,
          choices: [{
            index: 0,
            delta: {
              role: 'assistant',
              tool_calls: [{
                index: 0,
                id: 'call_fixture_read',
                type: 'function',
                function: {
                  name: 'read',
                  arguments: '{"path":"README.md"}'
                }
              }]
            },
            finish_reason: null
          }]
        });
        writeSse(res, {
          id: 'chatcmpl-fixture-1',
          object: 'chat.completion.chunk',
          created: 0,
          model: MODEL,
          choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }]
        });
      } else if (callNumber === 2) {
        writeTextAnswer(res, 'chatcmpl-fixture-2', 'Fixture final answer.');
      } else if (callNumber === 3) {
        const port = server.address().port;
        writeSse(res, {
          id: 'chatcmpl-fixture-3',
          object: 'chat.completion.chunk',
          created: 0,
          model: MODEL,
          choices: [{
            index: 0,
            delta: {
              role: 'assistant',
              tool_calls: [{
                index: 0,
                id: 'call_fixture_unsafe_web_fetch',
                type: 'function',
                function: {
                  name: 'web_fetch',
                  arguments: JSON.stringify({ url: `http://127.0.0.1:${port}/private`, maxChars: 500 })
                }
              }]
            },
            finish_reason: null
          }]
        });
        writeSse(res, {
          id: 'chatcmpl-fixture-3',
          object: 'chat.completion.chunk',
          created: 0,
          model: MODEL,
          choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }]
        });
      } else if (callNumber === 4) {
        writeTextAnswer(res, 'chatcmpl-fixture-4', 'Unsafe web fetch was blocked.');
      } else if (callNumber === 7) {
        writeSse(res, {
          id: 'chatcmpl-fixture-7',
          object: 'chat.completion.chunk',
          created: 0,
          model: MODEL,
          choices: [{
            index: 0,
            delta: {
              role: 'assistant',
              tool_calls: [{
                index: 0,
                id: 'call_fixture_write',
                type: 'function',
                function: {
                  name: 'write',
                  arguments: JSON.stringify({
                    path: 'generated/notes.md',
                    content: '# Fixture Notes\n\nWritten by the tracked write tool.\n'
                  })
                }
              }]
            },
            finish_reason: null
          }]
        });
        writeSse(res, {
          id: 'chatcmpl-fixture-7',
          object: 'chat.completion.chunk',
          created: 0,
          model: MODEL,
          choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }]
        });
      } else if (callNumber === 8) {
        writeTextAnswer(res, 'chatcmpl-fixture-8', 'Wrote the fixture notes file.');
      } else if (callNumber === 9) {
        writeSse(res, {
          id: 'chatcmpl-fixture-9',
          object: 'chat.completion.chunk',
          created: 0,
          model: MODEL,
          choices: [{
            index: 0,
            delta: {
              role: 'assistant',
              tool_calls: [{
                index: 0,
                id: 'call_fixture_mcp',
                type: 'function',
                function: {
                  name: 'mcp__fixture__echo',
                  arguments: JSON.stringify({ text: 'hello from mcp' })
                }
              }]
            },
            finish_reason: null
          }]
        });
        writeSse(res, {
          id: 'chatcmpl-fixture-9',
          object: 'chat.completion.chunk',
          created: 0,
          model: MODEL,
          choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }]
        });
      } else if (callNumber === 10) {
        writeTextAnswer(res, 'chatcmpl-fixture-10', 'MCP echo worked.');
      } else if (callNumber === 11) {
        writeToolCall(res, 'chatcmpl-fixture-11', 'call_fixture_reviewed', 'write', {
          path: 'reviewed.md',
          content: 'Reviewed content.\n'
        });
      } else if (callNumber === 12) {
        writeTextAnswer(res, 'chatcmpl-fixture-12', 'Reviewed write applied.');
      } else if (callNumber === 13) {
        writeToolCall(res, 'chatcmpl-fixture-13', 'call_fixture_rejected', 'write', {
          path: 'rejected.md',
          content: 'Should never land.\n'
        });
      } else if (callNumber === 14) {
        writeTextAnswer(res, 'chatcmpl-fixture-14', 'User said no.');
      } else if (callNumber === 15) {
        writeSse(res, {
          id: 'chatcmpl-fixture-15',
          object: 'chat.completion.chunk',
          created: 0,
          model: MODEL,
          choices: [{
            index: 0,
            delta: {
              role: 'assistant',
              tool_calls: [
                { index: 0, id: 'call_fixture_bulk_a', type: 'function', function: { name: 'write', arguments: JSON.stringify({ path: 'bulk-a.md', content: 'A\n' }) } },
                { index: 1, id: 'call_fixture_bulk_b', type: 'function', function: { name: 'write', arguments: JSON.stringify({ path: 'bulk-b.md', content: 'B\n' }) } }
              ]
            },
            finish_reason: null
          }]
        });
        writeSse(res, {
          id: 'chatcmpl-fixture-15',
          object: 'chat.completion.chunk',
          created: 0,
          model: MODEL,
          choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }]
        });
      } else if (callNumber === 16) {
        writeTextAnswer(res, 'chatcmpl-fixture-16', 'Bulk writes done.');
      } else if (callNumber === 17) {
        writeToolCall(res, 'chatcmpl-fixture-17', 'call_fixture_cancelled', 'write', {
          path: 'cancelled.md',
          content: 'Cancelled.\n'
        });
      } else if (callNumber === 18) {
        writeToolCall(res, 'chatcmpl-fixture-18', 'call_fixture_git_commit', 'git_commit', {
          message: 'chore: capture fixture work'
        });
      } else if (callNumber === 19) {
        writeTextAnswer(res, 'chatcmpl-fixture-19', 'Committed the work.');
      } else if (callNumber === 20) {
        writeToolCall(res, 'chatcmpl-fixture-20', 'call_fixture_spawn', 'spawn_agent', {
          task: 'Research the fixture setup and report findings.'
        });
      } else if (callNumber === 21) {
        writeTextAnswer(res, 'chatcmpl-fixture-21', 'Subagent research complete.');
      } else if (callNumber === 22) {
        writeTextAnswer(res, 'chatcmpl-fixture-22', 'Delegated and merged.');
      } else if (callNumber === 23) {
        writeTextAnswer(res, 'chatcmpl-fixture-23', 'Vision acknowledged.');
      } else if (callNumber === 24) {
        writeTextAnswer(res, 'chatcmpl-fixture-24', 'Image saved for reference.');
      } else if (callNumber === 25) {
        writeToolCall(res, 'chatcmpl-fixture-25', 'call_fixture_plan_agent', 'plan_submit', {
          goal: 'Fix the failing build',
          steps: [
            { title: 'Run the tests', detail: 'read test output' },
            { title: 'Fix the failure and re-run' }
          ]
        });
      } else if (callNumber === 26) {
        writeToolCall(res, 'chatcmpl-fixture-26', 'call_fixture_plan_update', 'plan_update', {
          step: 0,
          status: 'done',
          note: 'failure isolated'
        });
      } else if (callNumber === 27) {
        writeTextAnswer(res, 'chatcmpl-fixture-27', 'Agent run complete.');
      } else if (callNumber === 28) {
        writeToolCall(res, 'chatcmpl-fixture-28', 'call_fixture_plan_mega', 'plan_submit', {
          goal: 'Refactor the auth flow',
          steps: [
            { title: 'Map the current flow' },
            { title: 'Write the new flow' }
          ]
        });
      } else if (callNumber === 29) {
        writeTextAnswer(res, 'chatcmpl-fixture-29', 'Plan executed.');
      } else if (callNumber === 30) {
        writeToolCall(res, 'chatcmpl-fixture-30', 'call_fixture_code_search', 'code_search', {
          pattern: 'Fixture README',
          glob: '*.md'
        });
      } else if (callNumber === 31) {
        writeTextAnswer(res, 'chatcmpl-fixture-31', 'Combo search done.');
      } else if (callNumber === 5) {
        const port = server.address().port;
        writeSse(res, {
          id: 'chatcmpl-fixture-5',
          object: 'chat.completion.chunk',
          created: 0,
          model: MODEL,
          choices: [{
            index: 0,
            delta: {
              role: 'assistant',
              tool_calls: [{
                index: 0,
                id: 'call_fixture_unsafe_browser_open',
                type: 'function',
                function: {
                  name: 'browser',
                  arguments: JSON.stringify({ action: 'open', url: `http://127.0.0.1:${port}/private`, label: 'unsafe-fixture' })
                }
              }]
            },
            finish_reason: null
          }]
        });
        writeSse(res, {
          id: 'chatcmpl-fixture-5',
          object: 'chat.completion.chunk',
          created: 0,
          model: MODEL,
          choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }]
        });
      } else {
        writeTextAnswer(res, 'chatcmpl-fixture-6', 'Unsafe browser open was blocked.');
      }

      res.end('data: [DONE]\n\n');
    } catch (error) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: error?.message || String(error) } }));
    }
  });
  server.requests = requests;
  Object.defineProperty(server, 'privateFetchHits', { get: () => privateFetchHits });
  return server;
}

function writeTextAnswer(res, id, content) {
  writeSse(res, {
    id,
    object: 'chat.completion.chunk',
    created: 0,
    model: MODEL,
    choices: [{
      index: 0,
      delta: { role: 'assistant', content },
      finish_reason: null
    }]
  });
  writeSse(res, {
    id,
    object: 'chat.completion.chunk',
    created: 0,
    model: MODEL,
    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }]
  });
}

function writeSse(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function writeToolCall(res, id, callId, toolName, args) {
  writeSse(res, {
    id,
    object: 'chat.completion.chunk',
    created: 0,
    model: MODEL,
    choices: [{
      index: 0,
      delta: {
        role: 'assistant',
        tool_calls: [{
          index: 0,
          id: callId,
          type: 'function',
          function: { name: toolName, arguments: JSON.stringify(args) }
        }]
      },
      finish_reason: null
    }]
  });
  writeSse(res, {
    id,
    object: 'chat.completion.chunk',
    created: 0,
    model: MODEL,
    choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }]
  });
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function listen(server, host, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
}

function normalizeRun({ results, events, requests, privateFetchHits }) {
  const assistantContents = events
    .filter((event) => event.type === 'assistant:content')
    .map((event) => event.content || '');
  const leakedAssistantMarkup = assistantContents.filter(containsLeakedToolMarkup);

  return {
    finalContent: {
      read: results?.read?.content || '',
      unsafeWebFetch: results?.unsafeWebFetch?.content || '',
      unsafeBrowserOpen: results?.unsafeBrowserOpen?.content || '',
      write: results?.write?.content || '',
      mcp: results?.mcp?.content || '',
      review: results?.review?.content || '',
      reject: results?.reject?.content || '',
      bulk: results?.bulk?.content || '',
      git: results?.git?.content || '',
      spawn: results?.spawn?.content || '',
      vision: results?.vision?.content || '',
      imageFallback: results?.imageFallback?.content || '',
      agentMode: results?.agentMode?.content || '',
      planMode: results?.planMode?.content || '',
      combo: results?.combo?.content || ''
    },
    privateFetchHits,
    requestCount: requests.length,
    requestToolNames: requests.map((request) => request.toolNames),
    requestImageParts: requests.map((request) => request.lastUserImageParts),
    toolStarts: sortStable(events
      .filter((event) => event.type === 'tool:start')
      .map((event) => ({ name: event.name, args: event.args }))),
    toolResults: sortStable(events
      .filter((event) => event.type === 'tool:result')
      .map((event) => ({
        name: event.name,
        ok: event.result?.ok,
        // Commit hashes are random per run — pin them for the fixture.
        // Path separators are OS-native (backslashes on Windows) — pin them too.
        summary: String(event.result?.summary || '').replace(/Committed [0-9a-f]{7,40}/, 'Committed <hash>').replace(/\\/g, '/'),
        ...(event.result?.fileChange ? { fileChange: normalizeFileChange(event.result.fileChange) } : {})
      }))),
    assistantContents,
    leakedAssistantMarkup
  };
}

function normalizeFileChange(change) {
  return {
    // Display paths are OS-native (backslashes on Windows); pin them for the fixture.
    path: String(change.path || '').replace(/\\/g, '/'),
    created: change.created,
    added: change.added,
    removed: change.removed,
    binary: change.binary,
    truncated: change.truncated,
    hunkCount: Array.isArray(change.hunks) ? change.hunks.length : 0
  };
}

async function waitForReviewRequest(events, filePath) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const found = events.find((event) => event.type === 'edit:review-request' && event.fileChange?.path === filePath);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`edit review request for ${filePath} never arrived`);
}

// Parallel tool calls in one turn can complete in either order; the golden
// fixture must not depend on that scheduling.
function sortStable(entries) {
  return [...entries].sort((a, b) => JSON.stringify([a.name, a.args ?? a.fileChange ?? a.summary]) < JSON.stringify([b.name, b.args ?? b.fileChange ?? b.summary]) ? -1 : 1);
}

async function waitForPlan(events, status) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const found = events.find((event) => event.type === 'plan:update' && event.plan?.status === status);
    if (found) return found.plan;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`plan with status ${status} never arrived`);
}

function normalizeRequest(payload) {
  const messages = Array.isArray(payload.messages) ? payload.messages : [];
  let lastUserImageParts = 0;
  for (let index = messages.length - 1; index >= 0; index--) {
    if (messages[index]?.role !== 'user') continue;
    const content = messages[index].content;
    lastUserImageParts = Array.isArray(content)
      ? content.filter((part) => part?.type === 'image_url').length
      : 0;
    break;
  }
  return {
    model: payload.model,
    stream: payload.stream,
    messageRoles: messages.map((message) => message.role),
    toolNames: Array.isArray(payload.tools)
      ? payload.tools.map((tool) => tool?.function?.name || tool?.name || '').filter(Boolean).sort()
      : [],
    lastUserImageParts
  };
}

function stripVolatile(event) {
  const copy = JSON.parse(JSON.stringify(event || {}));
  delete copy.sessionId;
  if (copy.args?.path) copy.args.path = String(copy.args.path).replace(/\\/g, '/');
  if (copy.args?.url) copy.args.url = normalizeFixtureUrl(copy.args.url);
  return copy;
}

function normalizeFixtureUrl(value) {
  return String(value || '').replace(/127\.0\.0\.1:\d+/g, '127.0.0.1:[PORT]');
}

function containsLeakedToolMarkup(text) {
  return /<\/?(?:invoke|tool_calls?|app_skill)\b/i.test(String(text || ''));
}

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exit(1);
});
