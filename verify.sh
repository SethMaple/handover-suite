#!/usr/bin/env bash
# handover-suite 自检 —— 装之前看仓库是否完整，装之后看两套能力是否真能用。
#
#   ./verify.sh          # 常规自检（不需要联网）
#   ./verify.sh --full   # 额外跑单元测试（宿主插件 / kit / 仓库卫生）
#
# 通过项数随环境变化：没装 DSH、没有 npm 时，对应检查会显示为「跳过」而不是通过。
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DSH_HOME_DIR="${DSH_HOME:-$HOME/.dsh}"
FULL=0
[ "${1:-}" = "--full" ] && FULL=1

PASS=0
FAIL=0
SKIPPED=0
ok()   { printf '  ✓ %s\n' "$*"; PASS=$((PASS + 1)); }
bad()  { printf '  ✗ %s\n' "$*"; FAIL=$((FAIL + 1)); }
skip() { printf '  · %s\n' "$*"; SKIPPED=$((SKIPPED + 1)); }
head_() { printf '\n%s\n' "$*"; }

TMP="$(mktemp -d)"
cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT

# Node 在非 TTY 下用 TAP 报告器输出「# pass N」，spec 报告器输出「ℹ pass N」。
# 两种都认，避免自检把自己的用例数渲染成「?」。
count_cases() {
  local log="$1" n
  n="$(grep -E '^# pass [0-9]+$' "$log" 2>/dev/null | awk '{print $3}' | tail -n 1)"
  if [ -n "${n:-}" ]; then printf '%s' "$n"; return; fi
  n="$(grep -E '^ok [0-9]+' "$log" 2>/dev/null | wc -l | tr -d ' ')"
  printf '%s' "${n:-0}"
}

hasher() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

head_ "1. 仓库结构"
for f in VERSION LICENSE NOTICE README.md README.zh-CN.md CHANGELOG.md \
         CONTRIBUTING.md SECURITY.md .gitignore .gitattributes .editorconfig \
         install.sh uninstall.sh install.ps1 uninstall.ps1 verify.sh verify.ps1 \
         package.json scripts/patch-ctl.mjs scripts/check-version.mjs scripts/checksums.mjs \
         host/skills/handover/SKILL.md host/plugin/handover/index.js \
         docs/README.md docs/INSTALL.zh-CN.md docs/MODES.zh-CN.md docs/AGENT-INSTALL.md docs/PUBLISHING.md \
         kit/source/package.json kit/source/LICENSE kit/source/bin/handover-kit.js \
         kit/source/docs/SPEC.md kit/source/docs/INTEGRATIONS.md kit/source/docs/SECURITY.md \
         tests/handover-plugin.test.mjs tests/repo.test.mjs \
         .github/workflows/ci.yml .github/PULL_REQUEST_TEMPLATE.md \
         .github/ISSUE_TEMPLATE/bug_report.yml .github/ISSUE_TEMPLATE/feature_request.yml \
         .github/ISSUE_TEMPLATE/config.yml; do
  [ -f "$ROOT/$f" ] && ok "$f" || bad "缺少 $f"
done

head_ "2. 版本一致性"
if command -v node >/dev/null 2>&1; then
  if node "$ROOT/scripts/check-version.mjs" --check >"$TMP/version.log" 2>&1; then
    ok "VERSION / package.json × 2 / CHANGELOG / 文档固定版本一致（$(cat "$ROOT/VERSION")）"
  else
    bad "版本不一致："
    sed 's/^/     /' "$TMP/version.log"
  fi
else
  skip "没有 node，跳过版本一致性检查"
fi

head_ "3. 仓库卫生"
TGZ_COUNT="$(find "$ROOT" -name '*.tgz' -not -path '*/node_modules/*' 2>/dev/null | wc -l | tr -d ' ')"
[ "$TGZ_COUNT" -eq 0 ] && ok "没有提交构建产物（*.tgz）" \
  || bad "仓库里有 $TGZ_COUNT 个 *.tgz，构建产物应作为 release 资产"

