---
title: 安全设计
description: DiTing 安全架构与加固措施
---

# 安全设计

DiTing 的安全模型建立在三个支柱之上。

## 三大支柱

### 1. 无指令通道

受控端（Agent）**不监听任何端口**，仅向服务端发起出站 HTTPS 请求。
服务端没有任何 API 可以向 Agent 下发指令。

**这意味着**：即使服务端被完全攻破，攻击者也无法通过 Agent 执行任何操作。

### 2. Agent 零耦合

Agent 之间互不通信，互不知道彼此存在。
一个 Agent 被攻破不会影响其他 Agent。

### 3. 数据最小化

采集仅限系统状态指标（CPU/内存/磁盘/流量/温度等），**不包含**：
- 进程列表
- 系统配置
- 网络连接
- 用户信息
- 密钥/凭据
- 内核版本 / 精确 CPU 型号 / GPU 型号（可匹配漏洞的指纹）

采集数据对攻击者无可利用价值。

#### 指纹的风险有两个维度：定位，与聚类

常见直觉是：「Agent 零入站、不采公网IP、不接受指令，采什么都连不上，所以指纹无害。」这只看了一半。

| 维度 | 攻击者要解决的问题 | 靠什么防 |
| --- | --- | --- |
| **定位** | 这台机器在哪？怎么连上？ | 不采公网IP + 零入站 |
| **聚类** | 已落地一台，**哪些机器能用同一套 exploit 再打一遍？** | 不采可匹配漏洞的指纹 |

**聚类不需要定位能力。** 攻击者若已通过无关入口拿到一台机器的 shell，DB 里任何能分组的字段都会降低他的二次扩散成本：内核版本直接匹配 CVE；CPU 型号识别微架构（同型号机器漏洞面相同，攻陷一台即拿到该型号全部机器的攻击配方）；端口/进程清单本身就是一份待办清单。

因此「无公网IP」防的是「找不到你」，「不采内核/CPU型号」防的是「找到后知道打哪里」——两条独立防线，前者不能替代后者。

> **例外：展示用硬件/系统档案（2026-11）**。社区主题模板所需的 `cpu_name` / `arch` / `virtualization` / `gpu_name` / `kernel_version` **不由受控端采集**，而是管理员在后台手工录入。每个字段四态：不填写 / 预设 / 手填 / 隐藏，另有全局「一键隐藏全部硬件档案」开关；`arch` 不填写时按受控端构建平台（如 `linux-amd64`）派生，属构建目标而非硬件探测（选「隐藏」可压住派生）。预设粒度到「厂商+代际」或「核显/独显」，不指向具体微架构；内核版本没有代际粒度，只支持手填 / 不填 / 隐藏，且可直接匹配 CVE，属最高敏感项。手填精确型号或内核版本属于管理员自愿公开个体级信息，应由管理员自行评估。

## 安全措施清单

### 鉴权与会话

| 措施 | 说明 |
|---|---|
| TOTP 2FA (RFC 6238) | 管理员登录需动态验证码（可选启用，非强制） |
| 恒定时间比较 | Token 比较 `SHA-256 + timingSafeEqual`，消除长度侧信道 |
| HttpOnly Cookie | Session Cookie 不可被 JS 读取 |
| 登录限速 | 每 IP 每 60 秒 5 次固定窗口限流，防暴力破解；IPv6 按 /64 归桶（见下） |
| 登录指数封禁 | 失败 3 次起按「失败次数 ^ 4」秒封禁（3 次 → 81 秒，上限 24 小时），封禁期返回 `429` + `Retry-After`；成功登录清零；内存态（重启服务即解除） |
| 会话吊销 | 登录会话入库（`sessions` 表），可按设备单点踢出；吊销立即生效（同步失效服务端校验缓存） |
| DB 故障取舍 | 会话表查询异常时默认 fail-open（签名有效即放行）；`STRICT_SESSION_DB=1` 切换 fail-close |

> 启用 2FA 时会生成一次性恢复码；恢复码丢失或耗尽时，没有一键重置开关，需改库处理，见文末「TOTP 2FA → 2FA 重置与恢复码」。

### 登录暴力防护（F9）

