<h1 align="center">
  <img src="server/public/logo.png" width="120" alt="谛听 Diting">
  <br>谛听 · Diting
</h1>

<p align="center">
  <strong>自托管 VPS 监控 · 受控端零入站 · 无指令通道</strong><br>
  <sub>Vue3 SPA 管理端 · 审计日志 · AI 日报 · 主题市场 · 社区主题兼容 · 百台级规模设计</sub><br>
  <a href="README_EN.md">English</a> · <a href="https://fengzone85.github.io/diting/">文档</a> · <a href="https://github.com/fengzone85/diting/issues">反馈</a>
</p>

<p align="center">
  <img src="https://img.shields.io/github/v/release/fengzone85/diting?style=flat-square&color=4ea5d9" alt="version">
  <img src="https://img.shields.io/badge/license-MIT-green?style=flat-square" alt="license">
  <img src="https://img.shields.io/github/actions/workflow/status/fengzone85/diting/test.yml?branch=master&label=tests&style=flat-square" alt="tests">
  <img src="https://img.shields.io/badge/Node.js-26-339933?style=flat-square&logo=node.js" alt="node">
  <img src="https://img.shields.io/badge/SQLite-3-003b57?style=flat-square&logo=sqlite" alt="sqlite">
  <img src="https://img.shields.io/badge/Go-1.24-00ADD8?style=flat-square&logo=go" alt="go">
  <img src="https://img.shields.io/badge/Linux-Docker-2496ED?style=flat-square&logo=docker" alt="linux">
  <img src="https://img.shields.io/badge/Windows-原生-0078D4?style=flat-square&logo=windows" alt="windows">
</p>

---

**谛听（Diting）** 是一个自托管的 VPS 监控面板：每台受控机跑一个单文件 Go agent，只做出站 HTTPS 上报——
**不开任何入站端口、不接受任何服务端指令**；服务端用 Node.js 26 + Express 5 + SQLite 渲染 Vue3 管理端，配套告警、审计、
AI 日报、计费到期、备份恢复与 komari 社区皮肤兼容层。

## ✨ 核心特性

<table>
<tr>
<td width="50%">

### 🔒 安全优先
- **受控端零入站** — 不监听任何端口，NAT/内网无影响
- **无指令通道** — Agent → Server 单向数据流，服务端无法控制 Agent
- **审计日志** — 管理端所有写操作全量留痕，可回溯
- **签名 Session Cookie** — 替代前端裸存 Token，防 XSS 窃取
- **TOTP 两步验证** — 危险操作需动态码
- **严格 CSP** — 无 `unsafe-inline`、无外链脚本（第三方主题走一次性 nonce 白名单）
- **恒定时间 Token 比较** — 防时序侧信道
- **IP 白名单** — 支持 IPv4/IPv6/CIDR
- **发布链签名** — 受控端产物 `sha256` + ed25519 `.sig`，中继验签通过才转发</td>

<td width="50%">

### 📊 监控与告警
- **实时指标** — CPU/内存/硬盘/负载/流量/温度/Swap，多盘聚合
- **网络质量探测** — 延迟 + 丢包率 + HTTP/TLS 证书到期，到固定公共目标
- **两级历史** — 小时行折叠 + 明细加权合并读，30 天窗口不爆库
- **容量保险丝** — 行数/库大小双水位，超限只停明细、告警与实时数据照常
- **AI 日报** — 服务端定时汇总昨日异常，自动投递日报
- **月流量累计** — 持久化，跨重启、跨月不丢
- **计费与到期** — 月/季/年费、自动续期、批量续期
- **告警通知** — 邮件 + Telegram + Webhook + 飞书/钉钉/企业微信/Slack/Discord 预设（含签名），采样窗口判定 + 冷却去重
- **Prometheus `/metrics`** — Grafana 友好（强制 HTTPS）
- **公开状态页** — 游客脱敏视图，无需 Token</td>
</tr>
<tr>
<td width="50%">

### 🌐 轻量跨平台
- **Go Agent（Linux 原生）** — 单文件二进制 + systemd，零外部依赖，<10MB
- **Windows Agent（原生）** — 同一份 Go 代码编译的 exe，登录自启计划任务
- **Docker Agent** — Go 多阶段构建的 scratch 镜像，65–150MB（含守护进程）
- **Agent 零耦合** — 彼此不知互存在
- **数据最小化** — 受控端不采内核/GPU/公网IP/连接数；CPU/架构/虚拟化/GPU/内核版本仅管理员手工录入（可隐藏）
- **多盘支持** — 自动识别物理磁盘（过滤 tmpfs/proc/伪盘）
- **批量分发** — 服务端生成分发包，管理员在节点本地执行、只换二进制保身份
- **版本可判定** — 期望版本/期望 sha 对照，`outdated` / `unknown` 一目了然
- **签名中继** — 拉不到 GitHub 的节点从自有服务端取二进制</td>

<td width="50%">

### ⚡ 管理端与生态
- **Vue3 SPA** — Vite + Tailwind v4 + TS，玻璃拟态/明亮双主题
- **主题市场** — ZIP 安装 / URL 导入 / 更新 / 回滚，安全解压 + SSRF 防护
- **社区主题兼容** — komari 社区皮肤免改即用（`/?theme=<id>`），运行时重写 HTML，不改模板产物
- **WebSocket 实时推送** — 离线/恢复/告警实时下发
- **仪表盘自定义** — 拖拽排序、分组、卡片/列表两种模式
- **备份管理** — 在线快照、上传/下载/恢复、完整性抽查
- **统一 diting.sh** — 部署+更新+卸载+数据库管理+救援（重置 Token / 清除 IP 白名单），纯文本交互菜单
- **自助注册** — `SETUP_TOKEN` 一键建客户端，可要求管理员确认并限制数量
- **百台级规模设计** — 后端降采样 + SQL 聚合（`perAgentPoints`/`clusterAvg`/`PROBES_MAX_POINTS`），非事后调优</td>
</tr>
</table>

---

## 🚀 快速开始

```bash
# 一条命令完成部署
curl -fsSL https://raw.githubusercontent.com/fengzone85/diting/master/diting.sh -o diting.sh
chmod +x diting.sh
sudo ./diting.sh
```

> 脚本会自动安装 Docker、git 等依赖，引导你完成服务端和受控端的配置。

**非交互模式（CI / 批量）：**
```bash
# 安装服务端
sudo bash diting.sh --install-server

# 安装受控端（手动模式）
sudo bash diting.sh --install-agent --server https://your-server:8008 --id NODE1 --token SECRET

# 安装受控端（自助注册）
sudo bash diting.sh --install-agent --server https://your-server:8008 --setup-token <SETUP_TOKEN>
```

**版本锁定与完整性校验（可选，建议生产使用）：**

每个 Release 的 notes 会列出各文件的 SHA256。钉版本 + 校验可防 CDN/中间人投毒：

```bash
# 1) 钉住发布 tag（默认 master，跟随最新）
sudo REPO_BRANCH=v1.0.2 bash diting.sh --install-server

# 2) 校验脚本自身（可在 Release notes 里核对）
sudo SP_INSTALL_SHA256=<release-notes 里的 sha256> bash diting.sh --update-script

# 3) 受控端载荷校验：diting.sh --install-agent 只走 Go 版，二进制由 install.sh
#    强制比对 Release 随附的 .sha256（不提供即失败），无需再传哈希。
```

> 两种校验口径：`SP_INSTALL_SHA256`（脚本自身）未提供时 `--update-script` 不校验，
> 但会把本次下载文件的 SHA256 打印到终端，便于留档与下次强校验；受控端安装器
> （Go 的 `.sha256`）则是**未提供即拒绝安装**。
> 发布流程：打 tag → CI 跑测试 → 编译三平台产物 → 生成 `.sha256` 与 ed25519 `.sig` → 写入 Release notes。

**拉不到 GitHub 的节点（如电信出口）：** 服务端设 `RELAY_ENABLED=1` 后，`--install-agent`
会**优先**从 `<SERVER_URL>/api/releases/agent/linux/<arch>` 取二进制（服务端先整包验签再转发，
未通过绝不外流），失败自动回落 GitHub Release；两条路径都照样强制 SHA256 校验。

---

## 🏗️ 架构

> 模块依赖方向、稳定门面与禁止依赖规则见 [架构依赖图](docs/src/content/docs/architecture.md)；测试覆盖见 [测试报告](docs/src/content/docs/test-report.md)。

```
   受控端（零入站、仅出站 HTTPS + Token）
   ├─ Go agent       (Linux: 单文件二进制 + systemd)
   └─ Windows agent  (同一份 Go 代码, 计划任务)
             │
             │  POST /api/report（单向；响应仅用于错误日志，从不执行）
             ▼
┌────────────────────────────────────────────────────────────┐
│  谛听 Server（Node.js 26，监听 :8081，建议由反代暴露）       │
│  ├─ REST API        /api/report · /api/agents · /api/admin  │
│  ├─ SPA             / · /login · /admin · /node/:id         │
│  ├─ 主题兼容层    /api/v1/* · /api/clients(WS) · /api/rpc2│
│  ├─ 公开脱敏视图     /api/public/*（游客可见，字段脱敏）      │
│  ├─ 受控端中继       /api/releases/agent/:os/:arch（验签）   │
│  ├─ 主题挂载/市场     THEMES_DIR（DB 同级，随数据卷持久）     │
│  ├─ Prometheus      /metrics（强制 HTTPS）                  │
│  └─ 能力模块         AI 日报 · 审计 · 计费/到期 · 告警/通知组 │
│        SQLite（Token 存 SHA-256 哈希，非明文）               │
└────────────────────────────────────────────────────────────┘
             │
             ▼  Nginx + TLS 反代（对外 443，limit_req 限流）
   浏览器面板 / Grafana / komari 社区主题
```

