# Changelog

All notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
one fixed version for the suite and the kit (see `CONTRIBUTING.md`).

## 1.1.0

Repository-readiness release: no behaviour change in the host plugin or the kit
CLI, but the package is now shaped like a project people can legally use, review
and fork.

### Added

- `LICENSE` (MIT) at the repository root, plus `NOTICE` recording scope,
  provenance and third-party status. Previously only `kit/source/LICENSE`
  existed, so the host part had no grant at all.
- `.github/`: CI (three operating systems × Node 20/22), issue forms for bugs
  and feature requests, and a pull-request template.
- `.gitignore`, `.gitattributes` (forced LF, so `CHECKSUMS.txt` survives a
  Windows checkout) and `.editorconfig`.
- `CONTRIBUTING.md`, `SECURITY.md`, `docs/PUBLISHING.md` and `docs/README.md`
  (documentation index).
- `scripts/check-version.mjs` — one fixed version across `VERSION`, both
  `package.json` files, the changelog and every pinned version in the docs.
- `scripts/checksums.mjs` — regenerates and verifies `CHECKSUMS.txt`, replacing
  hand-maintained hashes.
- `tests/repo.test.mjs` — fails on a version mismatch, a committed tarball, a
  byte-identical duplicate document, a duplicated `keywords` entry or a broken
  relative link in the READMEs.
- Root `package.json` with `test`, `check:version`, `checksums` and `test:kit`
  scripts, plus `repository` / `homepage` / `bugs` / `author` metadata on both
  manifests.
- README badges and two SVG figures: a terminal capture of a real
  `handover-kit` run and a handover flow diagram.

### Changed

- **One version number.** The suite and the kit are now released together:
  `VERSION` is `1.1.0` and `handover-kit` is `1.1.0` (was `0.1.0` while the
  suite was `1.0.1`). `node scripts/check-version.mjs --check` enforces it.
- **Installers build the kit package instead of shipping one.** `install.sh` and
  `install.ps1` use a `handover-kit-*.tgz` if one is present next to `kit/`, and
  otherwise run `npm pack` in `kit/source` into a temporary directory. Nothing
  prebuilt is committed any more; installation stays offline.
- `README.md` is now English and `README.zh-CN.md` is the Chinese edition; both
  carry the same content, badges and figures.
- Suite docs no longer duplicate kit docs. `SPEC.md`, `INTEGRATIONS.md` and
  `SECURITY.md` live only in `kit/source/docs/` (where the npm package needs
  them); the root `SECURITY.md` is a repository policy that links to them.
- `docs/AGENT-INSTALL.md` is the single agent-facing install procedure for both
  parts; the kit's own copy was folded into it and removed.
- Verification scripts print the number of checks that actually ran, and the
  docs no longer claim a fixed total — two checks only exist when DSH and npm
  are present.

### Fixed

- `verify.sh` / `verify.ps1` rendered the test case count as `（? 个用例）` when
  the Node test reporter emitted TAP instead of the spec reporter (every
  non-TTY run). Both now force `--test-reporter=tap` and parse the `# pass`
  line.
- `verify.ps1` checked a different structure list from `verify.sh` (12 paths vs
  14, plus different extras); both now use the same list.
- The previous release notes claimed 31 passing checks; the real number was 29
  on a machine without a registered plugin. The count is now reported, not
  asserted.
- `keywords` in the kit manifest listed `handover` twice.

### Removed

- `kit/handover-kit-0.1.0.tgz` — a prebuilt package inside the source tree; it
  is a release asset now.
- `kit/release/` — npm marketing drafts (listing copy, release notes,
  checksums of an old bundle). The maintainer-facing parts moved to
  `docs/PUBLISHING.md`.
- `docs/SPEC.md`, `docs/INTEGRATIONS.md`, `docs/SECURITY.md` — byte-identical
  copies of the kit documents.
- `kit/source/docs/AGENT-INSTALL.md` — obsolete (it described installing from a
  release zip that no longer exists).

## 1.0.1

Handover experience fixes across both parts:

- New sessions are created inside the old session's project (workspace) instead
  of being grouped by `cwd` alone.
- A failed handover archives the session it just created, so no empty session is
  left behind.
- The same old session hands over only once: a model retry or a repeated
  `handover_execute` call reuses the session that already exists.
- The handover template gained a per-item "core requirements" list, a
  requirements inventory taken before generation and a pre-handover self-check;
  the seed message states that core requirements and compliance rules outrank
  the follow-up plan.
- New `mode: draft` for the DSH mobile app: the handover is staged and the user
  starts the next session from the target folder, sending `继续交接` /
  `continue-handover`.
- `verify.sh --full` / `verify.ps1` also run the host plugin unit tests.
- Added `docs/MODES.zh-CN.md` (auto vs draft) and the mobile mode-switch section
  in `docs/INSTALL.zh-CN.md`.

## 1.0.0

First combined release: the host part (skill + Cordis plugin) and the kit (CLI +
MCP server) in one package, with install, uninstall and self-check scripts for
Linux, macOS, Android (proot) and Windows, plus the initial documentation set.
