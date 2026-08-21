'use strict';

// Execution plans shared by Agent mode (auto-approved todo list) and Plan
// mode (Devin-style megaplan gated on human approval). One plan per run.

const STEP_STATUSES = Object.freeze(['pending', 'active', 'done', 'failed', 'skipped']);
const PLAN_STATUSES = Object.freeze(['draft', 'awaiting-approval', 'running', 'rejected', 'revised', 'done']);

class PlanStore {
  constructor() {
    this.plans = new Map();
  }

  create({ id, sessionId, goal, mode, steps = [] }) {
    const plan = {
      id: String(id),
      sessionId: String(sessionId || ''),
      goal: String(goal || '').slice(0, 2000),
      mode: mode === 'plan' ? 'plan' : 'agent',
      status: mode === 'plan' ? 'awaiting-approval' : 'running',
      createdAt: new Date().toISOString(),
      decidedAt: '',
      finishedAt: '',
      steps: (Array.isArray(steps) ? steps : []).slice(0, 30).map((step, index) => ({
        index,
        title: String(step?.title || `Step ${index + 1}`).slice(0, 300),
        detail: String(step?.detail || '').slice(0, 2000),
        status: 'pending',
        note: ''
      }))
    };
    this.plans.set(plan.id, plan);
    return this.summary(plan);
  }

  decide(planId, decision) {
    const plan = this.plans.get(String(planId || ''));
    if (!plan) throw new Error('Plan not found.');
    if (plan.status !== 'awaiting-approval') throw new Error('This plan is not awaiting approval.');

    if (decision === 'approve') {
      plan.status = 'running';
    } else if (decision === 'reject') {
      plan.status = 'rejected';
      plan.finishedAt = new Date().toISOString();
    } else if (decision === 'revise') {
      plan.status = 'revised';
    } else {
      throw new Error('Unknown plan decision.');
    }
    plan.decidedAt = new Date().toISOString();
    return this.summary(plan);
  }

  updateStep(planId, stepIndex, status, note = '') {
    const plan = this.plans.get(String(planId || ''));
    if (!plan) throw new Error('Plan not found.');
    const index = Number(stepIndex);
    const step = plan.steps[index];
    if (!step) throw new Error(`Step ${index} does not exist.`);

    step.status = STEP_STATUSES.includes(status) ? status : 'pending';
    if (note) step.note = String(note).slice(0, 1000);
    if (status === 'active') plan.status = 'running';

    const allSettled = plan.steps.every((entry) => entry.status !== 'pending' && entry.status !== 'active');
    if (allSettled && plan.status === 'running') {
      plan.status = 'done';
      plan.finishedAt = new Date().toISOString();
    }
    return this.summary(plan);
  }

  get(planId) {
    const plan = this.plans.get(String(planId || ''));
    return plan ? this.summary(plan) : null;
  }

  summary(plan) {
    const steps = plan.steps.map((step) => ({
      index: step.index,
      title: step.title,
      detail: step.detail,
      status: step.status,
      note: step.note
    }));
    return {
      id: plan.id,
      sessionId: plan.sessionId,
      goal: plan.goal,
      mode: plan.mode,
      status: plan.status,
      createdAt: plan.createdAt,
      decidedAt: plan.decidedAt,
      finishedAt: plan.finishedAt,
      steps,
      totals: {
        total: steps.length,
        done: steps.filter((step) => step.status === 'done').length,
        failed: steps.filter((step) => step.status === 'failed').length,
        active: steps.filter((step) => step.status === 'active').length
      }
    };
  }
}

module.exports = { PlanStore, STEP_STATUSES, PLAN_STATUSES };