**关键设计：**
- Agent 仅出站 POST 到 `/api/report`，仅检查 HTTP 状态码（不读取响应体），**从不解析、从不执行**
- 服务端监听 `:8081`（默认绑 `0.0.0.0`，LAN agent 可直连；设 `HOST=127.0.0.1` 则仅绑回环），生产环境由 Nginx + TLS 反代对外暴露 443，防火墙应限制 8081 仅内网可达
- 数据库存储 Token 哈希（SHA-256），非明文
- 登录态用签名 `HttpOnly + Secure + SameSite=Strict` Cookie
- komari 社区主题通过兼容层接入，**运行时重写 HTML 引用**，磁盘上的主题文件不做任何修改
- 签名中继只转发「ed25519 验签通过 + 架构匹配」的产物，按具体 tag 缓存，`:os/:arch` 走白名单查表

> **默认部署路径（A）**：服务端监听 `:8081`，不占用 443；HTTPS 由宝塔 / 1Panel / 已有 Nginx 绑定域名反代提供，证书由面板管理。⚠️ 反代必须透传 WebSocket 升级头：`/api/clients`、`/api/rpc2` 是实时通道，漏了 `proxy_set_header Upgrade $http_upgrade` / `Connection $connection_upgrade` 会让主题页显示「离线」、实时数值变 `N/A`，而直连 8081 完全正常。完整可粘贴配置与面板步骤见 [反向代理与 HTTPS](docs/src/content/docs/reverse-proxy.md)，通用模板见 `nginx/monitor.conf.example`。套 Cloudflare 橙云代理（CF 盾）的完整步骤见 [Cloudflare CDN 与 WAF](docs/src/content/docs/cloudflare.md)。
>
> **可选路径（B）**：无面板、无域名的局域网机器可执行 `sudo bash diting.sh --bundled-proxy`，一键起自签 HTTPS（占用 443）。A 路径用户不要执行。

---

## 📁 项目结构

```
diting/
├── diting.sh                # 一键部署/更新/卸载/数据库管理/备份/救援（文本交互菜单）
├── docker-compose.yml       # 快速启动（测试用）
├── server/                  # 服务端（Node.js 26 + Express 5 + SQLite）
│   ├── server.js            # 入口 + 组装根（中间件/路由挂载/prune 调度）
│   ├── src/
│   │   ├── api.js           # REST API 装配根（路由拆至 routes/）
│   │   ├── routes/          # 路由域：public / auth / nodes / admin-* 8 个模块
│   │   ├── auth.js          # 鉴权 + Session + IP 白名单
│   │   ├── db.js            # 存储门面（160 行，装配 12 个领域工厂）
│   │   ├── db/              # 领域存储：config / identity / metrics / agents / traffic-state…
│   │   ├── migrations/      # 版本化迁移（001-baseline ~ 006-ai-reports-usage）
│   │   ├── online.js        # 在线判定唯一口径（复用告警阈值解析）
│   │   ├── alerts.js        # 阈值/证书检查 + 采样窗口判定
│   │   ├── notify.js        # 通知投递（邮件/TG/Webhook + 5 种预设/签名 + SSRF 防护）
│   │   ├── traffic.js       # 月流量累计与月重置口径
│   │   ├── rollup.js        # 明细 → 小时行折叠（水位线 metrics_rolled）
│   │   ├── metrics-query.js # 应用层指标查询门面（load/probes/sparklines）
│   │   ├── metrics-policy.js# 保留策略单源（detailDays）
│   │   ├── metrics-merge.js # 小时行 + 明细行加权合并读
│   │   ├── capacity.js      # 容量保险丝（行数/库字节双水位）
│   │   ├── backups.js       # 备份列表 / 下载 / 恢复触发
│   │   ├── theme.js         # 主题目录解析（安装目录 → 内置目录）
│   │   ├── theme-runtime.js # 主题 HTML/CSP 渲染（nonce/路径重写/字面量替换）
│   │   ├── theme-market.js  # 主题市场：catalog / ZIP 安全解压 / 安装 / 回滚
│   │   ├── agent-relay.js   # 受控端签名中继（ed25519 验签后转发）
│   │   ├── distribution.js  # 批量分发：生成分发包与只换二进制的脚本
│   │   ├── agent-versions.js# 期望版本/sha 对照与状态判定
│   │   ├── realtime.js      # WS/SSE 传输（限流/广播/JSON-RPC dispatcher）
│   │   ├── compat.js        # 社区主题 REST 兼容层
│   │   ├── compat-metrics.js# 社区主题 /api/records 适配
│   │   ├── compat-rpc.js    # 社区主题 /api/rpc2 适配
│   │   ├── v1.js            # 标准 /api/v1/* 端点（与社区主题同形）
│   │   ├── totp.js          # RFC 6238 TOTP（零依赖）
│   │   ├── validate.js      # 输入校验 + CSS 清洗
│   │   └── ai/              # AI 日报（provider/prompt/report/schedule/summarizer）
│   ├── web/                 # Vue3 + Vite + Tailwind v4 + TypeScript SPA
│   │   └── src/             # 公开页 / 管理页 / 组件 / composables / services
│   ├── public/              # SPA 构建产物 + setup 向导 + 内置主题（只读）
│   │   └── themes/          # 随发行版分发的皮肤；运行时安装的皮肤在 THEMES_DIR
│   └── test/                # node:test 单测与集成用例（921 用例：安全/兼容/告警/中继/分发/架构守卫…）
├── agent-go/                # Go 受控端（Linux / Windows / Docker 共用一套代码）
│   ├── main.go              # 主循环（自适应档位在 adaptive.go）
│   ├── install.sh           # Linux 一键安装（优先服务端中继，失败回落 GitHub）
│   ├── install-go.ps1       # Windows 一键安装（计划任务）
│   ├── collector/           # 采集子模块（cpu/mem/disk/diskio/network/probe/…）
│   ├── reporter/            # 上报 + 重试（不带压缩死选项）
│   └── config/              # 环境变量解析
├── scripts/sign-agent-release.sh   # 发布产物 ed25519 签名
├── docs/                    # 文档站（Astro，18 篇）
└── nginx/monitor.conf.example   # TLS 反代 + 限流示例
```

---

## ⚙️ 环境变量

> **⚠️ 升级注意（2026-09-07 起 Breaking）**：一键安装命令类接口（创建受控端 / 重置 Token / 生成安装命令）**不再从 `Host` / `X-Forwarded-Host` 请求头推导服务器地址**。必须显式配置以下任一项，否则返回 `400 server_url_not_configured`：① 后台「设置 → Agent 连接地址」（推荐）；② 后台「项目网址」；③ 环境变量 `PUBLIC_URL`。升级后若后台出现该错误，到「设置」填写即可恢复；受控端上报不受影响。

### 服务端（`.env`）

