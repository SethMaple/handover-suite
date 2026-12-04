#!/usr/bin/env bash
# handover-suite 卸载脚本 —— 只删本包装的东西，不动项目和别人的插件。
#
#   ./uninstall.sh               # 两套都卸
#   ./uninstall.sh --host
#   ./uninstall.sh --kit
#   ./uninstall.sh --dry-run
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DSH_HOME_DIR="${DSH_HOME:-$HOME/.dsh}"
MODE="all"
DRY=0

step()  { printf '\n== %s\n' "$*"; }
info()  { printf '   %s\n' "$*"; }
warn()  { printf '   ! %s\n' "$*" >&2; }

while [ "$#" -gt 0 ]; do
  case "$1" in
    --host) MODE="host"; shift ;;
    --kit) MODE="kit"; shift ;;
    --all) MODE="all"; shift ;;
    --dsh-home) [ "$#" -ge 2 ] || { echo "--dsh-home 需要目录" >&2; exit 2; }; DSH_HOME_DIR="$2"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    -h|--help)
      printf '用法: ./uninstall.sh [--host|--kit|--all] [--dsh-home <目录>] [--dry-run]\n'; exit 0 ;;
    *) printf '未知选项：%s\n' "$1" >&2; exit 2 ;;
  esac
done

registered_name() {
  awk '
    /^[ \t]*-?[ \t]*id:[ \t]*"?handover"?[ \t]*$/ { hit=1; next }
    hit && /^[ \t]*name:/ {
      sub(/^[ \t]*name:[ \t]*/, "")
      gsub(/["'\'']/, "")
      print
      exit
    }
    hit && /^[ \t]*-?[ \t]*id:/ { exit }
  ' "$1"
}

uninstall_host() {
  step "卸载宿主版"
  local plugin_file="$DSH_HOME_DIR/handover/index.js"
  local skill_dir="$DSH_HOME_DIR/skills/handover"
  local f name

  for f in "$DSH_HOME_DIR/cordis.patch.yml" "$DSH_HOME_DIR"/profiles/*/cordis.patch.yml; do
    [ -f "$f" ] || continue
    grep -qE '^[[:space:]]*-?[[:space:]]*id:[[:space:]]*"?handover"?[[:space:]]*$' "$f" || continue
    name="$(registered_name "$f")"
    if [ "$name" = "$plugin_file" ]; then
      if [ "$DRY" -eq 1 ]; then
        info "[dry-run] 从 $f 移除 id: handover"
      else
        node "$ROOT/scripts/patch-ctl.mjs" remove "$f" --id handover
      fi
    else
      warn "跳过 $f：那里注册的是 ${name:-（未知路径）}，不是本包装的 $plugin_file"
    fi
  done

  for d in "$plugin_file" "$skill_dir"; do
    if [ -e "$d" ]; then
      if [ "$DRY" -eq 1 ]; then info "[dry-run] rm -rf $d"
      else rm -rf "$d"; info "已删除 $d"; fi
    fi
  done
}

uninstall_kit() {
  step "卸载跨 Agent 版"
  if ! command -v npm >/dev/null 2>&1; then
    warn "找不到 npm，跳过（如果装过，请手动 npm uninstall -g handover-kit）"
    return 0
  fi
  if npm ls -g --depth=0 handover-kit >/dev/null 2>&1; then
    if [ "$DRY" -eq 1 ]; then
      info "[dry-run] npm uninstall -g handover-kit"
    else
      if npm uninstall -g handover-kit >/dev/null 2>&1; then
        info "已全局卸载 handover-kit"
      else
        warn "npm uninstall -g handover-kit 失败（权限或仍在使用中），请手动执行一次"
      fi
    fi
  else
    info "没有全局安装 handover-kit，跳过"
  fi
  info "项目里的 .handover/ 目录未动（要删请自行 rm -rf <项目>/.handover）"
}

case "$MODE" in
  host) uninstall_host ;;
  kit)  uninstall_kit ;;
  all)  uninstall_host; uninstall_kit ;;
esac

step "完成"
[ "$MODE" != "kit" ] && info "重启 DSH 客户端后插件才会消失"
[ "$DRY" -eq 1 ] && info "（dry-run：本次没有删除任何东西）"
