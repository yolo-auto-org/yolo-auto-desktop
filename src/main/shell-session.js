'use strict';

// Persistent shell session for the app's terminal panel.
//
// Deliberately NOT a full PTY (no ncurses apps, no window resize): it is a
// long-lived login shell spawned over child_process pipes whose combined
// stdout+stderr streams to the UI through `onOutput`. Agent-driven commands
// go through `runCommand`, which tracks completion by following the command
// with an in-band sentinel marker (`§§DONE:<id>:<exit>§§`); free-form typing
// from the UI goes through `write` with no completion tracking.

const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const fsSync = require('node:fs');
const path = require('node:path');

const SHELL_FALLBACKS = ['/bin/bash', '/bin/sh'];
// Sentinel prompt: the leading newline forces the prompt onto its own line so
// the UI can detect prompt boundaries in the output stream.
const PROMPT_SENTINEL = '\n§ ';
const MARKER_PREFIX = '§§DONE:';
const MARKER_SUFFIX = '§§';
const DEFAULT_COMMAND_TIMEOUT_MS = 60_000;
const DISPOSE_KILL_DELAY_MS = 2_000;
// While no run is active the buffer only exists to strip markers of abandoned
// (timed-out) runs, so it is capped to keep long sessions bounded.
const IDLE_BUFFER_MAX = 256 * 1024;
const IDLE_BUFFER_KEEP = 64 * 1024;
const MAX_STALE_MARKERS = 32;

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function resolveShell(shellPath) {
  if (shellPath) return shellPath;
  if (process.platform === 'win32') {
    // The completion-marker protocol needs a real shell with printf; on
    // Windows that means Git Bash (or any bash on PATH). Same resolution
    // order the Pi SDK uses for its bash tool. Returns null when no bash
    // exists — the session then degrades to an immediate exit instead of
    // spawning a nonexistent /bin/sh.
    if (process.env.SHELL) return process.env.SHELL;
    const candidates = [];
    const programFiles = process.env.ProgramFiles;
    if (programFiles) candidates.push(path.join(programFiles, 'Git', 'bin', 'bash.exe'));
    const programFilesX86 = process.env['ProgramFiles(x86)'];
    if (programFilesX86) candidates.push(path.join(programFilesX86, 'Git', 'bin', 'bash.exe'));
    for (const candidate of candidates) {
      try {
        if (fsSync.existsSync(candidate)) return candidate;
      } catch {
        // Ignore fs errors and fall through to the next candidate.
      }
    }
    try {
      const { spawnSync } = require('node:child_process');
      const result = spawnSync('where', ['bash.exe'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
      if (result.status === 0 && result.stdout) {
        const first = result.stdout.trim().split(/\r?\n/)[0];
        if (first && fsSync.existsSync(first)) return first;
      }
    } catch {
      // Ignore lookup failures.
    }
    return null;
  }
  if (process.env.SHELL) return process.env.SHELL;
  for (const candidate of SHELL_FALLBACKS) {
    try {
      if (fsSync.existsSync(candidate)) return candidate;
    } catch {
      // Ignore fs errors and fall through to the next candidate.
    }
  }
  return '/bin/sh';
}

function shellArgsFor(shellPath) {
  // Login shell everywhere for rc/profile parity, except plain sh where -l
  // is not universally supported. Interactive mode is intentionally avoided:
  // with -i the terminal echoes input, which corrupts marker parsing.
  const base = path.basename(shellPath);
  if (base === 'sh') return [];
  return ['-l'];
}

// A login shell over pipes does not echo input, but strip any line that looks
// like the marker command just in case (defensive: excludes echoed markers).
function stripEchoedMarkerLines(text) {
  const lines = text.split('\n');
  let changed = false;
  const kept = lines.filter((line) => {
    if (line.includes('printf') && line.includes(MARKER_PREFIX)) {
      changed = true;
      return false;
    }
    return true;
  });
  return changed ? kept.join('\n') : text;
}

class ShellSession {
  /**
   * @param {object} [options]
   * @param {string} [options.cwd]            Working directory (default process.cwd()).
   * @param {string} [options.shell]          Shell path (default $SHELL, then /bin/bash, then /bin/sh).
   * @param {object} [options.env]            Extra env vars merged over process.env.
   * @param {(chunk: string) => void} [options.onOutput]  Receives ALL stdout+stderr chunks.
   * @param {(code: number) => void} [options.onExit]    Called once when the shell exits.
   */
  constructor({ cwd, shell, env, onOutput, onExit } = {}) {
    this._cwd = cwd || process.cwd();
    this._shell = resolveShell(shell);
    this._onOutput = typeof onOutput === 'function' ? onOutput : null;
    this._onExit = typeof onExit === 'function' ? onExit : null;
    // PS1 is forced last so the sentinel prompt always wins, even if the
    // caller-supplied env tries to override it.
    this._env = { ...process.env, ...(env || {}), PS1: PROMPT_SENTINEL };

    this._child = null;
    this._exited = false;
    this._disposed = false;
    this._killTimer = null;
    this._activeRun = null; // { id, markerRe, resolve, timer }
    this._staleMarkers = []; // [{ id, re }] markers of timed-out runs to swallow
    this._buffer = '';
    this._seq = 0;
    this._tail = Promise.resolve(); // serializes runCommand calls

    this._spawn();
  }

  /** True while the shell child is still running. */
  get alive() {
    return !!this._child && !this._exited;
  }

  /** Shell path actually in use. */
  get shellPath() {
    return this._shell;
  }

  /**
   * Run a command and resolve with { exitCode, output } once it completes.
   * The completion marker is matched against the exact generated id, so
   * command output that contains fake/partial `§§DONE:` text cannot falsely
   * complete a run. On timeout resolves
   * { exitCode: -1, output, timedOut: true } and leaves the session usable.
   * Concurrent calls are serialized in call order.
   *
   * @param {string} command
   * @param {number} [timeoutMs] Defaults to 60s.
   * @returns {Promise<{exitCode: number, output: string, timedOut?: boolean, exited?: boolean}>}
   */
  runCommand(command, timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS) {
    const invoke = () => this._executeCommand(String(command), timeoutMs);
    const result = this._tail.then(invoke, invoke);
    this._tail = result.then(() => {}, () => {});
    return result;
  }

  /**
   * Raw stdin write for interactive typing in the UI. No completion tracking.
   * Returns true if the write was accepted.
   */
  write(text) {
    const child = this._child;
    if (!child || this._exited || this._disposed) return false;
    try {
      child.stdin.write(text);
      return true;
    } catch {
      return false;
    }
  }

  /** Kill the shell (SIGTERM, then SIGKILL after 2s). Idempotent. */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    const child = this._child;
    if (!child || this._exited) return;
    try {
      child.kill('SIGTERM');
    } catch {
      // Already dead — the exit handler takes over.
    }
    this._killTimer = setTimeout(() => {
      this._killTimer = null;
      try {
        child.kill('SIGKILL');
      } catch {
        // Already dead.
      }
    }, DISPOSE_KILL_DELAY_MS);
    this._killTimer.unref();
  }

  // ---------------------------------------------------------------------
  // Internals

  _spawn() {
    let child;
    if (!this._shell) {
      // No usable shell on this platform (e.g. Windows without Git Bash):
      // degrade to an immediately-dead session instead of crashing.
      this._onChildGone(-1);
      return;
    }
    try {
      child = spawn(this._shell, shellArgsFor(this._shell), {
        cwd: this._cwd,
        env: this._env,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch {
      this._onChildGone(-1);
      return;
    }
    this._child = child;
    // Never let stream errors (EPIPE etc.) bubble into crashes.
    child.stdin.on('error', () => {});
    child.stdout.on('error', () => {});
    child.stderr.on('error', () => {});
    // utf8 decoding via stream decoders handles multi-byte § characters split
    // across chunk boundaries.
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => this._onData(chunk));
    child.stderr.on('data', (chunk) => this._onData(chunk));
    child.on('error', () => this._onChildGone(-1));
    child.on('exit', (code) => this._onChildGone(code));
  }

  _executeCommand(command, timeoutMs) {
    return new Promise((resolve) => {
      if (this._exited || this._disposed) {
        resolve({ exitCode: -1, output: '', exited: true });
        return;
      }
      // Generated id: only hex + dash, so it is safe inside double quotes in
      // the printf marker line and inside RegExp.
      const id = `r${++this._seq}-${randomBytes(4).toString('hex')}`;
      const run = {
        id,
        markerRe: new RegExp(
          `${MARKER_PREFIX}${escapeRegExp(id)}:(\\d+)${MARKER_SUFFIX}`
        ),
        resolve,
        timer: null,
      };
      // A fresh capture window per run: the buffer holds exactly this run's
      // output plus whatever trails the marker, and searching the whole
      // accumulated buffer makes markers split across chunks just work.
      this._buffer = '';
      this._activeRun = run;
      run.timer = setTimeout(() => this._onRunTimeout(run), timeoutMs);
      this._writeLine(command);
      this._writeLine(`printf '${MARKER_PREFIX}%s:%s${MARKER_SUFFIX}' "${id}" "$?"`);
    });
  }

  _writeLine(line) {
    const child = this._child;
    if (!child || this._exited) return;
    try {
      child.stdin.write(`${line}\n`);
    } catch {
      // EPIPE etc. — the exit handler settles any in-flight run.
    }
  }

  _onData(text) {
    if (this._onOutput) {
      try {
        this._onOutput(text);
      } catch {
        // Listener errors must not break the session.
      }
    }
    this._buffer += text;
    this._stripStaleMarkers();
    const run = this._activeRun;
    if (run) {
      const match = run.markerRe.exec(this._buffer);
      if (match) this._finishRun(run, match);
    } else if (this._buffer.length > IDLE_BUFFER_MAX) {
      this._buffer = this._buffer.slice(-IDLE_BUFFER_KEEP);
    }
  }

  _finishRun(run, match) {
    if (this._activeRun !== run) return;
    this._activeRun = null;
    if (run.timer) {
      clearTimeout(run.timer);
      run.timer = null;
    }
    // Everything before the marker is the command's output; the marker itself
    // (and anything after it) is excluded.
    const captured = this._buffer.slice(0, match.index);
    this._buffer = this._buffer.slice(match.index + match[0].length);
    run.resolve({
      exitCode: parseInt(match[1], 10),
      output: stripEchoedMarkerLines(captured),
    });
  }

  _onRunTimeout(run) {
    if (this._activeRun !== run) return;
    this._activeRun = null;
    run.timer = null;
    // Remember the id so the marker, whenever the shell finally prints it,
    // is swallowed instead of leaking into a later command's output.
    this._staleMarkers.push({
      id: run.id,
      re: new RegExp(`${MARKER_PREFIX}${escapeRegExp(run.id)}:\\d+${MARKER_SUFFIX}`, 'g'),
    });
    if (this._staleMarkers.length > MAX_STALE_MARKERS) {
      this._staleMarkers.splice(0, Math.floor(MAX_STALE_MARKERS / 2));
    }
    const captured = stripEchoedMarkerLines(this._buffer);
    this._buffer = '';
    run.resolve({ exitCode: -1, output: captured, timedOut: true });
  }

  _stripStaleMarkers() {
    if (this._staleMarkers.length === 0) return;
    for (const stale of this._staleMarkers) {
      stale.re.lastIndex = 0;
      if (stale.re.test(this._buffer)) {
        stale.re.lastIndex = 0;
        this._buffer = this._buffer.replace(stale.re, '');
      }
    }
  }

  _onChildGone(code) {
    if (this._exited) return;
    this._exited = true;
    if (this._killTimer) {
      clearTimeout(this._killTimer);
      this._killTimer = null;
    }
    const run = this._activeRun;
    if (run) {
      this._activeRun = null;
      if (run.timer) {
        clearTimeout(run.timer);
        run.timer = null;
      }
      run.resolve({ exitCode: -1, output: '', exited: true });
    }
    if (this._onExit) {
      const status = typeof code === 'number' ? code : -1;
      try {
        this._onExit(status);
      } catch {
        // Listener errors must not break teardown.
      }
    }
  }
}

module.exports = { ShellSession };