| 变量 | 必填 | 默认值 | 说明 |
|---|---|---|---|
| `PORT` | 否 | `8081` | HTTP 监听端口 |
| `HOST` | 否 | `0.0.0.0` | 监听地址。默认所有网卡（LAN agent 可直连）；设 `127.0.0.1` 则仅绑回环（需由反代暴露） |
| `DB_PATH` | 否 | `/data/monitor.db` | SQLite 路径 |
| `ADMIN_TOKEN` | 否 | — | **已废弃，仅存量迁移用**：新装由浏览器 `/install` 安装向导创建管理员 Token，**库中只存 sha256 哈希**，明文只在完成页显示一次。存量部署保留此变量，启动时会把旧明文迁进库并打印「已废弃」告警；迁移后可删。重置用 `sudo bash diting.sh --reset-admin-token`（写库即时生效，无需重启） |
| `SESSION_SECRET` | 推荐 | 随机 | Session Cookie 签名密钥（固定则重启不失效） |
| `SESSION_TTL_MS` | 否 | `43200000` | 登录态有效期（毫秒，默认 12 小时） |
| `READONLY_TOKEN` | 否 | — | 只读 Token（仅查看，不可写；建议 ≥16 位，占位符 / 过短会启动告警）。全局静态凭证，不可吊销 / 无审计 / 不能限节点；需要这些能力请用 API Token（见下「只读账号与 API Token」） |
| `SETUP_TOKEN` | 否 | — | 受控端自助注册令牌（首次使用即入库，此后以库为准） |
| `SETUP_REQUIRE_APPROVAL` | 否 | `1` | 自助注册的节点默认「待管理员确认」；设 `0` 退回自动通过 |
| `SETUP_MAX_AGENTS` | 否 | `50` | 自助注册可创建的节点数上限 |
| `AGENT_INTERVAL` | 否 | `20` | 期望上报间隔（用于离线判定与超阈值分钟数换算） |
| `OFFLINE_THRESHOLD_SEC` | 否 | `60` | 离线判定阈值（秒）；节点/分组级可在后台覆盖，全部判定共用 `online.js` 一个口径 |
| `RETENTION_DAYS` | 否 | `30` | 指标保留天数（7-3650） |
| `METRICS_DETAIL_DAYS` | 否 | `7` | 分钟级明细保留天数（3-30）；更早的数据由小时行承载 |
| `PROBES_DOWNSAMPLE` | 否 | `1` | 延迟波形后端时间桶聚合（`0` 关闭，交前端处理） |
| `PROBES_MAX_POINTS` | 否 | `5000` | 每标签点数上限（硬上限 50000） |
| `CERT_WARN_DAYS` | 否 | `14` | HTTPS 探测目标证书剩余天数告警阈值（24h 冷却） |
| `ALERT_CPU_PCT` | 否 | `90` | CPU 告警阈值（%） |
| `ALERT_MEM_PCT` | 否 | `90` | 内存告警阈值（%） |
| `ALERT_COOLDOWN_SEC` | 否 | `1800` | 告警冷却时间（秒） |
| `ALERT_WINDOW_SAMPLES` / `ALERT_TRIGGER_RATIO` | 否 | `5` / `0.7` | 阈值告警按采样窗口判定：窗口内 ≥70% 样本越界才触发/恢复（替代旧的连续 N 次） |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` | 否 | `smtp.qq.com` / `465` / `true` | SMTP 服务器与加密 |
| `SMTP_USER` / `SMTP_PASS` | 否 | — | SMTP 用户名 / 密码（QQ 邮箱用授权码） |
| `ALERT_FROM` / `ALERT_TO` | 否 | — | 告警发件人 / 收件人 |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` | 否 | — | Telegram Bot 告警（与邮件并行） |
| `PUBLIC_URL` | 推荐 | — | 服务器公网地址（生成受控端一键安装命令用；也可在后台「设置 → Agent 连接地址」配置，见上方升级注意） |
| `TRUST_PROXY` | 否 | `loopback` | 可信反向代理地址（见下「反向代理与 `TRUST_PROXY`」） |
| `ADMIN_ALLOW_HTTP` | 否 | — | 设为 `1` 允许 HTTP（仅内网测试） |
| `THEMES_DIR` | 否 | DB 同级 `themes/` | 运行时安装主题目录（随数据卷持久）；`public/themes` 仍只读 |
| `BACKUP_DIR` / `RESTORE_TRIGGER` | 否 | `/data/backups` / `<BACKUP_DIR>/restore.request` | 后台「备份」页读写的宿主目录；原生部署要改成宿主路径 |
| `RELAY_ENABLED` / `RELAY_CACHE_DIR` | 否 | `0` / 系统临时目录 | 受控端签名中继开关与产物缓存目录 |
| `AI_KEY_FROM_ENV` / `AI_API_KEY` | 否 | `0` / — | 设 `1` 时 AI Key 只从环境变量读、不落库（后台表单 Key 字段变只读，启动时自动清除库中旧明文）。⚠️ 未启用时 AI Key 与 SMTP 密码、Telegram Bot Token 一样以明文存于 SQLite |
| `AI_TREND_DAYS` | 否 | `7` | 磁盘「多久写满」趋势窗口（2-14，`0` 回退旧算法） |

**高级 / 回退开关**（默认值即可，排障时才动）：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `ALERT_SUSTAIN_SAMPLES` | — | 设 `N` 回退旧的「连续 N 次越界」判定 |
| `ONLINE_NOTIFY_GRACE_SEC` | `180` | 离线超过该秒数才发「恢复」通知（`0` 关闭） |
| `ALERT_CONCURRENCY` / `NOTIFY_CONCURRENCY` | `8` / `8` | 告警判定与通知投递并发（上限 32） |
| `NOTIFY_GROUPS` | `1` | `0` 退回通知组之前的「邮件 + Telegram 直发」路径 |
| `ALLOW_PRIVATE_WEBHOOK` / `ALLOW_INSECURE_WEBHOOK` | — | 放行私网 / `http` Webhook（默认只允许 https + 公网地址） |
| `AUDIT_RETENTION_DAYS` | `90` | 审计日志保留天数（下限 7） |
| `BACKUP_UPLOAD_MAX_MB` | `1024` | 后台上传备份文件大小上限 |
| `METRICS_ROLLUP_ENABLED` | `1` | `0` 关闭小时折叠（回退单表，老库才需要） |
| `STRICT_SESSION_DB` | — | `1` 时会话库异常即拒绝登录（默认 fail-open，避免锁死管理员） |
| `AI_COMPARE` | `1` | `0` 关闭日报的周期对比采样（省一次查询） |
| `HEAVY_QUERY_TIMEOUT_MS` / `HEAVY_WORKER_IDLE_MS` / `HEAVY_QUERY_BUDGET_MS` | `60000` / `5000` / `10000` | 重聚合查询的 worker 超时、空闲回收与慢查询告警预算 |
| `AGENT_ARTIFACT_DIR` / `AGENT_DISTRIBUTION_DIR` / `AGENT_ARTIFACT_MAX_MB` | DB 同级 `agent-artifacts` / `agent-distributions` / `100` | 批量分发的二进制与分发包存放目录、单文件上限 |
| `AGENT_RAW_REPO` / `AGENT_GIT_REPO` | 本项目 master | 安装命令里引用的脚本/镜像来源（自建镜像或 fork 时改） |

> AI 日报、计费、审计、通知组、主题市场均由后台「设置」页管理，无需环境变量。完整清单见 `server/.env.example`。

### 反向代理与 `TRUST_PROXY`

服务端用 `req.ip` 做「管理端 IP 白名单、按 IP 限流、审计记录」，而 `req.ip` 取自 `X-Forwarded-For` 还是 TCP 源地址，由 `trust proxy` 决定：

| 部署形态 | 需要设置 |
|---|---|
| Nginx 与服务端同机，8081 只绑 `127.0.0.1`（推荐） | 无需设置，默认 `loopback` 即可 |
| Nginx 在另一台主机 / 另一个容器（docker 网络） | `TRUST_PROXY=172.16.0.0/12,10.0.0.8`（逗号分隔的 IP 或 CIDR） |
| 固定一跳反代，不想列地址 | `TRUST_PROXY=1`（信任 1 跳） |

⚠️ **升级注意**：此前为 `trust proxy = true`（信任任意来源的转发头）。只要 `8081` 能被直连，客户端就能自造 `X-Forwarded-For: <白名单内 IP>` 绕过 IP 白名单与限流，或自造 `X-Forwarded-Proto: https` 让管理接口在明文 HTTP 上放行。现默认收紧为 `loopback`，因此**反代与服务端不同机的部署必须显式设置 `TRUST_PROXY`**，否则 `req.ip` 会变成反代 IP，配了白名单的站会发现所有请求被 403。

### 公开数据边界（`public_show_business`）

`/api/public/agents` 与 `/api/v1/nodes` 默认透出商家、到期、备注、月流量配额、套餐等业务字段——公开页首页的「商家数 / 即将到期」与详情页的「备注 / 套餐」依赖它们，因此不能一刀切删除。若公开页面向外部访客、不希望暴露经营信息，在后台「设置 → 公开接口展示业务字段」关闭即可：关闭后这些字段直接从响应中消失，公开页相关模块自动隐藏。

该开关与「公开页启用（`public_enabled`）」相互独立：关闭公开页时，两类接口一律返回 403。

### 受控端

| 变量 | 必填 | 默认值 | 说明 |
|---|---|---|---|
| `SERVER_URL` | ✅ | — | 服务端 URL（非 localhost 必须为 HTTPS） |
| `AGENT_ID` | ✅ | — | 节点标识 |
| `AGENT_TOKEN` | ✅ | — | 认证令牌 |
| `INTERVAL` | 否 | `20`（Docker 镜像 / Windows 安装器为 `15`） | 固定模式上报间隔（秒，最小 5）；`ADAPTIVE` 开启时作为基准 |
| `ADAPTIVE` | 否 | on | 纯本地自适应采样：变化快档 `FAST_INTERVAL` ↔ 平稳慢档 `SLOW_INTERVAL`，不解析任何服务端响应 |
| `FAST_INTERVAL` / `SLOW_INTERVAL` | 否 | `10` / `60` | 自适应快/慢档间隔（秒）；慢档需服务端 `OFFLINE_THRESHOLD_SEC` 大于它 |
| `DISK_PATH` | 否 | `/` | 磁盘统计路径（容器内通常为 `/host`） |
| `MONTH_ROTATE` | 否 | `0` | 流量重置日：`0` = 绝对累计，`1-31` = 每月该日归零（兼容上游 `AGENT_MONTH_ROTATE` 别名） |
| `PROBE_TARGETS` | 否 | 移动门户 + 电信/联通 DNS + 谷歌 DNS | 网络质量探测目标（`label:host[:port]` TCP 或 `label:http(s)://host/path` HTTP，逗号分隔，置空关闭）。默认 `CM:www.10086.cn:443,CT:101.226.4.6,CU:202.106.0.20,GG:8.8.8.8`——运营商 DNS 对 TCP 全拒，`CM` 用移动门户测「移动入口可达性」 |
| `PROBE_TIMEOUT_MS` | 否 | `900` | TCP 单次握手死线（毫秒） |
| `PROBE_RESOLVE_MS` | 否 | `900` | 主机名解析死线（毫秒）；超时为「无采样」，不算丢包（上报 `ok=null`） |
| `NET_IFACE_FILTER` | 否 | `1` | 网络计数接口过滤（S1）：`0` 回退旧口径（全部非 lo 接口）。默认排除 docker/veth/br-/bond/vlan/隧道等虚拟接口，避免网桥/容器的生命周期计数被当成本期流量 |
| `NET_IFACE_ONLY` | 否 | — | 接口白名单（逗号分隔的完整接口名）：非空时只统计这些接口、忽略全部内置排除规则。隧道即唯一上行的节点（如 WireGuard 出口 VPS）必须用它，否则流量会被归零 |
| `DEBUG` | 否 | off | 详细日志（永不打印 Token） |