if [ -d "$ROOT/docs" ] && [ -d "$ROOT/kit/source/docs" ]; then
  DUP=""
  for f in "$ROOT"/docs/*.md; do
    [ -f "$f" ] || continue
    H="$(hasher "$f")"
    for g in "$ROOT"/kit/source/docs/*.md; do
      [ -f "$g" ] || continue
      [ "$H" = "$(hasher "$g")" ] && DUP="$DUP$(basename "$f") "
    done
  done
  [ -z "$DUP" ] && ok "docs/ 与 kit/source/docs/ 没有逐字节重复" \
    || bad "重复文档：$DUP（同一份内容只应存在一处）"
else
  skip "缺少 docs/ 或 kit/source/docs/"
fi

if command -v node >/dev/null 2>&1; then
  if node "$ROOT/scripts/checksums.mjs" --check >"$TMP/checksums.log" 2>&1; then
    ok "CHECKSUMS.txt 覆盖全部文件，且内容一致"
  else
    bad "CHECKSUMS.txt 与目录不一致："
    sed 's/^/     /' "$TMP/checksums.log"
  fi
else
  skip "没有 node，跳过清单覆盖检查"
fi

head_ "4. 逐文件校验和"
if [ -f "$ROOT/CHECKSUMS.txt" ]; then
  if command -v sha256sum >/dev/null 2>&1; then
    ( cd "$ROOT" && sha256sum -c CHECKSUMS.txt --quiet ) && ok "sha256sum 校验通过" || bad "校验和不匹配"
  elif command -v shasum >/dev/null 2>&1; then
    ( cd "$ROOT" && shasum -a 256 -c CHECKSUMS.txt --quiet ) && ok "shasum 校验通过" || bad "校验和不匹配"
  else
    skip "没有 sha256sum/shasum"
  fi
else
  skip "没有 CHECKSUMS.txt"
fi

head_ "5. 运行时"
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
  [ "$NODE_MAJOR" -ge 20 ] && ok "node $(node -v)" || bad "node $(node -v) 太旧，需要 >= 20"
else
  bad "找不到 node"
fi
command -v npm >/dev/null 2>&1 && ok "npm $(npm -v)" || skip "没有 npm（只装宿主版时不需要）"

head_ "6. 宿主版"
PLUGIN="$ROOT/host/plugin/handover/index.js"
SKILL="$ROOT/host/skills/handover/SKILL.md"
if command -v node >/dev/null 2>&1; then
  node --check "$PLUGIN" 2>/dev/null && ok "插件语法正确" || bad "插件语法错误"
fi
if head -n 5 "$SKILL" | grep -q '^name: handover'; then
  ok "技能 front matter 正常（name: handover）"
else
  bad "技能 front matter 不是预期格式"
fi
if command -v node >/dev/null 2>&1; then
  node "$ROOT/scripts/patch-ctl.mjs" list "$DSH_HOME_DIR/cordis.patch.yml" >/dev/null 2>&1 \
    && ok "patch-ctl 可用" || bad "patch-ctl 无法运行"
fi

FOUND=""
for f in "$DSH_HOME_DIR/cordis.patch.yml" "$DSH_HOME_DIR"/profiles/*/cordis.patch.yml; do
  [ -f "$f" ] || continue
  grep -qE '^[[:space:]]*-?[[:space:]]*id:[[:space:]]*"?handover"?[[:space:]]*$' "$f" && FOUND="$FOUND$f "
done
if [ -n "$FOUND" ]; then
  for f in $FOUND; do ok "已注册：$f"; done
else
  skip "尚未注册（还没装宿主版，或装在别的 DSH_HOME）"
fi
[ -f "$DSH_HOME_DIR/skills/handover/SKILL.md" ] && ok "技能已落地：$DSH_HOME_DIR/skills/handover" \
  || skip "技能尚未装到 $DSH_HOME_DIR"

