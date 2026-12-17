#Requires -Version 5.1
<#
.SYNOPSIS
    Diting Agent (Go) Windows installer: download exe + scheduled task.
.DESCRIPTION
    Scheduled task with -AtStartup (boots without login) running as LocalService
    (least-privilege; dir ACL granted via icacls at install time),
    auto-restart (10 x 1min), single-instance (IgnoreNew + in-bat guard).
    This fixes all three flaws of the Python installer (instance stacking,
    crash exhaustion, login-required startup).
.PARAMETER ServerUrl / AgentId / AgentToken  (required)
.PARAMETER Interval       Report interval seconds (default 20)
.PARAMETER ProbeTargets   label:host[:port] comma-separated (optional)
.PARAMETER MonthRotate    Traffic reset day (0=cumulative, 1-31; default 0)
.PARAMETER CaUrl          Server local CA download URL (auto-injected by server install command)
.PARAMETER CaSha256       Expected SHA-256 of the CA (required with -CaUrl)
.PARAMETER CaFile         Use a local CA file instead of downloading (optional)
.PARAMETER InstallDir     Default %ProgramData%\diting-agent (same as the Python agent,
                          so upgrades reuse the same directory)
.PARAMETER RepoBase       Release download base (default latest/download)
.NOTES
    Deliberately reuses the Python agent's task name (HostMonitorAgent-<id>) and
    run_scheduled.bat name/path so the server's Token-free 「修改探测目标」 command
    (buildModifyCommands, api.js) keeps working after a Python -> Go upgrade.
    This closes the "half-switch window" flagged in the consolidation roadmap §4.2.
#>
param(
    [string]$ServerUrl,
    [string]$AgentId,
    [string]$AgentToken,
    [int]$Interval = 20,
    [string]$ProbeTargets = '',
    [int]$MonthRotate = 0,
    [string]$CaUrl = '',
    [string]$CaSha256 = '',
    [string]$CaFile = '',
    [string]$InstallDir = (Join-Path $env:ProgramData 'diting-agent'),
    [string]$RepoBase = 'https://github.com/fengzone85/diting/releases/latest/download'
)
$ErrorActionPreference = 'Stop'

# L-13: scheme check before any credential is used
if ($ServerUrl -notmatch '^https://') {
    if ($ServerUrl -match '^http://(localhost|127\.0\.0\.1|\[::1\])') {
        Write-Warning 'localhost http: local test only; production must use https'
    } else {
        Write-Error 'SERVER_URL must use https (agent refuses plain http for non-localhost)'
        exit 1
    }
}

if ($MonthRotate -lt 0 -or $MonthRotate -gt 31) {
    Write-Warning "Invalid -MonthRotate $MonthRotate; falling back to 0 (cumulative)."
    $MonthRotate = 0
}

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

# M3 §4.6: explicitly grant the scheduled-task run account Modify on the install
# dir. The dir is created by this (elevated) installer, so by default only
# SYSTEM/Administrators can write it — a non-admin run account would hit the same
# silent state-write failure that broke the Python agent. Granting LocalService
# here closes that class of bug regardless of how the dir was created.
# S-1-5-19 = NT AUTHORITY\LocalService. (OI)(CI) = inherit to subfiles/subdirs.
icacls "$InstallDir" /grant "*S-1-5-19:(OI)(CI)(M)" /Q | Out-Null
Write-Host '[OK] ACL: LocalService granted Modify on install dir'

# 审查 B2：移除本地用户对安装目录的读取权。run_scheduled.bat 明文存放 AGENT_TOKEN
# （见下方写入），而 %ProgramData% 子目录默认继承的 ACL 允许任意本地交互用户
# （Users / Authenticated Users）读取——等同把令牌交给同机所有用户，可借此伪装
# agent 向服务端上报伪造指标。做法：禁用继承后显式只授予三个账号（均含 (OI)(CI)
# 继承到子文件，保证后续写入的 bat/exe 同样受保护），再移除 Users 与
# Authenticated Users。SID：S-1-5-18=SYSTEM，S-1-5-32-544=Administrators，
# S-1-5-19=LocalService，S-1-5-11=Authenticated Users，S-1-5-32-545=Users。
icacls "$InstallDir" /inheritance:r /Q | Out-Null
icacls "$InstallDir" /grant "*S-1-5-18:(OI)(CI)(F)" /Q | Out-Null
icacls "$InstallDir" /grant "*S-1-5-32-544:(OI)(CI)(F)" /Q | Out-Null
icacls "$InstallDir" /grant "*S-1-5-19:(OI)(CI)(M)" /Q | Out-Null
icacls "$InstallDir" /remove:g "*S-1-5-11" /Q | Out-Null
icacls "$InstallDir" /remove:g "*S-1-5-32-545" /Q | Out-Null
Write-Host '[OK] ACL: Users/Authenticated Users read removed (SYSTEM/Administrators/LocalService only)'

