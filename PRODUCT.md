# PRODUCT.md — YOLO Auto Desktop

## What it is
A local-first desktop AI agent for daily-driving a computer: everyday chores (organize folders, summarize documents, rename photos) and serious coding work (edit code, run builds/tests, drive a browser, commit with approval). Positioned between pi-mono and OpenClaw: a chat-first agent shell — deliberately not an IDE.

## Who it's for
Developers and technical Mac/Windows/Linux users who want an autonomous agent they can **watch and undo**. The differentiator is supervisable autonomy: every edit shows a diff, every run has a checkpoint, dangerous acts require confirmation, nothing is hidden.

## Core truth (do not break)
- Local-first: everything runs against a user-configured OpenAI-compatible endpoint; no cloud services of our own.
- Trust surface: diffs, checkpoints + revert, edit-review gates, git-commit confirmation, guardrails on bash.
- Agent capabilities: read/write/edit/bash/grep/find/ls, web_search/web_fetch/browser (+screenshots), MCP servers (auto-discovered, opt-in), subagents (one level), symbol search, image input for vision models.
- Modes of working: quick chat; autonomous agent runs (Cursor-style, live todos); plan-first execution (Devin-style megaplan with human approval before execution).
- Sessions persist as JSONL; skills/commands live in ~/.yolo-auto-desktop.

## Surfaces
1. **Chat shell** (primary): messages with inline tool activity, diff cards, review cards, plan cards, change summaries.
2. **Control strip**: Terminal · Git · Checkpoints · Edit-review toggle.
3. **Settings**: Model / Skills (searchable) / MCP / Tools / Appearance / Logs.
4. **Modals**: Sessions manager, Checkpoints, Git, Save-as-skill.

## Voice
Plain, confident, calm. Controls name their action. Errors name the problem and the recovery. No exclamation marks, no hype.

## Visual direction (v2 — "Kern world")
Dark-mode developer-first: near-black ground, desaturated sage-teal accent, warm-gray secondary text, purple-gray borders, split-panel clarity, action-state transparency. See DESIGN.md.
