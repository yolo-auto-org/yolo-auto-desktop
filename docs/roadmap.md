# YOLO Auto roadmap

YOLO Auto aims for Cursor-class agent capabilities while keeping its own identity: a local desktop assistant that daily-drives your whole computer, not just code repos. This document tracks what landed and what is next.

## Shipped in 0.12.0 (follow-ups)

- **Plan-aware concurrency (auto or manual)**: yolo-auto's concurrent-unit budget is now enforced client-side. Auto mode fetches `GET /v1/usage`, reads the project's plan (`project.planId`) and unit budget (`project.maxConcurrency`), and gates every `/chat/completions` dispatch through a unit ledger — prompt size decides cost (1u ≤ 32k, 2u ≤ 98k, 3u ≤ 131k estimated tokens, capped to the budget), requests that don't fit wait in strict FIFO order, and streaming holds its units until the stream ends. Sessions and subagents share the one project budget. Manual mode ignores the unit math and uses the plain max-concurrent-sessions limit. The Settings → Model page gains a "Concurrency & plan" section (mode toggle, plan picker with auto-detect, live usage summary with refresh), and the status bar shows a live `u used/budget` meter in auto mode.

- **Session removal**: every session row (side panel + sessions modal) carries a quiet hover-revealed remove button with a two-click inline confirm (2.5s auto-disarm). Deleting a running session cancels the run first; deleting the active session resets to a fresh chat. The delete path is path-traversal guarded and removes the JSONL record plus the in-memory index entry.
- **Kern v4 delta pass** (audited against the actual reference frames): dense 56px session rows with hover tint and a sage active marker; settings nav rebuilt as compact 32px rows (no legacy segmented box); composer on a single gray hairline (border OR shadow, never both); Inter for speaker labels and status-bar text with mono reserved for measurements; selects inherit the UI face; welcome state returns to the 930px measure; keyboard focus rings across all chrome; thin scrollbars in every pane; no glass decoration.
- **SVG icon system**: all unicode/emoji glyphs replaced with one drawn line-icon family — 16px viewBox, `stroke="currentColor"`, 1.5px round strokes, Lucide-style geometry — covering the rail, control chips, explorer, workspace hub, and modal controls.

## Shipped in 0.12.0 — full Kern restructure

The gap this release closes: agent edits used to be invisible one-line pills with no way back. Now:

- **Inline diff cards** (`src/main/diff.js` + renderer): every `write`/`edit` tool call renders a line-numbered, colored diff with stats. Diffs are computed from real before/after disk content, capped for IPC safety, and persisted in session JSONL so history reloads still show them.
- **Workspace checkpoints** (`src/main/checkpoints.js`): one snapshot per agent run (created lazily on the first file mutation), first-snapshot-wins per file. The Checkpoints panel restores a whole run's pre-state (re-creating modified files, deleting agent-created files) after a native confirmation dialog. Each diff card also has a per-file Revert button. 20 newest checkpoints kept per session.
- **Real `@file` mentions**: `@path` in a prompt attaches the file's current content to the model message (`<attached-files>` block, 32k/file and 96k total caps, binaries skipped, dedupe). The UI transcript shows only the typed text; the system prompt tells the model to trust the block instead of re-reading.
- **Chat polish**: syntax highlighting for js/ts, python, bash, json, css (`src/renderer/highlight.js`), Copy buttons on every code block, and throttled markdown streaming (≤1 render per 150ms) so long outputs don't jank.
- **Consistency fix**: context window constant unified at 131,072 across session metrics and the model registry (was 128k in one place).
- **Tests**: `diff`, `checkpoint`, `mention expansion`, and `highlighter` regressions added to `npm test`; the tool-call golden fixture now exercises a full write → diff → checkpoint → restore loop.

## Shipped in 0.3.0 — extensibility + craft

