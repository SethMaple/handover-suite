#!/usr/bin/env bash
# handover-suite 安装脚本 —— Linux / macOS / Android(proot) 通用
#
#   ./install.sh                 # 两套都装（默认）
#   ./install.sh --host          # 只装宿主版（DSH 技能 + 插件）
#   ./install.sh --kit           # 只装 kit（CLI + MCP）
#   ./install.sh --kit --agent claude --dir ~/proj   # 装完顺手给项目做交接初始化
#
# 安全约定：不用 sudo；写入前备份；重复执行幂等；全部离线（不联网下载）。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VERSION="$(cat "$ROOT/VERSION" 2>/dev/null || echo unknown)"

TMP_PACK=""
KIT_PKG=""

cleanup() {
  if [ -n "$TMP_PACK" ]; then rm -rf "$TMP_PACK"; fi
}
trap cleanup EXIT

MODE="all"
DSH_HOME_DIR="${DSH_HOME:-$HOME/.dsh}"
PROJECT="$PWD"
AGENT=""
KIT_INSTALL="global"
DRY=0
FORCE=0

step()  { printf '\n== %s\n' "$*"; }
info()  { printf '   %s\n' "$*"; }
warn()  { printf '   ! %s\n' "$*" >&2; }
fatal() { printf '\n安装失败：%s\n' "$*" >&2; exit 1; }

usage() {
  cat <<EOF
handover-suite $VERSION

用法: ./install.sh [选项]

  --host              只装宿主版：handover 技能 + Cordis 插件（handover_status / handover_execute）
  --kit               只装跨 Agent 版：handover-kit 的 CLI + MCP server
  --all               两套都装（默认）

  --dsh-home <目录>    DSH 数据目录，默认 \$DSH_HOME 或 ~/.dsh
  --dir <目录>        kit 的项目目录，默认当前目录
  --agent <名字>      装完给项目做初始化：claude | codex | gemini | cursor | qoder | agents
  --kit-local         把 kit 装成项目依赖（需要 package.json），而不是全局安装
  --dry-run           只打印将要做什么，不写任何文件
  --force             即使检测到已注册也重新注册
  -h, --help          显示本帮助

示例:
  ./install.sh                                   # 手机 / 电脑都是这一条
  ./install.sh --host --dsh-home ~/.dsh
  ./install.sh --kit --agent claude --dir ~/work/myproj

说明:
  kit 不随仓库提供预构建 tgz。脚本优先用旁边的 handover-kit-*.tgz（发布资产），
  没有就在 kit/source 里 npm pack 一个到临时目录，全程离线。
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --host) MODE="host"; shift ;;
    --kit) MODE="kit"; shift ;;
    --all) MODE="all"; shift ;;
    --dsh-home) [ "$#" -ge 2 ] || fatal "--dsh-home 需要一个目录"; DSH_HOME_DIR="$2"; shift 2 ;;
    --dir) [ "$#" -ge 2 ] || fatal "--dir 需要一个目录"; PROJECT="$2"; shift 2 ;;
    --agent) [ "$#" -ge 2 ] || fatal "--agent 需要一个名字"; AGENT="$2"; shift 2 ;;
    --kit-local) KIT_INSTALL="local"; shift ;;
    --dry-run) DRY=1; shift ;;
    --force) FORCE=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; fatal "未知选项：$1" ;;
  esac
done

printf 'handover-suite %s\n' "$VERSION"
printf '  目标 DSH_HOME: %s\n' "$DSH_HOME_DIR"
[ "$MODE" = "kit" ] || [ "$MODE" = "all" ] && printf '  项目目录: %s\n' "$PROJECT"

# ---------------------------------------------------------------- 0. 预检
step "环境检查"
HAVE_NODE=0
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
  [ "$NODE_MAJOR" -ge 20 ] || fatal "Node $(node -v) 太旧，需要 >= 20"
  HAVE_NODE=1
  info "node $(node -v)"
else
  if [ "$MODE" = "kit" ] || [ "$MODE" = "all" ]; then
    fatal "找不到 node（交叉版需要 Node >= 20；只装宿主版可以没有 node）"
  fi
  warn "没有 node：宿主版改用文本方式写配置（功能不受影响）"
fi

if [ "$MODE" = "kit" ] || [ "$MODE" = "all" ]; then
  command -v npm >/dev/null 2>&1 || fatal "找不到 npm"
  info "npm $(npm -v)"
fi

# ---------------------------------------------------------------- 1. 校验包
step "校验包完整性"
if [ -f "$ROOT/CHECKSUMS.txt" ]; then
  if command -v sha256sum >/dev/null 2>&1; then
    ( cd "$ROOT" && sha256sum -c CHECKSUMS.txt --quiet ) || fatal "校验和不匹配，包可能损坏，已中止"
    info "CHECKSUMS.txt 全部通过"
  elif command -v shasum >/dev/null 2>&1; then
    ( cd "$ROOT" && shasum -a 256 -c CHECKSUMS.txt --quiet ) || fatal "校验和不匹配，包可能损坏，已中止"
    info "CHECKSUMS.txt 全部通过（shasum）"
  else
    warn "系统没有 sha256sum/shasum，跳过校验"
  fi
