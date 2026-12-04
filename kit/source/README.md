# handover-kit

**Change sessions without losing context.** An agent-agnostic handover kit: a 12-section Markdown journal, a machine-readable state file, a CLI, an MCP stdio server, and integration files for Claude Code, Codex, Gemini CLI, Cursor, Qoder, WorkBuddy and DSH.

Zero runtime dependencies. Node ≥ 20.

```bash
npx -y handover-kit init --agent claude-code
npx -y handover-kit execute --next "finish the retry logic in src/net.js"
# send .handover/seed.md as the first message of the new session
```

The offline release zip ships an installer an agent can follow:

```bash
bash install.sh --local --dir . --agent claude
```

中文说明见 [README.zh-CN.md](README.zh-CN.md)。

## Why

Compaction keeps you in the same session, so a drifting goal and repeated mistakes survive it. Hand-written summaries have no structure, so the next session cannot tell what to trust and no tool can check them. Single-vendor plugins disappear when you switch clients.

`handover-kit` turns handover into a protocol: 12 fixed sections, two mandatory ones (`latest task`, `completion status`), a state machine, a credential scan, archives — plus both a CLI and an MCP server so any agent can continue from the same files.

## What it writes

```
.handover/
├── journal.md      # the 12-section handover (humans + LLMs)
├── state.json      # machine-readable source of truth
├── seed.md         # first message for the new session (embed or reference)
├── config.json     # threshold, language, archive limit
├── archive/        # read-only copy of every handover
└── skills/handover/SKILL.md   # optional portable skill
```

`journal.md` is always rendered from `state.json`; the two cannot drift. A hand-written Markdown journal can be imported (`execute --journal file.md`) and becomes state on the next render.

## The 12 sections

| # | Section | # | Section |
|---|---|---|---|
| 1 | Project goal | 7 | Active modules |
| 2 | Final goal | 8 | Key decisions |
| 3 | Completed phases | 9 | Next steps |
| 4 | **Latest task** (required) | 10 | Constraints |
| 5 | **Completion status** (required) | 11 | Acceptance criteria |
| 6 | Current progress | 12 | Risks |

Sections 4 and 5 are mandatory because the missing knowledge is not "what is this project" but "what was happening and how far did it get". Without that, a new session re-reads or redoes work.

Full spec (JSON Schema, state machine, versioning): [docs/SPEC.md](docs/SPEC.md).

## Commands

| Command | What it does |
|---|---|
| `init` | Scaffold `.handover/` (`--agent`, `--lang`) |
| `status` | Ratio, state, age, latest task, next step (`--json`) |
| `plan` | List what is missing before a handover, each with a fix |
| `execute` | Write journal + state + seed + archive |
| `show` | Print the journal, or `--section 4` |
| `audit` | Spec check, credential and privacy scan; exit 1 on error |
| `export` | Write rule files / MCP config for an agent |
| `resume` / `done` | New session picked it up / work finished |
| `mcp` | Start the MCP stdio server |
| `hook` | Claude Code SessionStart / PreCompact entry point |

Options: `--dir`, `--json`, `--lang zh|en`, `--ratio 0.62`, `--threshold 0.5`, `--dry-run`, `--force`.

### Typical flow

```bash
handover-kit init --agent claude-code
handover-kit plan
#   missing 2:
#     - latestTask.summary: required — the new session must know what you were doing
#     - latestTask.completion: required — say what is verified and what is left

handover-kit execute --from handover-patch.json \
  --next "run npm test, then finish the Cursor section in docs/INTEGRATIONS.md" \
  --ratio 0.63

# new session: send .handover/seed.md, then
handover-kit resume
```

A patch only needs the fields that changed:

```json
{
  "latestTask": {
    "summary": "implementing the MCP stdio handshake",
    "completion": "initialize/tools-list pass; tools/call returns an error",
    "verified": ["node --test test/mcp.test.js"],
    "pending": ["fix tools/call argument validation"]
  },
  "nextSteps": [{ "id": "s1", "action": "fix tools/call", "files": ["src/mcp/server.js"] }]
}
```

## Per-agent setup

```bash
npx -y handover-kit export --target claude    # CLAUDE.md + .mcp.json + hooks + skill
npx -y handover-kit export --target gemini    # GEMINI.md + .gemini/settings.json
npx -y handover-kit export --target codex     # AGENTS.md + printed config.toml snippet
npx -y handover-kit export --target cursor    # .cursor/rules + .cursor/mcp.json
npx -y handover-kit export --target qoder     # .qoder/rules + .qoder/mcp.json (experimental)
npx -y handover-kit export --target agents    # AGENTS.md
```

Exports are idempotent: they only touch their own `<!-- handover-kit:begin/end -->` block, merge into existing JSON without dropping other MCP servers or hooks, and report `conflict` instead of replacing a foreign server also named `handover`.

Exact steps and the verified/unverified status per client: [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md). **Integrations that were not tested against the real client are labelled unverified — they are not promises.**

## MCP

```json
{
  "mcpServers": {
    "handover": { "command": "npx", "args": ["-y", "handover-kit", "mcp"] }
  }
}
```

Tools: `handover_status`, `handover_plan`, `handover_execute`, `handover_read`. Resources: `handover://journal`, `handover://state`.

The server does **not** create the new session: it cannot know which client you are in. `handover_execute` writes the files and returns the `seed` text; your client opens the new session and sends it.

The project root defaults to the server's working directory. Add `"cwd"` in the client config when the client does not start servers in the project root.

Self-test:

```bash
node bin/handover-kit.js mcp --dir . --selftest
```

## Automatic triggers

- **Claude Code**: `export --target claude` installs `SessionStart` (injects the last task and next step as context) and `PreCompact` (warns when the journal is stale). Neither hook blocks compaction.
- **Other agents**: the rule block in `AGENTS.md` / `CLAUDE.md` / `GEMINI.md` tells the model to hand over at ≥ 50% usage, on degradation, or on goal drift. Whether the client follows the rule is up to the client.

Real threshold detection needs host usage data (the DSH plugin reads `tokenMeter.contextPressure`). A cross-client CLI cannot see that, so pass `--ratio` explicitly or rely on the client's own reminder.

## Design trade-offs

- **State is the source of truth, Markdown is a view** — one dataset, two renderings, no drift.
- **Zero dependencies** — `npx` works without a dependency tree that may break on a client's Node version.
- **MCP plus CLI** — MCP for protocol-speaking clients, CLI for shell-only agents and CI.
- **No session creation** — there is no cross-client API; faking one would support exactly one vendor.
- **Same model by default** — switching models is the user's decision, not a side effect of handing over.

## Development

```bash
npm test        # node:test, 28 cases
npm run check   # syntax check
npm run smoke   # MCP handshake against a real child process
npm run demo    # run against examples/demo
```

## Security

- `execute` and `audit` refuse API keys, JWTs, private keys and `password=…` assignments in the journal.
- `audit` also warns about absolute home paths, phone numbers and personal email addresses.
- No network, no upload, no reading secrets from the environment.
- Details: [docs/SECURITY.md](docs/SECURITY.md).

## Limitations

1. Per-client status is in the table; apart from GitHub-hosted configuration formats, this project has not run every real client.
2. The MCP server uses its working directory as the project root; set `cwd` when needed.
3. "Degradation" detection is prompt-level guidance, not an internal model metric.
4. `journal.md` belongs in git; `seed.md` is ignored by `.handover/.gitignore` by default.

## License

MIT.
