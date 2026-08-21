#!/usr/bin/env node
/*
 * Regression harness for execution plans (src/main/plans.js): creation in
 * agent vs plan mode, the approval decision, step transitions, totals, and
 * error paths.
 */

const assert = require('node:assert/strict');
const { PlanStore, STEP_STATUSES, PLAN_STATUSES } = require('../src/main/plans.js');

function main() {
  const store = new PlanStore();

  // Agent mode: no approval gate — plan starts running immediately.
  const agentPlan = store.create({
    id: 'plan-agent',
    sessionId: 's1',
    goal: 'Fix the failing build',
    mode: 'agent',
    steps: [
      { title: 'Run tests', detail: 'npm test' },
      { title: 'Fix index.js' },
      { title: 'Re-run tests' }
    ]
  });
  assert.equal(agentPlan.status, 'running');
  assert.equal(agentPlan.mode, 'agent');
  assert.equal(agentPlan.totals.total, 3);
  assert.ok(agentPlan.steps.every((step) => step.status === 'pending'));

  // Plan mode: starts awaiting approval; decision gates execution.
  const mega = store.create({
    id: 'plan-mega',
    sessionId: 's1',
    goal: 'Refactor auth',
    mode: 'plan',
    steps: [{ title: 'Map current flow' }, { title: 'Write new flow' }, { title: 'Migrate' }]
  });
  assert.equal(mega.status, 'awaiting-approval');
  assert.throws(() => store.decide('plan-mega', 'approve-unknown'), /Unknown plan decision/);
  const approved = store.decide('plan-mega', 'approve');
  assert.equal(approved.status, 'running');
  assert.ok(approved.decidedAt);
  assert.throws(() => store.decide('plan-mega', 'approve'), /not awaiting approval/);

  // Step transitions drive plan completion + totals.
  store.updateStep('plan-mega', 0, 'active');
  store.updateStep('plan-mega', 0, 'done', 'mapped 4 endpoints');
  store.updateStep('plan-mega', 1, 'active');
  store.updateStep('plan-mega', 1, 'failed', 'blocked on legacy session table');
  store.updateStep('plan-mega', 2, 'skipped');
  const finished = store.get('plan-mega');
  assert.equal(finished.status, 'done', 'all steps settled completes the plan');
  assert.equal(finished.totals.done, 1);
  assert.equal(finished.totals.failed, 1);
  assert.equal(finished.steps[0].note, 'mapped 4 endpoints');
  assert.equal(finished.steps[1].status, 'failed');

  // Rejection and revision paths.
  const doomed = store.create({ id: 'plan-doomed', sessionId: 's2', goal: 'Nope', mode: 'plan', steps: [{ title: 'A' }] });
  assert.equal(doomed.status, 'awaiting-approval');
  assert.equal(store.decide('plan-doomed', 'reject').status, 'rejected');
  const revised = store.create({ id: 'plan-revised', sessionId: 's2', goal: 'Rethink', mode: 'plan', steps: [{ title: 'B' }] });
  assert.equal(store.decide('plan-revised', 'revise').status, 'revised');

  // Bounds and lookups.
  assert.throws(() => store.updateStep('plan-agent', 9, 'done'), /does not exist/);
  assert.throws(() => store.updateStep('plan-missing', 0, 'done'), /Plan not found/);
  assert.equal(store.get('plan-missing'), null);
  assert.throws(() => store.create({ id: 'x', sessionId: 's3', goal: 'g', mode: 'weird', steps: [] }) && store.decide('x', 'approve'), /Unknown plan decision|not awaiting/);

  // Step caps and normalization: over-30 steps truncated, bad status falls back to pending.
  const many = store.create({
    id: 'plan-many',
    sessionId: 's4',
    goal: 'Big',
    mode: 'agent',
    steps: Array.from({ length: 40 }, (_, i) => ({ title: `s${i}` }))
  });
  assert.equal(many.steps.length, 30);
  store.updateStep('plan-many', 3, 'bogus');
  assert.equal(store.get('plan-many').steps[3].status, 'pending');

  assert.deepEqual([...STEP_STATUSES], ['pending', 'active', 'done', 'failed', 'skipped']);
  assert.ok(PLAN_STATUSES.includes('awaiting-approval'));

  console.log('plan regression passed');
}

try {
  main();
} catch (error) {
  console.error(error?.stack || error);
  process.exit(1);
}
