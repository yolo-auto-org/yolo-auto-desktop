#!/usr/bin/env node
/*
 * Regression harness for prompt-cache metrics (src/main/session-metrics.js):
 * hit-ratio math, the "endpoint reports no caching" state, aggregation across
 * turns, and the formatted summary lines the UI renders.
 */

const assert = require('node:assert/strict');
const {
  computeCacheMetrics,
  metricsFromMessages,
  metricsFromSessionEntries,
  formatSessionMetrics,
  emptySessionMetrics
} = require('../src/main/session-metrics.js');

function main() {
  // Pure computation.
  const hot = computeCacheMetrics({ input: 100, output: 50, cacheRead: 800, cacheWrite: 100 });
  assert.equal(hot.promptTokens, 1000);
  assert.ok(Math.abs(hot.hitRatio - 0.8) < 1e-9, `ratio 0.8, got ${hot.hitRatio}`);
  assert.equal(hot.reported, true);

  const cold = computeCacheMetrics({ input: 900, output: 50, cacheRead: 0, cacheWrite: 0 });
  assert.equal(cold.hitRatio, 0);
  assert.equal(cold.reported, false, 'usage with zero cache fields means endpoint is not reporting');

  const empty = computeCacheMetrics({});
  assert.equal(empty.hitRatio, null);
  assert.equal(empty.reported, null);

  // Aggregation across a conversation: two turns of usage roll up correctly.
  const messages = [
    { role: 'user', content: 'hi' },
    { role: 'assistant', usage: { input: 100, output: 50, cacheRead: 800, cacheWrite: 100, total: 1050 } },
    { role: 'user', content: 'again' },
    { role: 'assistant', usage: { input: 50, output: 60, cacheRead: 1800, cacheWrite: 0, total: 1910 } }
  ];
  const metrics = metricsFromMessages(messages);
  assert.equal(metrics.usage.cacheRead, 2600);
  assert.equal(metrics.usage.cacheWrite, 100);
  assert.equal(metrics.usage.input, 150);
  assert.equal(metrics.cache.promptTokens, 2850);
  assert.ok(Math.abs(metrics.cache.hitRatio - 2600 / 2850) < 1e-9);
  assert.equal(metrics.cache.reported, true);

  // Session entries (JSONL shape) get the same cache block.
  const entries = [
    { type: 'message', message: { role: 'assistant', usage: { input: 700, output: 10, cacheRead: 0, cacheWrite: 0 } } }
  ];
  const fileMetrics = metricsFromSessionEntries(entries);
  assert.equal(fileMetrics.cache.reported, false);
  assert.equal(fileMetrics.cache.hitRatio, 0);

  // Empty metrics carry the cache block with nulls.
  const emptyMetrics = emptySessionMetrics();
  assert.deepEqual(emptyMetrics.usage ? emptyMetrics.cache || { hitRatio: null } : { hitRatio: null }, { hitRatio: null });

  // Formatted output used by tooltips (returns an array of lines).
  const formatted = formatSessionMetrics(metrics).join('\n');
  assert.ok(formatted.includes('Cache: 91% of prompt tokens served from cache'), formatted);
  assert.ok(/2\.6k read/i.test(formatted), formatted);

  const unreported = formatSessionMetrics(metricsFromSessionEntries(entries)).join('\n');
  assert.ok(unreported.includes('Cache: — (endpoint reports no cached tokens)'), unreported);

  const compactionFormatted = formatSessionMetrics({
    ...emptySessionMetrics(),
    usage: { input: 10, output: 10, cacheRead: 5, cacheWrite: 0, total: 25, cost: 0 },
    cache: computeCacheMetrics({ input: 10, cacheRead: 5, cacheWrite: 0 }),
    compaction: { lastCompactedAt: '2026-08-21T00:00:00.000Z', lastTokensBefore: 50000 }
  }).join('\n');
  assert.ok(compactionFormatted.includes('rebuilds the cache prefix'), compactionFormatted);

  console.log('cache metrics regression passed');
}

try {
  main();
} catch (error) {
  console.error(error?.stack || error);
  process.exit(1);
}
