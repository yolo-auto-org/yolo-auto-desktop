/*
 * Plan-aware concurrency for the yolo-auto.com proxy.
 *
 * The proxy reserves "concurrent units" per request: prompt size decides the
 * cost (1u ≤ 32,768 est. tokens, 2u ≤ 98,304, 3u ≤ 131,072), every valid
 * request still fits its plan (reservation capped to the budget), and a
 * request only starts when `active reserved + new ≤ project budget` with no
 * older request waiting ahead. Streaming holds units until the stream ends.
 *
 * QuotaManager tracks the unit ledger locally so the desktop never dispatches
 * a request the proxy would queue behind the project's own budget. Auto mode
 * derives the budget from the plan (fetched from GET /v1/usage when possible);
 * manual mode bypasses the unit math and uses the plain session limit.
 */

const PLAN_UNIT_BUDGETS = { starter: 1, builder: 2, pro: 4 };
const CUSTOM_UNITS_MIN = 1;
const CUSTOM_UNITS_MAX = 16;
// While auto-detect has not answered yet, assume Builder: overshooting only
// queues at the proxy; undersershooting kills parallelism for no reason.
const UNDETECTED_PLAN = 'builder';

const UNIT_TIERS = [
  { maxTokens: 32_768, units: 1 },
  { maxTokens: 98_304, units: 2 },
  { maxTokens: 131_072, units: 3 }
];

// Conservative chars-per-token for a pre-dispatch estimate of the serialized
// request (messages + tool schemas + response formats), as the proxy does.
const CHARS_PER_TOKEN = 4;

function unitsForEstimatedTokens(estimatedTokens) {
  const tokens = Number(estimatedTokens) || 0;
  for (const tier of UNIT_TIERS) {
    if (tokens <= tier.maxTokens) return tier.units;
  }
  return UNIT_TIERS[UNIT_TIERS.length - 1].units;
}

function estimatePromptTokens(body) {
  const parts = [
    body?.messages,
    body?.tools,
    body?.tool_choice,
    body?.response_format
  ].filter((part) => part !== undefined && part !== null);
  const chars = parts.reduce((sum, part) => sum + JSON.stringify(part).length, 0);
  return Math.max(1, Math.ceil(chars / CHARS_PER_TOKEN));
}

function planUnitBudget(plan, customUnits) {
  if (Object.prototype.hasOwnProperty.call(PLAN_UNIT_BUDGETS, plan)) return PLAN_UNIT_BUDGETS[plan];
  if (plan === 'custom') {
    const units = Math.round(Number(customUnits));
    if (!Number.isFinite(units)) return PLAN_UNIT_BUDGETS[UNDETECTED_PLAN];
    return Math.min(CUSTOM_UNITS_MAX, Math.max(CUSTOM_UNITS_MIN, units));
  }
  return null;
}

function normalizeQuotaSettings(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const mode = value.mode === 'manual' ? 'manual' : 'auto';
  const plan = ['auto-detect', 'starter', 'builder', 'pro', 'custom'].includes(value.plan)
    ? value.plan
    : 'auto-detect';
  const customUnits = Math.min(CUSTOM_UNITS_MAX, Math.max(CUSTOM_UNITS_MIN, Math.round(Number(value.customUnits) || 2)));
  return { mode, plan, customUnits };
}

// GET /v1/usage returns request/token/quota metadata for the key. The live
// shape carries the plan at project.planId and the unit budget directly as
// project.maxConcurrency / concurrencySlots; fall back to plan-name matching
// for other compatible deployments.
function parseUsagePayload(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const project = payload.project && typeof payload.project === 'object' ? payload.project : {};
  const planRaw = project.planId ?? payload.plan ?? payload.tier ?? project.plan ?? payload.quota?.plan;
  const planMatch = String(planRaw || '').toLowerCase().match(/starter|builder|pro/);
  const plan = planMatch ? planMatch[0] : null;
  const unitsRaw = Number(project.maxConcurrency ?? project.concurrencySlots);
  const units = Number.isFinite(unitsRaw) && unitsRaw >= 1 ? Math.min(CUSTOM_UNITS_MAX, Math.round(unitsRaw)) : null;
  const day = payload.usage && typeof payload.usage === 'object' && payload.usage.day && typeof payload.usage.day === 'object'
    ? payload.usage.day
    : {};
  const requests = day.requests ?? payload.requests ?? null;
  const tokens = day.totalTokens ?? payload.tokens ?? null;
  const projectName = project.name || null;
  return { plan, units, requests, tokens, projectName, raw: payload };
}