除固定窗口限流外，登录失败会按来源 IP 计数并触发**指数封禁**（公式对齐参考面板
`model/waf.go` 的 `count^4`）：

| 连续失败次数 | 封禁时长 |
|---|---|
| 1 – 2 | 不封禁（仅计数） |
| 3 | 81 秒 |
| 4 | 256 秒 |
| 5 | 625 秒 |
| ≥ 13 | 上限 24 小时 |

- 封禁期内 `POST /api/login` 返回 `429` + `Retry-After` 响应头（响应体 `error=login_blocked`
  与 `retry_after` 秒数）。
- **登录成功即清零**该 IP 的失败计数与封禁。

### 限流维度：IPv6 /64 归桶（S4）

所有应用层限流与登录封禁的 key 都由 `bucketKey(req.ip)` 生成（`src/ratelimit.js`）：

- **IPv4**：原样使用；
- **IPv4-mapped IPv6（`::ffff:1.2.3.4`）**：先剥壳归一为 IPv4——否则点分四段进 IPv6 分支会被
  `parseInt(段, 16)` 解析成 `1`，落到完全错误的桶里；
- **IPv6**：保留高 64 位，格式化为 `xxxx:xxxx:xxxx:xxxx::/64`；
  同时剥除 `[ ]` 括号与 `%zone`（`fe80::1%eth0`）。

**为什么**：IPv6 的接口 ID（低 64 位）由用户侧随意配置，按完整地址计数时攻击者每换一个地址
就是「新 IP」，配额形同虚设。同一 /64 在现实网络里同属一个用户/站点，归桶后配额真正生效。

**取舍**（与 monitor `auth.rs` 一致）：同一 /64 内的多个用户**共享**失败计数与配额——
误伤代价是多等一个窗口/封禁，被绕过的代价是配额失效，安全侧选后者。
需要精确按地址白名单的场景（IP 白名单）**不受影响**，仍按完整地址/CIDR 匹配。
- 封禁触发时写审计日志（action=`login_banned`，detail 只记 IP 的哈希，不落明文）。
- **状态在内存中**：重启服务端即解除全部封禁；失败计数保留 1 小时（无失败则归零）。
- **取舍**：管理员本人连续输错 3 次也会被封，需等待到期或重启服务端。计数维度是来源 IP，
  同一出口 NAT 下的他人输错会一并影响你。

### 登录会话管理（S2/F6）

每次登录都会在服务端 `sessions` 表留下一行（来源 IP、浏览器标识、登录时间、最后活动），
签名 Cookie 里只带 `sid`。后台「系统 → 登录会话」页可查看并踢出：

| 操作 | 端点 | 效果 |
|---|---|---|
| 列出活跃会话 | `GET /api/admin/sessions` | 仅全局作用域管理员可读 |
| 踢出单台设备 | `DELETE /api/admin/sessions/:id` | 该设备的下一次请求立即 401 |
| 踢出其它设备 | `POST /api/admin/sessions/revoke-all`（`keep_current: true`） | 保留当前会话 |
| 全部注销 | `POST /api/admin/sessions/revoke-all`（`keep_current: false`） | 等价全局吊销，含当前会话 |

- **吊销立即生效**：吊销时同步失效服务端会话校验缓存（5 秒 TTL），不等缓存过期。
- **DB 故障时的取舍**：查 `sessions` 表抛错时**默认 fail-open**（Cookie 签名有效且未过全局水位线
  即放行并记错误日志），避免单机 SQLite 损坏把管理员永久锁死；设 `STRICT_SESSION_DB=1` 切换
  fail-close（DB 故障时拒绝一切会话，仅登录页本身可用）。fail-open 仅作用于「单会话踢出」这一层
  校验——签名、过期、全局吊销水位线仍照常校验，故**非匿名绕过**；残留面是 DB 故障期间已被单独
  踢出的会话可能短暂放行至自然过期（12 小时 TTL）。
- **兼容性**：升级前签发、不带 `sid` 的旧 Cookie 仍放行至自然过期（12 小时 TTL）。
- 会话行由每小时 prune 任务清理（`last_seen` 超过 2×SESSION_TTL）。

### 受控端加固

