# yolo-auto-desktop

A local desktop personal assistant for daily driving your life.

YOLO Auto is a desktop agent shell for both everyday computer chores and serious coding work. It can organize messy folders, summarize documents, draft notes, prepare plans, rename photos, create archives, inspect repositories, edit code, run builds/tests, search files, and use safe local commands while you watch.

The runtime is now built on the Pi coding-agent SDK, so coding workflows get Pi's production-grade session, tool, skill, extension, and compaction foundations while the UI stays desktop-friendly.

## Install

Public desktop installers are built by GitHub Actions and attached to GitHub Releases. Published releases also power in-app auto-update checks through `electron-updater`. See `docs/release.md` for the deploy checklist. Unsigned/free builds are supported; Windows/macOS will show OS trust warnings until you add paid code signing/notarization.

For local development:

```bash
npm install
npm start
```

`npm start` first runs `scripts/ensure-electron.js`, which downloads/extracts the Electron binary if npm did not do it correctly.

## Build installers

```bash
npm run check
npm run dist:dir      # unpacked smoke build
npm run dist:win      # Windows NSIS/zip, on Windows
npm run dist:mac      # macOS dmg/zip, on macOS with signing/notarization for public release
npm run dist:linux    # AppImage/deb/rpm, on Linux
```

Release artifacts are written to `release/`. Packaged builds check GitHub Releases for updates on startup and periodically after that.

Open Settings in the app and enter an OpenAI-compatible endpoint:

- API Base URL: defaults to `https://yolo-auto.com/v1` (or use another OpenAI-compatible endpoint)
- API Key (stored at `~/.yolo-auto-desktop/api-keys.json`; never echoed back into the renderer)
- Model: defaults to `qwen3.6-35b-a3b`
- Default thinking level (`none`, `low`, `medium`, `high`, `xhigh`)

Yolo-Auto provider guides:

