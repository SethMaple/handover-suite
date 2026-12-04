#!/usr/bin/env bash
# handover-kit installer (offline release bundle or repo checkout).
#
#   ./install.sh                    # global install, no project setup
#   ./install.sh --local --dir .    # install into an existing npm project
#   ./install.sh --agent claude     # install + init + write Claude Code config
#
# Safety: verifies checksums, never uses sudo, never edits user-global config,
# never restarts a client.
set -euo pipefail

MODE="global"
PROJECT="$PWD"
AGENT=""
DRY_RUN=0
TGZ=""
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

usage() {
  cat <<'EOF'
Usage: install.sh [options]

  --global            Install the CLI globally (default)
  --local             Install as a devDependency of --dir (needs package.json)
  --dir <path>        Project directory to init/export (default: cwd)
  --agent <name>      claude | claude-code | codex | gemini | cursor | qoder | agents
  --tgz <file>        Use a specific tarball instead of the bundled one
  --dry-run           Print commands without running them
  -h, --help          This help

Exit codes: 0 ok · 1 environment/install failure · 2 bad arguments
EOF
}

die() {
  printf 'install.sh: %s\n' "$1" >&2
  exit "${2:-1}"
}

run() {
  printf '+ %s\n' "$*"
  if [ "$DRY_RUN" -eq 0 ]; then
    "$@"
  fi
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --global) MODE="global"; shift ;;
    --local) MODE="local"; shift ;;
    --dir) [ "$#" -ge 2 ] || die "--dir needs a value" 2; PROJECT="$2"; shift 2 ;;
    --agent) [ "$#" -ge 2 ] || die "--agent needs a value" 2; AGENT="$2"; shift 2 ;;
    --tgz) [ "$#" -ge 2 ] || die "--tgz needs a value" 2; TGZ="$2"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; die "unknown option: $1" 2 ;;
  esac
done

# --- 1. environment ---------------------------------------------------------
command -v node >/dev/null 2>&1 || die "node not found (need Node >= 20)"
command -v npm >/dev/null 2>&1 || die "npm not found"
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 20 ] || die "Node $(node -v) is too old; need >= 20"
printf 'node %s · npm %s\n' "$(node -v)" "$(npm -v)"

PROJECT="$(cd "$PROJECT" 2>/dev/null && pwd)" || die "project dir not found"

# --- 2. locate and verify the tarball --------------------------------------
if [ -z "$TGZ" ]; then
  shopt -s nullglob
  for candidate in "$SCRIPT_DIR"/handover-kit-*.tgz "$SCRIPT_DIR"/../handover-kit-*.tgz; do
    TGZ="$candidate"
    break
  done
  shopt -u nullglob
fi

TMP_PACK=""
if [ -z "$TGZ" ] && [ -f "$SCRIPT_DIR/../package.json" ] && grep -q '"name"[[:space:]]*:[[:space:]]*"handover-kit"' "$SCRIPT_DIR/../package.json"; then
  TMP_PACK="$(mktemp -d)"
  printf 'no tarball next to the script; packing the repo checkout\n'
  if [ "$DRY_RUN" -eq 1 ]; then
    TGZ="<tarball from npm pack>"
  else
    ( cd "$SCRIPT_DIR/.." && npm pack --pack-destination "$TMP_PACK" --silent >/dev/null )
    TGZ="$(ls "$TMP_PACK"/handover-kit-*.tgz | head -n 1)"
  fi
fi

[ -n "$TGZ" ] || die "no handover-kit-*.tgz found (pass --tgz <file>)"
if [ "$DRY_RUN" -eq 0 ]; then
  [ -f "$TGZ" ] || die "tarball not found: $TGZ"
  TGZ="$(cd "$(dirname "$TGZ")" && pwd)/$(basename "$TGZ")"
fi
printf 'package: %s\n' "$TGZ"

if [ -f "$SCRIPT_DIR/04-CHECKSUMS.txt" ] && command -v sha256sum >/dev/null 2>&1; then
  ( cd "$SCRIPT_DIR" && sha256sum -c 04-CHECKSUMS.txt --quiet ) || die "checksum verification failed — do not install this bundle"
  printf 'checksums: ok\n'
fi

# --- 3. install -------------------------------------------------------------
if [ "$MODE" = "global" ]; then
  run npm install -g "$TGZ"
  BIN="handover-kit"
  printf '\ninstalled globally: %s\n' "$(command -v handover-kit 2>/dev/null || echo handover-kit)"
else
  [ -f "$PROJECT/package.json" ] || die "--local needs package.json in $PROJECT (run npm init -y first)"
  ( cd "$PROJECT" && run npm install --save-dev "$TGZ" )
  BIN="$PROJECT/node_modules/.bin/handover-kit"
  printf '\ninstalled locally: %s\n' "$BIN"
fi

if [ "$DRY_RUN" -eq 1 ]; then
  printf '\ndry-run: nothing was installed\n'
  exit 0
fi

# --- 4. optional project setup ---------------------------------------------
if [ -n "$AGENT" ]; then
  case "$AGENT" in
    claude|claude-code) TARGET="claude" ;;
    codex) TARGET="codex" ;;
    gemini) TARGET="gemini" ;;
    cursor) TARGET="cursor" ;;
    qoder) TARGET="qoder" ;;
    agents|generic) TARGET="agents" ;;
    *) die "unknown --agent: $AGENT" 2 ;;
  esac
  if [ ! -f "$PROJECT/.handover/state.json" ]; then
    run "$BIN" init --dir "$PROJECT" --agent "$AGENT"
  fi
  run "$BIN" export --dir "$PROJECT" --target "$TARGET"
fi

# --- 5. verify and hand back to the human -----------------------------------
printf '\nverifying...\n'
if [ "$MODE" = "global" ]; then
  "$BIN" --help >/dev/null
  "$BIN" status --dir "$PROJECT" || true
else
  "$BIN" --help >/dev/null
  "$BIN" status --dir "$PROJECT" || true
fi

cat <<EOF

done. Nothing was restarted and no user-global config was edited.

Next:
  1. Restart your agent client so it reloads MCP servers.
  2. In the client, check that the "handover" MCP server is connected.
  3. Ask it to hand over: handover-kit execute --next "<next step>"

Verify later:
  $BIN status --dir "$PROJECT"
  $BIN mcp --dir "$PROJECT" --selftest
EOF