---

## 🖥️ 管理端（Vue3 SPA）

v1.0 起管理端从旧的单页脚本全面重写为 **Vue3 + Vite + Tailwind v4 + TypeScript** SPA：

| 路由 | 说明 |
|---|---|
| `/` | 公开页：客户端卡片视图（玻璃拟态 / 明亮双主题）、分组、拖拽排序 |
| `/node/:id` | 节点详情：指标图表 + 硬件/系统/存储/网络四张信息卡 |
| `/login` | Admin Token + TOTP 两步验证 |
| `/admin` | 后台：Dashboard / Agents / AgentDetail / Alerting（阈值/分组/探测/通知/渠道）/ Ai（日报）/ Site（基本/显示/公开/自定义/社交/Token/计费）/ ApiTokens / AuditLog / Billing / AgentArtifacts（分发包）/ Sessions（登录会话）/ Maintenance（保留/备份/恢复）/ Template |

- **前端分层**：`services/{api,adminApi,publicApi}.ts` + `composables/` + `components/`，类型由 `types.ts` 统一提供
- **实时**：WebSocket 推送离线/恢复/告警，公共页 10s 轮询（后台标签暂停、并发去重）
- **设置页**：站点信息、UI、告警阈值、通知组、社交链接、主题市场与主题切换、备份策略与文件列表、容量水位

构建（产物直出 `server/public/`，服务端无需重启）：

```bash
cd server/web && npm install && npm run build
```

---

## 📊 仪表盘功能

- **概览**：总数 / 在线 / 离线 / 平均 CPU·内存 / 流量概览 / 分组概览 / **数据库大小**
- **客户端卡片**：状态点 / 国旗 / 商家徽章 / CPU·内存·负载·温度·Swap 迷你 sparkline / 硬盘进度条（多盘聚合）/ 到期倒计时 / 网络质量（延迟 + 丢包率小柱图）
- **列表模式**：紧凑表格，CPU/内存/硬盘进度条 + 上下行速率双行
- **详情页**：CPU / 内存 / 负载 / 网络速率 / 磁盘读写 / 温度 六图，时间范围 **1h / 6h / 24h / 7d / 30d**，Y 轴单位自适应（B/s → KB/s → MB/s → GB/s）
- **拖拽排序**：管理员可自定义卡片顺序
- **分组显示**：按分组归类，顺序可配置
- **磁盘耗尽预测**：基于近期用量斜率预估剩余天数（聚合所有物理盘）

---

## 🛡️ 审计日志

所有管理员写操作全量记录到 `audit_log` 表，后台 `/admin` 的「审计日志」页可查看、筛选：

| 类别 | 记录的动作 |
|---|---|
| 客户端 | 创建 / 修改 / 删除 / 续期 / 重置 Token |
| 设置 | 修改站点信息 / 告警阈值 / 通知 / 社交链接 |
| 认证 | TOTP 启用 / 禁用 / 验证 |
| 系统 | prune 连续失败告警等 |

每条记录含操作者、时间、对象 ID、变更前后值（diff），谁在何时改了什么一目了然。

---

## 🤖 AI 日报

服务端定时汇总昨日全部客户端指标异常，自动产出日报投递到「设置」里配置的渠道（邮件 / Telegram）：

- 接入层 `server/src/ai/provider.js`（收窄为原始补全请求），解析 `analysis-parser.js`，渲染 `report-renderer.js`，摘要策略 `summarizer.js` 基于历史与阈值去重
- 推理超时 3 分钟（适配推理型模型），手动重试成功后清除降级状态横幅
- 磁盘「多久写满」基于 `AI_TREND_DAYS`（默认 7 天，范围 2–14）趋势估计，日报中给出区间与置信度；设为 `0` 可回退旧的「24 小时首末两点」算法
- 风险等级有**本地规则锚点**（离线占比/超阈值节点数/临期数），模型只能在锚点上下浮动一级；长期离线节点有「沉默期」（默认 3 天）不再逐台打扰
- 后台「Ai」页可一键手动触发（**异步任务**：接口立即返回，页面轮询运行状态；触发有冷却，避免重复点击重复计费）
- 纯服务端任务，不引入任何下行指令

---

## 💰 计费与到期

`agents` 表含 `price` / `billing_cycle` / `currency` / `auto_renewal` 四列，后台「Billing」页管理：

- **计费周期**：月(30) / 季(90) / 半年(180) / 年(365) / 两年(730) / 三年(1095) / 白嫖(0)
- **货币**：¥ / $ / € / £
- **续费**：单节点（`POST /api/agents/:id/renew`）与批量续期
- **到期提醒**：卡片到期倒计时（<7 天变黄、已过期变红）
- **统计**：月度总费用、按分组统计、即将到期列表

> 白嫖（`billing_cycle=0`）保持原到期日，续费仅刷新为今天、不改变到期日。

---

## 💾 备份、容量与数据生命周期

**两级历史**：分钟级明细只保留 `METRICS_DETAIL_DAYS`（默认 7 天），整点封口后由 `rollup.js` 折叠成 `metrics_hour` 小时行（带采样数 `n`）；长窗口查询走 `metrics-merge.js` 加权合并读（均值按 `n` 加权、峰值取 MAX），水位线 `metrics_rolled` 保证不会出现「既不在小时表、又被 prune 删掉」的盲区。`RETENTION_DAYS`（默认 30）只管小时行。

**容量保险丝**：metrics 行数与库文件字节双水位。到 80% 发一次 `capacity` 告警并显示黄条；到 100% 只跳过历史明细落库——`/report` 照常 200，实时数据与告警判定不受影响。清理是**显式**操作（后台一键，复用 retention prune），不自动删数据、不自动 VACUUM。

**备份**（后台「设置 → 备份」）：

- 宿主侧执行：`sudo bash diting.sh --backup`；`--backup-schedule install` 开每日自动备份（带保留轮转）
- 应用内一致性快照：`VACUUM INTO`（sqlite3 CLI）或 `db.backup()`（better-sqlite3），不需要停服
- 文件管理：列表 / 下载 / 删除 / 上传外部备份（只认 SQLite 或 gzip，文件名由服务端生成）/ 恢复
- 恢复：后台点「恢复」只投递请求文件（`RESTORE_TRIGGER`），由宿主侧 `diting.sh --process-restore` 执行；恢复前自动留一份 `pre_restore_*`
- 完整性徽标：通过 / 损坏 / 未知（未知 = 尚未抽查）

---

## 🎨 社区主题兼容与主题市场

`server/src/compat.js` 实现第三方社区皮肤兼容层，主题 ZIP **一行不改**即可运行：

- **REST**：`/api/me`、`/api/public`、`/api/version`、`/api/nodes`、`/api/nodes/:uuid`、`/api/recent/:uuid`、`/api/records/load`、`/api/records/ping`
- **实时**：`/api/clients`（WebSocket，发 `get` 取 snapshot）、`/api/clients/sse`（SSE 备选）、`/api/rpc2`（POST / WS）
- **响应外壳**：`/api/*` 统一 `{status,message,data}` 外壳；records 返回扁平数组、task id 用数字——主题内部的归一化链按社区主题形状取值，外壳或 id 类型不符就会静默判成「暂无数据」
- **字段映射**：`cpu_cores` 真实透出；`cpu_name` / `arch` / `virtualization` / `gpu_name` / `kernel_version` 取自管理员手工录入的硬件/系统档案（受控端不采集；可留空、可逐字段隐藏、可全局关闭），`arch` 未填时按受控端构建平台派生；未填写或隐藏时 `kernel_version` 为空串，不显示假值
- **静态资源**：根绝对路径引用由服务端在**响应时重写**（磁盘上的主题文件不动），并自动补尾斜杠路由
- **CSP**：含内联脚本的主题注入一次性 nonce，只放宽该响应的 `script-src`

**安装与更新**：后台「设置 → 主题市场」可从主题源一键安装、用 URL 导入 ZIP、检查更新、回滚到上一版本；也可手动放进 `THEMES_DIR`（默认 DB 同级 `themes/`，随数据卷持久；`public/themes` 内置目录只读，同名时安装版优先）。访问 `/?theme=<id>` 启用，主题自带配置项在设置页可视化编辑。

**解压与下载边界**：逐 entry 按实际字节封顶（不信任 header 声明的 size）、拒绝路径穿越/绝对路径/符号链接、安装单飞锁串行、下载钉住 DNS 并拦截私网（复用通知模块的 SSRF 规则）。

> 兼容性用两种技术栈的正式产物交叉验证：Vue 系主题（v3.4.4）与 React 系主题（v1.2.5）——负载六图、节点详情、记录接口已验证可渲染；延迟图已消除「暂无延迟数据」空态，统计卡与曲线仍在与主题内部组件联调。原则是**改服务端去适配主题**，不改主题模板——社区主题升级后直接换 ZIP 即可。

---

## 🔔 告警

