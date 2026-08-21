# Changelog

All notable changes to YOLO Auto Desktop, from the 0.1.8 baseline through 0.12.0.

## [0.12.0] — Full Kern restructure + plan-aware concurrency

The layout now IS the Kern reference's structure (Dribbble shot 27451072), with the palette pixel-sampled from the actual frames — and concurrency is managed against the yolo-auto.com plan budget.

### Layout & design
- **Activity rail** (46px): app mark, Sessions, Explorer, Settings, Theme — active section marked with an indicator bar.
- **Side panel**: switches between the Sessions view (recent chats + All-chats) and the Explorer view — one persistent panel, IDE-style, hairline-separated.
- **Flat chat**: floating rounded bubbles are gone. Turns are full-measure sections separated by hairlines, labeled `you` / `yolo-auto` / `skill` / `goal` in small-caps; the agent's prose stays the hero at 14.5px.
- **Status bar** (30px): status light + message on the left; reset session / save-as-skill / help links; context · I/O · cache · unit meters on the right — IDE grammar end to end.
- **Settings is an embedded page**: left section nav (Model / Skills / MCP / Tools / Appearance / Logs), scrollable content, sticky Discard/Save footer, Escape returns to chat. No more modal popup.
- **Sampled reference palette (v5)**: neutral near-black ground `#050506`, gray panel ladder `#0a0a0b → #1c2123`, saturated action blue `#0058e4`, orange primary pill, bright status dots `#00c94f` / `#ff2b3a`; sharp 0–4px container edges; circular blue send button; flat gray chips for secondary controls.
- **Design delta pass (v4)**: dense 56px session rows with hover tint and active marker; settings nav as compact 32px rows; composer on a single gray hairline (border OR shadow, never both); Inter for speaker labels and status-bar text with mono reserved for measurements; welcome state on the 930px measure; keyboard focus rings across all chrome; thin scrollbars in every pane.
- **SVG icon system**: every unicode/emoji glyph replaced with a drawn line-icon family — 16px viewBox, `stroke="currentColor"`, 1.5px round strokes, Lucide-style geometry — covering the rail, control chips, explorer, workspace hub, and modal controls.
- **Bigger composer**: full-width input (was squeezed into a 318px column by a grid bug), 92px resting height, auto-grows to 260px; footer row with mode pills left, Set Goal and the circular Send right.
- **Overlap fix**: the chat shell was 30px taller than its area (leftover `100vh` rule), spilling the composer over the status bar at every window size — now fills its container with zero overlap verified at four window sizes.