let quotaSequence = 0;

class QuotaManager {
  constructor({ getSettings, log = () => {}, onChange = null } = {}) {
    this.getSettings = typeof getSettings === 'function' ? getSettings : () => ({});
    this.log = log;
    this.onChange = onChange;
    this.active = new Map(); // reservationId → { units, label }
    this.waiters = []; // FIFO: { id, units, label, resolve }
    this.usage = null; // last parsed /v1/usage payload
    this.usageError = null;
    this.usageFetchedAt = null;
    this.fetchUsageInFlight = null;
  }

  settings() {
    return normalizeQuotaSettings(this.getSettings()?.quota);
  }

  // The unit budget actually enforced in auto mode. Auto-detect prefers the
  // unit count the API reports for the project, then the plan name, then the
  // fallback plan until /usage answers.
  budget() {
    const quota = this.settings();
    if (quota.mode === 'manual') return null;
    if (quota.plan === 'auto-detect') {
      if (this.usage?.units) return this.usage.units;
      const detected = planUnitBudget(this.usage?.plan || '');
      return detected ?? planUnitBudget(UNDETECTED_PLAN);
    }
    return planUnitBudget(quota.plan, quota.customUnits) ?? planUnitBudget(UNDETECTED_PLAN);
  }

  planLabel() {
    const quota = this.settings();
    if (quota.mode === 'manual') return 'Manual';
    if (quota.plan === 'auto-detect') {
      if (this.usage?.plan) return `${this.usage.plan[0].toUpperCase()}${this.usage.plan.slice(1)} (detected)`;
      return this.usageError ? 'Not detected — assuming Builder' : 'Detecting… assuming Builder';
    }
    if (quota.plan === 'custom') return `Custom (${quota.customUnits} units)`;
    return `${quota.plan[0].toUpperCase()}${quota.plan.slice(1)}${quota.plan === 'auto-detect' ? '' : ''}`;
  }

  activeUnits() {
    let total = 0;
    for (const reservation of this.active.values()) total += reservation.units;
    return total;
  }

  admitWaiters() {
    // Strict FIFO: nothing starts while an older request is still waiting,
    // mirroring the proxy's own queue discipline.
    while (this.waiters.length > 0) {
      const next = this.waiters[0];
      if (this.activeUnits() + next.units > (this.budget() || 0)) break;
      this.waiters.shift();
      this.active.set(next.id, { units: next.units, label: next.label });
      next.resolve(next.id);
    }
    this.notify();
  }

  acquire(estimatedTokens, label = 'request') {
    const quota = this.settings();
    const id = `quota-${++quotaSequence}`;
    if (quota.mode === 'manual') {
      this.active.set(id, { units: 0, label });
      this.notify();
      return Promise.resolve(id);
    }
    const budget = this.budget() || 1;
    const units = Math.min(unitsForEstimatedTokens(estimatedTokens), budget);
    if (this.waiters.length === 0 && this.activeUnits() + units <= budget) {
      this.active.set(id, { units, label });
      this.notify();
      return Promise.resolve(id);
    }
    return new Promise((resolve) => {
      this.waiters.push({ id, units, label, resolve });
      this.notify();
    });
  }

  release(id) {
    if (!this.active.delete(id)) return;
    this.admitWaiters();
  }

  notify() {
    if (typeof this.onChange === 'function') {
      try { this.onChange(this.snapshot()); } catch (error) { this.log('warn', 'quota:notify-failed', { error: error?.message }); }
    }
  }

  snapshot() {
    const budget = this.budget();
    return {
      mode: this.settings().mode,
      plan: this.settings().plan,
      customUnits: this.settings().customUnits,
      planLabel: this.planLabel(),
      budget,
      activeUnits: this.activeUnits(),
      activeCount: this.active.size,
      queued: this.waiters.length,
      usage: this.usage,
      usageError: this.usageError,
      usageFetchedAt: this.usageFetchedAt
    };
  }

