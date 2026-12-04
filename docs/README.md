# Documentation index

Two audiences, two document trees. The rule is simple: **one topic, one file.**

- `docs/` — suite-level topics: installing both parts, the two handover modes,
  publishing, and the figures used in the README.
- `kit/source/docs/` — kit-level topics: the journal spec, per-client
  integration, and the kit's threat model. These live inside the npm package
  because users of `handover-kit` need them without cloning this repository.

A document that is needed in both places is **linked**, never copied.
`tests/repo.test.mjs` fails if the two trees contain byte-identical files.

## Read this first

| If you want to… | Read |
|---|---|
| get it running | [INSTALL.zh-CN.md](INSTALL.zh-CN.md) (Chinese), or the quick start in the [README](../README.md) |
| have an AI agent install it for you | [AGENT-INSTALL.md](AGENT-INSTALL.md) |
| understand `auto` vs `draft` | [MODES.zh-CN.md](MODES.zh-CN.md) (Chinese) |
| publish a release | [PUBLISHING.md](PUBLISHING.md) |
| work on the code | [CONTRIBUTING.md](../CONTRIBUTING.md) |

## Kit reference

| Topic | Document |
|---|---|
| Journal format, state schema, state machine, versioning | [SPEC.md](../kit/source/docs/SPEC.md) |
| Per-client setup, with verified / `unverified` status | [INTEGRATIONS.md](../kit/source/docs/INTEGRATIONS.md) |
| Threat model: secrets in handovers, MCP, hooks, prompt injection, supply chain | [SECURITY.md](../kit/source/docs/SECURITY.md) |
| Package-level changes | [kit/source/CHANGELOG.md](../kit/source/CHANGELOG.md) |

## Host reference

There is no separate host guide on purpose. The host part is two files — the
plugin [`host/plugin/handover/index.js`](../host/plugin/handover/index.js) and
the skill [`host/skills/handover/SKILL.md`](../host/skills/handover/SKILL.md) —
and the only host-specific behaviour worth documenting is the handover flow
itself, which the [README](../README.md) covers in three steps.

## Repository and process

| Topic | Document |
|---|---|
| Release runbook | [PUBLISHING.md](PUBLISHING.md) |
| Version policy, checks, style, PR expectations | [CONTRIBUTING.md](../CONTRIBUTING.md) |
| Version history | [CHANGELOG.md](../CHANGELOG.md) |
| Vulnerability reporting and scope | [SECURITY.md](../SECURITY.md) |
| License, scope and provenance | [LICENSE](../LICENSE), [NOTICE](../NOTICE) |

## Figures

| Figure | Shows |
|---|---|
| [assets/flow.svg](assets/flow.svg) | the three-stage handover: context check, journal + state, next session |
| [assets/terminal-demo.svg](assets/terminal-demo.svg) | a real `handover-kit` run (`init` → `execute` → `status`) |

Both are hand-authored SVG, no image dependencies. The terminal figure renders
actual command output — if a command's wording changes, regenerate it rather than
editing the text by hand.
