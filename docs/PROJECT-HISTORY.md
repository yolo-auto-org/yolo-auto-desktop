# YOLO Auto Desktop — complete project history

The full account of everything done to this repository, from the starting point to v0.12.0. Nothing summarized away; every addition, change, fix, test, document, and release.

---

## 1. The starting point (v0.1.8 baseline)

The repo as cloned from `github.com/yolo-auto-org/yolo-auto-desktop`:

- Electron app (main / preload / renderer), contextIsolation + sandbox, strict CSP (`connect-src 'none'`)
- Pi coding-agent SDK (`@earendil-works/pi-coding-agent`) wired to one OpenAI-compatible provider (yolo-auto.com/v1, `qwen3.6-35b-a3b` default)
- Hand-rolled DOM renderer — no frontend framework
- A single chat session at a time; minimal sidebar UI; a settings popup modal
- Basic agent tools: bash, write, edit, read
- No diff display, no checkpoints, no review gates, no MCP, no skills, no subagents, no tests, no docs

## 2. Version-by-version

### 0.2.0 — the "trustable edits" release
- **Inline diff cards** (`src/main/diff.js`): every `write`/`edit` tool call renders a line-numbered, colored diff with stats, computed from real before/after disk content, capped for IPC safety, persisted in session JSONL so history reloads still show them
- **Workspace checkpoints** (`src/main/checkpoints.js`): one snapshot per agent run (created lazily on first file mutation), first-snapshot-wins per file, whole-run restore behind a native confirmation, per-file Revert buttons, 20 newest kept per session
- **Real `@file` mentions**: `@path` in a prompt attaches the file's current content (`<attached-files>` block, 32k/file + 96k total caps, binaries skipped, dedupe); the transcript shows only the typed text
- **Chat polish**: syntax highlighting for js/ts, python, bash, json, css (`src/renderer/highlight.js`); Copy buttons on code blocks; throttled markdown streaming (≤1 render / 150ms)
- Consistency fix: context window constant unified at 131,072 across metrics and registry
- Tests: `diff`, `checkpoint`, `mention expansion`, `highlighter` suites; golden fixture gains a write → diff → checkpoint → restore loop

### 0.3.0 — extensibility + craft
- **MCP auto-discovery** (`src/main/mcp-discovery.js`): scans Claude Desktop, Claude Code, Cursor, VS Code, Windsurf, and `.mcp.json` (user + project scope), dedupes across apps, expands `$ENV` refs; servers strictly opt-in — discovery never connects
- **MCP client** (`src/main/mcp-client.js`): zero-dependency JSON-RPC over stdio + streamable HTTP (legacy SSE refused with a clear message); enabled servers' tools join sessions as `mcp__<server>__<tool>` carrying their real JSON Schemas; secrets never cross the IPC bridge; results capped
- **Skills that grow**: "Save as skill" captures the conversation as a `SKILL.md` template in the home base; usage counts persist (`skill-usage.json`) and show in Settings; welcome card surfaces most-used skills as one-click starters
- **Interface craft pass**: instant press feedback, modal materialization with blurred backdrop, breathing pending-tool indicator, composer focus ring, hover-revealed copy on replies, tightened display typography, themed slim scrollbars, reduced-motion/transparency equivalents
- Tests: `mcp-discovery`, `mcp-client`; golden fixture covers discovery → registration → schema round-trip → live MCP tool call

### 0.4.0 — review-before-apply + project awareness
- **Edit review mode** (Settings → Tools or `YOLO_AUTO_EDIT_REVIEW=review`): `write`/`edit` pause the run with the proposed diff in chat; Accept applies, Reject returns a refusal the model adapts to, "Accept all this run" releases every pending + future edit including parallel tool calls; cancel settles pending reviews without touching disk
- **Workspace tree map** (`src/main/workspace-tree.js`): compact ignore-aware file map (built-in skips + plain `.gitignore` names) injected into the system prompt, bounded to 400 entries / 6 levels / 4k chars
- Tests: `workspace-tree`; golden fixture covers accept / reject / accept-all with parallel edits and cancel-while-pending, made order-independent

