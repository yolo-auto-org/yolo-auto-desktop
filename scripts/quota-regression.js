#!/usr/bin/env node
/*
 * Regression harness for plan-aware concurrency (src/main/quota.js):
 * unit tiers, budget capping, FIFO admission, streaming-held reservations,
 * fetch gating scope, and manual-mode bypass.
 */

const assert = require('node:assert/strict');
const {
  QuotaManager,
  unitsForEstimatedTokens,
  estimatePromptTokens,
  planUnitBudget,
  normalizeQuotaSettings,
  parseUsagePayload,
  wrapFetchWithQuota
} = require('../src/main/quota.js');

function managerFor(settings, changes = []) {
  let current = settings;
  const manager = new QuotaManager({
    getSettings: () => current,
    onChange: (snapshot) => changes.push(snapshot)
  });
  manager.__setSettings = (next) => { current = next; };
  return manager;
}

async function waitFor(condition, { tries = 100 } = {}) {
  for (let i = 0; i < tries; i++) {
    if (condition()) return true;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return condition();
}

async function main() {
  // Unit tiers match the proxy's prompt-size cost table exactly.
  assert.equal(unitsForEstimatedTokens(1), 1);
  assert.equal(unitsForEstimatedTokens(32_768), 1);
  assert.equal(unitsForEstimatedTokens(32_769), 2);
  assert.equal(unitsForEstimatedTokens(98_304), 2);
  assert.equal(unitsForEstimatedTokens(98_305), 3);
  assert.equal(unitsForEstimatedTokens(131_072), 3);
  assert.equal(unitsForEstimatedTokens(10_000_000), 3, 'oversized prompts stay at the top tier');

  // Estimation covers messages + tool schemas conservatively.
  const smallBody = { messages: [{ role: 'user', content: 'hi' }] };
  const bigBody = {
    messages: [{ role: 'user', content: 'x'.repeat(95_000 * 4) }],
    tools: [{ function: { parameters: { huge: 'y'.repeat(8_000 * 4) } } }]
  };
  assert.equal(unitsForEstimatedTokens(estimatePromptTokens(smallBody)), 1);
  assert.equal(unitsForEstimatedTokens(estimatePromptTokens(bigBody)), 3);
  assert.ok(estimatePromptTokens({}) >= 1, 'empty bodies still estimate ≥1 token');

  // Plan budgets and normalization.
  assert.equal(planUnitBudget('starter'), 1);
  assert.equal(planUnitBudget('builder'), 2);
  assert.equal(planUnitBudget('pro'), 4);
  assert.equal(planUnitBudget('custom', 6), 6);
  assert.equal(planUnitBudget('custom', 99), 16, 'custom units clamp to 16');
  assert.deepEqual(normalizeQuotaSettings(undefined), { mode: 'auto', plan: 'auto-detect', customUnits: 2 });
  assert.equal(normalizeQuotaSettings({ mode: 'weird', plan: 'nope' }).mode, 'auto');

  // A 3-unit prompt on Starter caps to the budget: every valid request fits.
  const starter = managerFor({ quota: { mode: 'auto', plan: 'starter' } });
  assert.equal(starter.budget(), 1);
  const capped = await starter.acquire(estimatePromptTokens(bigBody), 'big-on-starter');
  assert.equal(starter.active.get(capped).units, 1, 'reservation capped to Starter budget');
  assert.equal(starter.snapshot().activeUnits, 1);

  // Pro: 3-unit prompt + 1-unit prompt fit; a second 3-unit waits, FIFO.
  const pro = managerFor({ quota: { mode: 'auto', plan: 'pro' } });
  assert.equal(pro.budget(), 4);
  const bigUnits = unitsForEstimatedTokens(estimatePromptTokens(bigBody));
  assert.equal(bigUnits, 3);

  const a = await pro.acquire(estimatePromptTokens(bigBody), 'a');
  const b = await pro.acquire(estimatePromptTokens(smallBody), 'b');
  assert.equal(pro.snapshot().activeUnits, 4, '3u + 1u fills Pro');

  let cResolved = false;
  let dResolved = false;
  const cPromise = pro.acquire(estimatePromptTokens(bigBody), 'c').then((id) => { cResolved = true; return id; });
  const dPromise = pro.acquire(estimatePromptTokens(smallBody), 'd').then((id) => { dResolved = true; return id; });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(pro.snapshot().queued, 2);
  assert.equal(cResolved, false, 'second 3u cannot start beside a 3u+1u run');
  assert.equal(dResolved, false, 'FIFO: nothing starts while an older request waits');

  pro.release(a); // frees 3 units → c (3u) admits, d (1u) still waits.
  assert.ok(await waitFor(() => cResolved), 'c admitted after a released');
  assert.equal(dResolved, false, 'd still waits: only 1 unit free');
  pro.release(b); // frees 1 → d admits.
  assert.ok(await waitFor(() => dResolved), 'd admitted after b released');
  const c = await cPromise;
  const d = await dPromise;
  pro.release(c);
  pro.release(d);
  assert.equal(pro.snapshot().activeUnits, 0);

  // Auto-detect: budget follows the plan reported by /usage.
  const detect = managerFor({ quota: { mode: 'auto', plan: 'auto-detect' }, apiBaseUrl: 'https://yolo-auto.com/v1', apiKey: 'k' });
  assert.equal(detect.budget(), 2, 'undetected assumes Builder');
  detect.usage = { plan: 'pro', requests: 12, tokens: 3456 };
  assert.equal(detect.budget(), 4, 'detected Pro upgrades the budget');
  assert.match(detect.planLabel(), /Pro \(detected\)/);

  // Usage payload parsing is defensive across plausible shapes.
  assert.equal(parseUsagePayload({ plan: 'Builder' }).plan, 'builder');
  assert.equal(parseUsagePayload({ tier: 'pro' }).plan, 'pro');
  assert.equal(parseUsagePayload({ project: { plan: 'Starter' } }).plan, 'starter');
  assert.equal(parseUsagePayload({ nothing: true }).plan, null);
  assert.equal(parseUsagePayload(null), null);

  // The live /v1/usage shape: plan at project.planId, budget as a unit count.
  const livePayload = {
    object: 'usage',
    project: { planId: 'pro', maxConcurrency: 4, concurrencySlots: 4, name: 'MIRACUVES SOLUTIONS' },
    usage: { day: { requests: 128, totalTokens: 10_373_291 } }
  };
  const liveParsed = parseUsagePayload(livePayload);
  assert.equal(liveParsed.plan, 'pro');
  assert.equal(liveParsed.units, 4);
  assert.equal(liveParsed.requests, 128);
  assert.equal(liveParsed.tokens, 10_373_291);
  assert.equal(liveParsed.projectName, 'MIRACUVES SOLUTIONS');
  const liveBudget = managerFor({ quota: { mode: 'auto', plan: 'auto-detect' } });
  liveBudget.usage = liveParsed;
  assert.equal(liveBudget.budget(), 4, 'reported unit count wins over the plan-name map');

  // Manual mode bypasses the ledger entirely.
  const manual = managerFor({ quota: { mode: 'manual' } });
  assert.equal(manual.budget(), null);
  const m1 = await manual.acquire(estimatePromptTokens(bigBody));
  const m2 = await manual.acquire(estimatePromptTokens(bigBody));
  assert.equal(manual.snapshot().activeUnits, 0, 'manual holds no units');
  manual.release(m1);
  manual.release(m2);

  // Fetch gate: only POST */chat/completions on the configured origin waits.
  let gated = 0;
  const innerCalls = [];
  const quotaForFetch = managerFor({ quota: { mode: 'auto', plan: 'starter' } });
  const gatedFetch = wrapFetchWithQuota(
    async (input, init) => {
      innerCalls.push(String(input));
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"ok":true}'));
          controller.close();
        }
      });
      return new Response(body, { status: 200 });
    },
    quotaForFetch,
    { resolveBaseUrl: () => 'https://yolo-auto.com/v1' }
  );

  const otherResponse = await gatedFetch('https://elsewhere.example/v1/chat/completions', { method: 'POST', body: '{}' });
  assert.ok(otherResponse.ok);
  assert.equal(innerCalls.length, 1, 'non-yolo origin passes straight through');

  const gatedResponse = await gatedFetch('https://yolo-auto.com/v1/chat/completions', {
    method: 'POST',
    body: JSON.stringify(smallBody)
  });
  gated += 1;
  assert.ok(gatedResponse.ok);
  assert.equal(quotaForFetch.snapshot().activeUnits, 1, 'streaming holds its reservation');
  await gatedResponse.text();
  assert.equal(quotaForFetch.snapshot().activeUnits, 0, 'reservation released when the stream ends');

  await gatedFetch('https://yolo-auto.com/v1/models', { method: 'GET' });
  assert.equal(gated, 1, 'GET /models never gates');

  // Failed dispatch releases immediately.
  const failing = wrapFetchWithQuota(
    async () => { throw new Error('network down'); },
    quotaForFetch,
    { resolveBaseUrl: () => 'https://yolo-auto.com/v1' }
  );
  await assert.rejects(() => failing('https://yolo-auto.com/v1/chat/completions', { method: 'POST', body: '{}' }), /network down/);
  assert.equal(quotaForFetch.snapshot().activeUnits, 0, 'failed dispatch releases units');

  console.log('quota regression: all assertions passed');
}

main().catch((error) => {
  console.error('quota regression failed:', error);
  process.exit(1);
});
