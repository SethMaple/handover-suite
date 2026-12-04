## Summary

<!-- What changed, and why. One or two paragraphs are enough. -->

## Related issue

<!-- e.g. "Fixes #123". Write "none" if there is no issue. -->

Fixes #

## Scope

<!-- Tick everything this pull request touches. -->

- [ ] host (DSH plugin `host/plugin/handover/index.js`, skill `host/skills/handover/SKILL.md`)
- [ ] kit (`kit/source`, the `handover-kit` package)
- [ ] install / uninstall scripts (`install.sh`, `install.ps1`, `uninstall.sh`, `uninstall.ps1`)
- [ ] self-check scripts (`verify.sh`, `verify.ps1`, `scripts/`)
- [ ] documentation (`README.md`, `docs/`, `CHANGELOG.md`)

## Checks run

<!-- Tick what you actually ran. Paste the failing output when something does not pass. -->

- [ ] `node scripts/check-version.mjs --check`
- [ ] `node scripts/checksums.mjs --check`
- [ ] `node --test tests/`
- [ ] `cd kit/source && node --test`
- [ ] `bash verify.sh --full` (Linux / macOS)
- [ ] `powershell -ExecutionPolicy Bypass -File .\verify.ps1 -Full` (Windows)

## Compatibility

- [ ] This pull request does not change the schema of the state stored in `.handover/` (`state.json`, `journal.md`, `seed.md`).
- [ ] This pull request does not change the plugin registration format (`cordis.patch.yml`, plugin id `handover`).

<!-- If either box is unchecked, describe the migration path for existing installs. -->

## Documentation

- [ ] Behaviour changed, and `CHANGELOG.md` plus the relevant `docs/` page are updated in this same pull request.
- [ ] Behaviour did not change, so no documentation update is needed.

## Project scope

This repository does not accept features unrelated to handover.
