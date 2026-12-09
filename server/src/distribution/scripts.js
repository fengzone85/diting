'use strict';
// 分发脚本模板（自 distribution.js 机械搬移，行为零变化）。
// 人工可审阅；动态值全部是受控字面量。

const { binaryNameOf } = require('./store');

// Linux：只替换 /opt/diting/diting-agent，不碰 /etc/diting/agent.env。
function renderUpdateSh({ pkgId, platform, generatedAt }) {
  const binName = binaryNameOf(platform);
  return `#!/bin/sh
# 由 diting 服务端生成的一次性受控端升级脚本（可人工审阅后再执行）。
# 包 id   : ${pkgId}
# 目标平台: ${platform}
# 生成时间: ${generatedAt}
#
# 本脚本只做一件事：用包内的新二进制替换 /opt/diting/diting-agent。
# 它**不会**写 /etc/diting/agent.env ⇒ AGENT_ID / AGENT_TOKEN / PROBE_TARGETS /
# MONTH_ROTATE 等身份与自定义配置全部原样保留。
# 需要 root 权限执行（写入 /opt/diting 是 root 权限面，与日常手动升级一致）。
set -eu

BIN_DIR=/opt/diting
BIN="$BIN_DIR/diting-agent"
ENV_FILE=/etc/diting/agent.env
HERE="$(cd "$(dirname "$0")" && pwd)"
NEW_BIN="$HERE/${binName}"
SHA_FILE="$HERE/${binName}.sha256"

log() { printf '[diting-update] %s\\n' "$*"; }
die() { printf '[diting-update][FATAL] %s\\n' "$*" >&2; exit 1; }

# 回滚：必须与升级路径一样「写临时文件 + 原子 mv」。
# 直接 cp 覆盖**运行中**的二进制会报 "Text file busy"（ETXTBSY）——
# 这是真机验证抓到的真实故障：服务在跑时回滚会失败，监控节点变成"半坏"状态。
rollback() {
  install -m 755 "$1" "$BIN.rollback.tmp" || return 1
  mv -f "$BIN.rollback.tmp" "$BIN" || return 1
  systemctl restart diting-agent || true
  return 0
}

# 0. 前置检查：root / systemd / 既有安装
[ "$(id -u)" = "0" ] || die "需要 root 权限执行"
command -v systemctl >/dev/null 2>&1 || die "未找到 systemctl（该节点可能不是 systemd 环境）"
[ -f "$ENV_FILE" ] || die "未找到 $ENV_FILE（受控端未安装或身份文件缺失，已中止）"
[ -f "$NEW_BIN" ] || die "包内缺少新二进制 $NEW_BIN"
[ -f "$SHA_FILE" ] || die "包内缺少校验文件 $SHA_FILE"

# 1. sha256 校验（必须在替换之前；不匹配立即退出，不动现有二进制）
( cd "$HERE" && sha256sum -c "$(basename "$SHA_FILE")" ) || die "sha256 校验失败，已中止（未做任何替换）"

# 2. 备份（命名带时分秒：同一天多次升级时后一次不能覆盖前一次的备份，
#    否则回滚链会断在"当天最早的那个版本"）
STAMP="$(date +%Y%m%d-%H%M%S)"
BAK="$BIN_DIR/diting-agent.bak-$STAMP"
cp -a "$BIN" "$BAK" || die "备份失败：$BAK"
log "已备份当前二进制到 $BAK"

# 3. 原子替换（先写临时文件再 mv，避免运行中的二进制被写坏）
install -m 755 "$NEW_BIN" "$BIN.tmp" || die "写入临时文件失败：$BIN.tmp"
mv -f "$BIN.tmp" "$BIN" || die "替换失败：$BIN"

# 4. 重启服务
if ! systemctl restart diting-agent; then
  log "重启失败，开始回滚到 $BAK"
  rollback "$BAK"
  die "已回滚到 $BAK，请人工确认"
fi

# 5. 健康检查（不依赖网络回连；节点失联场景下也能正确回滚）
sleep 3
if ! systemctl is-active --quiet diting-agent; then
  log "服务未处于 active，开始回滚到 $BAK"
  rollback "$BAK"
  die "已回滚到 $BAK，请人工确认"
fi

log "升级完成：diting-agent 当前状态 $(systemctl is-active diting-agent)"
log "如需回滚：sh -c 'install -m 755 $BAK $BIN.rollback.tmp && mv -f $BIN.rollback.tmp $BIN' && systemctl restart diting-agent"
`;
}

// Windows：只替换 %ProgramData%\diting-agent\diting-agent.exe，
// **不碰 run_scheduled.bat**（身份与自定义配置都在那个文件里）。
//
// ⚠️ 必须带 UTF-8 BOM：Windows PowerShell 5.1 读取**无 BOM** 的 .ps1 时按 ANSI(GBK) 解析，
//    脚本里的中文注释/提示会被解成乱码，某些字节被误当作字符串终止符 ⇒ 直接 ParserError
//    （真机验证实测：「字符串缺少终止符」）。加 BOM 后 5.1 与 7 都能正确按 UTF-8 解析。
const PS1_BOM = '\ufeff';

