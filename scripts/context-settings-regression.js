#!/usr/bin/env node
/*
 * Regression harness for the context manager: preset normalization
 * (settings.js) and the model-registration overrides (makeProviderModel).
 */

const assert = require('node:assert/strict');
const { normalizeContextManagement } = require('../src/main/settings.js');
const { __testing } = require('../src/main/pi-sdk-session-manager.js');

function main() {
  // Preset normalization.
  assert.deepEqual(normalizeContextManagement({}), { preset: 'auto', contextWindow: null, maxTokens: null });
  assert.deepEqual(normalizeContextManagement({ preset: '128k' }), { preset: '128k', contextWindow: null, maxTokens: null });
  assert.deepEqual(normalizeContextManagement({ preset: '256k', maxTokens: 8192 }), { preset: '256k', contextWindow: null, maxTokens: 8192 });
  assert.deepEqual(normalizeContextManagement({ preset: 'bogus' }).preset, 'auto');
  assert.deepEqual(normalizeContextManagement({ preset: 'custom' }), { preset: 'custom', contextWindow: null, maxTokens: null });
  assert.deepEqual(normalizeContextManagement({ preset: 'custom', contextWindow: 99999, maxTokens: 99 }).maxTokens, 1024, 'maxTokens clamps to floor');
  assert.deepEqual(normalizeContextManagement({ preset: 'custom', contextWindow: 9999999 }).contextWindow, 2000000, 'window clamps to ceiling');
  assert.deepEqual(normalizeContextManagement(null, { preset: '256k' }).preset, '256k', 'fallback honored');

  // Model registration honors the overrides.
  const auto = __testing.makeProviderModel('qwen3.6-35b-a3b', 'openai', null);
  assert.equal(auto.contextWindow, 131072);
  assert.equal(auto.maxTokens, 16384);

  const at128 = __testing.makeProviderModel('qwen3.6-35b-a3b', 'openai', { preset: '128k' });
  assert.equal(at128.contextWindow, 131072);

  const bigModel = __testing.makeProviderModel('gpt-4.1', 'openai', { preset: '128k' });
  assert.equal(bigModel.contextWindow, 131072, 'preset caps a 1M-window model');

  const at256 = __testing.makeProviderModel('qwen3.6-35b-a3b', 'openai', { preset: '256k', maxTokens: 32768 });
  assert.equal(at256.contextWindow, 262144, 'preset raises the default window');
  assert.equal(at256.maxTokens, 32768);

  const custom = __testing.makeProviderModel('qwen3.6-35b-a3b', 'openai', { preset: 'custom', contextWindow: 200000, maxTokens: 4096 });
  assert.equal(custom.contextWindow, 200000);
  assert.equal(custom.maxTokens, 4096);

  const customNoWindow = __testing.makeProviderModel('qwen3.6-35b-a3b', 'openai', { preset: 'custom', maxTokens: 4096 });
  assert.equal(customNoWindow.contextWindow, 131072, 'custom without a window falls back to the catalog');
  assert.equal(customNoWindow.maxTokens, 4096);

  // Vision capability is untouched by context overrides.
  assert.deepEqual(__testing.makeProviderModel('qwen2.5-vl-7b', 'openai', { preset: '256k' }).input, ['text', 'image']);

  console.log('context settings regression passed');
}

try {
  main();
} catch (error) {
  console.error(error?.stack || error);
  process.exit(1);
}
