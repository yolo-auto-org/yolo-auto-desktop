'use strict';

// Change sets: the per-run ledger of files an agent run changed, plus
// conflict detection for checkpoint restores. Right after each edit is
// applied, the file's post-edit sha256 is captured (recordPostState); before
// a checkpoint restore overwrites workspace files, findConflicts() flags
// files that were modified or deleted outside the app after the run ended,
// so the UI can warn instead of clobbering the user's newer work.

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');

// Hex sha256 of a file's contents. A missing file (or any read failure)
// resolves to null; this helper never throws.
async function sha256File(absPath) {
  try {
    const contents = await fs.readFile(String(absPath || ''));
    return createHash('sha256').update(contents).digest('hex');
  } catch {
    return null;
  }
}

function toCount(value) {
  const count = Number(value);
  return Number.isFinite(count) ? count : 0;
}

function deepClone(value) {
  if (Array.isArray(value)) return value.map(deepClone);
  if (value !== null && typeof value === 'object') {
    const clone = {};
    for (const [key, item] of Object.entries(value)) clone[key] = deepClone(item);
    return clone;
  }
  return value;
}

function makeEntry(edit) {
  const info = edit || {};
  return {
    absolutePath: String(info.absolutePath || ''),
    path: info.path === undefined ? '' : String(info.path),
    created: Boolean(info.created),
    added: toCount(info.added),
    removed: toCount(info.removed),
    reviewDecision: info.reviewDecision === undefined ? null : info.reviewDecision,
    postStateHash: null
  };
}

class ChangeSetTracker {
  constructor() {
    // runId -> { label, files: Map<resolvedAbsolutePath, entry> }
    this.runs = new Map();
  }

  // Starts a fresh record; any previous run with the same id is discarded.
  beginRun(runId, label = '') {
    this.runs.set(runId, { label: String(label || ''), files: new Map() });
  }

  ensureRun(runId) {
    let run = this.runs.get(runId);
    if (!run) {
      run = { label: '', files: new Map() };
      this.runs.set(runId, run);
    }
    return run;
  }

  // Records one edit for the run. A second record for the same absolutePath
  // updates the entry in place: added/removed take the latest values, while
  // `created` keeps its first-sighting value.
  record(runId, edit) {
    const info = edit || {};
    const absolutePath = String(info.absolutePath || '');
    if (!absolutePath) return;
    const run = this.ensureRun(runId);
    const key = path.resolve(absolutePath);
    const entry = run.files.get(key);
    if (!entry) {
      run.files.set(key, makeEntry(info));
      return;
    }
    if (info.path !== undefined) entry.path = String(info.path);
    entry.added = toCount(info.added);
    entry.removed = toCount(info.removed);
    if (info.reviewDecision !== undefined) entry.reviewDecision = info.reviewDecision;
  }

  // Stores the sha256 of the file as it exists NOW (call right after the
  // edit is applied). A missing file stores null, which findConflicts()
  // then skips.
  async recordPostState(runId, absolutePath) {
    const target = String(absolutePath || '');
    if (!target) return;
    const run = this.ensureRun(runId);
    const key = path.resolve(target);
    let entry = run.files.get(key);
    if (!entry) {
      entry = makeEntry({ absolutePath: target });
      run.files.set(key, entry);
    }
    entry.postStateHash = await sha256File(target);
  }

  // Deep-copied summary; unknown run → null.
  summarize(runId) {
    const run = this.runs.get(runId);
    if (!run) return null;
    const files = [];
    let added = 0;
    let removed = 0;
    for (const entry of run.files.values()) {
      files.push({
        absolutePath: entry.absolutePath,
        path: entry.path,
        created: entry.created,
        added: entry.added,
        removed: entry.removed,
        reviewDecision: deepClone(entry.reviewDecision)
      });
      added += entry.added;
      removed += entry.removed;
    }
    return { label: run.label, files, totals: { files: files.length, added, removed } };
  }

  // Files that changed on disk after their post-state was captured:
  // 'modified-after-run' (content differs, file exists) or
  // 'deleted-after-run' (file gone). Files with a null stored hash are
  // skipped. Unknown run → [].
  async findConflicts(runId) {
    const run = this.runs.get(runId);
    if (!run) return [];
    const conflicts = [];
    for (const entry of run.files.values()) {
      if (!entry.postStateHash) continue;
      const current = await sha256File(entry.absolutePath);
      if (current === null) {
        conflicts.push({
          absolutePath: entry.absolutePath,
          path: entry.path,
          reason: 'deleted-after-run'
        });
      } else if (current !== entry.postStateHash) {
        conflicts.push({
          absolutePath: entry.absolutePath,
          path: entry.path,
          reason: 'modified-after-run'
        });
      }
    }
    return conflicts;
  }

  // Drops the run entirely; forgetting an unknown run is a no-op.
  forget(runId) {
    this.runs.delete(runId);
  }
}

module.exports = { ChangeSetTracker, sha256File };