# Least-privilege parity with the Linux agent (which reads /proc as a normal user):
# the run account also needs read access to the PDH performance counters the agent
# uses (\PhysicalDisk, \System\Processes, \Thermal Zone Information). Standard users
# can read these, but LocalService is not a member of "Users", so grant the
# purpose-built "Performance Monitor Users" role (well-known SID S-1-5-32-558,
# locale-independent). Idempotent and non-fatal: any counter that still can't be
# read degrades gracefully to 0/nil rather than failing the install.
try {
    $perfGroup = Get-LocalGroup -SID 'S-1-5-32-558' -ErrorAction Stop
    $alreadyMember = Get-LocalGroupMember -Group $perfGroup.Name -ErrorAction Stop |
        Where-Object { $_.SID.Value -eq 'S-1-5-19' }
    if (-not $alreadyMember) {
        $lsName = (New-Object System.Security.Principal.SecurityIdentifier('S-1-5-19')).Translate([System.Security.Principal.NTAccount]).Value
        Add-LocalGroupMember -Group $perfGroup.Name -Member $lsName -ErrorAction Stop
        Write-Host '[OK] LocalService granted perf-counter read (Performance Monitor Users)'
    }
} catch {
    Write-Warning "Could not grant LocalService perf-counter read: $($_.Exception.Message)"
}

# 0.5 Trust the server's local CA when provided by the install command.
# Cross-machine agents must trust the private CA before any HTTPS report can succeed.
# The CA download is bootstrapped without certificate validation (the cert is self-signed),
# but its SHA-256 must match the fingerprint carried in the authenticated install command.
if ($CaUrl -or $CaFile) {
    if ($CaUrl -and -not $CaSha256) {
        Write-Error '-CaUrl requires -CaSha256'
        exit 1
    }
    if ($CaSha256 -and $CaSha256 -notmatch '^[0-9a-fA-F]{64}$') {
        Write-Error 'Invalid -CaSha256 (expect 64 hex chars)'
        exit 1
    }
    $caPath = Join-Path $InstallDir 'diting-ca.crt'
    if ($CaFile) {
        if (-not (Test-Path $CaFile)) { Write-Error "CA file missing: $CaFile"; exit 1 }
        Copy-Item -Path $CaFile -Destination $caPath -Force
    } else {
        $oldCallback = [Net.ServicePointManager]::ServerCertificateValidationCallback
        try {
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
            [Net.ServicePointManager]::ServerCertificateValidationCallback = { $true }
            Invoke-WebRequest $CaUrl -OutFile $caPath -UseBasicParsing -TimeoutSec 60
        } finally {
            [Net.ServicePointManager]::ServerCertificateValidationCallback = $oldCallback
        }
    }
    if ($CaSha256) {
        $caGot = (Get-FileHash $caPath -Algorithm SHA256).Hash.ToLower()
        if ($caGot -ne $CaSha256.ToLower()) {
            Remove-Item $caPath -Force -ErrorAction SilentlyContinue
            Write-Error "CA SHA256 mismatch: want $($CaSha256.ToLower()) got $caGot"
            exit 1
        }
        Write-Host '[OK] CA SHA256 verified'
    }
    try {
        Import-Certificate -FilePath $caPath -CertStoreLocation Cert:\LocalMachine\Root -ErrorAction Stop | Out-Null
    } catch {
        certutil.exe -addstore -f Root $caPath | Out-Null
    }
    Write-Host '[OK] CA trusted (LocalMachine\Root)'
}