| 措施 | 说明 |
|---|---|
| HTTPS 强制 | 非 localhost 请求 `exit(1)` |
| 401/403 长退避 | 认证失败退避 600 秒，防爆破 |
| 非 root 运行 | Linux 原生 systemd `User=diting`；Windows 计划任务 `LocalService`（非 SYSTEM）；Docker uid 1000 + `cap_drop: ALL` + `no-new-privileges` + `/:/host:ro` 只读挂载 |
| systemd 加固 | `NoNewPrivileges`、`ProtectSystem=strict`、`ProtectHome`、`ReadWritePaths=/var/lib/diting`、`PrivateTmp`（共 5 项，见《受控端部署》） |
| 无 shell 调用 | `probe_one()` 使用 list 形式命令，不经过 shell |
| 本地固定探测目标 | 探测目标写在 agent 本地环境变量；**运行期**服务端无任何下发通道（安装期由一键命令注入一次） |

### 传输安全

| 措施 | 说明 |
|---|---|
| HTTPS 白名单 | 受控端仅信任配置的 Server URL |
| CSP 头 | 服务端设置 Content-Security-Policy |
| Token 哈希存储 | 数据库存储 SHA-256 哈希，非明文 |

### 前端安全

| 措施 | 说明 |
|---|---|
| XSS 防护 | 所有用户输入经转义 |
| CSRF 防护 | Cookie + SameSite |
| 输入校验 | `validate.js` 统一校验 |
| 自定义 CSS 清洗 | `sanitizeCss` 递归校验，杜绝外链/脚本向量（见下） |

#### 自定义 CSS 的威胁模型与清洗（SEC-08）

后台「自定义 CSS」（`custom_css`）由**管理员**写入，投放到公开主题页。威胁模型不是匿名注入，而是**恶意管理员借 CSS 对公开访客做 XSS / 数据外泄 / 字体指纹追踪**。`sanitizeCss`（`validate.js`）据此清洗：

- 全局剥离 `@import` / `@charset` / `@namespace` / `@font-face`、所有 `url(...)`、`expression(...)`。
- **递归括号匹配**逐条校验声明：非法属性名、危险属性（`behavior` / `-moz-binding`）、危险值（`javascript:` / `vbscript:` / 非图片 `data:`）一律丢弃。`@media` / `@keyframes` / `@supports` 等嵌套 at-rule 的**内层声明走同一套校验**——早期版本对 `@` 块整体放行，致 `javascript:` / `data:` 值在 `@media` 内绕过，已修复（G2）。
- 引号感知（防 `content:"}"` 误配括号）+ 嵌套深度上限（防病态输入栈溢出）+ 长度上限 20000。

**残留面**：清洗基于正则/括号匹配而非完整 CSS AST，极端构造（如属性值内复杂转义）可能存在边界绕过；因输入源仅限管理员，风险等级受限。如需更强保证可引入 CSS AST parser（新增依赖，暂未采用）。

## 数据保留

服务端每小时自动清理过期指标，防止数据库无限膨胀。保留天数可在「设置 → 站点与界面」配置（7-3650 天），也可通过环境变量 `RETENTION_DAYS` 设置（默认 30 天）。后台设置优先级高于环境变量，保存后 1 小时内自动生效，无需重启。

## 数据备份

数据库是监控系统的核心资产（含全部 Agent 记录、历史指标、设置），建议定期备份：

```bash
# 一键备份（热备份，不中断服务）
sudo bash diting.sh --backup

# 安装每日自动备份（写入 cron，含恢复请求处理行；幂等）
sudo bash diting.sh --backup-schedule install
```

备份文件默认存到 `/var/backups/diting/`（压缩优先 `pigz`，无则回退 `gzip`，体积约为库的 20%），包含完整
数据库快照。恢复前会自动备份当前状态，确保可回滚。新增的备份状态与操作都会
写入 audit_logs（下载 / 删除 / 请求恢复均可审计）。

## TOTP 2FA

DiTing 支持 TOTP（基于时间的一次性密码），兼容 Google Authenticator、1Password 等。

### 启用流程

1. 登录管理面板
2. 进入设置 → 安全
3. 手动输入密钥到 TOTP 应用（Google Authenticator / 1Password 等；本项目不调用外部二维码服务，符合 CSP）
4. 输入 6 位验证码确认

### 2FA 重置与恢复码

