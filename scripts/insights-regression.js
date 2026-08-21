#!/usr/bin/env node
/*
 * Regression harness for the 0.10.0 insights features: Qwen-Sharp client
 * splice, smart context reserve, and peak usage hours.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { normalizeSharpMode, normalizeSmartContext } = require('../src/main/settings.js');
const { PiSdkSessionManager, __testing } = require('../src/main/pi-sdk-session-manager.js');

async function main() {
  // --- Sharp mode normalization ---
  assert.equal(normalizeSharpMode('on'), 'on');
  assert.equal(normalizeSharpMode('sharp'), 'on');
  assert.equal(normalizeSharpMode('1'), 'on');
  assert.equal(normalizeSharpMode('off'), 'off');
  assert.equal(normalizeSharpMode(undefined, 'on'), 'on');
  assert.equal(normalizeSharpMode('bogus'), 'off');

  assert.equal(normalizeSmartContext(undefined), true);
  assert.equal(normalizeSmartContext('false'), false);
  assert.equal(normalizeSmartContext(false), false);
  assert.equal(normalizeSmartContext('bogus', false), false);

  // --- Sharp splice in the system prompt ---
  const base = __testing.buildYoloDesktopSystemPrompt({ sharpMode: 'off' }, '', '');
  const sharp = __testing.buildYoloDesktopSystemPrompt({ sharpMode: 'on' }, '', '');
  assert.ok(!base.includes('sharp mode'), 'off adds no splice');
  assert.ok(sharp.includes('Answer style (sharp mode)'), 'on appends the splice');
  assert.ok(sharp.includes('Lead with the answer'), 'splice carries the terseness contract');
  assert.ok(sharp.length > base.length, 'splice is additive, never replacing');

  // --- Smart reserve ---
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'yolo-insights-'));
  const manager = new PiSdkSessionManager({
    userDataDir: path.join(tempRoot, 'user-data'),
    agentDir: path.join(tempRoot, 'agent'),
    getSettings: () => ({ smartContext: true, compaction: { enabled: true, reserveTokens: 32000, keepRecentTokens: 20000 } }),
    getDefaultWorkspaceRoot: () => tempRoot,
    emit: () => {},
    requestCommandApproval: async () => false,
    log: () => {}
  });

  const baseCompaction = { enabled: true, reserveTokens: 32000, keepRecentTokens: 20000 };
  assert.equal(__testing.applySmartReserve.call(manager, baseCompaction, 'qwen3.6-35b-a3b'), baseCompaction, 'no history → unchanged');

  manager.recentTurnTokens = [20000, 25000];
  const boosted = __testing.applySmartReserve.call(manager, baseCompaction, 'qwen3.6-35b-a3b');
  assert.equal(boosted.reserveTokens, 45000, 'avg×2 grows the reserve (22500×2), still under the cap');

  // Cap at 60% of the window (131072 × 0.6 = 78643).
  manager.recentTurnTokens = [200000, 200000, 200000];
  const capped = __testing.applySmartReserve.call(manager, baseCompaction, 'qwen3.6-35b-a3b');
  assert.equal(capped.reserveTokens, 78643, 'reserve caps at 60% of the window');

  // Disabled → untouched.
  manager.getSettings = () => ({ smartContext: false, compaction: baseCompaction });
  assert.equal(__testing.applySmartReserve.call(manager, baseCompaction, 'qwen3.6-35b-a3b'), baseCompaction, 'smart off → unchanged');

  // --- Peak usage hours ---
  manager.getSettings = () => ({});
  manager.recordUsageHour(1000);
  manager.recordUsageHour(2500);
  const insights = manager.getUsageInsights();
  const hour = new Date().getHours();
  assert.equal(insights.histogram.length, 24);
  const current = insights.histogram[hour];
  assert.equal(current.runs, 2);
  assert.equal(current.tokens, 3500);
  assert.equal(insights.totalRuns, 2);
  assert.ok(insights.peakHours.length >= 1 && insights.peakHours[0].hour === hour, 'current hour is the detected peak');
  assert.equal(manager.loadUsageHours()[hour].tokens, 3500, 'persisted to disk');

  fs.rmSync(tempRoot, { recursive: true, force: true });
  console.log('insights regression passed');
}

main().catch((error) => {
  console.error(error?.stack || error);
  process.exit(1);
});