- [OpenAI-compatible API documentation](https://yolo-auto.com/docs)
- [Pi coding agent API setup](https://yolo-auto.com/pi-coding-agent-api)
- [Qwen API free tier and pricing](https://yolo-auto.com/qwen-api)
- [Flat-rate API plans](https://yolo-auto.com/pricing)

You can also seed settings with environment variables:

```bash
YOLO_AUTO_API_KEY=... YOLO_AUTO_MODEL=... npm start
```

Supported env vars:

- `YOLO_AUTO_API_KEY` / `OPENAI_API_KEY`
- `YOLO_AUTO_BASE_URL` / `OPENAI_BASE_URL`
- `YOLO_AUTO_MODEL` / `OPENAI_MODEL`
- `YOLO_AUTO_THINKING_LEVEL` / `OPENAI_REASONING_EFFORT`
- `YOLO_AUTO_COMPATIBILITY_PRESET` / `YOLO_AUTO_MODEL_COMPATIBILITY` (`openai` or `local-basic`)
- `YOLO_AUTO_MAX_CONCURRENCY` (default `2`, clamped from `1` to `8`)
- `YOLO_AUTO_COMPACTION_ENABLED` (default `true`)
- `YOLO_AUTO_COMPACTION_RESERVE_TOKENS` (default `32000`, so auto-compaction starts at about 75% of the default 128k context window)
- `YOLO_AUTO_COMPACTION_KEEP_RECENT_TOKENS` (default `20000`)
- `YOLO_AUTO_GUARDRAILS` (`ask` or `off`) / `YOLO_AUTO_YOLO=1` to disable command protections
- `YOLO_AUTO_EDIT_REVIEW` (`auto` or `review`) — default `auto`; `review` pauses the agent at every file change for in-chat approval
- `YOLO_AUTO_CONTEXT_PRESET` (`auto`, `128k`, `256k`, or `custom`) with `YOLO_AUTO_CONTEXT_WINDOW` / `YOLO_AUTO_MAX_TOKENS` for the context manager
- `YOLO_AUTO_SHARP_MODE` (`on`/`off`) and `YOLO_AUTO_SMART_CONTEXT` (default on)

## Skills

YOLO Auto keeps a home base at `~/.yolo-auto-desktop`. New sessions start there until the user chooses another folder.

YOLO Auto also creates `~/.yolo-auto-desktop/AGENTS.md` and `~/.yolo-auto-desktop/SOUL.md` if missing, then loads them into each chat as standing instructions and persona/tone context. If the selected folder has its own `AGENTS.md` or `SOUL.md`, those are loaded too. Do not put secrets in these files; they are sent to the configured model.

Skills live in `~/.yolo-auto-desktop/skills/<skill-name>/SKILL.md`. On app startup, YOLO Auto creates the home base and seeds starter skills there if they are missing.

At session start, eligible skills are discovered and a compact skill list is injected into the model prompt. The assistant reads the matching `SKILL.md` with `read` before following its workflow.

Starter skills: `text-transform`, `web-research`, `browser-automation`.

Additional Pi skills can be added through Pi-style settings/resources under the home base or selected project (for example `skills` paths in settings, package resources, or `.pi/skills`).

## Current MVP

- Electron desktop shell over the `@earendil-works/pi-coding-agent` SDK
- Clean chat interface
- Folder picker for changing the active session folder
- Durable Pi JSONL session runtime with coding-agent session files in Electron app data (`pi-sessions`)
- Pi coding tools enabled: `read`, `write`, `edit`, `bash`, `grep`, `find`, and `ls`
- Additional desktop web tools: `web_search`, `web_fetch`, `browser`, plus `get_web` compatibility
- **Image input** — paste or drop images into the composer (up to 4). Vision-capable models (Qwen-VL, GPT-4o, Claude, Gemini…) see them inline; text-only models get them saved to `.yolo-auto/attachments/` with a path reference
- **Subagents** — the `spawn_agent` tool delegates focused tasks to fresh agent sessions that run in parallel (one level deep, max 3 concurrent, 5-minute timeout); subagent sessions stay in the Sessions list for inspection and their edits are checkpointed like any other run
- **Three run modes** — composer mode pills: **Chat** (ask and converse), **Agent** (Cursor-style autonomous runs: the agent plans steps, executes, verifies, and iterates while you steer; the plan is a live checklist), and **Plan** (Devin-style megaplan: the agent drafts a structured plan and the run pauses until you Approve, Reject, or send it back for revision, then executes step by step)
- **Inline diff cards** — every agent `write`/`edit` renders as a colored, line-numbered diff in chat with `+added/-removed` stats and a one-click *Revert this file* control
- **Review-before-apply editing** — Settings → Tools → Edit review. In review mode the agent pauses at every `write`/`edit` with the proposed diff in chat; Accept applies it, Reject sends the refusal back to the model, and "Accept all this run" keeps long runs moving. Checkpoints still protect you in both modes
- **Run change-set summaries** — every run that touches files ends with a grouped changes card (files, stats) with per-file *revert* buttons and one-click *Revert all changes*; restores warn when files changed outside the app since the run
- **Zero-token combo tools** — single calls that replace the chains small models fumble: `code_search` (grep + chunk + pull with merged context windows in one call), `read_section` (jump to a symbol or line range instead of streaming whole files), and `find_and_read` (locate files by name and read their heads). The system prompt tells the model to prefer these over chained `grep`/`read`/`find` — fewer calls, less context, no lost thread
- **Context manager** (Settings → Model) — control the context window with **128k / 256k / custom** presets (overriding the model catalog, e.g. to cap a big model on a smaller serving tier) plus an independent **max output tokens** control; compaction thresholds follow the effective window
- **Smart context management** — tracks your real per-turn token usage and automatically grows the compaction reserve (avg × 2, capped at 60% of the window) so heavy turns never get clipped; toggleable in Settings
- **Sharp replies (Qwen-Sharp style)** — a client-side port of the [Qwen-Sharp-Chat-Templates](https://huggingface.co/peculiar-ragdoll/Qwen-Sharp-Chat-Templates) terseness splice: answers lead with the answer, no preamble, caveats and specifics kept — appended after (never replacing) your own instructions. See `docs/qwen-sharp.md` for installing the full server-side template on self-hosted endpoints
- **Usage insights** (Settings → Model) — a 24-hour local histogram of when this machine uses the agent, with peak-hours detection; recorded locally, never sent anywhere
- **IDE-grade layout (Kern)** — the whole app restructured: a left **activity rail** (sessions · explorer · settings · theme), a full-height **side panel** that switches between Sessions and the file Explorer, a flat **full-bleed chat** (hairline-separated turns with `you` / `yolo-auto` mono labels — no floating bubbles), and an IDE **status bar** (status, reset/save-as-skill, context · I/O · cache meters)
- **Settings as an embedded page** — Settings is now a full page in the main area with a left section nav and a sticky Discard/Save footer, replacing the popup modal
- **Workspace Explorer** — a Kern-style file panel (Files chip on the control strip): lazy directory tree with hairline panels and dense rows, ignored folders hidden; files the agent changed carry a dirty dot; clicking any file opens a read-only syntax-highlighted viewer with line counts, copy, and one-click @mention insertion. Path-escape protected, size and binary guarded
- **Roomy composer** — the instruction box got a major size upgrade (4-line minimum, 320px max, 14.5px text)
- **Symbol search** — `search_symbols` agent tool finds where functions/classes/definitions live (JS/TS/Python/Markdown) far cheaper than grep; backed by a cached regex-level index
- **Per-model capabilities** — known model families (Qwen, GPT, Claude, Gemini, …) get real context windows, max-output tokens, and vision detection from a local catalog instead of one hardcoded window
- **Browser screenshots (vision-ready)** — the browser tool's new `screenshot` action captures the tab; vision-capable models see the image inline (enable e.g. a qwen-vl model), text-only models get the saved file path
- **Git panel + agent-proposed commits** — a Git button shows branch/ahead/behind, staged/unstaged/untracked, diffstat, and recent commits; the `git_commit` tool lets the agent propose a commit that only runs after you confirm in a dialog (shell git mutations stay blocked)
- **Terminal panel** — a persistent shell in the workspace folder with command completion markers and exit codes (long-lived login shell, not a full PTY)
- **User-defined commands** — drop `*.md` files with frontmatter into `~/.yolo-auto-desktop/commands/` to create your own `/slash` commands with `{{args}}` templates; they autocomplete in the composer
- **MCP resources & prompts** — the MCP pane's Test button reports resources and prompts served by each enabled server; prompt templates load into the composer as editable text with one click
- **Workspace tree map** — every session starts with a compact, ignore-aware file map in the system prompt so the agent knows the project shape without burning tool calls on `find`/`ls`
- **Workspace checkpoints** — files are snapshotted before each agent run that changes them; the Checkpoints panel lists snapshots and can restore the whole workspace (or delete agent-created files) to any checkpoint, with confirmation
- **MCP auto-discovery** — Settings → MCP scans configs from Claude Desktop, Claude Code, Cursor, VS Code, Windsurf, and `.mcp.json` files on this machine and lists every server it finds (stdio and HTTP). Servers are strictly opt-in: nothing connects until you enable one, secrets never leave the main process, and enabled servers' tools join sessions as `mcp__server__tool` with their real JSON Schemas. Built-in MCP client, zero dependencies
- **Skills that grow with you** — "Save as skill" captures the current conversation as a reusable `SKILL.md` in your YOLO Auto home; the welcome card shows your most-used skills as one-click starters; the Skills pane tracks usage
- **Real `@file` mentions** — mentioning files with `@path` attaches their current contents to your message (`<attached-files>` block), with size/binary limits and dedupe; the transcript still shows only what you typed
- **Code block polish** — syntax highlighting for JS/TS, Python, Bash, JSON, and CSS, plus per-block Copy buttons and a copy action on every assistant reply
- **Interface craft** — instant press feedback on every control, modal materialization, breathing pending indicators, refined focus states, and `prefers-reduced-motion` / `prefers-reduced-transparency` support
- **Design language, v2 (Kern world)** — near-black ground with a single desaturated sage-teal accent, warm-gray text, and purple-gray hairlines; the answer is the visual hero (14.5px type, generous leading) while tool chrome recedes; a unified translucent **control strip** (Terminal · Git · Checkpoints · Review toggle) above the composer; state-telling motion (streaming caret, running-tool shimmer, a green pulse when a checkpoint lands, a soft completion wash when a run finishes); a warm-paper light theme with its own materials; and a welcome screen with actual personality
- Pi context management: session persistence, retry settings, skills, prompt templates, extensions, and automatic compaction support through the SDK
- Session context/usage visibility with active context meter, input/output token totals, a prompt-cache hit-ratio chip (read/write/uncached tooltip; "—" when the endpoint reports no cached tokens), and status updates
- Context compaction settings in Settings, enabled by default with a 32k reserve (~75% of the default 128k context window)
- Home base at `~/.yolo-auto-desktop` with Pi-style resources: `AGENTS.md`, `SOUL.md`, and skills in `~/.yolo-auto-desktop/skills`
- Starter skills: `text-transform`, `web-research`, and `browser-automation`
- OpenAI-compatible provider registration through the Pi model registry
- Default thinking level in Settings plus per-chat thinking level override
- Lightweight model compatibility presets for OpenAI-compatible vs local/basic endpoints
- Local command shorthands: `!cmd`, `!!cmd`, `/compact`, `/session`, `/tools`, bundled `pi-loop-police` loop detection via `/loop-police`, and Pi goal commands from `pi-goal-x` (`/goals`, `/goals-set`, `/sisyphus`, `/goal-status`, etc.; `/goal-set` aliases to `/goals-set`)
- Multiple sessions can run at once; Settings → Max concurrent sessions defaults to 2 and is enforced only when pressing Send
- If Send would exceed max concurrency, YOLO Auto shows the blocking sessions with options to terminate one and send, or cancel and wait
- While a session works: Enter steers, Alt+Enter queues a follow-up, Esc/Cancel or typing `/stop` stops that session
- Local file, web, and command abilities kept behind a simple desktop UI
- AI Guardrails setting for approval before extremely dangerous shell commands, with easy YOLO mode disable
- App logs in Electron user data (`app.log`) with an in-app Logs button and retry logging for transient model failures

See `docs/roadmap.md` for where YOLO Auto is headed next (repo maps, image/vision input, MCP, terminal panel, and more).
