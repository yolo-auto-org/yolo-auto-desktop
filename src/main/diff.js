'use strict';

// Dependency-free line diff used to render agent file changes in the UI and
// to power checkpoint restore. Produces structured hunks (not patch text) so
// the renderer never has to parse unified-diff syntax.

const BINARY_LOOKAHEAD_BYTES = 8000;
const LCS_MAX_DIMENSION = 1200;
const DEFAULT_CONTEXT_LINES = 3;

function splitLines(text) {
  const normalized = String(text ?? '').replace(/\r\n/g, '\n');
  if (normalized === '') return [];
  const lines = normalized.split('\n');
  // A trailing newline terminates the last line rather than starting a new
  // one, matching how diff tools count lines in "a\nb\n".
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function looksBinary(bufferOrText) {
  if (bufferOrText == null) return false;
  const buffer = Buffer.isBuffer(bufferOrText) ? bufferOrText : Buffer.from(String(bufferOrText), 'utf8');
  const slice = buffer.subarray(0, BINARY_LOOKAHEAD_BYTES);
  return slice.includes(0);
}

// Line diff ops with 0-based a/b indices. Common prefix/suffix are stripped
// first, keeping the LCS table small for localized agent edits.
function diffOps(beforeText, afterText) {
  const a = splitLines(beforeText);
  const b = splitLines(afterText);

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) suffix += 1;

  const ops = [];
  for (let i = 0; i < prefix; i++) ops.push({ type: 'ctx', aIndex: i, bIndex: i });
  ops.push(...middleOps(a, b, prefix, suffix));
  for (let i = 0; i < suffix; i++) {
    ops.push({ type: 'ctx', aIndex: a.length - suffix + i, bIndex: b.length - suffix + i });
  }
  return ops;
}

function middleOps(a, b, prefix, suffix) {
  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);
  const ops = [];
  const emitDel = (i) => ops.push({ type: 'del', aIndex: prefix + i });
  const emitAdd = (j) => ops.push({ type: 'add', bIndex: prefix + j });

  if (aMid.length === 0 || bMid.length === 0 || aMid.length > LCS_MAX_DIMENSION || bMid.length > LCS_MAX_DIMENSION) {
    for (let i = 0; i < aMid.length; i++) emitDel(i);
    for (let j = 0; j < bMid.length; j++) emitAdd(j);
    return ops;
  }

  // dp[i][j] = LCS length of aMid[i:] and bMid[j:]
  const n = aMid.length;
  const m = bMid.length;
  const dp = [];
  for (let i = 0; i <= n; i++) dp.push(new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = aMid[i] === bMid[j]
        ? dp[i + 1][j + 1] + 1
        : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (aMid[i] === bMid[j]) {
      ops.push({ type: 'ctx', aIndex: prefix + i, bIndex: prefix + j });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      emitDel(i);
      i += 1;
    } else {
      emitAdd(j);
      j += 1;
    }
  }
  while (i < n) emitDel(i++);
  while (j < m) emitAdd(j++);
  return ops;
}