### 0.5.0 — the everything release (six workstreams)
- **Symbol search** (`src/main/symbols.js`): regex-level JS/TS/Python/Markdown symbol extraction, 60s-cached index, `search_symbols` agent tool with ranked matching (exact > prefix > word-boundary > substring > subsequence)
- **Per-model capabilities** (`src/main/model-catalog.js`): context windows, max tokens, vision detection per model family; vision models register `input: ['text','image']`
- **Vision plumbing** (`src/main/capture.js`, `src/main/vision-content.js`): browser screenshot action attaches the captured tab image to tool results for vision models
- **Terminal panel** (`src/main/shell-session.js`): persistent login shell in the workspace folder, sentinel-based command completion and exit codes; deliberately not a PTY (no node-pty dependency)
- **Git integration** (`src/main/git-ops.js`): Git button with branch / ahead-behind / staged / unstaged / untracked / diffstat / log; `git_commit` agent tool runs only after a native confirmation dialog
- **Change sets** (`src/main/changesets.js`): per-run file grouping with post-state hashes; run summary card + Revert-all; checkpoint restores warn about files modified outside the app
- **Custom commands** (`src/main/custom-commands.js`): user `/commands` from `~/.yolo-auto-desktop/commands/*.md` with frontmatter + `{{args}}` templates, autocomplete-integrated, never shadowing built-ins
- **MCP resources/prompts** (`src/main/mcp-extras.js`): probes report resource and prompt counts

### 0.6.0 — multimodal, subagents, the last mile
- **Composer image input**: paste or drop up to 4 images; `prompt()`'s native `options.images` carries `ImageContent` parts to vision models; text-only models get files saved to `.yolo-auto/attachments/` with path references; validated end-to-end in the golden fixture (image parts observed at the provider for a `qwen2.5-vl` session)
- **Subagents** (`spawn_agent` tool): focused tasks in fresh sessions; parallel spawns in one turn; one level deep; max 3 concurrent per parent; 5-minute timeout with cancel; internal runs bypass the user concurrency limit without stealing the active-session selection; subagent sessions persist in Sessions as the review surface
- **Per-file revert** in the run change-set card
- **MCP prompt picker**: server prompt templates render as chips after a probe; one click loads rendered text into the composer

### 0.7.0 — design language v2
- Typographic hierarchy: assistant answers the hero at 14.5px/1.65, user prompts a half-step quieter, 10–11px strictly metadata; welcome copy in human words with capability chips
- Focal hierarchy: tool chrome dims and recedes; accent-anchored turns
- State-telling motion: blinking caret while writing, shimmer on running tools, one-shot checkpoint pulse, completion wash — all under `prefers-reduced-motion`
- Control strip: Terminal · Git · Checkpoints · Edit-review toggle on one translucent rail above the composer (review toggle flips via dedicated IPC)
- Light theme v2 with its own materials

### 0.7.1 — cache observability
- **Cache hit ratio**: footer chip (`Cache: 82%`) with read/write/uncached tooltip; per-session ratios in the Sessions table; compaction notes explaining prefix rebuilds; endpoints without cached-token reporting show `—`, not 0%
- **Prefix-cache diagnostics**: mid-session tool-set changes (which bust the cacheable prefix) logged with added/removed names

### 0.8.0 — Agent & Plan modes + the Kern design world
- **Agent mode** (Cursor-style): autonomous runs; `plan_submit` opens a live auto-approved checklist; `plan_update` walks steps through active/done/failed with notes; real-time plan card
- **Plan mode** (Devin-style megaplan): human gate — `plan_submit` blocks with an Approve / Reject / Revise card; approved plans execute step by step; rejected plans return an adaptation error; revise settles the gate; cancel settles pending gates as revisions
- **Kern design world, first pass** (PRODUCT.md + DESIGN.md authored): near-black ground, single desaturated sage accent, warm-gray secondary text, purple-gray hairlines; mode pills + plan cards as component grammar; warm-paper light theme
- Tests: `plan` regression + golden-fixture end-to-end scenarios for both modes

### 0.9.0 — zero-token combo tools + context manager
Inspired by Kelsey Hightower's "ZTA: Zero Token Architecture" (PlatformCon 2026): chained tool calls cost context and small models lose the thread — fuse the chains.
- **Combo tools** (`src/main/combo-tools.js`): `code_search` (grep + chunk + pull in one call; merged ±context regions; hit lines numbered), `read_section` (symbol-jump slices via the symbol extractor, symbol-list hint on miss), `find_and_read` (name-match + head-read); all bounded (1500 files, 512KB/file, binary-skipping) and never-throw; the system prompt prefers them over chained reads
- **Context manager** (Settings → Model): 128k / 256k / custom context-window presets overriding the catalog; independent max-output-tokens control; env-var seeds (`YOLO_AUTO_CONTEXT_PRESET` / `_CONTEXT_WINDOW` / `_MAX_TOKENS`); clamped validation; registration, compaction, and metrics follow the effective window
- Tests: `combo-tools` (caught a real off-by-one in region merging), `context-settings` (caught maxTokens dropped outside custom preset); golden `code_search` scenario