else
  warn "包内没有 CHECKSUMS.txt，跳过校验"
fi

# ---------------------------------------------------------------- 2. 宿主版
# 没有 node 时的兜底：直接按固定格式追加，并处理空数组 `[]`
append_patch_text() {
  local yml="$1" plugin="$2"
  local tmp
  tmp="$(mktemp)"
  {
    printf '%s\n' '- insert:'
    printf '%s\n' '    - id: handover'
    printf '      name: "%s"\n' "$plugin"
    printf '%s\n' '      config:'
    printf '%s\n' '        threshold: 0.5'
    printf '%s\n' '        autoNudge: true'
  } > "$tmp"

  if [ ! -f "$yml" ]; then
    {
      printf '%s\n' '# 机器级用户 patch 层（$DSH_HOME/cordis.patch.yml）：对本机所有 profile 生效。'
      printf '%s\n' '# 由 handover-suite 安装脚本维护，手改前请先备份。'
      cat "$tmp"
    } > "$yml"
    rm -f "$tmp"
    info "已创建 $yml 并注册"
    return 0
  fi

  cp "$yml" "$yml.bak-$(date +%Y%m%d-%H%M%S)"
  if [ "$(grep -v '^[[:space:]]*#' "$yml" | tr -d '[:space:]')" = "[]" ]; then
    grep -v '^[[:space:]]*\[\][[:space:]]*$' "$yml" > "$yml.new"
    cat "$tmp" >> "$yml.new"
    mv "$yml.new" "$yml"
  else
    printf '\n' >> "$yml"
    cat "$tmp" >> "$yml"
  fi
  rm -f "$tmp"
  info "已注册到 $yml（文本方式）"
}

