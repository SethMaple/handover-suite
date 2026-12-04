# Contributing

Thanks for taking the time. This project is deliberately small: no build step,
no runtime dependencies, no generated code. That keeps contributing cheap and
keeps the review surface readable.

## Scope

In scope: session handover for AI coding agents — the DSH host plugin and skill,
the cross-agent kit (CLI, MCP server, exporters), the install / uninstall /
verify scripts and the documentation.

Out of scope: general DSH features, general MCP infrastructure, and changes that
only rename things. If an idea needs a new runtime dependency, explain why
before writing code.

## Requirements

- Node.js >= 20 (no `npm install` needed; everything uses the standard library)
- git
- Optional: DSH, if you want to test the host part end to end
- Optional: Windows, if you want to test `*.ps1` — see [Windows](#windows)

## Layout

```
host/plugin/handover/index.js   DSH Cordis plugin (zero imports beyond node:*)
host/skills/handover/SKILL.md   DSH skill
kit/source/                     the handover-kit package (published to npm)
  bin/ src/ test/ schema/ docs/
docs/                           suite-level docs only
scripts/                        patch-ctl, check-version, checksums
tests/                          repo and host-plugin tests (node --test)
```

## Checks to run before opening a PR

| Command | What it proves |
|---|---|
| `node scripts/check-version.mjs --check` | every version string matches `VERSION` |
| `node scripts/checksums.mjs --check` | `CHECKSUMS.txt` matches the tree |
| `node --test tests/` | host plugin + repository hygiene |
| `cd kit/source && node --test` | kit behaviour (28 cases) |
| `bash verify.sh --full` | end-to-end self-check (Linux, macOS, Git Bash) |
| `powershell -ExecutionPolicy Bypass -File .\verify.ps1 -Full` | the same on Windows |

`verify` prints how many checks passed; the count depends on the machine (a
machine without DSH skips two of them). CI runs both variants on three
operating systems.

## Documentation rules

- **One file per topic.** Kit topics live in `kit/source/docs/` (they ship with
  the npm package); suite topics live in `docs/`. Do not copy a file between the
  two trees — link to it instead. `tests/repo.test.mjs` fails on byte-identical
  duplicates.
- Markdown links must be relative and must resolve from the file that contains
  them; a test walks the README links.
- `docs/assets/terminal-demo.svg` must come from a real command run, not from
  hand-written output. If a command changes its wording, regenerate the SVG.
- New behaviour needs a line in `CHANGELOG.md` and, if it is user-visible, in
  the relevant doc.

## Versioning

One fixed version for the whole repository: `VERSION` is the source of truth,
and both `package.json` files copy it. The kit's npm version therefore tracks
the suite version, so an issue report and an npm version always line up.

- Bump after any change to shipped behaviour, docs included.
- `1.1.0` -> `1.1.1` for fixes, `1.2.0` for new capability, `2.0.0` for a
  breaking change to the `.handover/` schema, the CLI flags or the plugin
  registration format.
- After editing `VERSION`, run `node scripts/check-version.mjs --write`, add the
  `## <version>` section to `CHANGELOG.md`, then
  `node scripts/checksums.mjs`.

## Checksums

`CHECKSUMS.txt` covers every shipped file, so it changes whenever anything else
does — including `.github/`, `docs/` and the scripts. Regenerate it with
`node scripts/checksums.mjs` as the last step of a change, after all other edits.
`.gitattributes` forces LF on checkout so the hashes survive a clone on Windows.

## Release

Never commit a tarball. `.tgz` files are release assets:

1. `node scripts/checksums.mjs && node scripts/check-version.mjs --check`
2. full checks on Linux and on Windows
3. `git tag v$(cat VERSION)` and push the tag
4. GitHub release: attach the source zip and a `npm pack` tarball
5. npm publish of the kit — see [docs/PUBLISHING.md](docs/PUBLISHING.md)

## Windows

The PowerShell scripts are first-class, not a port:

- `pwsh` (PowerShell 7) or Windows PowerShell 5.1 both work; the scripts declare
  `#Requires -Version 5.1`.
- Paths in generated YAML use forward slashes; do not introduce `\` into config
  files.
- Test with `-DryRun` first: `.\install.ps1 -Target host -DryRun`.
- CI runs the full self-check on `windows-latest`; a Windows-only failure is a
  real regression, not an environment quirk.

## Style

- ESM only, `node:` prefixed imports, no `require`.
- No runtime dependencies. A dev dependency needs a strong reason and a note in
  the PR.
- Tests must not touch the network and must not depend on the user's real
  `$DSH_HOME`; build a temporary directory per test.
- Chinese documentation is welcome where it already exists (`*.zh-CN.md`);
  everything else is English.
- Keep files LF-terminated, UTF-8, no BOM.

## Commits and PRs

Conventional-commit prefixes (`feat:`, `fix:`, `docs:`, `test:`, `chore:`) make
the changelog easy to compile. One topic per PR. Fill in the PR template —
especially "what did you run" — and say explicitly if a platform is still
untested.
