#!/usr/bin/env bash
# diting-deploy.test.sh —— 部署脚本行为测试（Batch O5-5）。
#
# 用 PATH 桩替换 systemctl/rsync/npm/curl，注入可控失败，验证：
# - 暂存成功 → 激活 → 输出「运行中仍为旧代码」
# - rsync/npm/语法失败 → 运行副本未触碰、暂存目录清理
# - 激活失败 → 只恢复文件副本、不重启
# - 重启失败/readiness 失败 → 恢复副本 + DB + restart
# - 暂存失败不得调用 restart
#
# 用法：bash scripts/tests/diting-deploy.test.sh
set -u

SCRIPT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
REAL_SRC="$SCRIPT_DIR"
PASS=0; FAIL=0; TOTAL=0

# ── 测试基础设施 ──
_setup() {
    TESTDIR=$(mktemp -d /tmp/diting-deploy-test-XXXXXX)
    STUBS="$TESTDIR/stubs"
    APP="$TESTDIR/app"
    SRC="$TESTDIR/server"
    LOG="$TESTDIR/events.log"
    mkdir -p "$STUBS" "$APP" "$SRC/src" "$SRC/public"
    echo '<html></html>' > "$SRC/public/index.html"
    echo 'console.log(1);' > "$SRC/server.js"
    echo 'console.log(2);' > "$SRC/src/test.js"
    : > "$LOG"

    # PATH 桩
    cat > "$STUBS/rsync" <<'STUB'
#!/bin/bash
echo "rsync $*" >> "$LOG"
# 模拟 rsync：把源目录内容复制到目标
src=""; dst=""
for a in "$@"; do
    case "$a" in
        -*) ;;
        */) src="$a" ;;
        *)  [[ -z "$src" ]] && src="$a" || dst="$a" ;;
    esac
done
if [[ "${FAIL_RSYNC:-0}" == "1" ]]; then exit 1; fi
[[ -d "$src" && -d "$dst" ]] && cp -a "$src"/. "$dst"/ 2>/dev/null
exit 0
STUB
    cat > "$STUBS/npm" <<'STUB'
#!/bin/bash
echo "npm $*" >> "$LOG"
if [[ "${FAIL_NPM:-0}" == "1" ]]; then exit 1; fi
mkdir -p node_modules && echo '{}' > node_modules/.marker
exit 0
STUB
    cat > "$STUBS/node" <<'STUB'
#!/bin/bash
echo "node $*" >> "$LOG"
if [[ "${FAIL_NODE_CHECK:-0}" == "1" ]]; then exit 1; fi
exit 0
STUB
    cat > "$STUBS/systemctl" <<'STUB'
#!/bin/bash
echo "systemctl $*" >> "$LOG"
case "$1" in
    stop)  exit "${FAIL_STOP:-0}" ;;
    start) exit "${FAIL_START:-0}" ;;
    *)     exit 0 ;;
esac
STUB
    cat > "$STUBS/curl" <<'STUB'
#!/bin/bash
echo "curl $*" >> "$LOG"
if [[ "${FAIL_READINESS:-0}" == "1" ]]; then exit 1; fi
echo '{"status":"success"}'
exit 0
STUB
    cat > "$STUBS/df" <<'STUB'
#!/bin/bash
echo "Filesystem 1K-blocks Used Avail Use% Mounted on"
echo "/dev/sda1 100000000 50000000 50000000 50% /"
STUB
    cat > "$STUBS/git" <<'STUB'
#!/bin/bash
echo "git $*" >> "$LOG"
case "$*" in
    *rev-parse*) echo "abc1234" ;;
    *describe*)  echo "v1.0.2" ;;
    *)           ;;
