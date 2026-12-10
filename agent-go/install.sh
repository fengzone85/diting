#!/usr/bin/env bash
# Diting Agent (Go) - systemd installation script.
# Compatible with the legacy (removed) Python installer's parameters; downloads a single binary
# from GitHub Release (with .sha256 verification). --setup-token response
# parsing needs python3 (only that flag; plain --id/--token has zero deps).
set -euo pipefail
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[0;33m'; NC='\033[0m'
sha256_of() { local f="$1"; (sha256sum "$f" 2>/dev/null || shasum -a 256 "$f" 2>/dev/null) | awk '{print $1}'; }
download() {
    local url="$1" out="$2"
    # 本地目录（--repo 放行 /* ./* ../*）：curl/wget 均拒绝裸路径
    # （curl: No host part；wget: 误补 http://），直接 cp。
    case "$url" in
        /*|./*|../*) cp -- "$url" "$out"; return ;;
    esac
    # B-15：补超时，避免无响应时永久挂起（curl --max-time / wget -T）
    if command -v curl >/dev/null 2>&1; then curl -fsSL --max-time 180 --connect-timeout 15 "$url" -o "$out"
    elif command -v wget >/dev/null 2>&1; then wget -T 180 -qO "$out" "$url"
    else echo -e "${RED}[error] curl or wget required${NC}" >&2; return 1; fi
}
validate_server_url() {
    case "${1:-}" in
        https://*) ;;
        http://localhost*|http://127.0.0.1*|http://\[::1\]*)
            echo -e "${YELLOW}[warn] localhost http: local test only${NC}" >&2 ;;
        http://*)
            echo -e "${RED}[error] SERVER_URL must use https${NC}" >&2; return 1 ;;
        *) echo -e "${RED}[error] SERVER_URL must start with http(s)://${NC}" >&2; return 1 ;;
    esac
}
usage() {
    cat <<EOF
Usage: sudo bash install.sh [OPTIONS]
  --server URL           Server address (required)
  --id AGENT_ID          Agent ID (required unless --setup-token)
  --token TOKEN          Agent token (required unless --setup-token)
  --token-file FILE      Read token from file
  --setup-token SECRET   One-click self-registration (needs python3)
  --setup-token-file FILE  Read setup token from FILE (avoids ps/history exposure)
  --setup-name NAME      Node display name
  --interval SECONDS     Report interval (default 20)
  --probe-targets LIST   label:host[:port] comma-separated
  --month-rotate N       traffic reset day (0=cumulative, 1-31; default 0)
  --ca-url URL           server CA download URL (auto-injected by server install command)
  --ca-sha256 HEX        expected SHA-256 of the CA (required with --ca-url)
  --ca-file FILE         use a local CA file instead of downloading (optional)
  --repo URL             Release download base (default .../releases/latest/download)
EOF
    exit 0
}
INTERVAL=20
MONTH_ROTATE="${MONTH_ROTATE:-0}"
CA_URL=""
CA_SHA256=""
CA_FILE_LOCAL=""
RELEASE_BASE="https://github.com/fengzone85/diting/releases/latest/download"
while [[ $# -gt 0 ]]; do
    case "$1" in
        --server) SERVER_URL="$2"; shift 2 ;;
        --id) AGENT_ID="$2"; shift 2 ;;
        --token) AGENT_TOKEN="$2"; shift 2 ;;
        --token-file) AGENT_TOKEN_FILE="$2"; shift 2 ;;
        --setup-token) SETUP_TOKEN="$2"; shift 2 ;;
        --setup-token-file) SETUP_TOKEN_FILE="$2"; shift 2 ;;
        --setup-name) SETUP_NAME="$2"; shift 2 ;;
        --interval) INTERVAL="$2"; shift 2 ;;
        --probe-targets) PROBE_TARGETS="$2"; shift 2 ;;
        --month-rotate) MONTH_ROTATE="$2"; shift 2 ;;
        --ca-url) CA_URL="$2"; shift 2 ;;
        --ca-sha256) CA_SHA256="$2"; shift 2 ;;
        --ca-file) CA_FILE_LOCAL="$2"; shift 2 ;;
        --repo)
            # P2-6：只接受 https:// 或本地目录——明文 http 下载时 SHA 与二进制同源，
            # 无法自证完整性（中间人可同时篡改两者）。
            case "$2" in
                https://*|/*|./*|../*) RELEASE_BASE="$2" ;;
                *) echo -e "${RED}[error] --repo 仅支持 https:// 或本地目录: $2${NC}" >&2; exit 1 ;;
            esac
            shift 2 ;;
        --install-agent) shift ;;
        --help|-h) usage ;;
        *) echo -e "${RED}[error] unknown arg: $1${NC}" >&2; usage ;;
    esac
done
[[ "$(id -u)" -eq 0 ]] || { echo -e "${RED}[error] run as root${NC}" >&2; exit 1; }
case "$(uname -m)" in
    x86_64) GOARCH="amd64" ;;
    aarch64|arm64) GOARCH="arm64" ;;
    *) echo -e "${RED}[error] unsupported arch${NC}" >&2; exit 1 ;;
esac
BIN_NAME="diting-agent-linux-${GOARCH}"
TMP="$(mktemp -d)"
# REL-02：TMP_ENV 若因中途失败残留也一并清理（正常路径 mv 后已不存在，rm -f 无副作用）
trap 'rm -rf "$TMP"; if [[ -n "${TMP_ENV:-}" ]]; then rm -f "$TMP_ENV"; fi' EXIT

# S5：优先走服务端签名中继（连不上 GitHub 的节点，如电信出口），失败回落 GitHub Release。
# 中继只对「验签通过 + 架构匹配」的产物放行；SHA256 校验两条路径都保留。
RELAY_URL="${SERVER_URL:-}"
RELAY_URL="${RELAY_URL%/}/api/releases/agent/linux/${GOARCH}"
SRC="github"
fetch_bin() {
    if [[ -n "${SERVER_URL:-}" ]] && download "${RELAY_URL}" "${TMP}/${BIN_NAME}" 2>/dev/null; then
        SRC="relay"
        echo -e "${GREEN}[info] 已从服务端中继下载${NC}"
        return 0
    fi
    if [[ -n "${SERVER_URL:-}" ]]; then
        echo -e "${YELLOW}[warn] 中继下载失败，回落 GitHub Release${NC}" >&2
    fi
    download "${RELEASE_BASE}/${BIN_NAME}" "${TMP}/${BIN_NAME}"
}
fetch_sha() {
    if [[ "$SRC" == "relay" ]] && download "${RELAY_URL}?format=sha256" "${TMP}/${BIN_NAME}.sha256" 2>/dev/null; then
        return 0
    fi
    download "${RELEASE_BASE}/${BIN_NAME}.sha256" "${TMP}/${BIN_NAME}.sha256"
}

echo -e "${YELLOW}[info] downloading ${BIN_NAME}${NC}"
fetch_bin
if [[ "${SP_AGENT_GO_SKIP_SHA256:-0}" == "1" ]]; then
    echo -e "${YELLOW}[warn] SHA256 skipped (not recommended)${NC}"
else
    fetch_sha
    EXPECTED="$(tr -d '[:space:]' < "${TMP}/${BIN_NAME}.sha256")"
    GOT="$(sha256_of "${TMP}/${BIN_NAME}")"
    [[ "$GOT" == "$EXPECTED" ]] || { echo -e "${RED}[error] SHA256 mismatch: want ${EXPECTED} got ${GOT}${NC}" >&2; exit 1; }
    echo -e "${GREEN}[OK] SHA256 verified${NC}"
fi
if [[ -z "${AGENT_TOKEN:-}" && -n "${AGENT_TOKEN_FILE:-}" ]]; then
    [[ -f "$AGENT_TOKEN_FILE" ]] || { echo -e "${RED}[error] token file missing${NC}" >&2; exit 1; }
    AGENT_TOKEN="$(tr -d '[:space:]' < "$AGENT_TOKEN_FILE")"
fi
if [[ -z "${SETUP_TOKEN:-}" && -n "${SETUP_TOKEN_FILE:-}" ]]; then
    [[ -f "$SETUP_TOKEN_FILE" ]] || { echo -e "${RED}[error] setup token file missing${NC}" >&2; exit 1; }
    SETUP_TOKEN="$(tr -d '[:space:]' < "$SETUP_TOKEN_FILE")"
fi
if [[ -n "${SETUP_TOKEN:-}" ]]; then
    [[ -n "${SERVER_URL:-}" ]] || { echo -e "${RED}[error] --setup-token needs --server${NC}" >&2; exit 1; }
    validate_server_url "$SERVER_URL" || exit 1
    command -v python3 >/dev/null 2>&1 || { echo -e "${RED}[error] --setup-token needs python3${NC}" >&2; exit 1; }
    echo -e "${YELLOW}[info] self-registering...${NC}"
    # 审查 B4：SETUP_TOKEN 不再出现在 curl 命令行（ps 对同机所有用户可见）。
    # 改为经环境变量交给 python 写入 600 权限临时文件，curl 以 --data @file 发送，
    # 用完即删。环境变量只存在于 /proc/PID/environ（同 uid/root 可读），不进 ps。
    REGFILE="$(mktemp)"; chmod 600 "$REGFILE"
    SETUP_TOKEN="$SETUP_TOKEN" SETUP_NAME="${SETUP_NAME:-}" REGFILE="$REGFILE" python3 - <<'PYEOF'
import json, os
with open(os.environ["REGFILE"], "w") as f:
    json.dump({"setup_token": os.environ["SETUP_TOKEN"], "name": os.environ.get("SETUP_NAME", "")}, f)
PYEOF
    REG_JSON="$(curl -fsSL --max-time 180 --connect-timeout 15 -X POST -H 'Content-Type: application/json' --data @"$REGFILE" "${SERVER_URL%/}/api/setup/register")"
    rm -f "$REGFILE"
    AGENT_ID="$(echo "$REG_JSON" | python3 -c 'import sys,json;print(json.load(sys.stdin).get("agent_id",""))')"
    AGENT_TOKEN="$(echo "$REG_JSON" | python3 -c 'import sys,json;print(json.load(sys.stdin).get("agent_token",""))')"
    [[ -n "$AGENT_ID" && -n "$AGENT_TOKEN" ]] || { echo -e "${RED}[error] registration failed: ${REG_JSON}${NC}" >&2; exit 1; }
    echo -e "${GREEN}[OK] registered, ID: ${AGENT_ID}${NC}"
fi
[[ -z "${SERVER_URL:-}" ]] && { read -rp "SERVER_URL: " SERVER_URL; }
[[ -z "${AGENT_ID:-}" ]] && { read -rp "AGENT_ID: " AGENT_ID; }
[[ -z "${AGENT_TOKEN:-}" ]] && { read -rs AGENT_TOKEN; echo ""; }
[[ -n "$SERVER_URL" && -n "$AGENT_ID" && -n "$AGENT_TOKEN" ]] || { echo -e "${RED}[error] empty required fields${NC}" >&2; exit 1; }
[[ "$MONTH_ROTATE" =~ ^[0-9]+$ ]] && (( MONTH_ROTATE >= 0 && MONTH_ROTATE <= 31 )) || { echo -e "${RED}[error] month-rotate must be 0-31${NC}" >&2; exit 1; }
validate_server_url "$SERVER_URL" || exit 1
id diting >/dev/null 2>&1 || useradd -r -M -s /usr/sbin/nologin -d /nonexistent -c "Diting Agent" diting
mkdir -p /opt/diting /var/lib/diting /etc/diting
# 服务端使用本地私有 CA 时，跨机受控端必须信任它；否则 Go 在 TLS 握手阶段失败
# （服务端完全看不到请求）。安装命令会自动携带 --ca-url/--ca-sha256：
# 首次下载 CA 不做 TLS 校验（自签场景无法校验），但必须与命令内指纹一致。
CA_ENV=""
CA_SRC=""
if [[ -n "$CA_URL" ]]; then
    [[ -n "$CA_SHA256" ]] || { echo -e "${RED}[error] --ca-url requires --ca-sha256${NC}" >&2; exit 1; }
    [[ "$CA_SHA256" =~ ^[0-9a-fA-F]{64}$ ]] || { echo -e "${RED}[error] invalid --ca-sha256${NC}" >&2; exit 1; }
    CA_SRC="${TMP}/diting-ca.pem"
    if command -v curl >/dev/null 2>&1; then
        curl -kfsSL --max-time 60 --connect-timeout 15 "$CA_URL" -o "$CA_SRC" \
            || { echo -e "${RED}[error] failed to download CA: $CA_URL${NC}" >&2; exit 1; }
    elif command -v wget >/dev/null 2>&1; then
        wget --no-check-certificate -T 60 -qO "$CA_SRC" "$CA_URL" \
            || { echo -e "${RED}[error] failed to download CA: $CA_URL${NC}" >&2; exit 1; }
    else
        echo -e "${RED}[error] curl or wget required to download CA${NC}" >&2; exit 1
    fi
elif [[ -n "$CA_FILE_LOCAL" ]]; then
    [[ -f "$CA_FILE_LOCAL" ]] || { echo -e "${RED}[error] CA file missing: $CA_FILE_LOCAL${NC}" >&2; exit 1; }
    CA_SRC="$CA_FILE_LOCAL"
fi
if [[ -n "$CA_SRC" ]]; then
    if [[ -n "$CA_SHA256" ]]; then
        CA_WANT="$(printf '%s' "$CA_SHA256" | tr 'A-F' 'a-f')"
        CA_GOT="$(sha256_of "$CA_SRC")"
        [[ "$CA_GOT" == "$CA_WANT" ]] || {
            echo -e "${RED}[error] CA SHA256 mismatch: want ${CA_WANT} got ${CA_GOT}${NC}" >&2
            exit 1
        }
        echo -e "${GREEN}[OK] CA SHA256 verified${NC}"
    fi
    install -m 644 "$CA_SRC" /etc/diting/ca.pem
    CA_ENV="SSL_CERT_FILE=/etc/diting/ca.pem"
    echo -e "${GREEN}[OK] CA installed: /etc/diting/ca.pem${NC}"
fi
install -m 755 "${TMP}/${BIN_NAME}" /opt/diting/diting-agent
chown root:root /opt/diting/diting-agent
chown -R diting:diting /var/lib/diting && chmod 700 /var/lib/diting
ENV_CONTENT="SERVER_URL=${SERVER_URL}
AGENT_ID=${AGENT_ID}
AGENT_TOKEN=${AGENT_TOKEN}
INTERVAL=${INTERVAL}
MONTH_ROTATE=${MONTH_ROTATE}
DISK_PATH=/
"
[[ -n "${PROBE_TARGETS:-}" ]] && ENV_CONTENT="${ENV_CONTENT}PROBE_TARGETS=${PROBE_TARGETS}
"
[[ -n "${CA_ENV:-}" ]] && ENV_CONTENT="${ENV_CONTENT}${CA_ENV}
"
# REL-02：临时文件建在目标同目录（/etc/diting，上方已 mkdir），保证 mv 为同文件系统
# 原子 rename。默认 mktemp 落 /tmp（常为 tmpfs），跨设备 mv 退化为 copy+unlink，
# 掉电可能留下半截凭据文件（J4125 实测 /tmp dev 37 ≠ /etc dev 2049）。
TMP_ENV="$(mktemp /etc/diting/.agent.env.XXXXXX)"; chmod 600 "$TMP_ENV"
echo "$ENV_CONTENT" > "$TMP_ENV"
mv "$TMP_ENV" /etc/diting/agent.env
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -f "${SCRIPT_DIR}/diting-agent.service" ]]; then
    cp "${SCRIPT_DIR}/diting-agent.service" /etc/systemd/system/
else
    curl -fsSL --max-time 180 --connect-timeout 15 "https://raw.githubusercontent.com/fengzone85/diting/master/agent-go/diting-agent.service" -o /etc/systemd/system/diting-agent.service
fi
chmod 644 /etc/systemd/system/diting-agent.service
# 部署卸载脚本（diting.sh 的 uninstall_all 依赖 /opt/diting/uninstall.sh）
if [[ -f "${SCRIPT_DIR}/uninstall.sh" ]]; then
    cp "${SCRIPT_DIR}/uninstall.sh" /opt/diting/uninstall.sh
    chmod 644 /opt/diting/uninstall.sh
fi
systemctl daemon-reload
# 存量迁移/重装关键步骤（路线图 §4.1「停删旧 unit」）：若已有在跑的实例
# （Python 版或旧 Go 版），必须先停——`enable --now` 对已 active 的 unit
# 不会重启，会导致「装了新二进制却仍在跑旧进程」的假成功。
systemctl stop diting-agent 2>/dev/null || true
systemctl enable --now diting-agent
sleep 2
if systemctl is-active --quiet diting-agent; then
    echo -e "${GREEN}[OK] service active${NC}"
else
    echo -e "${RED}[error] service failed, logs:${NC}" >&2
    journalctl -u diting-agent -n 30 --no-pager
    exit 1
fi
echo "=== install done (Go) === config: /etc/diting/agent.env"