### 0.10.0 — sharp replies, smart context, usage insights
- **Qwen-Sharp client splice** (Settings → Sharp replies): the terseness contract from the Qwen-Sharp-Chat-Templates, appended after the base system prompt exactly like the upstream server template — never replacing user instructions; `docs/qwen-sharp.md` covers the full Jinja template on self-hosted endpoints (MLX / llama.cpp / vLLM)
- **Smart context management**: per-run turn totals roll into a 20-turn window; the compaction reserve grows to avg×2 (capped at 60% of the effective window) when that exceeds the floor; toggle + `YOLO_AUTO_SMART_CONTEXT` env
- **Peak usage hours**: local-only `usage-hours.json` bucketing tokens + runs by local hour; Settings shows a 24-bar histogram with top-3 peaks
- **Bigger composer** (first pass): 96px min / 320px max, 14.5px text
- Tests: `insights` (sharp normalization + splice, smart reserve math and cap, usage-hours persistence + peak detection)

### 0.11.0 — the Explorer panel
- **Explorer panel** (`src/main/explorer.js`): lazy one-IPC-per-directory tree with cache + full re-render; dirs-first case-insensitive ordering; ignored folders hidden; Kern grammar (flat panel, hairline, 24px monospace rows, rotating carets); opens via the Files chip
- **Dirty tracking**: files touched by an agent run carry a dot until the next deep refresh
- **File viewer**: read-only modal, syntax highlighting by extension, line/byte metadata, copy, Insert-@mention; path escapes rejected; 256KB cap; binary detection
- **Skills search box** in Settings → Skills
- Tests: `explorer` (caught three real issues in development: backslash normalization, trailing-newline line counts, locale sort expectations)

### 0.12.0 — the full Kern restructure + plan-aware concurrency
**Layout & design:**
- **Activity rail** (46px): app mark, Sessions, Explorer, Settings, Theme; active section indicator
- **Side panel**: switches between Sessions view (recent chats + All-chats) and Explorer view — one persistent IDE-style panel
- **Flat chat**: no bubbles — full-measure turns separated by hairlines, `you` / `yolo-auto` / `skill` / `goal` small-caps labels, prose hero at 14.5px
- **Status bar** (30px): status light + message; reset / save-as-skill / help links; context · I/O · cache · unit meters
- **Settings as an embedded page**: left section nav (Model / Skills / MCP / Tools / Appearance / Logs), scrollable content, sticky Discard/Save footer, Escape returns to chat
- **Kern v4 delta pass** (audited against the actual reference frames): dense 56px session rows (fixed a 402px grid-stretch bug) with hover tint + active marker; settings nav rebuilt as 32px rows (was 110px inside a legacy box); composer on a single hairline; Inter for speaker labels and status text (mono reserved for measurements); selects inherit the UI face; welcome on the 930px measure; keyboard focus rings; thin scrollbars; no glass decoration
- **SVG icon system**: all unicode/emoji glyphs replaced with a drawn line-icon family — 16px viewBox, `stroke="currentColor"`, 1.5px round strokes, Lucide-style geometry; 20 icons across rail, chips, explorer, workspace hub, modals; plan-step state icons
- **Pixel-sampled re-skin (v5)**: neutral ground `#050506`; panel ladder `#0a0a0b → #1c2123`; action blue `#0058e4`; orange primary pill; bright status dots `#00c94f` / `#ff2b3a`; sharp 0–4px containers; circular blue send button; flat gray chips for secondary controls; DESIGN.md rewritten to the sampled world
- **Bigger composer (done right)**: fixed the grid that squeezed the input into a 318px column and the `#promptInput` vs `.composer-editor` specificity bug that pinned it at 42px — now full-width, 92px resting, auto-grow to 260px, pills + Set Goal + circular Send footer
- **Overlap fix**: the chat shell's leftover `height: 100vh` made it exactly 30px taller than its area, spilling the composer over the status bar at every window size — now `100%` + shrinkable message row + clipped main area; zero overlap verified at four window sizes

