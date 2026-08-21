'use strict';

// Read-mostly git plumbing for the app's git panel plus the agent-proposed
// commit path. Everything shells out to the `git` binary via child_process —
// no npm dependencies — and every call is sandboxed by a timeout so a hung
// git (e.g. a credential prompt) can never wedge the UI thread pool.

const { spawn } = require('node:child_process');

const DEFAULT_TIMEOUT_MS = 15000;
const GIT_NOT_FOUND = { code: 127, stdout: '', stderr: 'git not found' };

// porcelain v1 status column -> friendly label used by the panel UI.
const STATUS_LABELS = {
  M: 'modified',
  A: 'added',
  D: 'deleted',
  R: 'renamed',
  C: 'copied',
  U: 'conflict',
  '?': 'untracked'
};

const LOG_FIELD_SEPARATOR = '\x1f';

/*
 * Spawn `git args` in `cwd` and collect stdout/stderr as utf-8 strings.
 *
 * Never rejects: a non-zero exit is a normal result, a missing git binary
 * resolves to { code: 127, stdout: '', stderr: 'git not found' }, and a
 * timeout kills the child and resolves to { code: 124, ... }.
 */
function runGit(cwd, args, options = {}) {
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : DEFAULT_TIMEOUT_MS;

  return new Promise((resolve) => {
    let child;
    try {
      child = spawn('git', args, { cwd });
    } catch {
      resolve({ ...GIT_NOT_FOUND });
      return;
    }

    const stdoutChunks = [];
    const stderrChunks = [];
    let timer = null;
    let timedOut = false;
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer != null) clearTimeout(timer);
      resolve(result);
    };

    timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        /* already gone */
      }
    }, timeoutMs);

    child.stdout.on('data', (chunk) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk) => stderrChunks.push(chunk));

    child.on('error', (error) => {
      // ENOENT on spawn = no git binary on PATH (or a bad cwd the OS rejects).
      if (error && error.code === 'ENOENT') {
        finish({ ...GIT_NOT_FOUND });
        return;
      }
      finish({
        code: -1,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: (error && error.message) || 'git failed to start'
      });
    });

    child.on('close', (code) => {
      const stdout = Buffer.concat(stdoutChunks).toString('utf8');
      const stderr = Buffer.concat(stderrChunks).toString('utf8');
      if (timedOut) {
        finish({ code: 124, stdout, stderr: stderr || `git timed out after ${timeoutMs}ms` });
        return;
      }
      finish({ code: code == null ? -1 : code, stdout, stderr });
    });
  });
}

// True when `cwd` sits inside a git work tree (git walks parents itself).
async function isRepo(cwd) {
  const result = await runGit(cwd, ['rev-parse', '--is-inside-work-tree']);
  return result.code === 0 && result.stdout.trim() === 'true';
}

/*
 * One-shot snapshot for the git panel.
 *
 * Returns null when `cwd` is not a repository, otherwise:
 *   {
 *     branch, ahead, behind,
 *     staged:    [{ path, status }],   // index column set (never untracked)
 *     unstaged:  [{ path, status }],   // worktree column set (never untracked)
 *     untracked: ['path', ...]         // '??' rows, path only
 *   }
 *
 * Parsing uses `--porcelain=v1 -z`, so entries are NUL-terminated and
 * unquoted; for renames/copies the format is `XY <new-path>\0<old-path>` and
 * the old-path record is consumed so it never leaks out as a bogus entry.
 */
async function gitStatus(cwd) {
  if (!(await isRepo(cwd))) return null;

  const result = await runGit(cwd, ['status', '--porcelain=v1', '-z', '-b']);
  if (result.code !== 0) return null;

  const records = result.stdout.split('\0');
  const status = { branch: null, ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [] };

  let startIndex = 0;
  const first = records[0] || '';
  if (first.startsWith('## ')) {
    const parsed = parseBranchLine(first);
    status.branch = parsed.branch;
    status.ahead = parsed.ahead;
    status.behind = parsed.behind;
    startIndex = 1;
  }

  for (let i = startIndex; i < records.length; i++) {
    const record = records[i];
    if (!record) continue;
    if (record.length < 3 || record[2] !== ' ') continue; // malformed row
    const indexCode = record[0];
    const worktreeCode = record[1];
    const path = stripQuotes(record.slice(3));

    if (indexCode === '?' && worktreeCode === '?') {
      status.untracked.push(path);
      continue;
    }

    // Rename/copy rows carry the original path in the next NUL record.
    if (indexCode === 'R' || indexCode === 'C' || worktreeCode === 'R' || worktreeCode === 'C') {
      i += 1;
    }

    if (indexCode !== ' ' && indexCode !== '?') {
      status.staged.push({ path, status: labelFor(indexCode) });
    }
    if (worktreeCode !== ' ' && worktreeCode !== '?') {
      status.unstaged.push({ path, status: labelFor(worktreeCode) });
    }
  }

  return status;
}

