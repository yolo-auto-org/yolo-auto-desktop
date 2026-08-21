#!/usr/bin/env node
/*
 * Regression harness for YOLO Auto's per-model capability table
 * (src/main/model-catalog.js): family pattern matching, context windows,
 * max-token sizing for 1M-window models, and the frozen fallback export.
 */

const assert = require('node:assert/strict');
const {
  resolveModelCapabilities,
  DEFAULT_MODEL_CAPABILITIES
} = require('../src/main/model-catalog.js');

function expectCaps(modelId, contextWindow, maxTokens, input, label) {
  const caps = resolveModelCapabilities(modelId);
  assert.deepEqual(
    caps,
    { contextWindow, maxTokens, input },
    `unexpected capabilities for ${label || modelId}`
  );
  return caps;
}

async function main() {
  // Qwen text vs vision split.
  expectCaps('Qwen3.6-35B-A3B', 131072, 16384, ['text']);
  expectCaps('qwen2.5-72b-instruct', 131072, 16384, ['text']);
  expectCaps('qwen2.5-vl-72b', 131072, 16384, ['text', 'image']);
  expectCaps('qvq-72b-instruct', 131072, 16384, ['text', 'image']);
  expectCaps('minicpm-vl-2', 131072, 16384, ['text', 'image']);
  expectCaps('my-model-vision-pro', 131072, 16384, ['text', 'image']);

  // OpenAI families.
  expectCaps('gpt-4o', 128000, 16384, ['text', 'image']);
  expectCaps('gpt-4o-mini', 128000, 16384, ['text', 'image']);
  expectCaps('gpt-4.1', 1000000, 32768, ['text', 'image']);
  expectCaps('gpt-4.1-mini', 1000000, 32768, ['text', 'image']);
  expectCaps('gpt-5', 400000, 16384, ['text', 'image']);
  expectCaps('gpt-5-mini', 400000, 16384, ['text', 'image']);
  expectCaps('o3-mini', 200000, 16384, ['text', 'image']);
  expectCaps('o4-mini', 200000, 16384, ['text', 'image']);

  // Anthropic / Google.
  expectCaps('claude-sonnet-4', 200000, 16384, ['text', 'image']);
  expectCaps('claude-3-5-haiku', 200000, 16384, ['text', 'image']);
  expectCaps('gemini-2.0-flash', 1000000, 32768, ['text', 'image']);
  expectCaps('gemini-1.5-pro', 1000000, 32768, ['text', 'image']);

  // Text-only open models.
  expectCaps('deepseek-chat', 128000, 16384, ['text']);
  expectCaps('llama-3.1-70b', 128000, 16384, ['text']);

  // Fallback for unknown ids.
  expectCaps('totally-unknown', 131072, 16384, ['text']);
  expectCaps('', 131072, 16384, ['text'], 'empty id');
  expectCaps(null, 131072, 16384, ['text'], 'null id');

  // Ids are trimmed and lowercased before matching.
  expectCaps('  QWEN2.5-VL-72B ', 131072, 16384, ['text', 'image'], 'unnormalized vision id');
  expectCaps('\tGPT-4O-MINI\n', 128000, 16384, ['text', 'image'], 'unnormalized gpt-4o id');

  // The fallback export is a frozen deep copy.
  assert.ok(Object.isFrozen(DEFAULT_MODEL_CAPABILITIES), 'fallback object must be frozen');
  assert.ok(Object.isFrozen(DEFAULT_MODEL_CAPABILITIES.input), 'fallback input array must be frozen');
  assert.deepEqual(DEFAULT_MODEL_CAPABILITIES, {
    contextWindow: 131072,
    maxTokens: 16384,
    input: ['text']
  });

  // Resolved capabilities are fresh copies: mutating a result must never
  // corrupt the shared table.
  const result = resolveModelCapabilities('totally-unknown');
  result.contextWindow = 1;
  result.input.push('video');
  assert.equal(DEFAULT_MODEL_CAPABILITIES.contextWindow, 131072);
  assert.deepEqual(DEFAULT_MODEL_CAPABILITIES.input, ['text']);
  expectCaps('totally-unknown', 131072, 16384, ['text'], 'table after external mutation');

  console.log('model-catalog regression passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