find_registrations() {
  local f
  for f in "$DSH_HOME_DIR/cordis.patch.yml" "$DSH_HOME_DIR"/profiles/*/cordis.patch.yml; do
    [ -f "$f" ] || continue
    grep -qE '^[[:space:]]*-?[[:space:]]*id:[[:space:]]*"?handover"?[[:space:]]*(#.*)?$' "$f" && printf '%s\n' "$f"
  done
  return 0
}

registered_name() {
  # 从 patch 文件里取出 id: handover 那条的 name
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

install_host() {
  step "安装宿主版（DSH 技能 + 插件）"
  local skill_src="$ROOT/host/skills/handover/SKILL.md"
  local plugin_src="$ROOT/host/plugin/handover/index.js"
  [ -f "$skill_src" ] || fatal "缺少 $skill_src"
  [ -f "$plugin_src" ] || fatal "缺少 $plugin_src"

  if [ "$HAVE_NODE" -eq 1 ]; then
    node --check "$plugin_src" || fatal "插件语法检查失败：$plugin_src"
    info "插件语法 OK"
  fi

  local skill_dir="$DSH_HOME_DIR/skills/handover"
  local plugin_dir="$DSH_HOME_DIR/handover"
  local plugin_file="$plugin_dir/index.js"
  local yml="$DSH_HOME_DIR/cordis.patch.yml"

  if [ "$DRY" -eq 1 ]; then
    info "[dry-run] mkdir -p $skill_dir $plugin_dir"
    info "[dry-run] cp SKILL.md → $skill_dir/SKILL.md"
    info "[dry-run] cp index.js → $plugin_file"
  else
    mkdir -p "$skill_dir" "$plugin_dir"
    cp "$skill_src" "$skill_dir/SKILL.md"
    cp "$plugin_src" "$plugin_file"
    info "技能 → $skill_dir/SKILL.md"
    info "插件 → $plugin_file"
  fi

  # 注册：先看哪里已经注册过，避免同一插件被注册两次
  local regs
  regs="$(find_registrations)"
  if [ -n "$regs" ]; then
    if [ "$FORCE" -eq 0 ]; then
      local f existing
      while IFS= read -r f; do
        [ -n "$f" ] || continue
        existing="$(registered_name "$f")"
        info "已注册，跳过：$f"
        if [ -n "$existing" ] && [ "$existing" != "$plugin_file" ]; then
          warn "它指向的是 $existing，不是本包的 $plugin_file"
          warn "现有注册保持不变；如需切换请加 --force（会先备份）"
        fi
      done <<< "$regs"
      return 0
    fi
    # --force：先摘掉旧注册，再在机器级 patch 里注册本包的（避免同一个 id 出现两次）
    local f
    while IFS= read -r f; do
      [ -n "$f" ] || continue
      info "移除旧注册：$f"
      if [ "$DRY" -eq 1 ]; then
        info "[dry-run] node patch-ctl.mjs remove $f --id handover"
      else
        node "$ROOT/scripts/patch-ctl.mjs" remove "$f" --id handover
      fi
    done <<< "$regs"
  fi

  if [ "$DRY" -eq 1 ]; then
    info "[dry-run] 在 $yml 注册 id: handover → $plugin_file"
    return 0
  fi

  if [ "$HAVE_NODE" -eq 1 ]; then
    node "$ROOT/scripts/patch-ctl.mjs" add "$yml" \
      --id handover --name "$plugin_file" \
      --config threshold=0.5 autoNudge=true
    node "$ROOT/scripts/patch-ctl.mjs" check "$yml" || warn "patch 文件结构检查有问题，请查看 $yml"
  else
    append_patch_text "$yml" "$plugin_file"
  fi
}

# ---------------------------------------------------------------- 3. 跨 Agent 版

# 发行资产里有 handover-kit-*.tgz 就直接用；仓库里没有，就现场在 kit/source 里
# npm pack 一个到临时目录（离线，不联网）。tar 包是发布资产，不进仓库。
resolve_kit_package() {
  local candidate
  shopt -s nullglob
  for candidate in "$ROOT"/kit/handover-kit-*.tgz "$ROOT"/handover-kit-*.tgz; do
    shopt -u nullglob
    info "使用预构建包：$candidate"
    KIT_PKG="$candidate"
    return 0
  done
  shopt -u nullglob

  [ -f "$ROOT/kit/source/package.json" ] || fatal "缺少 kit/source/package.json，包不完整"
  if [ "$DRY" -eq 1 ]; then
    info "[dry-run] npm pack（在 kit/source 里）"
    KIT_PKG="<npm pack 现场生成的 handover-kit-*.tgz>"
    return 0
  fi
  command -v npm >/dev/null 2>&1 || fatal "打包 kit 需要 npm"
  TMP_PACK="$(mktemp -d)"
  ( cd "$ROOT/kit/source" && npm pack --pack-destination "$TMP_PACK" --silent >/dev/null ) \
    || fatal "npm pack 失败：kit/source"
  candidate="$(ls "$TMP_PACK"/handover-kit-*.tgz 2>/dev/null | head -n 1)"
  [ -n "$candidate" ] || fatal "npm pack 没有产出 handover-kit-*.tgz"
  info "没有预构建包，已现场打包：$(basename "$candidate")"
  KIT_PKG="$candidate"
  return 0
}

install_kit() {
  step "安装跨 Agent 版（handover-kit CLI + MCP）"
  resolve_kit_package || exit 1
  local pkg="$KIT_PKG"

  local bin
  if [ "$KIT_INSTALL" = "local" ]; then
    [ -f "$PROJECT/package.json" ] || fatal "--kit-local 需要 $PROJECT/package.json（先 npm init -y）"
    if [ "$DRY" -eq 1 ]; then
      info "[dry-run] cd $PROJECT && npm install --save-dev $pkg"
      return 0
    fi
    ( cd "$PROJECT" && npm install --save-dev --no-fund --no-audit "$pkg" )
    bin="$PROJECT/node_modules/.bin/handover-kit"
    info "已装成项目依赖：$bin"
  else
    if [ "$DRY" -eq 1 ]; then
      info "[dry-run] npm install -g $pkg"
      return 0
    fi
    if ! npm install -g --no-fund --no-audit "$pkg"; then
      fatal "全局安装失败（多半是权限）。改用：./install.sh --kit --kit-local --dir <你的项目目录>"
    fi
    bin="$(command -v handover-kit || true)"
    [ -n "$bin" ] || fatal "装完了却找不到 handover-kit 命令，检查 npm 全局 bin 是否在 PATH"
    info "已全局安装：$bin"
  fi

  "$bin" --help >/dev/null || fatal "handover-kit 无法运行"
  info "handover-kit 可运行"

  if [ -n "$AGENT" ]; then
    local target="$AGENT"
    case "$AGENT" in
      claude-code) target="claude" ;;
      generic) target="agents" ;;
    esac
    step "为项目初始化交接文件（$PROJECT）"
    if [ ! -f "$PROJECT/.handover/state.json" ]; then
      "$bin" init --dir "$PROJECT" --agent "$AGENT" || warn "init 失败，可稍后手动执行：handover-kit init --dir $PROJECT --agent $AGENT"
    else
      info "已有 .handover/，跳过 init"
    fi
    "$bin" export --dir "$PROJECT" --target "$target" || warn "export 失败，可稍后手动执行"
    info "交接文件在 $PROJECT/.handover/"
  fi
}

# ---------------------------------------------------------------- 4. 执行
case "$MODE" in
  host) install_host ;;
  kit)  install_kit ;;
  all)  install_host; install_kit ;;
esac

# ---------------------------------------------------------------- 5. 收尾
step "完成"
if [ "$MODE" != "kit" ]; then
  info "宿主版：重启 DSH 客户端后生效（手机请完全退出 App 再打开）"
  info "验证：新会话里问一句「调用 handover_status 看看上下文占用」"
fi
if [ "$MODE" != "host" ]; then
  info "跨 Agent 版：handover-kit init / status / execute / mcp"
  info "验证：handover-kit status --dir ${PROJECT}"
fi
[ "$DRY" -eq 1 ] && info "（dry-run：本次没有写入任何文件）"
info "自检：./verify.sh"