// Groups ops into unified-diff style hunks with `contextLines` of context.
// Changes separated by more than 2*contextLines of unchanged lines split into
// separate hunks.
function buildHunks(ops, contextLines = DEFAULT_CONTEXT_LINES) {
  const hunks = [];
  let current = null;
  let lastA = -1;
  let lastB = -1;

  const startHunk = () => {
    current = { lines: [], oldStart: lastA + 1, newStart: lastB + 1 };
  };

  const push = (op, text) => {
    current.lines.push({
      type: op.type,
      oldNumber: op.aIndex != null ? op.aIndex + 1 : null,
      newNumber: op.bIndex != null ? op.bIndex + 1 : null,
      text
    });
    if (op.aIndex != null) lastA = op.aIndex;
    if (op.bIndex != null) lastB = op.bIndex;
  };

  const flush = () => {
    if (!current) return;
    if (current.lines.some((line) => line.type !== 'ctx')) {
      // Anchor starts at the first line that exists in each file; a pure
      // insertion keeps oldStart just after the anchor line (git semantics).
      const firstOld = current.lines.find((line) => line.oldNumber != null);
      const firstNew = current.lines.find((line) => line.newNumber != null);
      if (firstOld) current.oldStart = firstOld.oldNumber;
      if (firstNew) current.newStart = firstNew.newNumber;
      hunks.push(current);
    }
    current = null;
  };

  for (let index = 0; index < ops.length; index++) {
    const op = ops[index];

    if (op.type === 'ctx') {
      if (current) {
        const trailing = countTrailingContext(current.lines);
        if (trailing < contextLines) {
          push(op, op.text);
        } else {
          flush();
          if (op.aIndex != null) lastA = op.aIndex;
          if (op.bIndex != null) lastB = op.bIndex;
        }
      } else {
        if (op.aIndex != null) lastA = op.aIndex;
        if (op.bIndex != null) lastB = op.bIndex;
      }
      continue;
    }

    if (!current) {
      startHunk();
      // Leading context: the contextLines ctx ops right before this change.
      const lead = [];
      for (let back = index - 1; back >= 0 && lead.length < contextLines; back--) {
        if (ops[back].type !== 'ctx') break;
        lead.unshift(ops[back]);
      }
      for (const ctxOp of lead) push(ctxOp, ctxOp.text);
    }
    push(op, op.text);
  }
  flush();
  return hunks;
}

function countTrailingContext(lines) {
  let count = 0;
  for (let i = lines.length - 1; i >= 0 && lines[i].type === 'ctx'; i--) count += 1;
  return count;
}

function finalizeHunk(hunk) {
  const oldCount = hunk.lines.filter((line) => line.type !== 'add').length;
  const newCount = hunk.lines.filter((line) => line.type !== 'del').length;
  return {
    header: `@@ -${hunk.oldStart},${oldCount} +${hunk.newStart},${newCount} @@`,
    oldStart: hunk.oldStart,
    newStart: hunk.newStart,
    lines: hunk.lines
  };
}

function diffStats(hunks) {
  let added = 0;
  let removed = 0;
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.type === 'add') added += 1;
      else if (line.type === 'del') removed += 1;
    }
  }
  return { added, removed };
}

// Caps a hunks payload so one tool result cannot flood the IPC bridge or the
// chat transcript with a giant diff.
function capHunksForDisplay(hunks, { maxLines = 400, maxLineChars = 500 } = {}) {
  let budget = maxLines;
  const capped = [];
  let truncated = false;
  for (const hunk of hunks) {
    if (budget <= 0) {
      truncated = true;
      break;
    }
    const lines = [];
    for (const line of hunk.lines) {
      if (budget <= 0) {
        truncated = true;
        break;
      }
      lines.push({
        ...line,
        text: line.text.length > maxLineChars ? `${line.text.slice(0, maxLineChars - 1)}…` : line.text
      });
      budget -= 1;
    }
    capped.push({ ...hunk, lines });
    if (truncated) break;
  }
  return { hunks: capped, truncated };
}

function computeFileChange(beforeText, afterText, options = {}) {
  if (looksBinary(beforeText) || looksBinary(afterText)) {
    return {
      binary: true,
      created: beforeText == null,
      added: null,
      removed: null,
      hunks: [],
      truncated: false
    };
  }

  const beforeLines = splitLines(beforeText);
  const afterLines = splitLines(afterText);
  const ops = diffOps(beforeText, afterText).map((op) => ({
    ...op,
    text: op.type === 'add'
      ? afterLines[op.bIndex] ?? ''
      : beforeLines[op.aIndex] ?? ''
  }));
  const hunks = buildHunks(ops, options.contextLines ?? DEFAULT_CONTEXT_LINES).map(finalizeHunk);
  const { added, removed } = diffStats(hunks);
  const capped = capHunksForDisplay(hunks, options.cap || {});
  return {
    binary: false,
    created: beforeText == null,
    added,
    removed,
    hunks: capped.hunks,
    truncated: capped.truncated
  };
}

module.exports = {
  computeFileChange,
  diffOps,
  buildHunks,
  diffStats,
  capHunksForDisplay,
  looksBinary,
  splitLines
};
