# handover-suite

**Hand a session over without losing context.** One repository, two complementary
handover implementations: a DSH host plugin that can open the next session for
you, and a protocol-level kit that keeps the handover on disk for any agent.

[![CI](https://github.com/SethMaple/handover-suite/actions/workflows/ci.yml/badge.svg)](https://github.com/SethMaple/handover-suite/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org)
[![Runtime deps: 0](https://img.shields.io/badge/runtime%20deps-0-brightgreen.svg)](#whats-verified)

[中文说明](README.zh-CN.md)

---

## What is in here

|  | Host part (`host/`) | Cross-agent kit (`kit/`) |
|---|---|---|
| What it does | Schedules the handover: reads the context ratio, opens the next session, injects the handover document | Defines the handover: a 12-section Markdown journal plus a machine-readable state file |
| Reads the context ratio | Yes, from the host | No, pass `--ratio` manually |
| Opens the next session | Yes (`auto` opens it; `draft` stages it for a folder you pick) | No, it writes `seed.md` and you start the session |
| Clients | DSH (mobile app, desktop, CLI) | Claude Code, Codex, Gemini CLI, Cursor, Qoder, WorkBuddy, DSH via MCP |
| Runtime dependencies | None (the plugin imports only `node:*`) | Node >= 20, zero npm dependencies |
| Shape | DSH skill + Cordis plugin | CLI + MCP stdio server + rule-file exporters |

They are complementary, not redundant: the host part knows *how full the context
is*, the kit knows *how to write a handover a different agent can pick up*. Each
one's blind spot is the other one's strength.

## Quick start

```bash
git clone https://github.com/SethMaple/handover-suite.git
cd handover-suite

bash verify.sh        # check the checkout, nothing is written
bash install.sh       # install both parts
```

Windows (PowerShell 5.1 or 7):

```powershell
git clone https://github.com/SethMaple/handover-suite.git
cd handover-suite

powershell -ExecutionPolicy Bypass -File .\verify.ps1
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

Then **fully quit DSH** (desktop builds keep a tray process) and start it again.
In a new session, ask: *"call handover_status and tell me how full the context
is"*. A token ratio means the host part is live.

## Install one part only

| Your situation | Command |
|---|---|
| DSH only (mobile or desktop) | `bash install.sh --host` / `.\install.ps1 -Target host` |
| Claude Code, Codex, Cursor, Gemini CLI | `bash install.sh --kit` / `.\install.ps1 -Target kit` |
| Not sure, or both | `bash install.sh` (default: both) |

The kit is installed from `kit/source`: if a `handover-kit-*.tgz` release asset
is present it is used, otherwise the installer runs `npm pack` itself. Nothing
needs network access.

## How a handover works

![Handover flow: context check, journal plus state write, then the next session starts with core requirements ranked above the follow-up plan](docs/assets/flow.svg)

1. **Trigger.** `handover_status` reports the context ratio. At the threshold
   (0.5 by default) the plugin recommends a handover instead of letting the
   session run into truncation.
2. **Hand over.** `handover_execute` writes a 12-section journal and
   `.handover/state.json`, then either opens the next session (`auto`) or stages
   the handover (`draft`).
3. **Continue.** The next session receives the journal, with one rule attached:
   *core requirements and compliance rules outrank the follow-up plan*.

Both modes are compared in [docs/MODES.zh-CN.md](docs/MODES.zh-CN.md) (Chinese);
the short version: `auto` is one step but lands outside the mobile app's folders,
`draft` costs one extra message and keeps the folder grouping.

## Kit in 30 seconds

![A real handover-kit run: init, execute with a journal, then status](docs/assets/terminal-demo.svg)

```bash
cd kit/source && npm pack           # then: npm install -g handover-kit-*.tgz
handover-kit init --dir . --agent claude
handover-kit execute --dir . --journal handover.md --next "run the tests, then update the changelog"
handover-kit status --dir .
```

## Self-check

```bash
bash verify.sh --full                                  # Linux, macOS, Git Bash
powershell -ExecutionPolicy Bypass -File .\verify.ps1 -Full   # Windows
```

It checks the repository shape, version consistency, repository hygiene, the
checksum manifest, both parts' behaviour, and (with `--full`) runs all test
suites. The number of checks that pass depends on the machine — a machine with no
DSH and no npm reports a few *skips* rather than passes, and the script prints
the real counts instead of a fixed number.

## What's verified, and what is not

Honest status, because "works on my machine" is not a compatibility statement:

| Area | Status |
|---|---|
| Host plugin unit tests | 10 cases, run on every CI platform |
| Kit unit tests | 28 cases, run on every CI platform |
| Repository tests (license, version, docs, checksums) | run on every CI platform |
| Linux / macOS install + verify | CI on `ubuntu-latest` and `macos-latest` |
| Windows install + verify | CI on `windows-latest`; `install.ps1` / `verify.ps1` first tested on a real Windows machine in 1.1.0 |
| DSH mobile app (`mode: draft`) | used by the author; not covered by CI |
| Claude Code, Codex, Gemini CLI, Cursor, Qoder, WorkBuddy | MCP/rule-file export tested; **real-client runs are not all verified** — see the per-client table in [kit/source/docs/INTEGRATIONS.md](kit/source/docs/INTEGRATIONS.md), where untested rows are labelled `unverified` |

## Repository layout

```
handover-suite/
├── host/                        DSH host part
│   ├── plugin/handover/index.js Cordis plugin (handover_status / handover_execute)
│   └── skills/handover/SKILL.md DSH skill
├── kit/source/                  the handover-kit npm package
│   ├── bin/ src/ test/ schema/  CLI, core, tests, state schema
│   └── docs/                    kit spec, integrations, threat model
├── docs/                        suite documentation (install, modes, publishing, assets)
├── scripts/                     patch-ctl, check-version, checksums
├── tests/                       host plugin tests + repository hygiene tests
├── install.sh   install.ps1     install host and/or kit (offline)
├── uninstall.sh uninstall.ps1   remove only what this repository installed
├── verify.sh    verify.ps1      self-check, `--full` runs the tests
├── CHECKSUMS.txt                SHA-256 of every shipped file
├── LICENSE  NOTICE              MIT, plus scope and provenance
└── .github/                     CI, issue forms, PR template
```

## Documentation

| Document | What is in it |
|---|---|
| [docs/README.md](docs/README.md) | Documentation index and the rule that keeps docs from being duplicated |
| [docs/INSTALL.zh-CN.md](docs/INSTALL.zh-CN.md) | Install details per platform, switching `auto`/`draft` on mobile (Chinese) |
| [docs/AGENT-INSTALL.md](docs/AGENT-INSTALL.md) | The same procedure written for an AI agent, with an explicit do-not list |
| [docs/MODES.zh-CN.md](docs/MODES.zh-CN.md) | `auto` vs `draft`, trade-offs, when to pick which (Chinese) |
| [docs/PUBLISHING.md](docs/PUBLISHING.md) | Release runbook: version bump, checksums, tag, npm publish |
| [kit/source/docs/SPEC.md](kit/source/docs/SPEC.md) | Journal format, state schema, state machine |
| [kit/source/docs/INTEGRATIONS.md](kit/source/docs/INTEGRATIONS.md) | Per-client setup, with verified/unverified status |
| [kit/source/docs/SECURITY.md](kit/source/docs/SECURITY.md) | Threat model: secrets in handovers, MCP, hooks, prompt injection |
| [CHANGELOG.md](CHANGELOG.md) | What changed, per version |

## Contributing and security

- [CONTRIBUTING.md](CONTRIBUTING.md) — checks to run, documentation rules, the
  one-version policy, how to release.
- [SECURITY.md](SECURITY.md) — private reporting, scope, and what is explicitly
  out of scope.
- No runtime dependencies, and tests never touch the network: both are enforced
  by review, not by tooling.

## License

MIT — see [LICENSE](LICENSE). [NOTICE](NOTICE) records the scope, the fact that
this is an independent community project (not part of, or endorsed by, DSH), and
that no third-party runtime code is bundled.

## Version

`1.1.0` — the suite and the kit share one version number; `VERSION` is the
source of truth and CI fails on a mismatch. See [CHANGELOG.md](CHANGELOG.md).
