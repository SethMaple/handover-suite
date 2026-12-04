# handover-spec 1.0

A session handover has two representations that are rendered from one object:

| File | Audience | Source of truth |
|---|---|---|
| `.handover/journal.md` | humans and LLMs | rendered artifact |
| `.handover/state.json` | tooling, validators, CI | **yes** |
| `.handover/seed.md` | the first message of the new session | rendered artifact |
| `.handover/archive/*.md` | history | copies of old journals |

The design rule: **write state, render everything else**. Hand-edited journals are accepted (`handover-kit execute --journal file.md` imports them), but the next render overwrites the file from state.

## 1. The 12 sections

Numbered `## <n>. <title>` headings, in order. Section numbers are the stable identifiers; titles may be Chinese or English (see the alias table below).

| # | 中文 | English | Required |
|---|---|---|---|
| 1 | 项目目标 | Project goal | |
| 2 | 最终目标 | Final goal | |
| 3 | 已完成阶段 | Completed phases | |
| 4 | 最近任务内容 | Latest task | ✅ must not be empty |
| 5 | 最近任务完成程度 | Completion status | ✅ must not be empty |
| 6 | 当前进度 | Current progress | |
| 7 | 活跃模块 | Active modules | |
| 8 | 关键决策 | Key decisions | |
| 9 | 后续计划 | Next steps | |
| 10 | 合规准则 | Constraints | |
| 11 | 验收标准 | Acceptance criteria | |
| 12 | 风险预警 | Risks | |

Why 4 and 5 are mandatory: without them the new session knows the project but not *what was happening* or *how far it got*. Those are the two questions that cause a new session to redo work.

Parsers must key on the number, not the title. Titles are matched case-insensitively against both languages; an unknown title is a warning, not an error.

### Frontmatter

The journal starts with flat YAML:

```yaml
---
handover: 1.0
status: handed-over
project: my-app
agent: claude-code
model: claude-sonnet-4-5
trigger: threshold
createdAt: 2026-01-01T00:00:00.000Z
updatedAt: 2026-01-01T00:00:00.000Z
---
```

Empty values are omitted. `handover` is the spec version and is required.

## 2. State object

Full JSON Schema: [`schema/state.schema.json`](../schema/state.schema.json).

```json
{
  "specVersion": "1.0",
  "project": { "name": "my-app" },
  "status": "handed-over",
  "goal": "what problem this solves",
  "finalGoal": "verifiable end state",
  "session": { "agent": "claude-code", "model": "claude-sonnet-4-5", "reasoningEffort": "high" },
  "createdAt": "…",
  "updatedAt": "…",
  "trigger": { "kind": "threshold", "ratio": 0.61, "threshold": 0.5 },
  "progress": { "summary": "…", "completed": ["…"], "remaining": ["…"] },
  "latestTask": {
    "summary": "what the last turn was doing",
    "completion": "verified X; Y still pending",
    "verified": ["tests pass"],
    "pending": ["docs"],
    "blockedBy": null
  },
  "nextSteps": [{ "id": "s1", "action": "…", "files": ["src/a.js"], "command": "npm test" }],
  "decisions": [{ "decision": "…", "reason": "…", "impact": "…" }],
  "modules": [{ "path": "src/a.js", "role": "…", "state": "…" }],
  "constraints": ["…"],
  "acceptance": [{ "id": "a1", "criterion": "…", "met": false }],
  "risks": [{ "risk": "…", "trigger": "…", "mitigation": "…" }],
  "artifacts": [{ "path": "dist/app.zip", "kind": "build" }],
  "handovers": [{ "id": "ab12cd34", "at": "…", "trigger": "manual", "journal": ".handover/journal.md" }]
}
```

Validation (`handover-kit audit`) enforces:

- `specVersion === "1.0"`, known `status`, non-empty `project.name`, `goal`, `finalGoal`
- `latestTask.summary` and `latestTask.completion` non-empty
- at least one `nextSteps[].action`
- `latestTask.blockedBy` non-empty when `status === "blocked"`
- warnings (not errors) for empty `constraints`, `acceptance`, `risks`

## 3. State machine

```
active ──request──▶ handover-requested ──execute──▶ handed-over
  ▲                                                        │
  └──────────────── resume ────────────────────────────────┘
active/handed-over ──done──▶ done ──reopen──▶ active
any ──block──▶ blocked ──unblock──▶ active | handover-requested
```

- `execute` always sets `handed-over` and appends a record to `handovers`.
- `resume` is what the **new** session calls once it has picked the work up; it also makes `audit` stop warning about double handover.
- `done` closes the loop. `done → handed-over` is rejected.

## 4. Freshness and triggers

- `config.threshold` (default `0.5`): context ratio at which a handover is due.
- `config.staleAfterHours` (default `24`): older journals are flagged stale; `plan` asks for a refresh before handing over.
- `trigger.kind`: `manual | threshold | degradation | goal-drift | schedule`.
  - `degradation` = repeated mistakes, forgotten confirmed facts, repeated tool failures.
  - `goal-drift` = the work no longer matches the original request.

A handover is due when the ratio is at or above the threshold **or** the agent shows degradation/goal drift **or** the user asks. Not otherwise.

## 5. Versioning and compatibility

- Format version lives in `specVersion` and the journal's `handover:` field. Both are `1.0`.
- **Additive changes** (new optional state keys, new sections appended after 12) keep `1.0`.
- **Breaking changes** (renumbering sections, removing required fields, changing semantics) bump the minor or major version and ship a migration in the changelog.
- Readers must ignore unknown keys and unknown sections; writers must preserve keys they do not understand (`additionalProperties: true`).
- The 12 section numbers are frozen for `1.x`.

## 6. Security

The journal is meant to be committed. `execute` and `audit` refuse to persist credential-like values (API keys, JWTs, private keys, `password=…` assignments). `audit` also warns about absolute home paths, phone numbers and personal email addresses. See [SECURITY.md](SECURITY.md).