// `## main...origin/main [ahead 1, behind 2]` -> { branch: 'main', ahead: 1, behind: 2 }
function parseBranchLine(line) {
  let rest = String(line).replace(/^##\s+/, '');
  let ahead = 0;
  let behind = 0;

  const bracket = rest.match(/\[([^\]]*)\]\s*$/);
  if (bracket) {
    rest = rest.slice(0, bracket.index).trim();
    for (const token of bracket[1].split(',')) {
      const value = token.trim();
      let match;
      if ((match = value.match(/^ahead\s+(\d+)$/))) ahead = Number(match[1]);
      else if ((match = value.match(/^behind\s+(\d+)$/))) behind = Number(match[1]);
      // anything else ("gone", etc.) leaves the counters untouched
    }
  }

  let branch = null;
  let match;
  if ((match = rest.match(/^No commits yet on\s+(\S+)$/))) {
    branch = match[1];
  } else if (/^HEAD \(no branch\)/.test(rest)) {
    branch = 'HEAD'; // detached
  } else if ((match = rest.match(/^(\S+)/))) {
    branch = match[1].split('...')[0];
  }
  return { branch, ahead, behind };
}

function labelFor(code) {
  return STATUS_LABELS[code] || code.toLowerCase();
}

function stripQuotes(path) {
  let value = String(path);
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    value = value.slice(1, -1);
  }
  return value;
}

/*
 * Line counts for the whole working tree vs HEAD: { files, insertions, deletions }.
 *
 * In a repo with no commits yet (`git diff HEAD` fails), falls back to
 * `git diff --numstat` (index vs worktree); untracked files contribute
 * nothing. Binary rows (`-\t-\tpath`) count as files with 0/0. Never throws.
 */
async function gitDiffStat(cwd) {
  const empty = { files: 0, insertions: 0, deletions: 0 };

  let result = await runGit(cwd, ['diff', '--numstat', 'HEAD']);
  if (result.code !== 0) {
    result = await runGit(cwd, ['diff', '--numstat']);
  }
  if (result.code !== 0) return empty;

  let files = 0;
  let insertions = 0;
  let deletions = 0;
  for (const line of result.stdout.split('\n')) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    files += 1;
    if (parts[0] !== '-') insertions += parseInt(parts[0], 10) || 0;
    if (parts[1] !== '-') deletions += parseInt(parts[1], 10) || 0;
  }
  return { files, insertions, deletions };
}

/*
 * Recent commits: [{ hash (short), subject, author, date (ISO 8601) }].
 * Returns [] outside a repo or in a repo with no commits.
 */
async function gitLog(cwd, { limit = 10 } = {}) {
  const normalized = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 10;
  const result = await runGit(cwd, [
    'log',
    `--pretty=format:%h%x1f%s%x1f%an%x1f%aI`,
    '-n',
    String(normalized)
  ]);
  if (result.code !== 0) return [];

  return result.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [hash, subject, author, date] = line.split(LOG_FIELD_SEPARATOR);
      return { hash, subject, author, date };
    });
}

/*
 * Stage then commit — the agent-proposed commit path.
 *
 * `files` is an array of paths to stage, or the string 'all' for `git add -A`.
 * Resolves to { ok: true, hash } where hash is the short hash of the new
 * commit, or { ok: false, error } for anything else (invalid message, git
 * missing, not a repo, failed add, nothing to commit).
 */
async function commitFiles(cwd, { message, files } = {}) {
  if (typeof message !== 'string') {
    return { ok: false, error: 'commit message must be a string' };
  }
  const trimmedMessage = message.trim();
  if (trimmedMessage.length < 3 || trimmedMessage.length > 500) {
    return { ok: false, error: 'commit message must be between 3 and 500 characters' };
  }

  let addArgs;
  if (files === 'all') {
    addArgs = ['add', '-A'];
  } else if (
    Array.isArray(files) &&
    files.length > 0 &&
    files.every((file) => typeof file === 'string' && file.trim().length > 0)
  ) {
    addArgs = ['add', '--', ...files];
  } else {
    return { ok: false, error: 'files must be "all" or a non-empty array of paths' };
  }

  if (!(await isRepo(cwd))) {
    return { ok: false, error: 'not a git repository' };
  }

  const addResult = await runGit(cwd, addArgs);
  if (addResult.code === 127) return { ok: false, error: 'git not found' };
  if (addResult.code !== 0) {
    return { ok: false, error: firstMeaningfulLine(addResult.stderr) || 'git add failed' };
  }

  const commitResult = await runGit(cwd, ['commit', '-m', trimmedMessage]);
  if (commitResult.code === 127) return { ok: false, error: 'git not found' };
  if (commitResult.code !== 0) {
    return {
      ok: false,
      error: firstMeaningfulLine(commitResult.stderr)
        || firstMeaningfulLine(commitResult.stdout) // "nothing to commit" arrives on stdout
        || 'git commit failed'
    };
  }

  const headResult = await runGit(cwd, ['rev-parse', '--short', 'HEAD']);
  if (headResult.code !== 0) {
    return { ok: false, error: firstMeaningfulLine(headResult.stderr) || 'failed to read new commit hash' };
  }
  return { ok: true, hash: headResult.stdout.trim() };
}

// Current branch name, or null (detached HEAD / no repo / git missing).
async function getCurrentBranch(cwd) {
  const result = await runGit(cwd, ['symbolic-ref', '--short', 'HEAD']);
  if (result.code !== 0) return null;
  const branch = result.stdout.trim();
  return branch || null;
}

function firstMeaningfulLine(text) {
  for (const line of String(text || '').split('\n')) {
    const value = line.trim();
    if (value) return value;
  }
  return '';
}

module.exports = {
  runGit,
  isRepo,
  gitStatus,
  gitDiffStat,
  gitLog,
  commitFiles,
  getCurrentBranch
};