- **离线告警**：超过阈值未上报（节点 > 分组 > 全局，逐级覆盖；判定与列表/公开页/兼容层共用 `online.js`）
- **阈值告警**：CPU/内存按采样窗口判定——窗口内 ≥`ALERT_TRIGGER_RATIO`（默认 70%）样本越界才触发/恢复，避免瞬时尖刺
- **证书告警**：HTTPS 探测目标剩余天数 ≤ `CERT_WARN_DAYS`（默认 14）时提醒
- **通知通道**：QQ 邮箱（SMTP）+ Telegram Bot + Webhook，按**通知组**路由；任一通道失败不影响其它通道
- **Webhook 出站约束**：默认只允许 https + 公网地址（DNS 钉扎 + 私网拦截），自建局域网接收端需显式开 `ALLOW_PRIVATE_WEBHOOK` / `ALLOW_INSECURE_WEBHOOK`
- **冷却去重**：默认 30 分钟内不重复发送同类告警；恢复通知需离线超过 `ONLINE_NOTIFY_GRACE_SEC`（默认 180 秒）
- **系统告警**：`prune` 连续 3 次失败、容量水位到 80%
- **测试按钮**：后台「📨 测试告警」或 API `POST /api/test-alert`

---

## 🔑 只读账号与 API Token

为降低「全权限 Admin Token 被到处共享」的风险，提供两级收窄方式。

### 全局只读账号（`READONLY_TOKEN`）

- 在 `.env` 设置可选的 `READONLY_TOKEN`（长度建议 ≥ 16）
- 持有者**仅能调用只读 GET 接口**（查看客户端列表、最新指标、sparkline 等；**不含** `/metrics`，该端点只认 `ADMIN_TOKEN`）
- 所有写操作（增删改客户端、重置 Token、测试告警）被 `adminOnly` 守卫拦截，返回 **403** `admin required`
- 局限：全局静态凭证，改值才能失效（需重启）、无使用审计、**不能限制到具体节点**

### API Token（推荐：可吊销 / 可限节点 / 有审计）

在后台侧边栏「API Token」页可视化签发 / 吊销；也可直接调用 HTTP 接口（明文只返回一次）：

```bash
curl -X POST https://your-server/api/admin/api-tokens \
  -H 'Content-Type: application/json' \
  -H 'X-Admin-Token: <ADMIN_TOKEN>' \
  -d '{"name":"panel-viewer","scope":"readonly","agent_ids":["agt_xxxx"],"expires_in_days":90}'
```

- 调用方用请求头 `X-API-Token: diting_<48hex>`；服务端只存 SHA-256
- `scope=readonly|admin`，缺省 `readonly`；`agent_ids` 为空数组表示不限节点
- `agent_ids` 非空时：单节点接口越权返回 **403 `forbidden_node`**，全局聚合面（`/overview`、`/billing`、`/ai/reports`、`/admin/audit-logs` 等）与全局写接口（`/settings`、通知渠道/通知组、`/ai/config`、备份、2FA、`POST /agents`）返回 **403 `forbidden_scope`**，`/agents` 与 `/agents/sparklines` 按白名单过滤
- 吊销：`DELETE /api/admin/api-tokens/<id>`，下一次请求即刻 401；列表：`GET /api/admin/api-tokens`
- 受限 Token 自身不能管理 Token（防止签发一个不限节点的 Token 绕过边界）
- 适用于 Grafana / 第三方看板 / 交给他人查看指定节点的场景

---

## 📈 Prometheus 指标导出（`/metrics`）

- `GET /metrics` 返回 Prometheus 文本格式
- 鉴权：`Authorization: Bearer <ADMIN_TOKEN>`（**仅** `ADMIN_TOKEN`，恒定时间比较，且受管理端 IP 白名单约束）
- **默认强制 HTTPS**（`X-Forwarded-Proto: https` 或直连 TLS）；仅内网调试可设 `ADMIN_ALLOW_HTTP=1`
- **保护范围说明（P2-3）**：强制 HTTPS 目前只作用于凭据入口（登录、安装/生成 Token 等写入口）；其余管理读写由反代终结 TLS 后回源，属反代拓扑常态。请保证「反代 ↔ 服务端」链路可信（本机 loopback 或内网直连），并正确配置 `TRUST_PROXY`
- 指标：`monitor_agent_cpu_percent`、`monitor_agent_mem_percent`、`monitor_agent_disk_percent`、`monitor_agent_net_rx_rate_bytes` 等
- 示例：`curl -H 'Authorization: Bearer TOKEN' https://your-server/metrics`

---

## 🐹 Go 受控端（Linux / Windows / Docker）

`agent-go/` 是唯一受控端实现（原 Python 版已于 2026-10 下线）：

- **单文件部署**：编译产物一个二进制，丢上机器即可（systemd / 计划任务）
- **自适应采样**：`ADAPTIVE=on`（默认）按本地变化率在 `FAST_INTERVAL`(10s) ↔ `SLOW_INTERVAL`(60s) 自动调整（慢档需服务端 `OFFLINE_THRESHOLD_SEC` 大于它，建议 120）
- **月流量**：只上报绝对计数器 `net_rx/net_tx` + `month_rotate`，月累计由服务端 `traffic_state` 计算，agent 无本地状态
- **探测三态**：`ok=true`（通）/ `ok=false`（不通）/ `ok=null`（解析或握手超时 = 本次无采样，不算丢包）
- **磁盘 IO 口径（v1.1.5 起）**：`/proc/diskstats` 里整盘计数已含其下分区，采集器改为只取整盘（用 sysfs `partition` 判定，不靠「名字带数字」猜，避免误杀 NVMe），并复用网络侧的「计数器回退即 0」保护。**升级到 v1.1.5 后磁盘读写数值会变小并出现一次台阶式下降，这是修正（旧值是分区重复计数虚高），历史数据未回填。**
- **资源占用**：常驻内存约 10MB，不依赖 Python / Docker
- **Windows**：同一份代码编译的 exe（`agent-go/install-go.ps1` 一键注册计划任务），`load1/5/15` 固定 `0.0`
- **Docker**：多阶段构建的 scratch 镜像，`--network host` 下取真实流量

---

## 📦 发布、分发与版本判定

- **发布链**：打 `agent-go-vX.Y.Z` tag 触发 CI，先跑测试再出三平台产物（linux-amd64 / linux-arm64 / windows-amd64），每个二进制配 `.sha256` 与 ed25519 `.sig`
- **安装校验**：`install.sh` / `install-go.ps1` 强制比对 `.sha256`，缺失即拒绝安装（fail closed）；服务端中继路径同样如此
- **批量分发**（后台「分发」页）：上传新二进制后服务端生成分发包（tar.gz / zip + 脚本），脚本**只替换二进制**，绝不写 `agent.env` / `run_scheduled.bat`，`AGENT_ID` / `AGENT_TOKEN` / `PROBE_TARGETS` 原样保留；下载链接是一次性 HMAC 签名（默认 30 分钟、用后即焚），校验失败即回滚
- **版本判定**：设置「期望版本 / 期望 sha」后，后台按 `up_to_date` / `outdated` / `unknown` / `custom` 四态显示；老版本 agent 不带 `build_sha` 且无法比对时判 `unknown` 而非 `outdated`
- **红线不变**：分发执行始终由管理员在节点本地发起，服务端只生成文件，**不新增长期指令通道、不新增 Agent 出站目标**

---

## ⚡ 性能与规模

**以 100 台受控端为设计前提**（不是事后调优），所有会随规模放大的接口都做了底层优化：

- **两级历史**：分钟级明细 7 天 + 小时行 30 天，长窗口读的是 `metrics_hour` 而不是几百万明细行
- **后端降采样**：sparklines 默认 1000 点/标签；延迟波形 `PROBES_MAX_POINTS=5000`、长区间时间桶聚合
- **SQL 层聚合**：首页集群平均 CPU/内存趋势在 DB 端计算，不再前端拉全量聚合
- **字段裁剪**：metrics 全量查询只取 `ts/agent_id/probes`，避免 30d × 100 台数十 MB 雪崩
- **重查询隔离**：跨全表的聚合查询走 worker 线程（超时回退主线程），不阻塞 `/report` 与实时接口
- **容量保险丝**：行数/库字节双水位，涨到上限只停明细落库，监控与告警继续可用
- **轮询优化**：公共页 10s 间隔、后台标签暂停、并发去重
- **实证**：测试库 62 台 / 336 万行 metrics、100+ 节点下页面响应 < 500ms
- **教训**：对 metrics 表的全量 `.all()` 在 2GB 堆下曾 OOM（已修复），此后一律字段裁剪 + 时间桶降采样

---

## 🛡️ 安全加固清单

