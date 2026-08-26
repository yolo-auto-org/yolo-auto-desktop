# YOLO Auto Desktop — complete feature registry

Every feature and function added to the app after cloning the upstream v0.1.8 baseline, enumerated item by item. Companion to `PROJECT-HISTORY.md` (the story) and `CHANGELOG.md` (the versions) — this file is the exhaustive inventory.

---

## 1. Agent tools

Built-in (gated per-session by the Tools settings): `bash`, `read`, `write`, `edit`, `ls`, `grep`, `find`.

Custom tools added:
- `code_search` — grep + chunk + pull in one call: recursive content search with merged ±context regions, numbered hit lines, glob/case filters (zero-token combo tool)
- `read_section` — symbol-jump file slices using the symbol index; returns a symbol list on a miss
- `find_and_read` — file-name match + bounded head-read
- `search_symbols` — ranked symbol lookup (exact > prefix > word-boundary > substring > subsequence) over a 60s-cached JS/TS/Python/Markdown index
- `git_commit` — staged-file commit proposal behind a native confirmation dialog
- `spawn_agent` — subagent: fresh session for a focused task; parallel spawns in one turn; one level deep; max 3 concurrent per parent; 5-minute timeout; cancellable
- `plan_submit` / `plan_update` — the live plan engine (Agent mode auto-approves; Plan mode gates on a human decision)
- `browser` — tab automation: open/list/snapshot/click/fill/press/wait/screenshot/close, for pages `web_fetch` can't handle
- `web_search` — search with extracted results
- `web_fetch` — URL → markdown/text with extraction modes and char caps
- `get_web` — compatibility wrapper (url → web_fetch, query → web_search)
- `mcp__<server>__<tool>` — every tool of every enabled MCP server, carrying the server's real JSON Schema

## 2. Modes & steering

- **Chat mode** — one answer per message
- **Agent mode** — autonomous Cursor-style runs: live todo checklist, verify-and-iterate contract, steer mid-run
- **Plan mode** — Devin-style megaplan: draft → Approve / Reject / Revise card → step-by-step execution
- **Steering** — while a run streams: Enter steers, Alt+Enter queues a follow-up
- **Cancel** — Esc or /stop; settles pending review gates and plan gates safely
- Per-session **thinking level** (off/low/medium/high/xhigh) with model-compatibility awareness

## 3. Trust & safety

- **Inline diff cards** — every `write`/`edit` shows a line-numbered colored diff with stats, from real before/after disk content, persisted in session history
- **Checkpoints** — one snapshot per run; whole-run restore; per-file revert; 20 kept per session; checkpoint pulse on creation
- **Change sets** — per-run file grouping with post-state hashes; end-of-run summary card; Revert-all; warns on files changed outside the app since the run
- **Edit review mode** — Auto (immediate + checkpointed) or Review (every write/edit pauses with the diff; Accept / Reject / Accept-all; parallel-safe; cancel-safe)
- **Bash guardrails** — modes (block/confirm shell writes), dangerous-command confirmation prompts with reason/rule/cwd context
- **Path-traversal guards** — explorer, file viewer, session delete, combo tools all resolve + containment-check
- **Git commit confirmation** — native dialog before any commit runs

## 4. Sessions & concurrency

- Persistent multi-session list (JSONL storage) with recent chats in the side panel and a full manager modal (search, sort by date/title, tabs)
- Session **branch** (fork history into a new session), **select**, **reset**
- **Session delete** — hover-revealed ×, two-click inline confirm (2.5s disarm), cancels running session first, active-session delete → fresh chat, path-guarded
- **Subagent sessions** persist in the list as the review surface
- **Concurrency limits** — manual max-concurrent-sessions (1–8) enforced at Send
- **Plan-aware concurrency (the unit ledger)** — auto mode reads the plan + unit budget from `GET /v1/usage` (`project.planId`, `project.maxConcurrency`); every `/chat/completions` dispatch estimates prompt tokens (messages + tool schemas) → 1u ≤32k / 2u ≤98k / 3u ≤131k, capped to budget; FIFO queue when full; streaming holds units; failed dispatch releases; sessions + subagents share one budget; manual mode bypasses; live `u used/budget` status meter; Settings → Concurrency & plan (mode toggle, plan picker Auto-detect/Starter/Builder/Pro/Custom, usage summary, Refresh)