function renderUpdatePs1({ pkgId, platform, generatedAt, agentId }) {
  const binName = binaryNameOf(platform);
  const taskName = `HostMonitorAgent-${agentId || ''}`;
  const body = `# 由 diting 服务端生成的一次性受控端升级脚本（Windows，可人工审阅后再执行）。
# 包 id   : ${pkgId}
# 目标平台: ${platform}
# 生成时间: ${generatedAt}
#
# 本脚本只替换 %ProgramData%\\diting-agent\\${binName}，
# 不会改写 run_scheduled.bat ⇒ SERVER_URL / AGENT_ID / AGENT_TOKEN /
# INTERVAL / MONTH_ROTATE / PROBE_TARGETS 原样保留。
# 需要**管理员权限**运行（PowerShell）。
$ErrorActionPreference = 'Stop'
# 控制台按 UTF-8 输出（否则中文提示在 SSH/远程会话里是乱码，运维读不懂）
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

$InstallDir = Join-Path $env:ProgramData 'diting-agent'
$Exe = Join-Path $InstallDir '${binName}'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$NewExe = Join-Path $Here '${binName}'
$ShaFile = Join-Path $Here '${binName}.sha256'
$TaskName = '${taskName}'
# 备份名带时分秒：同一天多次升级时后一次不能覆盖前一次的备份（回滚链要完整）
$Stamp = (Get-Date -Format 'yyyyMMdd-HHmmss')
$Backup = Join-Path $InstallDir ('diting-agent.exe.bak-' + $Stamp)

function Say([string]$m) { Write-Host "[diting-update] $m" }
function Die([string]$m) { Write-Host "[diting-update][FATAL] $m" -ForegroundColor Red; exit 1 }

# 0. 前置检查
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Die '需要管理员权限运行（请用「以管理员身份运行」的 PowerShell）'
}
if (-not (Test-Path $Exe)) { Die "未找到现有二进制 $Exe（受控端未安装？）" }
if (-not (Test-Path $NewExe)) { Die "包内缺少新二进制 $NewExe" }
if (-not (Test-Path $ShaFile)) { Die "包内缺少校验文件 $ShaFile" }

# 1. sha256 校验（必须在替换之前）
$expected = ((Get-Content $ShaFile -Raw) -split '\\s+')[0].Trim().ToLower()
$actual = (Get-FileHash -Algorithm SHA256 -Path $NewExe).Hash.ToLower()
if ($expected -ne $actual) { Die "sha256 校验失败（期望 $expected 实得 $actual），已中止（未做任何替换）" }

# 2. 备份
Copy-Item -Path $Exe -Destination $Backup -Force
Say "已备份当前二进制到 $Backup"

# 3. 停任务 → 结束残留进程 → 替换 → 启任务
#    注意：Windows 不允许替换**运行中**的 exe（文件被锁定），
#    因此必须先停计划任务并结束残留进程，否则 Copy-Item 会失败。
if ($TaskName) {
  try { Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue } catch {}
  Start-Sleep -Seconds 2
}
Get-Process -Name 'diting-agent' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1

# 复制到临时文件再原子替换（避免半写坏的 exe）
try {
  Copy-Item -Path $NewExe -Destination "$Exe.new" -Force
  Move-Item -Path "$Exe.new" -Destination $Exe -Force
} catch {
  Copy-Item -Path $Backup -Destination $Exe -Force
  Die "替换失败并已回滚：$($_.Exception.Message)"
}

# 4. 启任务并检查状态
$ok = $false
if ($TaskName) {
  try {
    Start-ScheduledTask -TaskName $TaskName
    Start-Sleep -Seconds 3
    $state = (Get-ScheduledTask -TaskName $TaskName).State
    $ok = ($state -ne 'Disabled')
  } catch {
    $ok = $false
  }
}
if (-not $ok) {
  # 回滚同样要先结束进程（运行中的 exe 不可替换）
  Get-Process -Name 'diting-agent' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 1
  Copy-Item -Path $Backup -Destination $Exe -Force
  if ($TaskName) { try { Start-ScheduledTask -TaskName $TaskName } catch {} }
  Die "任务未正常启动，已回滚到 $Backup"
}

Say "升级完成：$Exe 已替换，计划任务 $TaskName 已启动"
Say "如需回滚：先 Stop-Process -Name diting-agent -Force，再 Copy-Item '$Backup' '$Exe' -Force，然后 Start-ScheduledTask -TaskName '$TaskName'"
`;
  return PS1_BOM + body;
}

function renderReadme(manifest, ttlMin) {
  return `diting 受控端分发包
===================

包 id   : ${manifest.pkg_id}
生成时间: ${manifest.generated_at}
有效期  : ${manifest.expires_at}（${ttlMin} 分钟；过期后下载链接失效）
目标平台: ${manifest.target.platform}
来源    : ${manifest.source.kind}${manifest.source.ref ? ' (' + manifest.source.ref + ')' : ''}
二进制  : ${manifest.binary.name}
sha256  : ${manifest.binary.sha256}

用法
----
Linux   : tar xzf <包名> && sudo sh ./update.sh
Windows : 解压后，在「管理员 PowerShell」中执行 .\\update.ps1

脚本会做四件事（可先阅读再执行）：
  1. 校验包内二进制的 sha256（不匹配立即退出，不动现有二进制）；
  2. 备份当前二进制为 diting-agent[.exe].bak-YYYYMMDD-HHMMSS；
  3. 原子替换二进制并重启受控端服务；
  4. 健康检查失败时自动回滚到备份。

注意
----
* 脚本**不会**写 /etc/diting/agent.env（Windows 侧不动 run_scheduled.bat）
  ⇒ 身份与自定义配置（AGENT_ID / AGENT_TOKEN / PROBE_TARGETS / MONTH_ROTATE）原样保留；
* 替换动作需要 root / 管理员权限——这是既有手动升级的权限面，不是新增提权面；
* 本包不含任何凭据；下发与执行都由管理员在本机完成，服务端不主动连接节点。
`;
}

module.exports = { renderUpdateSh, renderUpdatePs1, renderReadme, PS1_BOM };