- [ ] 通过 Nginx + TLS 反代，源站 8081 仅绑 `127.0.0.1`
- [ ] 首次访问 `/install` 完成安装向导（生成强随机管理员 Token，**只显示一次**；库中只存 sha256 哈希）
- [ ] 设置 `SESSION_SECRET`（固定随机值，防重启失效）
- [ ] 启用 TOTP 两步验证（设置 → 账户安全；启用时会生成 10 个一次性恢复码，**离线保存**——手机丢失时可用恢复码登录并关闭/重设 2FA）
- [ ] （可选）设置管理密码（后台 → 登录会话）：人用登录凭据，配合「记住此设备 30 天」免去每次粘贴 Token；Token 仍保留给 API/脚本等机器调用。**两步验证由你自选**——不开启 2FA 时密码是唯一的人用防线（残余风险：口令可被分布式猜测，由慢哈希 + 全局节流 + 按 IP 封禁兜底；开启 2FA 后该风险大幅收敛。近期有登录失败记录时密码登录最多慢 5 秒——这是节流延迟，不会把人锁在门外）；改密/清密会踢掉其它设备登录态
- [ ] 配置 IP 白名单（**可选**，支持 IPv4/IPv6/CIDR）——默认留空 = 不限制；启用后来源 IP 不在名单内会 403，配错会把管理员锁在门外（误配时用 `sudo bash diting.sh --clear-ip-whitelist` 救援，改库即时生效）
- [ ] 定期备份数据库（`sudo bash diting.sh --backup`，或 `--backup-schedule install` 开每日自动备份）
- [ ] **演练一次恢复**（备份不可恢复等于没有备份）
- [ ] 配置告警通知（邮件 / Telegram / Webhook）
- [ ] 第三方主题只从可信源安装（主题在浏览器里执行，等同前端代码）
- [ ] 定期查阅审计日志（后台 → 审计日志）
- [ ] 使用 Cloudflare Tunnel 或 Tailscale 隐藏源站 IP（可选）

---

## 🔄 更新

```bash
# 更新安装脚本自身
sudo bash diting.sh --update-script

# 更新服务端（git pull + 重建容器）
sudo bash diting.sh --update-server

# 更新受控端（保留已注册身份）
sudo bash diting.sh --update-agent

# 服务端进程控制（自动识别原生 systemd / Docker 形态）
sudo bash diting.sh --restart-server
sudo bash diting.sh --stop-server
sudo bash diting.sh --start-server
sudo bash diting.sh --status          # 显示形态、端口、PID、工作目录

# 备份与恢复
sudo bash diting.sh --backup              # 立即备份
sudo bash diting.sh --backup-list         # 列出备份
sudo bash diting.sh --restore <文件>      # 从备份恢复
sudo bash diting.sh --process-restore     # 执行后台「恢复」投递的请求
```

> 更新受控端时，安装器会**保留已注册身份**（`agent.env` / `run_scheduled.bat` 逐字节不动）并自动留
> `.bak-YYYYMMDD-HHMMSS`。批量场景用后台「分发」生成分发包，在节点上以 root 执行即可。

---

## 📖 文档