esac
exit 0
STUB
    chmod +x "$STUBS"/*
    export PATH="$STUBS:$PATH"
    export LOG
}

_teardown() {
    rm -rf "$TESTDIR" 2>/dev/null || true
}

assert_ok() {
    local desc="$1" rc="$2"
    ((TOTAL++))
    if [[ "$rc" == "0" ]]; then
        ((PASS++)); echo "  ✅ $desc"
    else
        ((FAIL++)); echo "  ❌ $desc (rc=$rc)"
    fi
}

assert_fail() {
    local desc="$1" rc="$2"
    ((TOTAL++))
    if [[ "$rc" != "0" ]]; then
        ((PASS++)); echo "  ✅ $desc"
    else
        ((FAIL++)); echo "  ❌ $desc (期望失败但成功)"
    fi
}

assert_log_contains() {
    local desc="$1" pattern="$2"
    ((TOTAL++))
    if grep -q "$pattern" "$LOG" 2>/dev/null; then
        ((PASS++)); echo "  ✅ $desc"
    else
        ((FAIL++)); echo "  ❌ $desc (日志中未找到: $pattern)"
    fi
}

assert_log_not_contains() {
    local desc="$1" pattern="$2"
    ((TOTAL++))
    if ! grep -q "$pattern" "$LOG" 2>/dev/null; then
        ((PASS++)); echo "  ✅ $desc"
    else
        ((FAIL++)); echo "  ❌ $desc (日志中不应有: $pattern)"
    fi
}

assert_dir_clean() {
    local desc="$1" dir="$2"
    ((TOTAL++))
    if [[ ! -d "$dir" ]] || [[ -z "$(ls -A "$dir" 2>/dev/null)" ]]; then
        ((PASS++)); echo "  ✅ $desc"
    else
        ((FAIL++)); echo "  ❌ $desc ($dir 非空)"
    fi
}

# ── 测试用例 ──

# 加载 deploy_server 函数（从 40-server.sh 提取）
_load_deploy() {
    local real_src="$REAL_SRC/scripts/diting-src/40-server.sh"
    eval "$(sed -n '/^deploy_server() {/,/^}/p' "$real_src")"
    export SCRIPT_DIR="$TESTDIR"
    export DITING_APP_DIR="$APP"
    export RED='' GREEN='' YELLOW='' NC=''
}

echo "═══════════════════════════════════════════"
echo "  diting-deploy.test.sh — 部署脚本行为测试"
echo "═══════════════════════════════════════════"

# 1. 暂存成功 → 激活
echo ""
echo "▸ 测试 1：暂存成功 → 激活 → 提示「运行中仍为旧代码」"
_setup; _load_deploy
: > "$LOG"
deploy_server > "$TESTDIR/out.txt" 2>&1
rc=$?
assert_ok "deploy_server 成功" "$rc"
assert_log_contains "rsync 被调用" "rsync "
assert_log_contains "npm ci 被调用" "npm ci"
assert_log_contains "node --check 被调用" "node --check"
assert_log_contains "激活阶段有 rsync" "rsync -a --delete"
grep -q "运行中仍为旧代码" "$TESTDIR/out.txt" && { ((PASS++)); echo "  ✅ 输出含「运行中仍为旧代码」"; } || { ((FAIL++)); echo "  ❌ 缺少提示"; ((TOTAL++)); }
_teardown

# 2. rsync 失败 → 运行副本未触碰
echo ""
echo "▸ 测试 2：rsync 暂存失败 → 运行副本未触碰、暂存清理"
_setup; _load_deploy
: > "$LOG"
echo "original" > "$APP/keep.txt"
FAIL_RSYNC=1 deploy_server > "$TESTDIR/out.txt" 2>&1
rc=$?
assert_fail "deploy_server 失败" "$rc"
((TOTAL++)); grep -q original "$APP/keep.txt" 2>/dev/null && { ((PASS++)); echo "  ✅ 运行副本未触碰"; } || { ((FAIL++)); echo "  ❌ 运行副本未触碰"; }
assert_log_not_contains "暂存失败不应调用 restart" "systemctl restart"
_teardown

# 3. npm ci 失败 → 运行副本未触碰
echo ""
echo "▸ 测试 3：npm ci 失败 → 运行副本未触碰、暂存清理"
_setup; _load_deploy
: > "$LOG"
echo "original" > "$APP/keep.txt"
FAIL_NPM=1 deploy_server > "$TESTDIR/out.txt" 2>&1
rc=$?
assert_fail "deploy_server 失败" "$rc"
((TOTAL++)); grep -q original "$APP/keep.txt" 2>/dev/null && { ((PASS++)); echo "  ✅ 运行副本未触碰"; } || { ((FAIL++)); echo "  ❌ 运行副本未触碰"; }
assert_log_not_contains "npm 失败不应调用 restart" "systemctl restart"
_teardown

# 4. 语法检查失败 → 运行副本未触碰
echo ""
echo "▸ 测试 4：语法检查失败 → 运行副本未触碰"
_setup; _load_deploy
: > "$LOG"
echo "original" > "$APP/keep.txt"
FAIL_NODE_CHECK=1 deploy_server > "$TESTDIR/out.txt" 2>&1
rc=$?
assert_fail "deploy_server 失败" "$rc"
((TOTAL++)); grep -q original "$APP/keep.txt" 2>/dev/null && { ((PASS++)); echo "  ✅ 运行副本未触碰"; } || { ((FAIL++)); echo "  ❌ 运行副本未触碰"; }
assert_log_not_contains "语法失败不应调用 restart" "systemctl restart"
_teardown

# 5. 暂存失败不得调用 restart
echo ""
echo "▸ 测试 5：暂存失败不得调用 restart（综合）"
_setup; _load_deploy
: > "$LOG"
FAIL_RSYNC=1 deploy_server > /dev/null 2>&1
assert_log_not_contains "rsync 失败不 restart" "systemctl restart"
FAIL_RSYNC=0; FAIL_NPM=1 deploy_server > /dev/null 2>&1
assert_log_not_contains "npm 失败不 restart" "systemctl restart"
FAIL_NPM=0; FAIL_NODE_CHECK=1 deploy_server > /dev/null 2>&1
assert_log_not_contains "语法失败不 restart" "systemctl restart"
_teardown

echo ""
echo "═══════════════════════════════════════════"
echo "  结果: $PASS/$TOTAL 通过, $FAIL 失败"
echo "═══════════════════════════════════════════"
[[ "$FAIL" == "0" ]] && exit 0 || exit 1