**Plan-aware concurrency (auto or manual):**
- **Unit ledger** (`src/main/quota.js`) mirroring the yolo-auto.com proxy: prompt size decides cost (1u ≤ 32,768 / 2u ≤ 98,304 / 3u ≤ 131,072 estimated prompt tokens over messages + tool schemas), reservations capped to the plan budget, dispatch only when `active + new ≤ budget`, strict FIFO queueing
- **Auto mode**: `GET /v1/usage` auto-detects the plan (`project.planId`) and unit budget (`project.maxConcurrency` / `concurrencySlots`) — verified live against the real API; streaming holds units until the stream ends; failed dispatches release immediately; sessions and subagents share the one project budget; session-start limit follows the budget
- **Manual mode**: plain max-concurrent-sessions
- **Settings → Concurrency & plan**: mode toggle, plan picker (Auto-detect / Starter / Builder / Pro / Custom units), live usage summary (project, plan, budget, today's requests/tokens), Refresh button
- **Status meter**: live `u used/budget` (+queued) in the status bar
- Scoped `fetch` gate in the main process: only `POST */chat/completions` to the configured endpoint waits; usage fetches bypass their own gate

**Session management:**
- **Session delete**: hover-revealed "×" on every session row (side panel + sessions modal), two-click inline confirm with 2.5s auto-disarm; deleting a running session cancels the run first; deleting the active session resets to a fresh chat; path-traversal guarded — this fixed a real arbitrary-file-delete hole in the old handler

## 3. Files created along the way

**Main process (22 modules):** `diff.js`, `checkpoints.js`, `mcp-discovery.js`, `mcp-client.js`, `mcp-extras.js`, `workspace-tree.js`, `symbols.js`, `model-catalog.js`, `vision-content.js`, `capture.js`, `shell-session.js`, `git-ops.js`, `changesets.js`, `custom-commands.js`, `combo-tools.js`, `plans.js`, `explorer.js`, `quota.js`, `app-icon.js` (icons pipeline), plus deep work in `pi-sdk-session-manager.js` (~4,700 lines: all custom tools, review gates, checkpoints wiring, mode prompts, Qwen-Sharp splice, smart reserve, usage hours) and `index.js` (IPC surface)

**Renderer:** `highlight.js`; index.html fully rewritten (rail / panel / chat / settings page / status bar); app.js (~5,700 lines) and styles.css (~4,700 lines) carrying the design evolution

**Test suites (26 new scripts, 31 total in the chain):** command-guardrails, tool-calls (golden fixture), web-safety, goals, loop-police, session-events, diff, checkpoints, mention-expansion, highlighter, mcp-discovery, mcp-client, mcp-extras, workspace-tree, symbols, model-catalog, vision-content, shell-session, git-ops, changeset, custom-commands, cache-metrics, plan, combo-tools, context-settings, insights, explorer, quota — plus `tests/fixtures/tool-call-regression.expected.json` grown into a full end-to-end golden

**Docs:** `PRODUCT.md`, `DESIGN.md` (v1 → v3, ending pixel-sampled), `CHANGELOG.md`, `docs/roadmap.md`, `docs/qwen-sharp.md`, README rewritten per release

## 4. Release engineering

- electron-builder packaging: mac dmg + zip, arm64 + x64, ad-hoc signing, icon pipeline (`npm run icons`)
- Versions built and shipped: **0.7.1, 0.9.0, 0.11.0, 0.12.0** (DMG/zip sets in `release/`)
- Git: first commits of the arc (59 files, 15,903 insertions), forked to `meadityabhi/yolo-auto-desktop`, `dev` branch pushed, **PR #2** opened to upstream, **4 GitHub releases** published with artifacts and full notes (0.12.0 Latest; 0.7.1/0.9.0/0.11.0 marked interim pre-releases)
- Visual verification method built: CDP screenshots via `--remote-debugging-port` + in-page measurement (no screen-recording permission), used for every design pass

## 5. Notable bugs found and fixed en route

- MCP tools silently dropped by the `tools:` allow-list (fixed by registering `mcp__` names)
- Parallel accept-all hanging (pending reviews never released)
- Subagent runs stealing the active-session selection
- Golden fixture flakiness (parallel ordering, hash normalization, image-part assertions)
- Plan-decide not flipping stored status
- Combo region-merge off-by-one; highlighter `'js'` alias + broken regex group; explorer backslash normalization and trailing-newline counts
- maxTokens dropped outside custom preset
- Real path-traversal hole in session delete (arbitrary file unlink)
- 402px session rows (grid stretch); 110px settings tabs (flex-basis as height); stray rail glyph; Arial selects; amber/sage token drift
- Composer squeezed to 318px by auto-placed grid columns; 42px pinned by an ID-vs-class specificity bug
- Chat shell `100vh` → 30px composer/status-bar overlap at every window size
- Undetected `/usage` plan shape (real fields: `project.planId`, `project.maxConcurrency`)

## 6. Where it stands

31 test suites green (`npm run check`), packaged 0.12.0 running, `dev` branch pushed, PR open, four releases published. Next up per the roadmap: legacy SSE MCP transport, per-server header editing, click-to-run suggested commands, trust-this-folder shell allowlists, background subagents with a completion queue, per-subagent model overrides.