head_ "7. 跨 Agent 版（kit CLI 实测）"
KIT_BIN="$ROOT/kit/source/bin/handover-kit.js"
if command -v node >/dev/null 2>&1 && [ -f "$KIT_BIN" ]; then
  node "$KIT_BIN" --help >/dev/null 2>&1 && ok "CLI 可运行" || bad "CLI 无法运行"
  mkdir -p "$TMP/proj"
  if node "$KIT_BIN" init --dir "$TMP/proj" --agent generic >/dev/null 2>&1 \
     && [ -f "$TMP/proj/.handover/state.json" ]; then
    ok "init 生成 .handover/state.json"
  else
    bad "init 失败"
  fi
  DEMO_JOURNAL="$ROOT/kit/source/examples/demo/.handover/journal.md"
  if [ -f "$DEMO_JOURNAL" ] && node "$KIT_BIN" execute --dir "$TMP/proj" \
       --journal "$DEMO_JOURNAL" --next "自检占位" >/dev/null 2>&1; then
    [ -f "$TMP/proj/.handover/journal.md" ] && ok "execute 写出 journal.md" || bad "execute 没写出 journal.md"
    [ -f "$TMP/proj/.handover/seed.md" ] && ok "execute 写出 seed.md" || bad "execute 没写出 seed.md"
  else
    bad "execute 失败"
  fi
  node "$KIT_BIN" audit --dir "$TMP/proj" >/dev/null 2>&1 && ok "audit 通过" || bad "audit 报错"
  node "$KIT_BIN" status --dir "$TMP/proj" >/dev/null 2>&1 && ok "status 可用" || bad "status 失败"
else
  bad "找不到 kit 源码入口或 node"
fi

head_ "8. kit 可打包"
if command -v npm >/dev/null 2>&1; then
  if ( cd "$ROOT/kit/source" && npm pack --dry-run >"$TMP/pack.log" 2>&1 ); then
    ok "npm pack --dry-run 通过（安装脚本用它现场打包）"
  else
    bad "npm pack 失败："
    tail -n 10 "$TMP/pack.log" | sed 's/^/     /'
  fi
else
  skip "没有 npm，跳过打包检查"
fi

if [ "$FULL" -eq 1 ]; then
  head_ "9. 宿主插件单元测试"
  if command -v node >/dev/null 2>&1; then
    if node --test --test-reporter=tap "$ROOT/tests/handover-plugin.test.mjs" >"$TMP/host-test.log" 2>&1; then
      ok "插件测试通过（$(count_cases "$TMP/host-test.log") 个用例）"
    else
      bad "插件测试失败，日志："
      tail -n 20 "$TMP/host-test.log" | sed 's/^/     /'
    fi
  else
    skip "没有 node"
  fi

  head_ "10. 仓库卫生单元测试"
  if command -v node >/dev/null 2>&1; then
    if node --test --test-reporter=tap "$ROOT/tests/repo.test.mjs" >"$TMP/repo-test.log" 2>&1; then
      ok "仓库卫生测试通过（$(count_cases "$TMP/repo-test.log") 个用例）"
    else
      bad "仓库卫生测试失败，日志："
      tail -n 20 "$TMP/repo-test.log" | sed 's/^/     /'
    fi
  else
    skip "没有 node"
  fi

  head_ "11. kit 单元测试"
  if command -v node >/dev/null 2>&1; then
    if ( cd "$ROOT/kit/source" && node --test --test-reporter=tap >"$TMP/kit-test.log" 2>&1 ); then
      ok "kit 测试通过（$(count_cases "$TMP/kit-test.log") 个用例）"
    else
      bad "kit 测试失败，日志："
      tail -n 20 "$TMP/kit-test.log" | sed 's/^/     /'
    fi
  else
    skip "没有 node"
  fi
fi

head_ "结果"
printf '  通过 %d 项，失败 %d 项，跳过 %d 项\n' "$PASS" "$FAIL" "$SKIPPED"
printf '  （项数随环境变化：没装 DSH、没有 npm 时会少几项通过、多几项跳过）\n'
if [ "$FAIL" -gt 0 ]; then
  printf '  → 有失败项，先别装，把这份输出留存。\n'
  exit 1
fi
printf '  → 检查项全部通过。\n'
exit 0