## 5. Explorer & workspace

- **Explorer panel** — lazy one-IPC-per-directory tree, cached, dirs-first ordering, ignored folders hidden, rotating carets, dirty-file dots on agent-touched files
- **File viewer** — read-only, syntax-highlighted, line/byte metadata, copy, Insert-@mention; 256KB cap, binary detection, path-escape rejection
- **Workspace selection** — folder picker, reveal in Finder, per-session workspace root
- **@file mentions** — attach current file content with typed `@path` autocomplete (32k/file, 96k total caps)
- **Workspace tree map** — ignore-aware file map in the system prompt (400 entries / 6 levels / 4k chars)

## 6. Composer & input

- Big full-width input (92px resting, auto-grow to 260px) with placeholder
- **Image input** — paste/drop up to 4 images; native parts for vision models, file fallback for text models
- Mode pills (Chat/Agent/Plan) + Set Goal chip + circular blue Send in the footer row
- **Slash commands** — `/skill`, `/goal`, `/goals`, `/goals-set`, `/stop`, `/reset`, `/compact`, `/session`, `/tools`, `/debug`, `/loop-police`, `/sisyphus`, plus user-defined `/commands`
- `!` runs bash directly; `!!` runs bash without adding output to context
- Queue panel (steering + follow-up queues), return-to-bottom button, goal chips
- **Custom commands** — `~/.yolo-auto-desktop/commands/*.md` with frontmatter + `{{args}}`, autocomplete-integrated

## 7. Settings (embedded page, six sections)

- **Model**: API base URL, API key (stored separately, status + clear), model picker from the live `/models` catalog, thinking level, compatibility preset (OpenAI-compatible / local-basic), context management (auto / 128k / 256k / custom window + max output tokens), sharp replies toggle, smart context toggle, max concurrent sessions, **Concurrency & plan** section
- **Skills**: searchable skill list, enable/disable, usage counts, extra skill directories, create-from-session
- **MCP**: auto-discovered servers from 6 config sources, per-server enable + probe (tool/resource/prompt counts), prompt chips
- **Tools**: per-tool enable toggles, edit-review mode, guardrails mode, compaction settings
- **Appearance**: theme toggle (dark/light), light theme as its own material
- **Logs**: open log folder; usage insights (peak hours histogram)
- Sticky Discard/Save footer; Escape returns to chat

## 8. MCP

- Discovery across Claude Desktop, Claude Code, Cursor, VS Code, Windsurf, `.mcp.json` (user + project), dedupe + `$ENV` expansion; opt-in only
- Zero-dependency JSON-RPC client: stdio + streamable HTTP; legacy SSE refused with a clear message
- Tools join sessions with real JSON Schemas; secrets stay in the main process; results capped
- **MCP prompts** — server templates render as chips; one click loads rendered text into the composer
- **MCP resources** — listed on probe

## 9. Skills

- `~/.yolo-auto-desktop` home base with SKILL.md files
- **Save as skill** — captures the conversation as a template
- Usage counting + persistence; most-used skills on the welcome card; searchable pane; extra directories

## 10. Context & token management

- Context presets (auto/128k/256k/custom) overriding the model catalog; independent max-output-tokens
- **Compaction** — configurable reserve + keep-recent, with cache-prefix-aware notes
- **Smart context** — 20-turn rolling average; reserve grows to avg×2 capped at 60% of the window
- **Qwen-Sharp splice** — terseness contract appended after the base prompt (never replaces user instructions); self-host guide in docs
- Per-model context windows / max tokens / vision detection from the catalog

## 11. Observability

- Status bar: context meter (`Context: x / 128k`), I/O token meter, cache meter, unit meter
- **Cache hit ratio** — footer chip with read/write/uncached breakdown, per-session ratios, `—` when unreported; tool-set-change prefix-bust logging
- **Usage insights** — local-only usage-hours histogram with top-3 peak hours; request/token stats
- Live plan cards; run summaries; thinking display; streaming with caret

## 12. Design system (Kern, pixel-sampled)