- **MCP auto-discovery + client** (`src/main/mcp-discovery.js`, `src/main/mcp-client.js`): Settings → MCP scans Claude Desktop, Claude Code, Cursor, VS Code, Windsurf, and `.mcp.json` configs (user + project scope), dedupes across apps, and expands `$ENV` refs. Servers are opt-in — discovery never connects. Enabled servers' tools join sessions as `mcp__<server>__<tool>` carrying their real JSON Schemas through a zero-dependency JSON-RPC client (stdio + streamable HTTP; legacy SSE is refused with a clear message). Secrets (env/header values) never cross the IPC bridge; tool results are capped so one chatty server can't flood the context.
- **Skills that grow**: "Save as skill" captures the current conversation as a `SKILL.md` template in the home base; usage counts persist locally (`skill-usage.json`) and show in the Skills pane; the welcome card surfaces the most-used skills as one-click starters.
- **Interface craft** (Apple HIG-informed): instant press feedback on every control, modal materialization with blurred backdrop, breathing pending-tool indicator, composer focus ring, hover-revealed copy action on assistant replies, tightened display typography, themed slim scrollbars, and `prefers-reduced-motion` / `prefers-reduced-transparency` equivalents.
- **Tests**: `mcp-discovery` and `mcp-client` regressions added; the tool-call golden fixture now covers discovery → session registration → schema round-trip → live MCP tool call end-to-end.

## Shipped in 0.4.0 — review-before-apply + project awareness

- **Edit review mode** (Settings → Tools, or `YOLO_AUTO_EDIT_REVIEW=review`): `write`/`edit` calls pause the run with the proposed diff rendered in chat. Accept applies it, Reject returns a refusal the model must adapt to, and "Accept all this run" releases every pending and future edit in the run — including parallel tool calls from the same turn. Cancelling a run settles any pending review as cancelled without touching disk. Default remains `auto` (apply immediately with checkpoints).
- **Workspace tree map** (`src/main/workspace-tree.js`): a compact, ignore-aware (built-in skips + plain `.gitignore` names) file map is injected into the system prompt at session start, bounded to 400 entries / 6 levels / 4k chars.
- **Tests**: `workspace-tree` regression added; the tool-call golden fixture now covers accept, reject, accept-all with parallel edits, and cancel-while-pending review flows (and is order-independent for parallel tool results).

## Shipped in 0.5.0 — the everything release

Six parallel workstreams landed:

- **Symbol search** (`src/main/symbols.js`): regex-level JS/TS/Python/Markdown symbol extraction with a 60s-cached index and a `search_symbols` agent tool (ranked exact > prefix > word-boundary > substring > subsequence).
- **Per-model capabilities** (`src/main/model-catalog.js`): context windows, max tokens, and vision detection per model family; drives model registration (vision models get `input: ['text','image']`).
- **Vision plumbing** (`src/main/capture.js`, `src/main/vision-content.js`): the browser tool's `screenshot` action attaches the captured tab image to tool results for vision models (text-only models get a saved file). Composer image paste stays blocked on the Pi SDK — `session.prompt()` is string-only.
- **Terminal panel** (`src/main/shell-session.js`): a persistent login shell in the workspace folder with sentinel-based command completion and exit codes. Deliberately not a PTY (no node-pty dependency); ncurses apps are out of scope.
- **Git integration** (`src/main/git-ops.js`): Git button with branch/ahead-behind/staged/unstaged/untracked/diffstat/log, plus the `git_commit` agent tool — proposals run only after a native confirmation dialog (shell git mutations remain blocked).
- **Change sets** (`src/main/changesets.js`): per-run file grouping with post-state hashes; runs end with a summary card + Revert-all; checkpoint restores warn about files modified outside the app since the run.
- **Custom commands** (`src/main/custom-commands.js`): user `/commands` from `~/.yolo-auto-desktop/commands/*.md` with frontmatter + `{{args}}` templates, autocomplete-integrated, never shadowing built-ins.
- **MCP resources/prompts** (`src/main/mcp-extras.js`): server probes now report resource and prompt counts.

## Shipped in 0.6.0 — multimodal, subagents, and the last mile

