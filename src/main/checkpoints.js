'use strict';

// Workspace checkpoints: before an agent run mutates files, the pre-change
// content of each touched file is snapshotted. Users can then restore a whole
// checkpoint (workspace state before that run) or revert a single file from
// any edit's diff card — the safety net Cursor-style agents need.

const fs = require('node:fs/promises');
const fssync = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

const MANIFEST_NAME = 'manifest.json';
const FILES_DIR = 'files';
const DEFAULT_KEEP_PER_SESSION = 20;
const MAX_SNAPSHOT_BYTES = 8 * 1024 * 1024;

function makeCheckpointId() {
  return `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
}

class CheckpointStore {
  constructor(rootDir) {
    this.rootDir = rootDir;
  }

  sessionDir(sessionId) {
    return path.join(this.rootDir, sanitizeSegment(sessionId));
  }

  checkpointDir(sessionId, checkpointId) {
    return path.join(this.sessionDir(sessionId), sanitizeSegment(checkpointId));
  }

  async createCheckpoint(sessionId, label = '') {
    const id = makeCheckpointId();
    const dir = this.checkpointDir(sessionId, id);
    await fs.mkdir(path.join(dir, FILES_DIR), { recursive: true });
    const manifest = {
      id,
      sessionId: String(sessionId || ''),
      createdAt: new Date().toISOString(),
      label: String(label || '').slice(0, 200),
      files: []
    };
    await writeManifest(dir, manifest);
    return this.checkpointSummary(manifest);
  }

  // Records the CURRENT (pre-edit) content of absPath. The first snapshot of
  // a path within a checkpoint wins, so a checkpoint always reflects the
  // state before the run's first edit to that file.
  async snapshotFile(sessionId, checkpointId, absPath) {
    const dir = this.checkpointDir(sessionId, checkpointId);
    const manifest = await readManifest(dir);
    if (!manifest) throw new Error('Checkpoint not found.');

    const target = path.resolve(String(absPath || ''));
    if (manifest.files.some((entry) => path.resolve(entry.path) === target)) {
      return { skipped: true };
    }

    let content = null;
    let existed = false;
    try {
      const stat = await fs.stat(target);
      if (stat.size > MAX_SNAPSHOT_BYTES) {
        return { skipped: true, reason: 'too-large' };
      }
      content = await fs.readFile(target);
      existed = true;
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        throw error;
      }
    }

    const seq = manifest.files.length;
    const store = path.join(FILES_DIR, String(seq));
    if (existed) await fs.writeFile(path.join(dir, store), content);
    manifest.files.push({
      path: target,
      store,
      existed,
      bytes: existed ? content.length : 0
    });
    await writeManifest(dir, manifest);
    return { existed, bytes: content?.length || 0 };
  }

  async listCheckpoints(sessionId) {
    const sessionPath = this.sessionDir(sessionId);
    let entries = [];
    try {
      entries = await fs.readdir(sessionPath, { withFileTypes: true });
    } catch {
      return [];
    }

    const summaries = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const manifest = await readManifest(path.join(sessionPath, entry.name));
      if (manifest) summaries.push(this.checkpointSummary(manifest));
    }
    summaries.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return summaries;
  }

  checkpointSummary(manifest) {
    return {
      id: manifest.id,
      sessionId: manifest.sessionId,
      createdAt: manifest.createdAt,
      label: manifest.label,
      fileCount: Array.isArray(manifest.files) ? manifest.files.length : 0,
      files: (manifest.files || []).map((file) => ({
        path: file.path,
        existed: !!file.existed,
        bytes: file.bytes || 0
      }))
    };
  }

  async restoreCheckpoint(sessionId, checkpointId) {
    const manifest = await readManifest(this.checkpointDir(sessionId, checkpointId));
    if (!manifest) throw new Error('Checkpoint not found.');

    let restored = 0;
    let removed = 0;
    const failures = [];
    const dir = this.checkpointDir(sessionId, checkpointId);

    for (const file of manifest.files || []) {
      try {
        if (file.existed) {
          const content = await fs.readFile(path.join(dir, file.store));
          await fs.mkdir(path.dirname(file.path), { recursive: true });
          await fs.writeFile(file.path, content);
          restored += 1;
        } else {
          await fs.rm(file.path, { force: true });
          removed += 1;
        }
      } catch (error) {
        failures.push({ path: file.path, error: error?.message || String(error) });
      }
    }
    return { restored, removed, failures };
  }

  async revertFile(sessionId, checkpointId, absPath) {
    const manifest = await readManifest(this.checkpointDir(sessionId, checkpointId));
    if (!manifest) throw new Error('Checkpoint not found.');

    const target = path.resolve(String(absPath || ''));
    const file = (manifest.files || []).find((entry) => path.resolve(entry.path) === target);
    if (!file) throw new Error('File is not part of this checkpoint.');

    const dir = this.checkpointDir(sessionId, checkpointId);
    if (file.existed) {
      const content = await fs.readFile(path.join(dir, file.store));
      await fs.mkdir(path.dirname(file.path), { recursive: true });
      await fs.writeFile(file.path, content);
      return { restored: true, removed: false };
    }
    await fs.rm(file.path, { force: true });
    return { restored: false, removed: true };
  }

  // Keeps the newest `keep` checkpoints per session, dropping stale ones.
  async pruneSession(sessionId, keep = DEFAULT_KEEP_PER_SESSION) {
    const summaries = await this.listCheckpoints(sessionId);
    const doomed = summaries.slice(Math.max(0, keep));
    for (const summary of doomed) {
      await fs.rm(this.checkpointDir(sessionId, summary.id), { recursive: true, force: true }).catch(() => {});
    }
    return doomed.length;
  }
}

function sanitizeSegment(value) {
  const clean = String(value || '').replace(/[^a-zA-Z0-9._-]+/g, '_');
  return clean || 'unknown';
}

async function readManifest(checkpointDir) {
  try {
    const raw = await fs.readFile(path.join(checkpointDir, MANIFEST_NAME), 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

async function writeManifest(checkpointDir, manifest) {
  const target = path.join(checkpointDir, MANIFEST_NAME);
  const tmp = `${target}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(manifest, null, 2), 'utf8');
  await fs.rename(tmp, target);
}

module.exports = { CheckpointStore, makeCheckpointId };