  async fetchUsage({ baseUrl, apiKey } = {}) {
    const settings = this.getSettings() || {};
    const root = String(baseUrl || settings.apiBaseUrl || '').trim().replace(/\/+$/, '');
    const key = String(apiKey || settings.apiKey || '').trim();
    if (!root || !key) {
      this.usageError = 'API key or base URL not set';
      this.notify();
      return this.snapshot();
    }
    if (this.fetchUsageInFlight) return this.fetchUsageInFlight;

    this.fetchUsageInFlight = (async () => {
      try {
        const response = await globalThis.__yoloQuotaFetch(root + '/usage', {
          method: 'GET',
          headers: { Authorization: `Bearer ${key}` }
        });
        if (!response.ok) throw new Error(`GET /usage → ${response.status}`);
        const parsed = parseUsagePayload(await response.json());
        if (!parsed) throw new Error('Unreadable /usage payload');
        this.usage = parsed;
        this.usageError = null;
        this.usageFetchedAt = new Date().toISOString();
        this.log('info', 'quota:usage-fetched', { plan: parsed.plan || 'unknown' });
      } catch (error) {
        this.usageError = error?.message || String(error);
        this.log('warn', 'quota:usage-failed', { error: this.usageError });
      } finally {
        this.fetchUsageInFlight = null;
        // A newly detected (or cleared) plan can admit queued requests.
        this.admitWaiters();
        this.notify();
      }
      return this.snapshot();
    })();

    return this.fetchUsageInFlight;
  }
}

// Wrap a fetch so chat-completions calls to the configured yolo endpoint pass
// through the unit gate. Units release when the response body finishes, fails,
// or is cancelled — streaming holds them until the stream ends, like the proxy.
function wrapFetchWithQuota(innerFetch, quotaManager, { resolveBaseUrl = () => '' } = {}) {
  return async function quotaGatedFetch(input, init) {
    const url = typeof input === 'string' ? input : input?.url || String(input);
    const method = (init?.method || (typeof input !== 'string' && input?.method) || 'GET').toUpperCase();
    let origin = '';
    try { origin = new URL(url, resolveBaseUrl() || undefined).origin; } catch { origin = ''; }
    let baseOrigin = '';
    try { baseOrigin = new URL(resolveBaseUrl()).origin; } catch { baseOrigin = ''; }

    const isChatCompletion = method === 'POST' && /\/chat\/completions\/?$/.test(new URL(url, 'https://x.invalid').pathname || '');
    if (!isChatCompletion || !origin || !baseOrigin || origin !== baseOrigin) {
      return innerFetch(input, init);
    }

    let body = null;
    try { body = typeof init?.body === 'string' ? JSON.parse(init.body) : null; } catch { body = null; }
    const reservation = await quotaManager.acquire(
      estimatePromptTokens(body),
      body?.model || 'chat-completions'
    );

    let response;
    try {
      response = await innerFetch(input, init);
    } catch (error) {
      quotaManager.release(reservation);
      throw error;
    }

    if (!response?.body) {
      quotaManager.release(reservation);
      return response;
    }

    const releaseOnce = (() => { let done = false; return () => { if (!done) { done = true; quotaManager.release(reservation); } }; })();
    const source = response.body;
    const watched = new ReadableStream({
      async start(controller) {
        const reader = source.getReader();
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            controller.enqueue(value);
          }
          controller.close();
        } catch (error) {
          try { controller.error(error); } catch { /* already closed */ }
        } finally {
          reader.releaseLock();
          releaseOnce();
        }
      },
      cancel(reason) {
        releaseOnce();
        return source.cancel(reason);
      }
    });

    return new Response(watched, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers
    });
  };
}

// Install the gate on globalThis.fetch exactly once; the ungated original is
// kept for usage fetches so bookkeeping calls never wait on their own gate.
function installQuotaFetchGate(quotaManager, { resolveBaseUrl } = {}) {
  if (globalThis.__yoloQuotaFetch) return globalThis.fetch;
  globalThis.__yoloQuotaFetch = globalThis.fetch;
  globalThis.fetch = wrapFetchWithQuota(globalThis.__yoloQuotaFetch, quotaManager, { resolveBaseUrl });
  return globalThis.fetch;
}

module.exports = {
  PLAN_UNIT_BUDGETS,
  UNIT_TIERS,
  CHARS_PER_TOKEN,
  QuotaManager,
  unitsForEstimatedTokens,
  estimatePromptTokens,
  planUnitBudget,
  normalizeQuotaSettings,
  parseUsagePayload,
  wrapFetchWithQuota,
  installQuotaFetchGate
};