- **Composer image input**: paste or drop up to 4 images; `prompt()`'s native `options.images` carries `ImageContent` parts to vision models, and text-only models get files saved to `.yolo-auto/attachments/` with path references. Validated end-to-end in the golden fixture (image parts observed at the provider for a `qwen2.5-vl` session, file fallback for text models).
- **Subagents** (`spawn_agent`): focused tasks run in fresh sessions — parallel when the parent issues several in one turn, one level deep (children don't get the tool), max 3 concurrent per parent, 5-minute timeout with cancel, internal runs bypass the user concurrency limit without stealing the active-session selection, and subagent sessions persist in the Sessions list as the review surface.
- **Per-file revert** in the run change-set card (single-file restore from the run checkpoint, next to the existing Revert-all).
- **MCP prompt picker**: server-defined prompt templates render as chips after a successful probe; one click loads the rendered text into the composer for review before sending.

## Shipped in 0.7.0 — design language v2

The "agent you can watch and undo" identity, expressed properly:

- **Typographic hierarchy**: assistant answers are the hero at 14.5px/1.65 with the user's prompts a half-step quieter; 10–11px is now strictly metadata. Welcome copy explains the product in human words ("your desktop, on autopilot — with seat belts") with a capability-chip row.
- **Focal hierarchy**: tool chrome dims and recedes beneath the answer; the assistant avatar anchors each turn in the accent color.
- **State-telling motion**: a blinking caret while the agent writes, a slow shimmer on running tool heads, a one-shot green pulse on the Checkpoints chip the moment a safety net is created, and a soft green completion wash over the finished answer — all disabled under `prefers-reduced-motion`.
- **Control strip**: Terminal, Git, Checkpoints, and the Edit-review quick toggle live on one translucent material rail above the composer (the review toggle flips the mode instantly via a dedicated IPC, no settings round-trip).
- **Light theme v2**: white assistant cards with soft shadows, tinted user bubbles, and its own chip/modal materials — no longer a flat inversion.

## Shipped in 0.7.1 — cache observability

- **Cache hit ratio everywhere it matters**: a footer chip (`Cache: 82%`) with a read/write/uncached tooltip, per-session cache ratios in the Sessions table, and compaction notes that explain the cache-prefix rebuild. Endpoints that don't report cached tokens render as `—` instead of a misleading 0%.
- **Prefix-cache diagnostics**: mid-session changes to the active tool set (which bust the provider's cacheable prefix) are logged (`cache:tools-changed`) with the added/removed names, so hit-ratio regressions are traceable. Message history was already append-only by design — the other big prefix stabilizer.

## Shipped in 0.8.0 — Agent & Plan modes, Kern design world

- **Agent mode** (Cursor-style): the run operates autonomously — `plan_submit` opens a live checklist (auto-approved), `plan_update` walks steps through active/done/failed with notes, the mode contract instructs verify-and-iterate behavior, and the plan card in chat shows progress in real time.
- **Plan mode** (Devin-style megaplan): same engine, human gate — `plan_submit` blocks the run with an Approve / Reject / Revise decision card; approved plans execute step by step, rejected plans return an adaptation error to the model, revise settles the gate and hands the composer back. Cancelling a run settles pending plan gates as revisions.
- **Kern design world** (per DESIGN.md / PRODUCT.md, reference: Kern Agentic IDE): near-black `#030404` ground, desaturated sage-teal `#6f8d8d` as the only brand accent, warm-gray `#9caaa5` secondary text, purple-gray hairlines, muted semantic states; warm-paper light theme; syntax tokens retuned to sit in the world; mode pills + plan cards as new component grammar.
- **Tests**: `plan` regression (store semantics incl. revise) plus golden-fixture end-to-end scenarios for both modes (auto-approved agent plan with live step tracking; megaplan gate → approve → execute).

## Shipped in 0.9.0 — zero-token combo tools + context manager

Inspired by Kelsey Hightower's "ZTA: Zero Token Architecture" (PlatformCon 2026): every chained tool call costs context and risks losing the thread on small models — fuse the chains.

- **Combo tools** (`src/main/combo-tools.js`): `code_search` (grep + chunk + pull — matches with merged ±context regions, hit lines numbered, one call), `read_section` (symbol-jump slices via the symbol extractor, with a symbol-list hint on a miss), `find_and_read` (name-match + head-read). All bounded (1500 files, 512KB/file, binary-skipping, skip-dirs), all never-throw. The system prompt explicitly prefers them over chained reads.
- **Context manager** (Settings → Model): 128k / 256k / custom context-window presets overriding the model catalog, an independent max-output-tokens control, env-var seeds (`YOLO_AUTO_CONTEXT_PRESET` / `_CONTEXT_WINDOW` / `_MAX_TOKENS`), and clamped validation. `makeProviderModel` applies the overrides so registration, compaction thresholds, and metrics all follow the effective window.
- **Tests**: `combo-tools` (region merging, glob/case filters, symbol sections, path-escape rejection — caught a real off-by-one in region merging) and `context-settings` (preset math + model overrides — caught maxTokens being dropped outside custom preset); the golden fixture gained an end-to-end `code_search` scenario.

## Shipped in 0.10.0 — sharp replies, smart context, usage insights

- **Qwen-Sharp client splice** (Settings → Sharp replies): the terseness contract from [Qwen-Sharp-Chat-Templates](https://huggingface.co/peculiar-ragdoll/Qwen-Sharp-Chat-Templates), appended after the base system prompt exactly like the upstream server template splices it — never replacing user instructions. `docs/qwen-sharp.md` covers installing the full Jinja template on self-hosted endpoints (MLX/llama.cpp/vLLM).
- **Smart context management**: per-run turn totals roll into a 20-turn window; the compaction reserve grows to avg×2 (capped at 60% of the effective context window) whenever that exceeds the configured floor, so heavy turns never clip. Off via Settings or `YOLO_AUTO_SMART_CONTEXT=false`.
- **Peak usage hours**: local-only `usage-hours.json` buckets tokens+runs by local hour; Settings shows a 24-bar histogram with the top-3 peak hours highlighted.
- **Bigger composer**: 96px minimum / 320px max, 14.5px text — the instruction box is finally roomy.
- **Tests**: `insights` regression covers sharp normalization + splice, smart reserve math (growth and the 60% cap), and usage-hours persistence + peak detection.

## Shipped in 0.11.0 — the Explorer panel (Kern layout)

The biggest structural step into the Kern reference's world: a persistent workspace file panel.

- **Explorer panel** (`src/main/explorer.js` + renderer): lazy one-IPC-per-directory tree with cache + full re-render; dirs-first case-insensitive ordering; ignored folders hidden (consistent with the tree map); Kern grammar throughout — flat panel, purple-gray hairline, 24px monospace rows, rotating carets. Opens via the Files chip; the shell grid grows a middle column (works with the collapsed sidebar too).
- **Dirty tracking**: files touched by an agent run (from `run:changes`) carry a sage dot until the next deep refresh — the "file-by-file edit tracking" from the Kern reference, made real.
- **File viewer**: read-only modal with syntax highlighting (extension-detected), line/byte metadata, copy, and Insert-@mention. Path escapes rejected, 256KB cap, binary detection.
- **Tests**: `explorer` regression (listing order, backslash normalization, escape rejection, line-count semantics, oversize/binary guards) — caught three real issues during development.

## Shipped in 0.12.0 — full Kern restructure

The layout now IS the Kern reference's structure, not just its palette:

- **Activity rail** (46px): app mark, Sessions, Explorer, Settings, Theme — active section marked with a sage indicator bar.
- **Side panel**: switches between the Sessions view (recent chats + All-chats) and the Explorer view — one persistent panel, IDE-style, hairline-separated.
- **Flat chat**: floating rounded bubbles are gone. Turns are full-measure sections separated by hairlines, labeled `you` / `yolo-auto` / `skill` / `goal` in small-caps mono; the agent's prose stays the hero at 14.5px.
- **Status bar** (30px, mono): status light + message on the left; reset session / save-as-skill / help links; context · I/O · cache meters on the right — IDE grammar end to end.
- **Settings is an embedded page**: left section nav (Model/Skills/MCP/Tools/Appearance/Logs), scrollable content, sticky Discard/Save footer, Escape returns to chat. No more modal popup.
- **Verified visually** via in-process CDP screenshot (no screen-recording permission needed): rail, panel, chat, and status bar all render aligned with no glitches.

## Next up

### 1. Extensibility (continued)
- Legacy SSE MCP transport; per-server header editing; MCP resource browsing UI.

### 2. Terminal (continued)
- Click-to-run on agent-suggested commands; "trust this folder" per-project allowlists that relax the shell-write guardrails.

### 3. Deeper subagents
- Background (non-blocking) subagents with a completion queue; per-subagent model overrides.

## Non-goals

## Non-goals

- Being an editor. YOLO Auto stays a chat-first agent shell; diffs and checkpoints give it review superpowers without becoming an IDE.
- Cloud services. Everything above runs locally against the configured OpenAI-compatible endpoint.