| 文档 | 说明 |
|------|------|
| [文档站首页](https://fengzone85.github.io/diting/) | 完整文档库（本表各篇的在线版） |
| [安装指南](https://fengzone85.github.io/diting/install/) | 各平台安装方式 |
| [快速开始](https://fengzone85.github.io/diting/quick-start/) | 5 分钟部署 |
| [服务端配置](https://fengzone85.github.io/diting/server/) | 环境变量与部署 |
| [受控端部署](https://fengzone85.github.io/diting/agent/) | Linux / Windows |
| [原生 Linux 部署](https://fengzone85.github.io/diting/native/) | systemd 方式 |
| [Windows 代理](https://fengzone85.github.io/diting/windows/) | Windows 原生 |
| [API 参考](https://fengzone85.github.io/diting/api/) | REST API 端点 |
| [环境变量](https://fengzone85.github.io/diting/env/) | 完整变量参考 |
| [安全设计](https://fengzone85.github.io/diting/security/) | 安全特性与加固 |
| [隧道指南](https://fengzone85.github.io/diting/tunnel-guide/) | Cloudflare Tunnel / Tailscale |
| [常见问题](https://fengzone85.github.io/diting/faq/) | FAQ |
| [CHANGELOG](CHANGELOG.md) | 版本变更与行为变更（含磁盘 IO 口径修正等） |

---

## 🛡️ 安全设计原则

> **信任隔离比功能丰富更重要。** 安全不是靠叠加防护层，而是靠「不做什么」。

1. **无指令通道** — Agent 不接受任何服务端指令，只上报
2. **Agent 零耦合** — 一个 Agent 被攻破不影响其他
3. **数据最小化** — 受控端只采基础状态，不自动采集指纹信息（内核/精确 CPU 型号/GPU 型号/公网IP）；展示用硬件与系统档案（含内核版本）仅由管理员手工录入（可隐藏）
4. **纵深防御** — HTTPS + Token 哈希 + 签名 Cookie + TOTP + IP 白名单
5. **服务端不可信** — 任一方失陷不波及另一方

---

## 威胁模型：信任边界分析（设计理念）

> 一句话：**信任隔离比功能丰富更重要。** 本项目的安全不是靠叠加防护层，而是靠「不做什么」——无指令通道、无主机指纹、无 Agent 互感知。攻击者无法利用根本不存在的东西。

### 我们的假设：服务端不可信，受控端也不可信

许多监控系统隐式假设「服务端是可信的」。一旦服务端失陷，所有受控端跟着沦陷——因为受控端接受服务端指令、执行下推任务、信任服务端说的一切。

本项目的设计假设相反：**服务端可能失陷、单个受控端可能失陷，且任一失陷都不能波及另一方。** 下面用代码逐条验证这一假设。

### 三大支柱（均经代码核实）

**① 无指令通道（Agent → Server 单向）**
- Agent 只 `POST` 到 `/api/report`，仅检查 HTTP 状态码（401/403 判鉴权失败、非 200 报错），**完全不读取响应体**。Agent 不监听任何端口，没有 `subprocess`/`Popen`/`eval`/`exec`。
- Agent 运行期唯一访问的端点是 `POST /report`；`agentAuth` 只校验 Token 并存储指标，返回 `{ok:true}`。服务端另有 `GET /api/releases/agent/:os/:arch`（签名中继），但那是由**管理员执行的安装脚本**在装/升级时拉取一次，Agent 运行期从不访问；批量分发同理——服务端只生成分发包与脚本，执行由管理员在节点本地发起。代码库里没有任何面向 Agent 运行期的 WebSocket / SSE / 下行推送；仪表盘靠浏览器轮询刷新，与 Agent 无关。
- 这是**刻意不实现**指令通道，而非「还没做」。双向 WebSocket 监控正好相反：更强，但信任边界已破。

**② Agent 之间零耦合**
- 每个 Agent 只知自身 `SERVER_URL` + Token，彼此不知存在。
- 指标按 `agent_id` 分表存储；所有跨 Agent 聚合（`getAgents`/`getMetricsAll`）都是仅管理员可读的查询，用于仪表盘，从不下推给任何 Agent。即便服务端失陷，也没有任何机制让「Agent A 去联系 Agent B」。

**③ 采集数据不含可利用信息**
- 受控端只采集基础状态：在线、负载、CPU、内存、磁盘、流量（含月累计）、温度、Swap、开机时长。温度/Swap/开机时长是**非指纹**指标（无内核版本/CVE 定向、无公网IP、无 GPU），即便泄露也无 actionable 价值。
- 受控端**不采**内核版本、GPU 型号、公网IP、连接数、进程明细——这些可被用于定向攻击的指纹。即便服务端 DB 被拖库，泄露的也只是「机器 X 在 Z 时刻 CPU/内存为 Y」——对定向攻击毫无用处（无内核版本→无法 CVE 定向，无公网IP→无直接目标，无 GPU→无挖矿杠杆）。
- 例外说明（2026-11）：社区主题模板需要的 `cpu_name` / `arch` / `virtualization` / `gpu_name` / `kernel_version` 五个**展示字段**可由管理员在后台手工录入。它们不来自受控端，预设粒度到「厂商+代际」或「核显/独显」，且支持逐字段「隐藏」与全局一键隐藏；内核版本没有代际粒度，只支持手填 / 不填 / 隐藏，且可直接匹配 CVE，属最高敏感项。手填精确型号或内核版本属于管理员的主动披露选择。

**③·补 指纹的风险有两个维度：定位，以及聚类**

常见的直觉是：「反正 Agent 零入站、不采公网IP、不接受指令，采什么都连不上，所以指纹无害。」这个推理只覆盖了第一个维度，漏掉了第二个：

| 维度 | 攻击者要解决的问题 | 靠什么防 | diting 对策 |
| --- | --- | --- | --- |
| **定位** | 这台机器在哪？怎么连上？ | 不采公网IP / IP 地址 | ✅ 不采 IP，且零入站 |
| **聚类** | 我已落地一台，**哪些机器可以用同一套 exploit 再打一遍？** | 不采可匹配漏洞的指纹 | ✅ 受控端不采内核/精确 CPU 型号/GPU 型号；手工档案仅到代际/类目且可隐藏 |

关键区别：**聚类不需要定位能力**。攻击者如果已经通过完全无关的入口（某台机器上一个老 CMS）拿到了一台的 shell，他会想知道「我手上这套 exploit 还能打你的哪几台」。此时 DB 里任何能把机器分组的字段都会降低他的二次扩散成本：

- **内核版本** → 直接匹配 CVE（`3.10.0-1160` ⇒ 该打的漏洞清单）；
- **CPU 型号** → 识别微架构（`E5-2680 v4` ⇒ Skylake-SP ⇒ MDS/Downfall 类；`EPYC 7B13` ⇒ Zen 系列），同型号机器漏洞面完全相同，**攻陷一台 = 拿到该型号所有机器的攻击配方**；
- **监听端口 / 进程列表** → 直接就是一份「哪台跑着 openssh 7.4 / nginx 1.14」的待办清单。

所以「无公网IP」防的是「找不到你」，「不采内核/CPU型号」防的是「找到之后知道打哪里」——这是两条独立的防线，前者不能替代后者。本项目两者都做，且这条纪律**不因单点可否被直接利用而开口子**：一旦为「反正连不上」开了第一个例外，这条线就守不住了。

> 补充说明：`hostname` 与 `os`（如 "Ubuntu 22.04"）确实已被存储，属于轻量标识。前者是运维刚需（区分节点），后者粒度粗（发行版名不能直接匹配内核 CVE）。我们明确划的线是：**不采集能直接匹配漏洞或降低二次扩散成本的字段**，而非「不采集任何字符串」。
>
> 2026-11 再补充：硬件与系统档案（`cpu_name` / `arch` / `virtualization` / `gpu_name` / `kernel_version`）不属于「采集」——它们由管理员在后台手工录入，单个节点每字段四态（不填写 / 预设 / 手填 / 隐藏；内核版本无预设），另设全局「一键隐藏全部硬件档案」。预设粒度到「厂商+代际」或「核显/独显」，正是为了让「同分组 = 同漏洞面」不成立；手填精确型号或内核版本等同于管理员自愿公开个体级信息，其中内核版本可直接匹配 CVE，风险最高。

### 三种失陷场景

| 场景 | 攻击者能 | 本项目 | 指令通道/指纹型监控 |
| --- | --- | --- | --- |
| ① 服务端失陷 | 读取已上报数据 | ✅（基础状态；硬件档案为管理员手填、可隐藏） | ✅（含内核/GPU/公网IP/连接数） |
| | 伪造数据误导 Agent | 无影响（Agent 不接指令） | 无影响 |
| | 下推恶意任务/探测 | ❌ 不可能（无指令通道） | ✅ 可下推；Agent 变跳板 |
| | 横向移动至其它 Agent | ❌ 不可能 | ⚠️ 可经任务探测其它网络 |
| ② 单 Agent 失陷 | 读取自身 Token | ✅（docker env 可见） | ✅（ps/cmdline 可见） |
| | 伪造自身数据 | ✅（仅影响自身） | ✅ |
| | 横向移动/攻击服务端 | ❌ 不可能（仅 POST；服务端不跑 Agent 命令） | ❌ 不可能 |
| ③ 服务端+单 Agent 失陷 | 获取其它 Agent Token | ⚠️ 能（见下） | ⚠️ 能 |
| | 伪造其它 Agent 数据 | ⚠️ 能 | ⚠️ 能 |
| | 在其它 Agent 上执行/下推任务 | ❌ 不可能（无指令通道） | ✅ 可能（探测任务，非 RCE） |

### 场景 ③ 的补充（我们的设计更乐观）

Token 在数据库中以 **SHA-256 哈希**（`token_hash`）存储，从不明文。鉴权时比对 `sha256(提交Token)` 与存储哈希（恒定时间）。因此：
- **只读** DB 泄露（如被拖库但无写入权限）不会泄露任何 Agent 的明文 Token。要伪造其它 Agent 数据，攻击者要么暴力破解 24 字节随机 Token（不可行），要么把 `token_hash` 覆写为已知值。
- 换言之，仅「服务端失陷」且只读时**无法立即伪造**；需要 DB 写入权限。这是对上表 ⚠️ 行的具体加固。

最坏情况下（服务端 + 单 Agent 均失陷），攻击者的天花板只是**伪造其它 Agent 的上报**——仪表盘显示假数据，但**没有任何一台机器被控制**。

### 三个诚实的说明
1. **关于采集集合**：除基础状态外，我们还存了 `hostname`、`os`（发行版名，如 "Ubuntu 22.04"）、温度、Swap、开机时长。它们是轻量标识或**非指纹指标**（温度/Swap/开机时长不含内核版本/CVE 定向、无公网IP、无 GPU），并非攻击指纹；「无指纹」应理解为「无可被用于定向攻击的指纹」。另有管理员手工录入的硬件/系统档案（CPU 厂商+代际 / 架构 / 虚拟化 / GPU 类目 / 内核版本），属自愿披露的展示信息，非受控端采集。
2. **Token 哈希把「明文泄露」降级为「需 DB 写入权限才能伪造」**，并非完全免疫——评估场景 ③ 时应明确这点。
3. **关于「聚类」维度**：见上方 ③·补。「无公网IP」只解决「定位」，不解决「攻击者已落地一台后，用 DB 里的指纹筛出其它同型号机器再打一遍」。因此**受控端**不自动采集内核版本/CPU 型号/GPU/进程明细/连接数——不是因为这些字段在「无公网IP + 无指令通道」下能被直接利用（它们确实不能），而是因为它们会降低攻击者的二次扩散成本。展示用硬件档案仅由管理员手工录入（可逐字段隐藏/全局关闭），不在受控端采集路径上。这条纪律同样解释了为什么**新增采集字段需要重新做安全评审**，而非按「反正连不上」逐项开例外。

---

## 与指令通道型监控的信任边界对照

许多同类监控以**被控机暴露公网 + 双向通信（WebSocket）+ 远程执行**的架构优先功能。更强，但信任边界已破：一旦服务端失陷，每台被控机都变成可被远程操控的节点。

| 维度 | DiTing（本项目） | 指令通道型监控 |
| --- | --- | --- |
| 受控端入站 | 零入站（仅出站 HTTPS） | 通常暴露端口/面板到公网 |
| 通信方向 | 单向（Agent→Server POST） | 双向（WebSocket，服务端可下推） |
| 远程执行 | ❌ 无（刻意不做） | ✅ 有（命令执行→RCE 风险） |
| Agent 耦合 | 零；互不知晓 | 服务端可编排；Agent 可互连 |
| 采集内容 | 基础状态（含温度/Swap/开机等非指纹指标）；硬件档案为管理员手填、可隐藏 | 可能含内核/版本/网络细节 |
| 聚类风险 | ❌ 无自动采集（内核/精确型号不采；手工档案默认为代际级，攻击者无法按微架构分组） | ⚠️ 有（内核/型号可将机群分桶，复用同一 exploit） |
| 最坏情况（服务端+1 Agent 失陷） | 仅上报伪造；无机器被控 | 可下推任务探测/执行 |
| 信任模型 | 服务端和 Agent 均不可信 | 隐式假设「服务端可信」 |

> 一句话：DiTing 用「功能减法」（无指令通道、无指纹、Agent 互不感知）换取「安全加法」。攻击者无法利用根本不存在的东西。

---

## 关于其它 agent 类探针的澄清（源码级证据）

某些常与本项目对比的 agent 类探针（某开源项目，采用服务端→Agent 指令通道）也用该模式。这里用其真实的 `agent/main.go` 源码澄清两个常见误解。

**误解 1：「该 Agent 可被 RCE」——错误。**
其 ICMP 探测路径为：`executeICMPPing(target)` → `resolvePublicIPs()`（DNS 解析 + 黑名单检查）→ 取 `ips[0].String()` → 才 `exec.Command("ping", "-c", "1", "-W", "2", pingTarget)`。关键两点：
- 到达 `exec.Command` 的参数**永远只是 `net.IP.String()` 的输出**（如 `192.168.1.1`、`2001:db8::1`）——绝不可能含 `;`、`|`、反引号等 shell 元字符。
- Go 的 `exec.Command` 直接调用 `execve`，不涉及 `/bin/sh`。

所以即便服务端下推 `; rm -rf /`，也会在 `resolvePublicIPs` / `net.ParseIP` 阶段被拒绝，ping 根本不会启动。**这不是 RCE，而是类型受限的命令调用。** 把它等同于「存在 exec 调用=可任意执行代码」是典型的审计过度泛化。其 TCP/HTTP 路径用已校验的 `net.IP` 对象直接 `dial`（无二次 DNS 解析），无 DNS 重绑定 / TOCTOU 绕过——其 SSRF 防御其实相当严格。

**误解 2：「给 WebSocket 任务加签名就能修复服务端失陷风险」——对本威胁模型无效。**
本项目的威胁模型假设服务端不可信且可能失陷。服务端一旦失陷，攻击者持有签名私钥，**就是合法的签名方**。任务签名只能防传输中被第三方篡改，无法阻止服务端本身就是攻击者。要让签名在此生效，需要服务端之外的信任根（独立 CA 或 Agent 本地白名单）——那本质上就是重设信任模型，而那正是「无指令通道」本身。

**正确定性 & 结论：**
- 服务端失陷后，攻击者**能**让所有 Agent 经 ICMP/TCP/HTTP 探测任意公网目标（受 CIDR 黑名单限制仅限公网地址，触不到内网）。它是**分布式探测跳板**，而非 RCE 僵尸网络。
- 但「探测跳板」能力**不是 bug，而是核心功能**（公网 ping 监控）。保留该功能就无法移除它；唯有消除指令通道（本项目做法）才能彻底解决。

> 一句话：这类 agent 类探针是*受约束的受控探测 Agent*，不是 *RCE 后门*。它的问题不在 RCE——而在「指令通道」这一存在的本身，而本项目刻意回避它。

---

## 为什么我们刻意不实现这些功能

核心理念是「靠不做来提升安全」。以下是同类监控常见、我们刻意省略的功能，每条都附安全理由。每条省略都对应我们某条信任边界保证。

### 1. 集中式主动探测（对任意目标的 ICMP/TCP/HTTP ping，可指派到特定节点）
要让 Agent ping/探测某目标，服务端必须向它下推任务——这需要指令通道。一旦指令通道存在，信任边界即破：失陷的服务端可让每个 Agent 探测任意公网目标，把机群变成分布式探测跳板。我们严格保持 Agent→Server 单向，因此不提供「服务端编排探测」。

> **补注（2026-07-09）：我们加了一个安全的等价物——「Agent 侧网络质量自测」。** 思路是用「Agent 自己做 TCP/HTTP 探测定几个*写死在本地配置里的固定公共基础设施*（默认移动门户 `www.10086.cn:443` + 电信/联通 DNS + 8.8.8.8）」替代「服务端下推任意探测目标」。因为探测目标写在 Agent 本地配置、服务端**运行期从不**下推任何目标，指令通道不存在，信任边界完好。见下方「网络质量自测（固定公共目标）」。它遵守「不做」原则：无指纹、无新指令通道、Agent 零耦合。

### 2. 主机指纹（内核版本 / GPU 型号 / 公网IP / TCP 连接数等）
此类指纹一旦服务端被拖库（尤其外泄），直接暴露每台机器的攻击面——老内核版本可被定向 CVE 匹配、公网IP 给直接目标、GPU 可用于挖矿权衡。受控端只采基础状态（含温度/Swap/开机等非指纹指标），因此即便泄露也无定向攻击价值。展示用硬件/系统档案（CPU 厂商+代际 / 架构 / 虚拟化 / GPU 类目 / 内核版本）是管理员手工录入的可选字段，可逐字段隐藏或全局关闭，不来自受控端采集；其中内核版本因可直接匹配 CVE，需管理员显式填写并自行评估是否公开。

### 3. 服务端下推采样间隔 / 采集策略
这是指令通道的又一个变体（服务端影响 Agent 行为）。我们把采样逻辑在 Agent 本地固定；服务端既不推送也不感知，从而保持「任一方失陷都不波及另一方」的隔离。

### 4. 把 Agent 当跳板去探测第三方
以上各点的自然结果。无指令通道、无可被外部控制的命令调用，Agent 在任何情况下都不会被诱导去联系攻击者指定的目标。

> 注：仪表盘、指标历史图表、节点分组、基于现有指标的告警、带 TOTP 的多用户访问等均已完整提供——它们只读 Agent 已上报的基础状态数据，不依赖任何下行指令，因此不破坏上述任何保证。一句话：我们用「让服务端指挥 Agent 干活」的便利，换取「服务端或任何 Agent 失陷都不会扩散到另一方」的隔离。攻击者无法利用根本不存在的东西。

---

## 网络质量自测（固定公共目标）

Agent 从**自身主机**主动做 TCP / HTTP(S) 探测**写死在本地配置里的公共基础设施**（默认：移动门户 + 联通/电信 DNS + 8.8.8.8），把每个目标的往返延迟与可达性上报给服务端。它是我们拒绝实现的「集中式主动探测」功能的安全等价物：

- **目标本地写死**：经 `PROBE_TARGETS` 环境变量配置，格式 `label:host[:port]`（TCP）或 `label:http(s)://host/path`（HTTP，https 附带证书剩余天数），逗号分隔；默认即可用，置空则关闭。服务端**从不**向 Agent 下推任何探测目标——与指令通道型监控的根本分野。
- **无指令通道**：服务端无法命令任何 Agent 探测任意主机，因此机群永远不会变成分布式探测跳板。核心支柱（无指令通道 / Agent 零耦合 / 数据最小化）完整保留。
- **仅延迟与可达性**：每个目标只上报 `ms`（往返毫秒）与 `ok`（三态：通 / 不通 / `null` = 解析或握手超时、本次无采样），https 额外带 `cert_days`——不含任何主机指纹。
- **非特权即可工作**：TCP 走普通握手（三次尝试，900ms 单次死线），HTTP 是一次完整请求（5s 死线、只读 4KiB 后丢弃、不跟随重定向）；不依赖 `ping` 的 raw socket 特权。目标并行探测，每个采集周期仅增加约 1–2 秒。
- **展示**：客户端卡片显示一行「网络」（如 `移动 18ms · 电信 23ms · 联通 ✕`）；详情页渲染多序列 ECharts 时序图「网络质量（到探测目标的延迟，ms）」。

> 注：该能力只测「本机 → 固定公网IP」的网络质量。它与「让服务端编排 Agent 探测任意目标」完全不同，后者仍是我们刻意不实现的功能（见上方「集中式主动探测」）。

> 实时速率（上下行）也是此类安全增强的典型：速率由 Agent 本地两次采样算出（`net_rx_rate`/`net_tx_rate`），经既有上报通道传输，由前端轮询展示——不新增指令通道、不采集指纹。本项目已在 Agent 详情视图提供实时速率读数，每 3 秒刷新。

---

## 🔍 与其它探针的对比：为什么不做远端动态配置 / 自更新

不少同类探针（含基于 Cloudflare Worker 的方案、以及指令通道型监控）会让**服务端向受控端下发配置**，甚至支持**受控端自我更新**（从远端拉取安装脚本并以 root 执行）。这类能力本质是**指令通道**——也正是本项目刻意不做的地方。

### 远端动态配置 / 自动更新长什么样
- **热更新配置**：服务端在 HTTP 响应头返回 `X-Agent-Config-Md5`，响应体下发采集间隔、流量校正、探测目标等指令，Agent 校验后写盘并热加载，无需重启。
- **自更新**：开启 `AUTO_UPDATE` 后，Agent 从服务端推导出的地址拉取 `diting.sh` 并以 `bash -s install` 执行——即**以 root 在受控机上运行远端脚本**。

### 为什么我们不做
1. **信任边界崩溃**：一旦存在「服务端 → Agent」的下行通道，信任模型就从「服务端和 Agent 互不信任」退化为「隐式信任服务端」。服务端一旦失陷，攻击者即可向**每一台**受控端下发指令，把整个机群变成可被远程操控的节点（甚至分布式探测跳板）。
2. **代码执行面**：自更新 `bash -s install` 等价于把 root 执行权交给「远端脚本 + 脚本源」。若 `WORKER_URL`/CDN 被中间人或供应链投毒，受控端会直接以 root 跑任意脚本（RCE / 供应链攻击）。
3. **与「零指纹」原则一致**：动态下发的探测目标、采样策略同样属于「服务端影响 Agent 行为」的指令通道变体，我们一律拒绝。

我们的做法是**本地固定、单向上报**：
- 采样逻辑在 Agent 本地写死，服务端既不推送也不感知；
- 网络质量探测目标写死在本地 `PROBE_TARGETS`（`label:host[:port]` TCP / `label:http(s)://host/path` HTTP，默认 `CM:www.10086.cn:443,CT:101.226.4.6,CU:202.106.0.20,GG:8.8.8.8`——运营商 DNS 对 TCP 全拒，`CM` 用移动门户测「移动入口可达性」）；安装时由一键命令写入本地一次，**运行期服务端无任何下发通道**；
- 更新受控端必须**由运维在受控机本地执行**（`sudo bash diting.sh --update-agent`，保留已注册身份），而非 Agent 自己从远端拉脚本。

> **批量分发不是自更新。** 服务端「分发」页生成的分发包与脚本，下载链接是一次性 HMAC 签名、执行由管理员在节点上发起、只替换二进制且校验失败即回滚；Agent 本身仍不知道「有新版本」这件事，也不会自己去取。差别就在这一步人工确认。

> 一句话：本项目用「功能减法」（无指令通道、无指纹、Agent 互不感知）换取「安全加法」。攻击者无法利用根本不存在的东西。需要更新时，请走本地运维通道，而非远端自更新。
>
> **供应链完整性（L-6）**：受控端安装器从 Release 下载二进制后强制比对随附 `.sha256`；**缺少校验和时拒绝安装（fail closed）**，不会静默信任下载内容。发布产物另带 ed25519 `.sig`，中继侧验签后才转发。详见《受控端部署》。

> 补充：GPU 型号（`nvidia-smi` / `lspci` 取得的硬件标识）属于**主机指纹**，与本项目「受控端不采内核/GPU/公网IP」原则冲突，因此**不做 GPU 监控**。模板所需的 `gpu_name` 只支持管理员手填「核显/独显」类目（或留空/隐藏），不来自受控端探测，也没有 GPU 使用率数据源。

## 🛠️ 开发与贡献

- **入库闸门**：仓库带纯净度检查（路径白名单 / 凭据扫描 / 测试基线防假绿）。clone 后执行一次 `git config core.hooksPath .githooks` 启用本地钩子；CI 会对 tracked 全集二次复查（`--no-verify` 绕过也会被抓）。
- **测试**：服务端 `cd server && npm test`；前端 `cd server/web && npm test`（覆盖率门禁 `npm run test:cov`）。
- **快速类型预检**：前端开发时可用 `cd server/web && npm run typecheck:fast`（约 5s，仅查纯 `.ts`，不覆盖 `.vue`）；正式门禁仍用 `npm run typecheck`（vue-tsc 全量，约 16s）。
- **运行目录分离**：生产运行副本由 `bash diting.sh --deploy-server`（无需 root）同步到 `/data/simple-probe-data/server-data/app/`（仓库树外），配置在 `server-data/.env`（unit 的 `EnvironmentFile` 指向）；仓库树只作源码与开发构建。
- **提交信息**：使用中性表述，不点名第三方产品或其它仓库；只显式 `git add <path>`。

---

## 📄 许可证

[MIT](LICENSE)