启用 2FA 时会生成一组一次性恢复码（只显示一次）。每个恢复码只能使用一次，可在登录、关闭 2FA 或修改密码时替代 TOTP 验证码；可在「设置 → 安全」重新生成，旧码随即作废。

如果恢复码也丢失或耗尽，目前**没有**一键重置 2FA 的开关——`diting.sh --reset-admin-token`
只重置 `ADMIN_TOKEN`，**不影响** 2FA 状态。此时需 SSH 登录服务器改库关闭：

```sql
-- 库位置：Docker 部署为 diting-server 容器内 /data/monitor.db（DB_PATH 可改）；
-- 原生部署为 server/ 实际使用的库。可用 sqlite3 <库文件> 执行：
DELETE FROM admin_config WHERE key IN ('admin_2fa_secret', 'admin_2fa_enabled');
```

执行后重启服务（容器重建 / `systemctl restart`），即可用管理员 Token 登录，并在「设置 → 安全」重新绑定 2FA。

### 管理员 Token 的存储与重置

- **库中只存 sha256 哈希**（`admin_config.admin_token_hash`），明文只在安装向导完成页显示一次。
  库文件或备份泄露**不等于**拿到 Token；`docker inspect` 里也不会再有明文。
- 重置：`sudo bash diting.sh --reset-admin-token` —— 直接改库里的哈希，**即时生效，无需重启或重建容器**；
  同时吊销全部既有会话、清理历史明文残留（旧 `admin_token_raw`）。`.env` 里的 `ADMIN_TOKEN` 已不参与鉴权。
- 首次安装走 `/install` 向导（未安装时全站 307 到该页）；安装完成后向导 API 永久禁用，Web 端无法重置。

## 信任边界

```
┌─────────────────────────────────────────┐
│  服务端 VPS                              │
│  ┌───────────┐    ┌──────────────────┐  │
│  │  Agent A  │───▶│                  │  │
│  └───────────┘    │   Server (Node)  │  │
│  ┌───────────┐    │   + SQLite       │  │
│  │  Agent B  │───▶│                  │  │
│  └───────────┘    └──────────────────┘  │
│  ┌───────────┐                          │
│  │  Agent C  │───▶ (只出站，不监听)      │
│  └───────────┘                          │
└─────────────────────────────────────────┘

信任边界：每个 Agent 独立，互不通信
攻击面：仅服务端 Web 端口
```

### 受控端二进制签名中继（S5）

`GET /api/releases/agent/:os/:arch`（默认关闭，`RELAY_ENABLED=1` 开启）让连不上 GitHub 的节点
从 diting 服务端拉取 agent 二进制。方向仍是「agent 出站 → 服务端」，零入站规则不破。

| 机制 | 说明 |
|---|---|
| 验签 | ed25519；公钥是**编译期常量**（`server/src/agent-relay.js` 的 `PUBLIC_KEY_B64`），不允许环境变量覆盖——公钥可被替换等于验签形同虚设。轮换 = 改这一行 + 换 CI secret，随发版走 |
| 时序 | **整包读入内存 → 验签 → 架构校验 → 通过后才发响应头**。未验签字节绝不流出服务端 |
| 架构校验 | ELF `e_machine` / PE `Machine` 与请求的 `:os/:arch` 比对（读不出机器头 = 拒发，fail closed） |
| URL 安全 | `:os/:arch` 只用于白名单查表，**不参与拼 URL**；上游固定为 `github.com/fengzone85/diting/releases` |
| 缓存 | 只缓存验签通过产物，按**具体 tag** 为键（滚动 `latest` 不解析 tag 就缓存会长期发旧版）；tag 解析结果缓存 6h |
| 容量 | 并发槽 4（等槽 30s → 503，安装脚本回落 GitHub 重试）；二进制 ≤16MB、签名 ≤64B；响应头死线 55s、传输死线 180s；每 IP 20 次/分钟 |

签名在 CI 完成：`scripts/sign-agent-release.sh` 对三平台产物生成 `.sig` 并随 Release 上传，
私钥存于 repo secret `AGENT_RELEASE_SIGN_KEY`（不入库）。安装脚本（`install.sh` /
`install-go.ps1`）优先走中继、失败回落 GitHub，**两条路径都保留 SHA256 校验**。