### Plan-aware concurrency (auto or manual)
- Client-side **concurrent-unit ledger** mirroring the yolo-auto.com proxy: prompt size decides unit cost (1u ≤ 32,768 / 2u ≤ 98,304 / 3u ≤ 131,072 estimated prompt tokens — messages + tool schemas, conservatively estimated), every valid request still fits its plan (reservation capped to the budget), a request dispatches only when `active reserved + new ≤ budget`, strict FIFO queueing otherwise.
- **Auto mode** fetches `GET /v1/usage` and reads the project's plan (`project.planId`) and unit budget (`project.maxConcurrency` / `concurrencySlots`) directly; streaming requests hold their units until the stream ends; failed dispatches release immediately; sessions and subagents share the one project budget; the session-start limit follows the budget.
- **Manual mode** bypasses the unit math and uses the plain max-concurrent-sessions limit.
- **Settings → Concurrency & plan**: mode toggle, plan picker (Auto-detect / Starter / Builder / Pro / Custom units), live usage summary (project name, plan, budget, today's requests/tokens) with Refresh.
- **Status bar meter**: live `u used/budget` (+queued) in auto mode.

### Session management
- **Session delete**: quiet hover-revealed remove button on every session row (side panel + sessions modal) with a two-click inline confirm (2.5s auto-disarm). Deleting a running session cancels the run first; deleting the active session resets to a fresh empty chat. Path-traversal guarded (fixed a real arbitrary-file-delete hole in the process).

### Tests
- 31 regression suites (30 in the chain + golden fixture). New: `quota-regression.js` (unit tiers, budget capping, FIFO admission, stream-held reservations, failed-dispatch release, manual bypass, live payload shape).

## [0.11.0] — The Explorer panel (Kern layout begins)

- **Explorer panel**: lazy one-IPC-per-directory workspace tree with cache + full re-render; dirs-first case-insensitive ordering; ignored folders hidden; Kern grammar — flat panel, hairline separators, 24px monospace rows, rotating carets. Opens via the Files chip.
- **Dirty tracking**: files touched by an agent run carry a sage dot until the next deep refresh.
- **File viewer**: read-only modal with syntax highlighting, line/byte metadata, copy, and Insert-@mention. Path escapes rejected, 256KB cap, binary detection.
- **Skills search box**: filter loaded skills by name in Settings → Skills.
- **Tests**: `explorer` regression (listing order, backslash normalization, escape rejection, line-count semantics, oversize/binary guards).

## [0.10.0] — Sharp replies, smart context, usage insights

- **Qwen-Sharp client splice** (Settings → Sharp replies): the terseness contract from Qwen-Sharp-Chat-Templates, appended after the base system prompt exactly like the upstream server template — never replacing user instructions. `docs/qwen-sharp.md` covers installing the full Jinja template on self-hosted endpoints.
- **Smart context management**: per-run turn totals roll into a 20-turn window; the compaction reserve grows to avg×2 (capped at 60% of the effective context window) when that exceeds the configured floor.
- **Peak usage hours**: local-only usage histogram by local hour; Settings shows a 24-bar chart with top-3 peaks highlighted.
- **Bigger composer** (first pass): 96px min / 320px max.
- **Tests**: `insights` regression (sharp normalization + splice, smart reserve math, usage-hours persistence + peak detection).

## [0.9.0] — Zero-token combo tools + context manager

Inspired by Kelsey Hightower's "ZTA: Zero Token Architecture" (PlatformCon 2026): every chained tool call costs context — fuse the chains.

- **Combo tools**: `code_search` (grep + chunk + pull in one call — merged ±context regions, hit lines numbered), `read_section` (symbol-jump slices), `find_and_read` (name-match + head-read). All bounded (1500 files, 512KB/file, binary-skipping), all never-throw; the system prompt prefers them over chained reads.
- **Context manager** (Settings → Model): 128k / 256k / custom context-window presets, independent max-output-tokens control, env-var seeds, clamped validation; registration, compaction, and metrics all follow the effective window.
- **Tests**: `combo-tools` (region merging — caught a real off-by-one — glob/case filters, symbol sections, path-escape rejection) and `context-settings` (preset math — caught maxTokens dropped outside custom preset).

## [0.8.0] — Agent & Plan modes, Kern design world

- **Agent mode** (Cursor-style): autonomous runs with a live checklist — `plan_submit` auto-opens, `plan_update` walks steps through active/done/failed with notes, real-time plan card.
- **Plan mode** (Devin-style megaplan): human gate — Approve / Reject / Revise decision card before execution; rejected plans return an adaptation error; revise settles the gate. Cancelling settles pending gates as revisions.
- **Kern design world** (first pass): near-black ground, single desaturated accent, warm-gray secondary text, purple-gray hairlines; mode pills + plan cards as component grammar; warm-paper light theme; DESIGN.md / PRODUCT.md written.
- **Tests**: `plan` regression + golden-fixture end-to-end scenarios for both modes.

## [0.7.1] — Cache observability

- **Cache hit ratio**: footer chip with read/write/uncached tooltip, per-session ratios in the Sessions table, compaction notes explaining cache-prefix rebuilds. Endpoints without cached-token reporting render `—`, not a misleading 0%.
- **Prefix-cache diagnostics**: mid-session tool-set changes (which bust the cacheable prefix) are logged with added/removed names.

## [0.7.0] — Design language v2

- **Typographic hierarchy**: assistant answers the hero at 14.5px/1.65; 10–11px strictly metadata; welcome copy in human words with capability chips.
- **Focal hierarchy**: tool chrome dims beneath the answer; accent-anchored turns.
- **State-telling motion**: blinking caret while writing, shimmer on running tools, checkpoint pulse, completion wash — all `prefers-reduced-motion`-aware.
- **Control strip**: Terminal · Git · Checkpoints · Edit-review toggle on one translucent rail above the composer.
- **Light theme v2**: its own materials, not a flat inversion.

## [0.6.0] — Multimodal, subagents, last mile

- **Composer image input**: paste or drop up to 4 images; vision models receive native image parts, text-only models get files saved with path references.
- **Subagents** (`spawn_agent`): focused tasks in fresh sessions — parallel spawns, one level deep, max 3 concurrent per parent, 5-minute timeout with cancel, internal runs bypass the user concurrency limit without stealing the active-session selection; subagent sessions persist as the review surface.
- **Per-file revert** in the run change-set card.
- **MCP prompt picker**: server-defined prompt templates render as chips after a probe; one click loads the rendered text into the composer.

## [0.5.0] — The everything release

- **Symbol search**: regex-level JS/TS/Python/Markdown symbol extraction, 60s-cached index, `search_symbols` agent tool with ranked matching.
- **Per-model capabilities**: context windows, max tokens, vision detection per family.
- **Vision plumbing**: browser screenshots attach to tool results for vision models.
- **Terminal panel**: persistent login shell with sentinel-based completion; deliberately not a PTY.
- **Git integration**: branch/ahead-behind/staged/unstaged/diffstat/log panel + `git_commit` tool behind a native confirmation dialog.
- **Change sets**: per-run file grouping with post-state hashes, summary card + Revert-all.
- **Custom commands**: user `/commands` from `~/.yolo-auto-desktop/commands/*.md` with frontmatter + `{{args}}`, autocomplete-integrated.
- **MCP resources/prompts**: probes report resource and prompt counts.

## [0.4.0] — Review-before-apply + project awareness

- **Edit review mode**: `write`/`edit` calls pause with the proposed diff in chat; Accept / Reject / Accept-all (parallel-tool-call safe); cancel settles pending reviews without touching disk. Default remains auto-apply with checkpoints.
- **Workspace tree map**: compact, ignore-aware file map in the system prompt (400 entries / 6 levels / 4k chars).

## [0.3.0] — Extensibility + craft

- **MCP auto-discovery + client**: scans Claude Desktop, Claude Code, Cursor, VS Code, Windsurf, and `.mcp.json` configs; dedupes; expands `$ENV` refs; opt-in servers; tools join sessions as `mcp__<server>__<tool>` with real JSON Schemas through a zero-dependency JSON-RPC client (stdio + streamable HTTP). Secrets never cross the IPC bridge; results capped.
- **Skills that grow**: "Save as skill" captures the conversation as a SKILL.md template; usage counts persist and show in the Skills pane; welcome card surfaces most-used skills.
- **Interface craft**: press feedback, modal materialization, breathing pending indicator, composer focus ring, copy-on-reply, throttled streaming.

## [0.2.0] — The "trustable edits" release

- **Inline diff cards**: every `write`/`edit` renders a line-numbered colored diff with stats, persisted in session history.
- **Workspace checkpoints**: one snapshot per agent run, whole-run restore, per-file revert; 20 newest kept per session.
- **Real `@file` mentions**: `@path` attaches current file content (32k/file, 96k total caps, binaries skipped).
- **Chat polish**: syntax highlighting (js/ts/py/bash/json/css), copy buttons, throttled markdown streaming.

## [0.1.8] — Baseline

The starting point: a single-session Electron chat shell against an OpenAI-compatible endpoint with bash/write/edit/read tools and a minimal sidebar UI.