- Shell: 46px activity rail (sessions/explorer/settings/theme) · side panel (sessions ↔ explorer) · main area · 30px status bar
- Flat full-bleed chat: hairline turns, `you`/`yolo-auto` small-caps labels, 930px measure, prose hero at 14.5px
- Sampled palette: ground #050506, ladder → #1c2123, action blue #0058e4, orange primary pill, bright dots #00c94f/#ff2b3a; sharp 0–4px containers; circular send; gray chips for secondary controls
- **SVG icon family** — 20 drawn 16px line icons (1.5px round strokes, currentColor) across all chrome
- Light theme (warm paper); focus rings; thin scrollbars; reduced-motion support; welcome card with capability chips and skill starters

## 13. Panels & modals

- Terminal panel (persistent login shell, sentinel completion, exit codes)
- Git panel (branch/ahead-behind/staged/unstaged/untracked/diffstat/log + commit flow)
- Checkpoints modal (restore/revert)
- Sessions manager modal (search/sort/tabs/delete)
- File viewer modal; save-as-skill modal; plan decision cards; edit-review cards

## 14. IPC API (46 channels)

`app:bootstrap`, `chat:send`, `chat:steer`, `chat:follow-up`, `chat:cancel`, `chat:reset`, `sessions:list`, `sessions:create`, `sessions:branch`, `sessions:select`, `sessions:delete`, `sessions:set-thinking-level`, `sessions:concurrency`, `settings:save`, `settings:save-api-key`, `settings:clear-api-key`, `settings:set-edit-review`, `quota:state`, `quota:refresh-usage`, `workspace:select`, `workspace:set`, `workspace:reveal`, `workspace:file-suggestions`, `workspace:list-dir`, `workspace:read-file`, `skills:list`, `skills:suggestions`, `skills:set-enabled`, `skills:set-extra-dirs`, `skills:create-from-session`, `mcp:list`, `mcp:set-enabled`, `mcp:probe`, `mcp:get-prompt`, `checkpoints:list`, `checkpoints:restore`, `checkpoints:revert-file`, `edit-review:decide`, `plan:decide`, `git:summary`, `terminal:run`, `terminal:dispose`, `commands:list`, `usage:insights`, `logs:open`, `updates:status`, `updates:check`

## 15. Environment variables (26)

`YOLO_AUTO_BASE_URL`, `YOLO_AUTO_API_KEY`, `YOLO_AUTO_MODEL`, `YOLO_AUTO_THINKING_LEVEL`, `YOLO_AUTO_COMPATIBILITY_PRESET`, `YOLO_AUTO_MODEL_COMPATIBILITY`, `YOLO_AUTO_MAX_CONCURRENCY`, `YOLO_AUTO_EDIT_REVIEW`, `YOLO_AUTO_GUARDRAILS`, `YOLO_AUTO_GUARDRAILS_MODE`, `YOLO_AUTO_CONTEXT_PRESET`, `YOLO_AUTO_CONTEXT_WINDOW`, `YOLO_AUTO_MAX_TOKENS`, `YOLO_AUTO_SMART_CONTEXT`, `YOLO_AUTO_SHARP_MODE`, `YOLO_AUTO_COMPACTION_ENABLED`, `YOLO_AUTO_COMPACTION_RESERVE_TOKENS`, `YOLO_AUTO_COMPACTION_KEEP_RECENT_TOKENS`, `YOLO_AUTO_DISABLE_UPDATES`, `YOLO_AUTO_FORCE_UPDATES`, `YOLO_AUTO_UPDATE_REPO`, `YOLO_AUTO_AGENT`, `YOLO_AUTO_YOLO`, `YOLO_AUTO_YOLO_MODE` (+ internal derivations)

## 16. Platform engineering

- **Auto-updates** — status + manual check, disable/force controls
- **Packaging** — electron-builder mac dmg/zip, arm64 + x64, ad-hoc signing, generated icon set
- **31 regression suites** + golden end-to-end fixture; `npm run check` (syntax + all suites)
- CDP-based visual verification harness (screenshots + in-page measurement without screen-recording permission)
- Context-isolation preload bridge (46-method API), strict CSP maintained throughout

## 17. Released

Four packaged releases (0.7.1, 0.9.0, 0.11.0, 0.12.0) with arm64/x64 artifacts, full release notes, CHANGELOG.md, PRODUCT.md, DESIGN.md (pixel-sampled), roadmap, Qwen-Sharp guide, and this registry — on the `dev` branch with PR #2 open to upstream.
