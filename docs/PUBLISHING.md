# Publishing a release

This is the maintainer runbook. It assumes you have push access to the repository
and an npm account that can publish `handover-kit`.

The invariant that makes releases boring: **one version number for the whole
repository.** `VERSION` is the source of truth; both `package.json` files copy
it; the changelog gets a section for it; and the docs pin it. CI fails otherwise.

## 0. Before you start

```bash
git switch main && git pull
node scripts/check-version.mjs --check   # must pass before you touch anything
```

## 1. Bump the version

In the commands below, replace `X.Y.Z` with the new version.

```bash
echo 'X.Y.Z' > VERSION
node scripts/check-version.mjs --write   # rewrites both package.json files
```

Then add a `## X.Y.Z` section to `CHANGELOG.md` (Keep a Changelog format: Added /
Changed / Fixed / Removed). `check-version.mjs` requires that heading to exist.

Update any pinned version in the docs — `check-version.mjs` also scans for
`handover-kit@X.Y.Z` references.

## 2. Run the full checks

```bash
bash verify.sh --full
```

On Windows, in a separate checkout:

```powershell
powershell -ExecutionPolicy Bypass -File .\verify.ps1 -Full
```

Both must be green. The self-check prints the real counts; do not paste a fixed
number into the release notes — say "all checks passed on Linux and Windows".

## 3. Regenerate the checksums

```bash
node scripts/checksums.mjs
node scripts/checksums.mjs --check        # should now be silent-success
```

Order matters: checksums last, after every other edit. `.gitattributes` forces
LF on checkout so the hashes survive a clone on Windows — do not remove it.

## 4. Commit and tag

```bash
git add -A
git commit -m "chore(release): vX.Y.Z"
git tag -a "vX.Y.Z" -m "handover-suite X.Y.Z"
git push origin main --follow-tags
```

## 5. GitHub release

Build the source archive from the tag, so it matches the tree exactly:

```bash
git archive --format=zip --prefix=handover-suite-X.Y.Z/ -o handover-suite-X.Y.Z.zip "vX.Y.Z"
```

Before uploading, prove the archive is self-consistent — this catches the one
failure mode a git-based archive introduces, a file that `.gitignore` excludes
but `CHECKSUMS.txt` still lists:

```bash
mkdir -p /tmp/release-check && unzip -q handover-suite-X.Y.Z.zip -d /tmp/release-check
cd /tmp/release-check/handover-suite-X.Y.Z
node scripts/checksums.mjs --check && node --test tests/ && bash verify.sh
```

Create the release for tag `vX.Y.Z` and attach:

- `handover-suite-X.Y.Z.zip` — the whole tree, so the package can be inspected
  and extracted without git;
- `handover-kit-X.Y.Z.tgz` — produced by `cd kit/source && npm pack`.

**Never commit a tarball.** `*.tgz` is in `.gitignore`, and
`tests/repo.test.mjs` + `verify.sh` both fail if one appears in the tree. Release
assets are the only place a built package lives.

Release notes: paste the changelog section, then add the compatibility line
("verified on Linux, macOS, Windows; Node 20 and 22").

## 6. Publish the kit to npm

```bash
cd kit/source
npm pack                      # sanity: inspect the file list, then delete the tgz
npm publish --access public   # add --tag beta for a pre-release
```

What `npm publish` ships — `bin`, `src`, `schema`, `docs`, `scripts`, both
READMEs, the changelog and the license — is declared in the `files` field of
`kit/source/package.json`. `npm pack --dry-run` in CI fails if a listed path is
missing.

## 7. Verify what you actually published

Do not trust the local build; install the published artifact in a clean place:

```bash
cd "$(mktemp -d)"
npm install -g handover-kit@X.Y.Z
handover-kit --help
handover-kit init --dir . --agent generic
handover-kit status --dir .
handover-kit execute --dir . --journal handover.md --next "smoke test"
handover-kit audit --dir .
handover-kit mcp --dir . --selftest
```

## Rolling back

- **npm**: `npm deprecate handover-kit@X.Y.Z "superseded by 1.2.1"`. Do not
  `npm unpublish` unless the release leaks something — unpublishing breaks every
  lockfile that points at it.
- **GitHub**: mark the release as a pre-release or delete the tag, then publish a
  fixed patch version. Never move a tag someone may have downloaded.
- **Repository**: `git revert` the release commit and bump the patch version; the
  installer only ever installs what this tree contains, so a revert is a real
  rollback.

## Checklist

- [ ] `node scripts/check-version.mjs --check` passes
- [ ] `CHANGELOG.md` has a section for the new version
- [ ] `bash verify.sh --full` green on Linux
- [ ] `.\verify.ps1 -Full` green on Windows
- [ ] `node scripts/checksums.mjs` regenerated, nothing else edited afterwards
- [ ] no `*.tgz` in the tree
- [ ] tag pushed, release created, both assets attached
- [ ] kit published, then installed from the registry and smoke-tested
- [ ] README "What's verified" table updated if platform coverage changed
