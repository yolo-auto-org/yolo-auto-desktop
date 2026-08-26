'use strict';

// Per-model capability table used to size requests before they are sent:
// context window ceilings, max output tokens, and whether the model accepts
// image input. Pattern-matched on the (lowercased, trimmed) model id so it
// keeps working for unseen point releases in a known family.

const DEFAULT_MODEL_CAPABILITIES = Object.freeze({
  contextWindow: 131072,
  maxTokens: 16384,
  input: Object.freeze(['text'])
});

function makeCapabilities(contextWindow, vision) {
  return {
    contextWindow,
    maxTokens: contextWindow >= 1000000 ? 32768 : 16384,
    input: vision ? ['text', 'image'] : ['text']
  };
}

// Fresh, mutable copy of the frozen fallback so callers can never corrupt the
// shared table through a resolved result.
function defaultCapabilities() {
  return {
    contextWindow: DEFAULT_MODEL_CAPABILITIES.contextWindow,
    maxTokens: DEFAULT_MODEL_CAPABILITIES.maxTokens,
    input: DEFAULT_MODEL_CAPABILITIES.input.slice()
  };
}

function resolveModelCapabilities(modelId) {
  const id = String(modelId == null ? '' : modelId).trim().toLowerCase();

  // Vision-capable families first so `qwen2.5-vl` never falls through to the
  // plain-text qwen rule.
  if (/^qwen/.test(id) && /vl/.test(id)) return makeCapabilities(131072, true);
  if (/^qvq/.test(id)) return makeCapabilities(131072, true);
  if (/(?:^|[-_.])vl(?:[-_.]|$)/.test(id) || /vision/.test(id)) return makeCapabilities(131072, true);

  if (/^qwen/.test(id)) return makeCapabilities(131072, false);
  if (/^gpt-4o/.test(id)) return makeCapabilities(128000, true);
  if (/^gpt-4\.1/.test(id)) return makeCapabilities(1000000, true);
  if (/^gpt-5/.test(id)) return makeCapabilities(400000, true);
  if (/^o3/.test(id) || /^o4/.test(id)) return makeCapabilities(200000, true);
  if (/^claude-/.test(id)) return makeCapabilities(200000, true);
  if (/^gemini-/.test(id)) return makeCapabilities(1000000, true);
  if (/^deepseek/.test(id)) return makeCapabilities(128000, false);
  if (/^llama/.test(id)) return makeCapabilities(128000, false);

  return defaultCapabilities();
}

module.exports = {
  resolveModelCapabilities,
  DEFAULT_MODEL_CAPABILITIES
};
