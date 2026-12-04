# Agent integrations

`handover-kit` does not depend on any agent SDK. It gives every agent the same three things:

1. **A protocol it can read** — `.handover/journal.md` (12 sections) and `state.json`.
2. **A command or MCP tool it can call** — `handover-kit status|plan|execute|audit`, or the `handover_*` MCP tools.
3. **A rule file that tells it when to call them** — `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, Cursor rules, a skill.

## Status legend

- **verified (docs)** — checked against the vendor's own documentation on 2026-12-02. Links below.
- **verified (runtime)** — executed against the real client.
- **unverified** — the mechanism is standard MCP/rule-file behaviour but this repo has not confirmed the exact path or field for that client. Treat the generated file as a starting point and check the client docs.

Nothing here is "verified" just because it is widely repeated. If a row says unverified, confirm it before relying on it.

| Agent | How it connects | Status |
|---|---|---|
| Claude Code | `.mcp.json` (`mcpServers`) + hooks in `.claude/settings.json` + `CLAUDE.md` + `.claude/skills/handover/SKILL.md` | verified (docs) for MCP and hooks; runtime unverified |
| Claude Desktop | `claude_desktop_config.json` → `mcpServers` | unverified (vendor page did not load during research) |
| OpenAI Codex CLI | `AGENTS.md` + `[mcp_servers.*]` in `~/.codex/config.toml` | unverified |
| Gemini CLI | `GEMINI.md` + `settings.json` → `mcpServers` (`command`, `args`, `cwd`, `env`) | verified (docs) for the MCP schema; `GEMINI.md` unverified |
| Cursor | `.cursor/mcp.json` + `.cursor/rules/*.mdc` | unverified |
| Qoder | `.qoder/mcp.json` + `.qoder/rules/*.md` | unverified |
| WorkBuddy | MCP guide exists on workbuddy.cn; config file not confirmed | unverified |
| DSH | existing Cordis plugin (`handover_status` / `handover_execute`) or MCP via the host's MCP config | plugin verified on-device; MCP unverified |

Sources checked:

- Claude Code hooks: <https://code.claude.com/docs/en/hooks>
- Claude Code MCP: <https://code.claude.com/docs/en/mcp>
- Gemini CLI MCP: <https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md>
- AGENTS.md convention: <https://agents.md/>
- WorkBuddy MCP guide: <https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/MCP-Guide>

## Claude Code

```bash
npx -y handover-kit export --target claude --dir .
```

Writes:

- `CLAUDE.md` — when to hand over, how, hard rules (inside `<!-- handover-kit:begin/end -->` markers; the rest of the file is untouched).
- `.mcp.json` — adds `mcpServers.handover` next to existing servers.
- `.claude/settings.json` — adds `SessionStart` and `PreCompact` hook groups next to existing hooks.
- `.claude/skills/handover/SKILL.md` — project skill.

The generated hooks call:

```
npx -y handover-kit hook session-start
npx -y handover-kit hook pre-compact
```

`session-start` prints `hookSpecificOutput.additionalContext` with the last handover's task and next step; `pre-compact` prints a `systemMessage` when the journal is stale. **It never blocks compaction** — a handover tool must not be able to trap a session.

Hook input is read from stdin as JSON; `cwd` from that payload decides which project is inspected.

## Gemini CLI

```bash
npx -y handover-kit export --target gemini --dir .
```

`.gemini/settings.json` gets:

```json
{
  "mcpServers": {
    "handover": { "command": "npx", "args": ["-y", "handover-kit", "mcp"] }
  }
}
```

Gemini CLI also supports `cwd` and `env` for stdio servers. If your client does not start the server in the project root, add `"cwd": "/absolute/project/path"` yourself — `handover-kit` will not write absolute paths into a repo that may be committed.

## Codex CLI

```bash
npx -y handover-kit export --target codex --dir .
```

This writes the shared `AGENTS.md` block and prints a TOML snippet for `~/.codex/config.toml`:

```toml
[mcp_servers.handover]
command = "npx"
args = ["-y", "handover-kit", "mcp"]
```

The TOML file is not modified automatically: it lives outside the repo and may contain unrelated credentials.

## Cursor

```bash
npx -y handover-kit export --target cursor --dir .
```

- `.cursor/rules/handover.mdc` — `alwaysApply: true` rule.
- `.cursor/mcp.json` — `mcpServers.handover`.

## Qoder

```bash
npx -y handover-kit export --target qoder --dir .
```

- `.qoder/rules/handover.md`
- `.qoder/mcp.json`

Marked experimental: the rules directory name differs between Qoder products. Check your build and move the file if needed.

## WorkBuddy

WorkBuddy documents MCP support, but the configuration location is not confirmed by this project. Add the same server object to WorkBuddy's MCP settings:

```json
{ "handover": { "command": "npx", "args": ["-y", "handover-kit", "mcp"] } }
```

Then put the rule block from `AGENTS.md` (or `handover-kit export --target agents`) into whatever project-instruction file WorkBuddy reads.

## DSH

The on-device setup already has a Cordis plugin with `handover_status` / `handover_execute`; this package is the portable version of the same protocol. To use the MCP server instead, register:

```json
{ "handover": { "command": "npx", "args": ["-y", "handover-kit", "mcp"] } }
```

in the host's MCP configuration (unverified for this build).

## Any other agent

Either:

- add `AGENTS.md` (most agents read it), or
- call the CLI from a shell tool, or
- connect the MCP server:

```json
{
  "mcpServers": {
    "handover": { "command": "npx", "args": ["-y", "handover-kit", "mcp"] }
  }
}
```

MCP tools exposed:

| Tool | Purpose |
|---|---|
| `handover_status` | status, spec conformance, age, optional ratio advice |
| `handover_plan` | what is missing before handing over |
| `handover_execute` | write journal + state + seed + archive |
| `handover_read` | read the journal (or one section) |

Resources: `handover://journal`, `handover://state`.
