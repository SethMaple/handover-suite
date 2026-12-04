# Changelog

All notable changes to this project are documented here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versioning: semver; the handover format itself is versioned separately (`specVersion`, currently `1.0`).

## [1.1.0] — 2026-12-05

Packaging release: the CLI, the MCP server, the exporters and the handover
format are unchanged.

### Changed

- **Version tracks the suite.** `handover-kit` now shares one version number with
  the `handover-suite` repository it ships in (fixed versioning), so an issue
  report and a published version always line up. `specVersion` is unaffected.
- `package.json` gained `repository` / `homepage` / `bugs` / `author`; the
  duplicated `handover` keyword was removed.
- `docs/SPEC.md`, `docs/INTEGRATIONS.md` and `docs/SECURITY.md` are now the only
  copies of those documents — the suite repository links here instead of keeping
  duplicates.

### Removed

- `docs/AGENT-INSTALL.md` from the package. It described installing from a
  release zip that no longer exists; the agent-facing procedure now lives in the
  suite repository as `docs/AGENT-INSTALL.md` and covers both parts.

## [0.1.0] — 2026-12-02

First public MVP.

### Added

- **handover-spec 1.0** — 12 fixed sections, sections 4 (`latest task`) and 5 (`completion status`) mandatory; JSON Schema at `schema/state.schema.json`; state machine `active → handover-requested → handed-over → active`, plus `blocked` and `done`.
- **CLI** — `init`, `status`, `plan`, `execute`, `show`, `audit`, `export`, `resume`, `done`, `mcp`, `hook`. `--json`, `--dir`, `--ratio`, `--dry-run`, `--force`.
- **`execute`** writes `journal.md`, `state.json`, `seed.md` and an archive copy; renders the journal from state; embeds the journal in the seed (`embed`) or only a digest (`reference`).
- **Import** — `execute --journal file.md` maps a Markdown-only handover back into state, so agents that can only write Markdown still work.
- **MCP stdio server** — `handover_status`, `handover_plan`, `handover_execute`, `handover_read`; resources `handover://journal` and `handover://state`; protocol version negotiation; newline-delimited JSON-RPC, zero dependencies.
- **Exporters** — `AGENTS.md` (Codex, Cursor, generic), `CLAUDE.md` + `.mcp.json` + `.claude/settings.json` hooks + `.claude/skills/handover/SKILL.md`, `GEMINI.md` + `.gemini/settings.json`, `.cursor/rules` + `.cursor/mcp.json`, `.qoder/rules` + `.qoder/mcp.json` (experimental), portable skill package. All merges are idempotent and preserve unrelated config.
- **Hooks** — Claude Code `SessionStart` injects the last task and next step; `PreCompact` warns when the journal is stale. Never blocks compaction.
- **Installer** — `scripts/install.sh` verifies checksums, installs globally or into a project, runs `init`/`export`, and never uses sudo or restarts a client. `docs/AGENT-INSTALL.md` is the same procedure written for an AI agent, with an explicit do-not list.
- **Safety** — write-time credential refusal, audit-time secret and privacy scan, exit codes suitable for CI.
- **Docs** — English and Chinese READMEs, `docs/SPEC.md`, `docs/INTEGRATIONS.md` (with verified/unverified status per client), `docs/SECURITY.md`.
- **Tests** — 28 `node:test` cases: spec round-trip, validation, state machine, execute, import, audit, exporters, MCP protocol over a real child process.

### Known gaps

- Real-client runs for Claude Desktop, Codex CLI, Cursor, Qoder and WorkBuddy are still unverified; see the status table in `docs/INTEGRATIONS.md`.
- Threshold detection depends on the host telling the agent its context usage; the CLI accepts `--ratio` but cannot measure it cross-client.