# 1. Download exe + SHA256 verify
# S5：优先走服务端签名中继（连不上 GitHub 的节点，如电信出口），失败回落 GitHub Release。
# 中继只对「验签通过 + 架构匹配」的产物放行，方向仍是本机出站，零入站不破。
$exe = Join-Path $InstallDir 'diting-agent.exe'
# REL-01：先下载到临时文件并验 SHA256，通过后才替换正式 exe。
# 旧实现直写 $exe 再校验，哈希不符时好的旧二进制已被毁掉。
$tmp = "$exe.download"
$relayUrl = "$($ServerUrl.TrimEnd('/'))/api/releases/agent/windows/amd64"
$fromRelay = $false
if ($ServerUrl) {
    try {
        Write-Host "Downloading $relayUrl ..."
        Invoke-WebRequest $relayUrl -OutFile $tmp -UseBasicParsing -TimeoutSec 180
        $fromRelay = $true
        Write-Host '[OK] downloaded via server relay'
    } catch {
        Write-Warning "relay download failed ($($_.Exception.Message)); falling back to GitHub"
    }
}
if (-not $fromRelay) {
    Write-Host "Downloading $RepoBase/diting-agent-windows-amd64.exe ..."
    # B-15：GitHub 回落补超时（与中继路径口径一致），避免无响应时永久挂起
    Invoke-WebRequest "$RepoBase/diting-agent-windows-amd64.exe" -OutFile $tmp -UseBasicParsing -TimeoutSec 180
}
# PS 5.1 在部分响应下 Content 为 Byte[]，无 .Trim()；统一按 ASCII 解码后去空白
$sumResp = $null
if ($fromRelay) {
    try {
        $sumResp = (Invoke-WebRequest "$relayUrl?format=sha256" -UseBasicParsing -TimeoutSec 60).Content
    } catch {
        Write-Warning "relay sha256 fetch failed; falling back to GitHub"
        $sumResp = $null
    }
}
if ($null -eq $sumResp) {
    # B-15：GitHub sha256 抓取同样补超时
    $sumResp = (Invoke-WebRequest "$RepoBase/diting-agent-windows-amd64.exe.sha256" -UseBasicParsing -TimeoutSec 60).Content
}
if ($sumResp -is [byte[]]) { $sumResp = [System.Text.Encoding]::ASCII.GetString($sumResp) }
$expected = ($sumResp -split '\s+')[0].Trim().ToLower()
$actual = (Get-FileHash $tmp -Algorithm SHA256).Hash.ToLower()
if ($actual -ne $expected) {
    Remove-Item $tmp -Force -ErrorAction SilentlyContinue
    Write-Error "SHA256 mismatch: want $expected got $actual (existing agent left untouched)"
    exit 1
}
Write-Host '[OK] SHA256 verified'

# REL-01/REL-02：校验通过才替换正式 exe。Windows 会锁定运行中的 exe：
# 先停所有 HostMonitorAgent-* 任务（换 AgentId 重装时旧任务仍会锁文件），
# 有界等待进程退出；仍存活则强停，再替换。失败则清理临时文件并恢复旧任务。
$taskName = "HostMonitorAgent-$AgentId"
$agentTasks = @(Get-ScheduledTask -ErrorAction SilentlyContinue |
    Where-Object { $_.TaskName -like 'HostMonitorAgent-*' })
foreach ($t in $agentTasks) {
    Stop-ScheduledTask -TaskName $t.TaskName -TaskPath $t.TaskPath -ErrorAction SilentlyContinue
}
$deadline = (Get-Date).AddSeconds(15)
while ((Get-Process -Name 'diting-agent' -ErrorAction SilentlyContinue) -and ((Get-Date) -lt $deadline)) {
    Start-Sleep -Milliseconds 500
}
$remaining = @(Get-Process -Name 'diting-agent' -ErrorAction SilentlyContinue)
if ($remaining.Count -gt 0) {
    Write-Warning 'agent still running after task stop; forcing process stop'
    $remaining | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 1
}
try {
    # 先把旧 exe 改名，避免 Move-Item -Force 在已存在目标上触发 Win32 183
    $old = "$exe.old"
    Remove-Item $old -Force -ErrorAction SilentlyContinue
    if (Test-Path $exe) { Move-Item -Force $exe $old }
    try {
        Move-Item -Force $tmp $exe
        Remove-Item $old -Force -ErrorAction SilentlyContinue
    } catch {
        if (Test-Path $old) {
            Remove-Item $exe -Force -ErrorAction SilentlyContinue
            Move-Item -Force $old $exe -ErrorAction SilentlyContinue
        }
        throw
    }
} catch {
    Remove-Item $tmp -Force -ErrorAction SilentlyContinue
    foreach ($t in $agentTasks) {
        Start-ScheduledTask -TaskName $t.TaskName -TaskPath $t.TaskPath -ErrorAction SilentlyContinue
    }
    Write-Error "failed to replace exe: $($_.Exception.Message)"
    exit 1
}
Write-Host '[OK] agent binary updated'

