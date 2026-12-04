# Security policy

## Supported versions

| Version | Supported |
|---|---|
| 1.1.x | Yes |
| 1.0.x and older | No — upgrade to 1.1.x |

Only the host plugin (`host/`) is executed inside DSH; the kit (`kit/`) is a CLI
and an MCP server that runs with your user's permissions. Neither phones home,
and neither bundles third-party runtime code.

## Reporting a vulnerability

Use GitHub's private reporting, not a public issue:

**https://github.com/SethMaple/handover-suite/security/advisories/new**

If that is unavailable, open an issue that says only "security report, please
contact me" and wait for a maintainer to open a private channel. Do not put
exploit details, credentials, tokens, phone numbers or full machine paths in a
public issue.

Please include:

- the version (`cat VERSION`) and which part is affected (host / kit / scripts);
- the platform and Node version;
- a minimal reproduction, with secrets masked.

Expect an acknowledgement within 7 days and an assessment within 30 days. Once a
fix is released, the advisory is published with credit unless you ask otherwise.

## In scope

- Path traversal or writes outside the paths a command claims to touch.
- A handover journal or seed that makes a command write files it should not.
- Bypasses of the secret scan in `execute`, or of `audit` masking.
- Installer behaviour: writing outside `$DSH_HOME` / the target project, silently
  overwriting an existing plugin registration, or skipping checksum
  verification.
- MCP server behaviour that would let a remote client escape the documented
  `projectDir` model.

## Out of scope

- Vulnerabilities in DSH itself, or in any third-party client — report those
  upstream.
- The documented design choices: the MCP server accepts `projectDir`, so it is
  not confined to one repository; `--allow-secrets` writes journals that contain
  secrets; a cloned repository's `.handover/journal.md` is untrusted input and
  must be reviewed before an agent acts on it.
- Anything that requires an attacker to already run code as your user.

## Threat model details

The kit's threat model — what it reads and writes, how secrets are scanned in
both directions, hooks, prompt injection and npm supply chain notes — lives in
[`kit/source/docs/SECURITY.md`](kit/source/docs/SECURITY.md). That document is
the detailed one; this page is the repository-level policy.