# 2. run.bat with single-instance guard (belt and braces alongside IgnoreNew)
# Keep the Python agent's file name run_scheduled.bat: the server's modify-probe
# command rewrites the "set PROBE_TARGETS=" line in this exact file.
# When --ProbeTargets is omitted, write the server-side default target list so
# the line ALWAYS exists (otherwise the modify command would append it after
# the exe launch line, where it would never take effect).
# 归一化：多行视作逗号分隔（一行一个目标是常见写法）。
# 关键：值里**绝不能**留换行 —— run_scheduled.bat 的换行是 CRLF，
# 若某行内部混入孤立 LF，cmd 不会把它当行分隔，该行会与上一行合并，
# 于是 `set PROBE_TARGETS=…` 永远不生效（2026-10-26 真机定位到的真实故障）。
$ptValue = if ($ProbeTargets) { $ProbeTargets } else { 'CM:www.10086.cn:443,CT:101.226.4.6,CU:202.106.0.20,GG:8.8.8.8' }
$ptValue = ($ptValue -replace "[`r`n]+", ',' -replace ',{2,}', ',').Trim([char[]]" ,")
# P2-6：写 .bat 前对值转义——去引号/CR/LF/%（可注入 .bat 语法或断行），赋值整体加引号
function Esc-Bat([string]$s) { if ($null -eq $s) { return '' } return ($s -replace '[\r\n"%]', '') }
$ptLine = "set `"PROBE_TARGETS=$(Esc-Bat $ptValue)`""
$bat = Join-Path $InstallDir 'run_scheduled.bat'
$cont = @"
@echo off
chcp 65001 >nul
rem single-instance guard: skip launch if already running
tasklist /FI "IMAGENAME eq diting-agent.exe" 2>nul | find /I "diting-agent.exe" >nul && exit /b 0
set "SERVER_URL=$(Esc-Bat $ServerUrl)"
set "AGENT_ID=$(Esc-Bat $AgentId)"
set "AGENT_TOKEN=$(Esc-Bat $AgentToken)"
set "INTERVAL=$(Esc-Bat $Interval)"
set "MONTH_ROTATE=$(Esc-Bat $MonthRotate)"
$ptLine
"$(Esc-Bat $exe)"
"@
# UTF-8 no BOM + chcp 65001 first line: cmd reads ascii fine here (no CJK by default)
[IO.File]::WriteAllText($bat, $cont, (New-Object Text.UTF8Encoding($false)))
Write-Host "[OK] run.bat written"

# Convenience hidden launcher for MANUAL starts. The scheduled task already runs in
# session 0 (no console window); this is only for the "double-click to start" case.
# Running run_scheduled.bat directly opens a cmd window, and closing it kills the
# agent (console close = CTRL_CLOSE to the whole process tree). run_hidden.vbs
# launches it with window style 0 (hidden).
$vbs = Join-Path $InstallDir 'run_hidden.vbs'
$vbsCont = 'CreateObject("WScript.Shell").Run "cmd /c ""{0}""", 0, False' -f $bat
[IO.File]::WriteAllText($vbs, $vbsCont, (New-Object Text.UTF8Encoding($false)))
Write-Host "[OK] hidden launcher written: $vbs"

# 3. Scheduled task: AtStartup + LocalService + auto-restart + single instance.
# Task name stays HostMonitorAgent-<id> (same as the Python installer) so the
# server-side modify command's Stop/Start-ScheduledTask keeps targeting it.
# ($taskName already defined above before the binary swap.)
$action   = New-ScheduledTaskAction -Execute $bat -WorkingDirectory $InstallDir
$trigger  = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet `
    -RestartCount 10 -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit (New-TimeSpan -Hours 0) `
    -MultipleInstances IgnoreNew -Hidden
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger `
    -User 'LocalService' -RunLevel Limited -Settings $settings -Force | Out-Null
Write-Host "[OK] scheduled task '$taskName' registered (AtStartup/LocalService, restart 10x1min, single-instance)"

# 4. Start now
Start-ScheduledTask -TaskName $taskName
Start-Sleep -Seconds 3
$info = Get-ScheduledTaskInfo -TaskName $taskName
Write-Host ("task state: {0}  lastRun: {1}" -f (Get-ScheduledTask -TaskName $taskName).State, $info.LastRunTime)
# 安装成功后再清理旧 ID 任务，避免中途失败导致无任务可用
foreach ($t in $agentTasks) {
    if ($t.TaskName -ne $taskName) {
        try {
            Unregister-ScheduledTask -TaskName $t.TaskName -TaskPath $t.TaskPath -Confirm:$false -ErrorAction Stop
        } catch {
            Write-Warning "failed to remove stale task '$($t.TaskName)': $($_.Exception.Message)"
        }
    }
}
Write-Host ''
Write-Host '=== install done (Go) ==='
Write-Host "  config: $bat   exe: $exe"
Write-Host "  uninstall: Unregister-ScheduledTask -TaskName $taskName; Remove-Item -Recurse '$InstallDir'"
Write-Host "  manual start: wscript '$vbs'   (do NOT double-click run_scheduled.bat)"
