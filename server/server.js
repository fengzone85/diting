const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const db = require('./src/db');
// 主题目录解析 / nonce 集合的唯一事实源（S5/F10）。变量名避开下文 SPA 路由里的局部 theme。
const themeStore = require('./src/theme');
const api = require('./src/api');
const compat = require('./src/compat');
const { handleRpc } = require('./src/compat-rpc');
const v1 = require('./src/v1');
const install = require('./src/install');
// S5：受控端二进制签名中继（GET /api/releases/agent/:os/:arch）
const agentRelay = require('./src/agent-relay');
const alerts = require('./src/alerts');
const releaseInfo = require('./src/release-info');
const ai = require('./src/ai');
const rollup = require('./src/rollup');
// F8.6：恢复后一致性审查（diting.sh 在替换数据库前写入 pending 标记）
const restoreAudit = require('./src/restore-audit');
const { ipWhitelist, SESSION_TTL } = require('./src/auth');
const { rateLimitTouch } = require('./src/ratelimit');
const { sanitizeCss, validateManifest, mergeThemeConfig } = require('./src/validate');
const { hasAdminToken, verifyAdminToken, hashAdminToken, tokenIssue, MIN_LEN } = require('./src/token-policy');
// Node ≥15 起，未捕获的 promise rejection 默认会杀掉进程（--unhandled-rejections=throw）。
// 这里降级为「记录 + 存活」，避免单个请求异常导致整个监控站不可用。
// 真正的修复是把 async 路由套 asyncHandler（见 src/util.js）；此处只是最后兜底。
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason && reason.stack ? reason.stack : reason);
});
process.on('uncaughtException', (e) => {
  console.error('[uncaughtException]', e && e.stack ? e.stack : e);
});

// 读取版本号与构建时间。
// 版本号：优先取 git tag（v1.6.0 → 1.6.0，发版时打 tag 即生效），无匹配 tag 回退 package.json。
// 只匹配 v+数字 开头的 tag，避免误取 agent-go-v* 这类 agent 标签。
const APP_VERSION = (() => {
  try {
    const tag = require('child_process').execSync(
      "git describe --tags --match 'v[0-9]*' --abbrev=0",
      { cwd: __dirname, encoding: 'utf8' },
    ).trim();
    if (tag) return tag.replace(/^v/, '');
  } catch {}
  // 运行目录分离：无 .git 的运行副本由部署写入 version.txt（git describe 转写，保留 v 前缀）
  try {
    const v = fs.readFileSync(path.join(__dirname, 'version.txt'), 'utf-8').trim();
    if (v) return v.replace(/^v/, '');
  } catch {}
  try { return require('./package.json').version || '1.0.0'; } catch { return '1.0.0'; }
})();
const APP_BUILD_TIME = (() => {
  try {
    const pkg = require('./package.json');
    if (pkg._build_time && pkg._build_time !== 'BUILD_TIME_PLACEHOLDER') return pkg._build_time;
  } catch {}
  // 回退：读取构建时间文件（diting.sh 生成）
  try { return fs.readFileSync(path.join(__dirname, 'build_time.txt'), 'utf-8').trim(); } catch {}
  return 'unknown';
})();
// 构建 commit 短 hash：env GIT_HASH → package.json._git_hash → git_hash.txt（diting.sh 生成）
// → 本机直接 git rev-parse（非 git 环境静默降级为 '-'）
const APP_HASH = (() => {
  if (process.env.GIT_HASH) return process.env.GIT_HASH;
  try {
    const pkg = require('./package.json');
    if (pkg._git_hash) return pkg._git_hash;
  } catch {}
  try { return fs.readFileSync(path.join(__dirname, 'git_hash.txt'), 'utf-8').trim(); } catch {}
  try {
    return require('child_process').execSync('git rev-parse --short HEAD', { cwd: __dirname, encoding: 'utf8' }).trim();
  } catch {}
  return '-';
})();

const app = express();
// 信任前置反代（Nginx）的 X-Forwarded-*，使 req.ip 取到真实客户端 IP，
// 供应用层限流按客户端区分（而非全部归到 127.0.0.1）。Nginx 已设置 X-Forwarded-For。
//
// H-02 收紧：此前为 trust proxy = true（信任任意来源的 X-Forwarded-*）。
// 一旦 :8081 被直连（如 docker 把端口映射到 0.0.0.0），攻击者可自造
// `X-Forwarded-For: <白名单内 IP>` 绕过 admin_allow_ips、按 IP 限流与审计来源，
// 或自造 `X-Forwarded-Proto: https` 让 requireProto 放行明文管理请求。
// 现默认只信任 loopback（本机 Nginx 反代，即推荐部署形态）；
// 反代在其他主机/容器时，用 TRUST_PROXY 显式声明可信代理，例如：
//   TRUST_PROXY=127.0.0.1            —— 单个代理地址
//   TRUST_PROXY=172.16.0.0/12,10.0.0.8 —— 逗号分隔的 CIDR/IP（docker 网络常见）
//   TRUST_PROXY=1                    —— 信任 1 跳（代理链固定时可用）
// 详见 README「反向代理与 TRUST_PROXY」。
//
// ⚠️ 为什么默认值要做成函数而不是字符串 'loopback'：
// Express 的 'loopback' 关键字只匹配 127.0.0.0/8 与 ::1/128。而 Node 的 listen(port)
// 默认绑 ::（IPv6 双栈），内核把 IPv4 回环对端表示为 IPv4-mapped 的 ::ffff:127.0.0.1，
// 它既不等于 ::1 也匹配不到 127.0.0.0/8 —— 于是本机反代会被判为"非可信来源"，
// 请求里的 X-Forwarded-For 被完整采信，等同于把 H-02 的绕过原样保留：
//   实测 `curl -H 'X-Forwarded-For: 203.0.113.9' http://localhost:8081/api/agents`
//   在白名单只允许 203.0.113.9 时返回 200（应为 403）。
// 故这里按请求对端地址自行判定回环（含 ::ffff: 映射形态），语义等同 loopback 但更可靠。
// 判定只看 socket 对端，与请求头无关，无法被伪造。
const LOOPBACK_RE = /^(::1|127(\.\d{1,3}){3}|::ffff:(127(\.\d{1,3}){3}|::1))$/;
const proxyLoopback = (addr) => LOOPBACK_RE.test(String(addr || '').toLowerCase().trim());
const TRUST_PROXY_RAW = String(process.env.TRUST_PROXY || 'loopback').trim() || 'loopback';
const TRUST_PROXY = /^\d+$/.test(TRUST_PROXY_RAW)
  ? Number(TRUST_PROXY_RAW)                                  // 跳数
  : TRUST_PROXY_RAW.split(',').map((s) => s.trim()).filter(Boolean); // 地址/CIDR 列表
const TRUST_PROXY_RESOLVED = TRUST_PROXY_RESHAPE(TRUST_PROXY, TRUST_PROXY_RAW);
function TRUST_PROXY_RESHAPE(value, raw) {
  // 默认值（loopback）走自定义判定函数；用户显式配置的值原样交给 Express
  if (raw.toLowerCase() === 'loopback') return proxyLoopback;
  return Array.isArray(value) && value.length === 1 ? value[0] : value;
}
app.set('trust proxy', TRUST_PROXY_RESOLVED);

// 安全响应头：所有资源仅限同源，脚本仅限同源，禁止内联脚本。
// style-src 加 'unsafe-inline'：允许 inline style（进度条宽度/动态颜色等）。
// script-src 保持 'self'（无 unsafe-inline），阻断 XSS 注入外部脚本的主要路径。
app.use((req, res, next) => {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; media-src 'self' https:; connect-src 'self'"
  );
  // L-1 修复：补充安全响应头，纵深防御 XSS / 点击劫持 / MIME 嗅探
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-XSS-Protection', '0'); // 现代浏览器已弃用，CSP 是主力；设为 0 避免 IE 的过滤漏洞
  next();
});

// 启动期 Admin Token 初始化（P0：数据库哈希是唯一权威来源）。
//   - 迁移：.env 仍有可用 ADMIN_TOKEN 且库中无哈希 → 哈希入库（存量无缝升级，Token 不变）；
//   - 废弃：库中已有哈希时忽略 .env 的 ADMIN_TOKEN 并告警（杜绝多源不同步）；
//   - 清理：**每次启动无条件**删除历史明文残留 admin_token_raw 与废弃锁 admin_initialized
//     （不依赖迁移条件，覆盖"已有哈希但明文仍在"的存量）。
// 明文 Token 永不落盘；库文件泄露不等于拿到 Token。
(function initAdminToken() {
  try {
    db.deleteConfig('admin_token_raw');
    db.deleteConfig('admin_initialized');

    const envToken = process.env.ADMIN_TOKEN;
    const issue = tokenIssue(envToken);

    if (hasAdminToken()) {
      if (issue === null) {
        console.warn('[warn] .env 的 ADMIN_TOKEN 已废弃（库中已有 Token 哈希），本次忽略；重置请运行：sudo bash diting.sh --reset-admin-token');
      }
      console.log('[info] 管理员 Token 已就绪（来源：数据库哈希）');
      return;
    }

    if (issue === null) {
      db.setAdminTokenHash(hashAdminToken(envToken));
      console.log('[info] ADMIN_TOKEN 已迁移至数据库（只存哈希），此后以库为准；可从 .env 删除该行');
      return;
    }

    // 库中无哈希且 env 不可用 → 未初始化，交给 /install 安装向导
    if (issue === 'placeholder') {
      console.warn('[warn] .env 的 ADMIN_TOKEN 仍是示例占位符，已忽略；首次访问将进入 /install 安装向导');
    } else if (issue === 'too_short') {
      console.warn(`[warn] .env 的 ADMIN_TOKEN 长度不足 ${MIN_LEN} 位，已忽略；首次访问将进入 /install 安装向导`);
    } else {
      console.warn('[warn] 未设置管理员 Token：首次访问将进入 /install 安装向导生成');
    }
  } catch (e) {
    console.error('[admin-token] 初始化失败:', e.message);
  }
})();

// READONLY_TOKEN（可选）：鉴权侧目前接受任意非空值（auth.js 只做恒定时间比较），
// 因此过短/占位符仍会生效。此处只告警、不阻断，避免存量部署升级后突然失去只读访问；
// 但它能读取全部节点指标与备份列表，弱值等于公开数据，必须提示轮换。
const READONLY_TOKEN_ISSUE = tokenIssue(process.env.READONLY_TOKEN);
if (READONLY_TOKEN_ISSUE === 'placeholder') {
  console.warn('[warn] READONLY_TOKEN 仍是示例占位符 change-me-admin-token：虽会生效，但等于公开只读数据，请改为随机强值（openssl rand -hex 32）。');
} else if (READONLY_TOKEN_ISSUE === 'too_short') {
  console.warn(`[warn] READONLY_TOKEN 强度不足（仅 ${String(process.env.READONLY_TOKEN).length} 位）：虽会生效，但存在被枚举风险，建议改为随机强值（openssl rand -hex 32）。`);
}

// 启动期安全校验（审查 G1/G2）：
//   G2 — ADMIN_ALLOW_HTTP=1 会放行非 HTTPS 管理请求并去掉会话 Cookie 的 Secure 标志
//        （见 src/auth.js requireProto / setSessionCookie），仅限本地开发临时使用。
//   G1 — .env 含 ADMIN_TOKEN/SESSION_SECRET 等密钥，权限不应为 group/other 可读。
// 两处均为显式告警（不阻断启动）：本地开发可无视，生产环境看到应立即处置。
if (process.env.ADMIN_ALLOW_HTTP === '1') {
  console.warn('[warn] ADMIN_ALLOW_HTTP=1 已生效：非 HTTPS 管理请求将被放行，会话 Cookie 不带 Secure 标志。请确认这是本地开发环境；生产环境务必删除 .env 中的该行。');
}
try {
  const envPath = process.env.DITING_ENV_FILE || path.join(__dirname, '.env');
  const st = fs.statSync(envPath);
  if (st.mode & 0o077) {
    console.warn(`[warn] .env 权限过松（${(st.mode & 0o777).toString(8)}）：含 ADMIN_TOKEN/SESSION_SECRET 等密钥，同机其他用户可读。请执行 chmod 600 .env`);
  }
} catch { /* .env 不存在（纯环境变量部署）时跳过 */ }

// 会话密钥未固定：auth.js 会退化为随机生成，重启后全部登录态失效；
// distribution.js 的 TOKEN_KEY 也由 SESSION_SECRET 派生，已发出的一次性安装/下载链接会同时作废。
// 首装由 diting.sh 生成；原生/手工部署可能缺失。这里只告警、不自动落盘（容器内 .env 不持久），
// 与上面 .env 权限告警同为「不阻断启动」的运维提示。
if (!process.env.SESSION_SECRET) {
  console.warn('[warn] SESSION_SECRET 未设置：本次启动使用随机密钥，重启后所有登录态与已发出的一次性安装/下载链接都会失效。请在 .env 中固定（openssl rand -hex 32）。');
}

app.use(express.json({ limit: '16kb' }));
// Express 5：无 body/Content-Type 时 req.body 为 undefined（v4 为 {}），兜底回 v4 语义。
// GET/DELETE 同样受影响，此处统一覆盖所有方法。
app.use((req, res, next) => { req.body ??= {}; next(); });

// ---- Prometheus /metrics 导出（P3：可观测性）----
// 通过 Bearer Token 鉴权（仅 ADMIN_TOKEN，恒定时间比较）。默认强制 HTTPS
// （M-2：见下方 app.get('/metrics') 的 proto 校验；ADMIN_ALLOW_HTTP=1 可放行明文），
// 并受 IP 白名单约束。例：curl -H "Authorization: Bearer $ADMIN_TOKEN" https://host:8081/metrics
function promEscape(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}
const METRIC_DEFS = [
  { name: 'monitor_agent_cpu_percent',       desc: 'CPU 使用率（百分比）',           get: m => m && m.cpu },
  { name: 'monitor_agent_mem_used_bytes',    desc: '内存已用（字节）',               get: m => m && m.mem_used },
  { name: 'monitor_agent_mem_total_bytes',   desc: '内存总量（字节）',               get: m => m && m.mem_total },
  { name: 'monitor_agent_mem_percent',       desc: '内存使用率（百分比）',           get: m => m && m.mem_pct },
  { name: 'monitor_agent_disk_used_bytes',   desc: '磁盘已用（字节）',               get: m => m && m.disk_used },
  { name: 'monitor_agent_disk_total_bytes',  desc: '磁盘总量（字节）',               get: m => m && m.disk_total },
  { name: 'monitor_agent_disk_percent',      desc: '磁盘使用率（百分比）',           get: m => m && m.disk_pct },
  { name: 'monitor_agent_load1',             desc: '系统负载 1 分钟',                get: m => m && m.load1 },
  { name: 'monitor_agent_load5',             desc: '系统负载 5 分钟',                get: m => m && m.load5 },
  { name: 'monitor_agent_load15',            desc: '系统负载 15 分钟',               get: m => m && m.load15 },
  { name: 'monitor_agent_net_rx_rate_bytes', desc: '网络接收速率（字节/秒）',         get: m => m && m.net_rx_rate },
  { name: 'monitor_agent_net_tx_rate_bytes', desc: '网络发送速率（字节/秒）',         get: m => m && m.net_tx_rate },
  { name: 'monitor_agent_net_rx_total_bytes',desc: '当月累计接收（字节）',            get: m => m && m.net_rx_month },
  { name: 'monitor_agent_net_tx_total_bytes',desc: '当月累计发送（字节）',            get: m => m && m.net_tx_month },
  { name: 'monitor_agent_uptime_seconds',    desc: '系统运行时长（秒）',             get: m => m && m.uptime },
  { name: 'monitor_agent_last_seen_seconds', desc: '最近一次上报的 Unix 时间戳（秒）', get: m => m ? Math.floor((m.ts || 0) / 1000) : null },
];
app.get('/metrics', (req, res) => {
  // M-4 修复：/metrics 同样受 IP 白名单约束（与 /api 管理端一致），防 Token 泄露后从任意 IP 拉取数据。
  // ipWhitelist 内部空则全放行，未配置白名单时行为不变。
  ipWhitelist(req, res, () => {
    // M-2：默认强制 HTTPS，避免 ADMIN_TOKEN 在内网明文抓取时被嗅探。
    // 本地直连 http 调试可设 ADMIN_ALLOW_HTTP=1（与后台管理端同款开关）。
    const proto = String(req.header('X-Forwarded-Proto') || '').toLowerCase().split(',')[0].trim();
    const isHttps = proto === 'https' || req.secure;
    if (!isHttps && process.env.ADMIN_ALLOW_HTTP !== '1') {
      return res.status(403).set('Content-Type', 'text/plain').send('403 HTTPS required');
    }
    _metricsHandler(req, res);
  });
});
function _metricsHandler(req, res) {
  // 与后台管理接口同一口径：库中无 Token 哈希 = 未初始化。
  // P0：不再接受原始 env，也不存在可读出的明文（库中只有哈希）。
  if (!hasAdminToken()) {
    return res.status(401).set('Content-Type', 'text/plain').send('401 ADMIN_TOKEN not configured');
  }
  const auth = req.header('Authorization') || '';
  const t = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!t || !verifyAdminToken(t)) {
    return res.status(401).set('Content-Type', 'text/plain').send('401 Unauthorized');
  }
  const agents = db.getAgents();
  const now = Date.now();
  const offlineSec = Number(process.env.OFFLINE_THRESHOLD_SEC || 60);
  const lines = [];
  lines.push('# HELP monitor_up Agent 是否在线（最近上报在阈值内为 1）');
  lines.push('# TYPE monitor_up gauge');
  for (const a of agents) {
    const up = (now - (a.last_seen || 0)) <= offlineSec * 1000 ? 1 : 0;
    lines.push(`monitor_up{agent="${promEscape(a.id)}",name="${promEscape(a.name)}"} ${up}`);
  }
  for (const def of METRIC_DEFS) {
    lines.push(`# HELP ${def.name} ${def.desc}`);
    lines.push(`# TYPE ${def.name} gauge`);
    for (const a of agents) {
      const m = db.getLatestMetric(a.id);
      const v = def.get(m);
      if (v === null || v === undefined) continue;
      lines.push(`${def.name}{agent="${promEscape(a.id)}",name="${promEscape(a.name)}"} ${v}`);
    }
  }
  res.set('Content-Type', 'text/plain; version=0.0.4; charset=utf-8').send(lines.join('\n') + '\n');
}

// ---- 安装向导 API（复刻参考面板 /api/install/*：status 探测 + complete 单步安装）----
// 挂载在拦截闸之前，未安装时也要保证可达；complete 自带三层防重装（409/410）。
app.use('/api/install', install.router);
app.use('/api', agentRelay.router);

// ---- 安装向导拦截（复刻参考面板 guideNoRoute：未安装时管理面 API 形同不存在）----
// 未安装（库中无 Token 哈希）时，管理面端点返回 404 —— 对齐参考面板的
// "Not found in install mode"：不暴露"这是未安装实例"这一状态信息，比 403 更少指纹。
// 安装向导自身、旧 setup 兼容端点不受影响；agent 上报面（/api/v1/*、/api/report 等）
// 与 SETUP_TOKEN 自助注册（/api/setup/register）同样放行——它们在「未安装」状态下
// 也是合法入口。其余 admin 端点自带鉴权（未安装时无凭据必 401），无需在此穷举。
app.use('/api', (req, res, next) => {
  if (!install.needsInstall()) return next();
  if (req.path === '/install' || req.path.startsWith('/install/')) return next();
  if (req.path === '/setup' || req.path.startsWith('/setup/')) return next();
  // S5：安装器先拉二进制再注册，install 模式下也必须能下载（端点自身无敏感信息）
  if (req.path.startsWith('/releases/')) return next();
  const p = req.path;
  if (p === '/admin' || p.startsWith('/admin/') || p === '/login' || p === '/logout') {
    return res.status(404).json({ error: 'not_found', message: 'Not found in install mode（系统尚未安装，请访问 /install）' });
  }
  next();
});

// IP 白名单：保护管理 API（公开只读接口除外）
app.use('/api', (req, res, next) => {
  // app.use('/api') 内 req.path 已去掉 /api 前缀：/api/public 是精确的 '/public'，
  // 此前只放行 '/public/' 前缀会让主题初始化接口在开启白名单时被误拦（403）。
  if (req.path === '/public' || req.path.startsWith('/public/') || req.path === '/report' ||
      req.path.startsWith('/v1/') ||
      // /client-ip 是白名单排障入口：白名单配错时管理员需要它才能看清自己被识别成哪个 IP
      // （自身带 adminOrReadonly 鉴权，放行不会引入未授权访问）
      req.path === '/client-ip' ||
      req.path === '/me' || req.path === '/nodes' || req.path === '/recent' ||
      req.path === '/records/load' || req.path === '/records/ping' ||
      req.path === '/task/ping' ||
      req.path === '/version' || req.path === '/rpc2' || req.path === '/clients/sse' ||
      // S5：二进制中继对未注册受控端开放（IP 白名单只保护管理面）
      req.path.startsWith('/releases/agent/')) return next();
  ipWhitelist(req, res, next);
});
// 版本信息端点。审查 G5：精确版本 + 构建时间可被用于匹配 CVE，匿名请求只回
// 主版本号（前端页脚降级显示）；携带有效管理员/只读凭据才回完整信息。响应同时
// 带第三方主题兼容协议的信封字段（status/message/data），与 compat 层形状一致。
// 注意：必须注册在 compat.router 之前——此前本路由被 compat 的 /version 静默
// 遮蔽成为死代码（那条只回静态占位符，从不泄露真实版本，但也从未生效）。
app.get('/api/version', (req, res) => {
  // 2026-10-21 用户指定：页脚公开显示「版本 (commit)」与构建时间，
  // 匿名也返回完整版本号/hash（原先仅主版本号的 G5 收敛被显式放开）。
  const payload = { version: APP_VERSION, build_time: APP_BUILD_TIME, hash: APP_HASH };
  // S5.3-4：受控端最新 Release tag（6h 缓存，冷启动后台刷新、失败返回 null）。
  // 面板据此算「hub/agent 版本差」；匿名端点同样返回——release tag 本就是公开信息。
  payload.agent_latest = releaseInfo.latestAgentTag();
  return res.json({
    status: 'success',
    message: '',
    data: Object.assign({ hash: '-' }, payload),
    ...payload,
  });
});
app.use('/api', api);
// 标准公开只读 API 层（/api/v1/*）：语义清晰、与皮肤协议解耦，供独立 adapter 翻译
app.use('/api/v1', v1.router);
// 第三方主题兼容 API 层：让社区皮肤可指向本服务（只读、脱敏，受 public_enabled 约束）
app.use('/api', compat.router);

// 公开状态页（首页 /）：支持第三方主题皮肤
// 若 ui_settings.public_theme 指向 public/themes/<id> 下的皮肤，则投放该皮肤首页；
// 否则回退到内置默认 public/index.html。主题目录名经白名单校验，杜绝路径穿越。
//
// 部分社区皮肤需要比 diting 默认更宽松的 CSP（内联脚本、Iconify/IP 地理定位等外部源）。
// 为守住「admin/API 页保持严格、仅首页主题页放宽」的边界，这里按请求生成一次性 nonce，
// 注入到主题的 inline <script>，并仅对本次响应覆盖 CSP 头。子资源（JS/CSS/图片）沿用文档策略，
// 无需单独设头。nonce 每次请求随机生成，不可复用，不可预测。
function themeRelaxedCsp(nonce) {
  // connect-src 白名单是「社区主题实际会直连的外部只读服务」：图标（Iconify 三源）、
  // IP 地理定位（ipwho.is / ipapi.co / api.ip.sb）、汇率换算（open.er-api.com /
  // api.frankfurter.app，社区主题用来显示本币价格）。这些都是只读 GET，
  // 不引入新的数据外发面；脚本源仍限定 'self' + 一次性 nonce。
  return `default-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' https://api.iconify.design https://api.simplesvg.com https://api.unisvg.com https://ipwho.is https://ipapi.co https://api.ip.sb https://open.er-api.com https://api.frankfurter.app; font-src 'self' data:`;
}
// 把 nonce 注入主题的每一个 inline <script>（没有 src 的那些），外部模块脚本不受影响。
function injectNonce(html, nonce) {
  return html.replace(/<script(?![^>]*\bsrc=)/g, `<script nonce="${nonce}"`);
}
// 第三方生态主题的构建产物普遍用根绝对路径引用资源（`/assets/index-xxx.js`、`href="/favicon.ico"`、
// `src="/admin-app/..."`），而 diting 把主题挂在 /themes/<short>/ 下。原样投放会让这些请求落到
// diting 自己的 /assets 上（404 或串到 SPA 资源）。
// 原则：**不改模板产物**（可随时用官方 zip 覆盖/升级），改由服务端在投放 index.html 时按主题目录
// 的实际一级条目重写根绝对引用——只有首段能在主题包内找到（assets/、images/、favicon.ico、admin-app/…）
// 才加 `/themes/<short>/` 前缀；主题自己的 SPA 路由链接（如 `/instance/<uuid>`）保持原样。
// 上游官方 web/public/public.go:57-79：按 cookie `language` 替换 <html lang>。
// 只接受 [A-Za-z0-9-] 且长度 2-32，避免把任意内容拼进 HTML。
function readThemeLanguageCookie(req) {
  const raw = req && req.headers ? req.headers.cookie : '';
  if (!raw) return '';
  const m = /(?:^|;\s*)language=([^;]+)/.exec(raw);
  if (!m) return '';
  let v = m[1];
  try { v = decodeURIComponent(v); } catch { /* 非法编码时保留原值 */ }
  v = v.trim().replace(/_/g, '-');
  if (v.length < 2 || v.length > 32 || !/^[A-Za-z0-9-]+$/.test(v)) return '';
  return v;
}

// 上游官方主题页字面量替换（web/public/public.go:200-241 的 strings.NewReplacer）。
// 官方主题包内没有 {{...}} 变量占位符，禁止自造占位符名；/admin、/terminal 不替换（:200-208）。
// 管理员自定义 HTML 属受信任输入，原样注入到公开主题页（R16 信任模型）；
// 未配置（空值）时保留原 HTML，避免空标题/空描述破坏现有主题。
function applyOfficialHtmlReplacements(html, req) {
  const p = (req && req.path) || '';
  if (p.startsWith('/admin') || p.startsWith('/terminal')) return html;
  const ui = db.getUiSettings();
  let out = html;
  if (ui.site_title) out = out.replace('<title>Komari Monitor</title>', `<title>${ui.site_title}</title>`);
  if (ui.site_description) out = out.replace('A simple server monitor tool.', ui.site_description);
  if (ui.custom_head) out = out.replace('</head>', ui.custom_head + '</head>');
  if (ui.custom_body) out = out.replace('</body>', ui.custom_body + '</body>');
  const lang = readThemeLanguageCookie(req);
  if (lang) {
    const forms = [
      ['<html lang="en">', `<html lang="${lang}">`],
      ["<html lang='en'>", `<html lang='${lang}'>`],
      ['<html>', `<html lang="${lang}">`]
    ];
    for (const [from, to] of forms) {
      if (out.includes(from)) { out = out.replace(from, to); break; }
    }
  }
  return out;
}

function adaptThemeHtml(html, assetDir, urlBase, req) {
  let entries;
  try { entries = new Set(fs.readdirSync(assetDir)); } catch { entries = new Set(); }
  const rewritten = html.replace(/\b(src|href)="(\/(?!\/)[^"]*)"/g, (match, attr, url) => {
    const rest = url.slice(1);
    const seg = rest.split(/[/?#]/)[0];
    return entries.has(seg) ? `${attr}="${urlBase}${rest}"` : match;
  });
  return applyOfficialHtmlReplacements(rewritten, req);
}
// 主题包根：安装目录（THEMES_DIR，随数据卷持久）优先，其次只读内置目录（public/themes）。
// 通配静态路由的 subPath 自带 dist/ 前缀，故这里必须返回包根而不是投放根。
function resolveThemeRoot(id) {
  if (typeof id !== 'string' || id === 'default') return null;
  const found = themeStore.resolveThemeDir(id);
  return found ? found.dir : null;
}
// nonce 集合由 src/theme.js 持有（同一 Set 实例，原地 clear/add），启动时按 manifest 重建。
// 主题若含内联脚本，需在 manifest 声明 diting.needsRelaxedCsp: true，勿再硬编码主题名。
const THEME_NEEDS_NONCE = themeStore.themeNonceSet;
themeStore.rebuildNonceSet();
const THEME_MIME = {
  '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.ico': 'image/x-icon', '.webp': 'image/webp',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf'
};
// 需要放宽 CSP 的主题集合：由 manifest 的 diting.needsRelaxedCsp 动态声明（见上方）。

// 审查 C5：静态资源流统一投放。此前三处裸 `fs.createReadStream(fp).pipe(res)`：
// 流错误（文件竞态删除 / 权限不足 / 读中途失败）会成为未捕获异常，客户端拿到
// 无响应（请求挂起到超时）。这里统一挂 error 处理——未发头则 500，已发头则断连。
function serveFileStream(res, fp) {
  const stream = fs.createReadStream(fp);
  stream.on('error', (err) => {
    console.error(`[static] stream error: ${fp} - ${err.message}`);
    try {
      if (res.headersSent) res.destroy();
      else res.status(500).end();
    } catch { /* 响应已销毁时忽略 */ }
  });
  return stream.pipe(res);
}

// 主题配置值只读端点（S5/F10）：主题前端 SPA 读取管理员保存的表单值。
// 必须注册在下面两个 /themes/:short(/*) 正则路由之前，否则 "config" 会被当作子路径去读文件。
app.get(/^\/themes\/([A-Za-z0-9_-]+)\/config\/?$/, (req, res) => {
  const id = req.params[0];
  if (!themeStore.isValidShort(id)) return res.status(400).json({ error: 'short_invalid' });
  if (!db.getUiSettings().public_enabled) return res.status(403).json({ error: 'public_disabled' });
  res.setHeader('Cache-Control', 'no-store, must-revalidate');
  // 与管理端 /api/admin/theme/config、公开 /api/public 的 theme_settings 同一口径：
  // 返回「manifest 默认值 + 管理员保存值」的合并结果，而非裸存储值（C6）。
  let values = db.getThemeConfig(id);
  const t = themeStore.getTheme(id);
  if (t && t.configuration) {
    const checked = validateManifest({ short: id, name: t.name, configuration: t.configuration });
    if (checked.ok && checked.value.configuration) {
      values = mergeThemeConfig(checked.value.configuration.fields, values);
    }
  }
  res.json(values);
});

// 第三方皮肤资源：用显式路由投放，不依赖 express.static 对 themes 目录的覆盖，
// 规避前置 Nginx / Docker 部署时静态目录未被代理 / 未打进镜像导致的 404。
// 主题目录名与路径均经白名单校验，杜绝路径穿越；按官方文档 /themes/{short}/... 映射主题包根目录。
// 注意：Express 4.22 的 ':id/*path' 星号通配不匹配多级路径，故用正则路由
// 精确捕获 id 与剩余子路径，支持社区主题的 SPA history 深链（如 /instance/<uuid>）。
app.get(/^\/themes\/([A-Za-z0-9_-]+)\/(.*)$/, (req, res, next) => {
  const id = req.params[0];
  const subPath = req.params[1] || '';
  const baseDir = resolveThemeRoot(id);
  if (!baseDir) return next();
  // 裸根（带尾斜杠 /themes/<id>/）：subPath 为空时 path.join(baseDir,'') 会把尾斜杠
  // 归一化掉，导致下面的 startsWith(baseDir + sep) 越界检查误判 → 404。
  // 交给紧随其后的 /themes/<id>/? 路由处理（实测社区主题根链接带尾斜杠时会 404）。
  if (!subPath) return next();
  const fp = path.join(baseDir, subPath);
  if (!fp.startsWith(baseDir + path.sep)) return res.status(404).end();
  // 真实静态资源（带后缀）：存在则返回，否则 404 交给后续处理链。
  if (path.extname(req.path)) {
    if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) return next();
    res.setHeader('Cache-Control', 'no-store, must-revalidate');
    const ext = path.extname(fp).toLowerCase();
    res.setHeader('Content-Type', THEME_MIME[ext] || 'application/octet-stream');
    return serveFileStream(res, fp);
  }
  // 无后缀深链（如 /themes/<id>/instance/<uuid>）：社区主题 SPA history 路由，
  // 回退到投放根 index.html，避免「Cannot GET」；nonce 注入对白名单主题放宽 CSP。
  const assets = themeStore.resolveThemeAssets(id);
  if (!assets) return next();
  const indexPath = path.join(assets.assetDir, 'index.html');
  if (!fs.existsSync(indexPath)) return next();
  const html = adaptThemeHtml(fs.readFileSync(indexPath, 'utf8'), assets.assetDir, assets.urlBase, req);
  res.setHeader('Cache-Control', 'no-store, must-revalidate');
  if (THEME_NEEDS_NONCE.has(id)) {
    const nonce = crypto.randomBytes(16).toString('base64');
    res.setHeader('Content-Security-Policy', themeRelaxedCsp(nonce));
    return res.send(injectNonce(html, nonce));
  }
  return res.send(html);
});

// 裸主题根路径（如 /themes/<short>）：返回主题 index.html。
app.get(/^\/themes\/([A-Za-z0-9_-]+)\/?$/, (req, res, next) => {
  const id = req.params[0];
  const assets = themeStore.resolveThemeAssets(id);
  if (!assets) return next();
  const indexPath = path.join(assets.assetDir, 'index.html');
  if (!fs.existsSync(indexPath)) return next();
  const html = adaptThemeHtml(fs.readFileSync(indexPath, 'utf8'), assets.assetDir, assets.urlBase, req);
  res.setHeader('Cache-Control', 'no-store, must-revalidate');
  if (THEME_NEEDS_NONCE.has(id)) {
    const nonce = crypto.randomBytes(16).toString('base64');
    res.setHeader('Content-Security-Policy', themeRelaxedCsp(nonce));
    return res.send(injectNonce(html, nonce));
  }
  return res.send(html);
});

// 旧初始化页（/setup.html）已由 SPA 内安装向导 /install 取代（复刻参考面板安装向导：
// 未安装时全站页面 307 进向导，安装完成后向导 API 永久禁用）。保留路径做 302 兼容跳转，
// 旧书签、文档链接与脚本输出提示仍然可达。判断依据是库中有无 Token 哈希（P0 起）。
app.get('/setup.html', (req, res) => res.redirect(302, '/install'));
app.get('/setup', (req, res) => res.redirect(302, '/install'));

// admin 路由由 SPA 接管：网络层 IP 白名单闸 + 显式返回 SPA 入口
// 正则覆盖裸 /admin 与 /admin/*（Express 4 中 /admin/* 不匹配裸 /admin）
app.get(/^\/admin(\/.*)?$/, ipWhitelist, (req, res) => {
  // 未安装：复刻参考面板 guideNoRoute——任何页面一律 307 进安装向导
  if (install.needsInstall()) return res.redirect(307, '/install');
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});
// 旧书签 / 外链兼容：/admin.html 301 到 /admin
app.get('/admin.html', (req, res) => res.redirect(301, '/admin'));
// 同源自定义 CSS 端点（M-1 修复）：以 <link> 投放而非内联 <style>，
// 既让 custom_css 在严格 CSP（style-src 'self'）下真正生效，又避免内联注入。
// 内容为落库前已清洗的版本；公开可读（仅样式，无敏感数据），并对所有访客生效。
app.get('/custom.css', (req, res) => {
  const css = sanitizeCss(db.getUiSettings().custom_css || '');
  res.setHeader('Content-Type', 'text/css; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, must-revalidate');
  res.send(css);
});

// 统一 SPA fallback：处理 / 及所有前端深链
app.get('/{*splat}', (req, res, next) => {
  // API 与显式路由已注册在前，不会落到此处
  if (req.path.startsWith('/api') || req.path.startsWith('/themes')) return next();

  // 未安装（复刻参考面板 guideNoRoute）：除向导页 /install 外，任何页面 GET 一律
  // 307 到 /install——访客首次打开任何地址都会被引导进安装向导。静态资源（带后缀）
  // 不受影响，向导页面自身可正常加载；/install 落到下方 SPA_PREFIXES 返回 Vue 入口。
  if (install.needsInstall() && req.path !== '/install' && !path.extname(req.path)) {
    return res.redirect(307, '/install');
  }

  // Vue SPA 内部路由前缀优先：这些路径不应被第三方主题吞掉
  const SPA_PREFIXES = ['/admin', '/login', '/node', '/install'];
  const isSpaRoute = SPA_PREFIXES.some(p => req.path === p || req.path.startsWith(p + '/'));

  // 支持 ?theme=<id> 预览（无需改动设置，便于调试第三方皮肤）
  const ui = db.getUiSettings();
  const theme = (req.query.theme && typeof req.query.theme === 'string')
    ? req.query.theme
    : (ui.public_theme || 'default');

  // 带后缀文件：优先尝试当前主题根目录映射，未命中再交给 express.static
  if (path.extname(req.path)) {
    if (!isSpaRoute && theme && theme !== 'default' && /^[A-Za-z0-9_-]+$/.test(theme)) {
      const assets = themeStore.resolveThemeAssets(theme);
      if (!assets) return next();
      const fp = path.join(assets.assetDir, req.path);
      // 防路径穿越（与上方 /themes/:id 显式路由的守卫一致）：req.path 原样来自请求行，
      // `?theme=<非default>` 可被任意访问者指定，join 归一化后必须仍落在投放目录内，
      // 否则可读任意带扩展名文件（活体 PoC：8 层 ../ 读出 /etc/resolv.conf）。
      if (!fp.startsWith(assets.assetDir + path.sep)) return next();
      if (fs.existsSync(fp) && !fs.statSync(fp).isDirectory()) {
        res.setHeader('Cache-Control', 'no-store, must-revalidate');
        const ext = path.extname(fp).toLowerCase();
        res.setHeader('Content-Type', THEME_MIME[ext] || 'application/octet-stream');
        return serveFileStream(res, fp);
      }
    }
    return next();
  }

  // 无后缀路径：SPA 路由直接返回 Vue 入口
  if (isSpaRoute) {
    return res.sendFile(path.join(__dirname, 'public', 'index.html'));
  }

  // 无后缀：返回主题 index.html（官方主题在 dist/ 下也按根目录 index.html 处理）
  if (theme && theme !== 'default' && /^[A-Za-z0-9_-]+$/.test(theme)) {
    const assets = themeStore.resolveThemeAssets(theme);
    const fp = assets ? path.join(assets.assetDir, 'index.html') : '';
    if (fp && fs.existsSync(fp)) {
      // 第三方社区主题页：用一次性 nonce 放宽 CSP，仅覆盖本次响应。
      // admin.html / setup.html / api 等其他路由仍走全局严格 CSP，不受影响。
      const html = adaptThemeHtml(fs.readFileSync(fp, 'utf8'), assets.assetDir, assets.urlBase, req);
      res.setHeader('Cache-Control', 'no-store, must-revalidate');
      if (THEME_NEEDS_NONCE.has(theme)) {
        const nonce = crypto.randomBytes(16).toString('base64');
        res.setHeader('Content-Security-Policy', themeRelaxedCsp(nonce));
        return res.send(injectNonce(html, nonce));
      }
      return res.send(html);
    }
  }
  // 无后缀 + 非 SPA 前缀 + default 主题（如 /nope）：同样返回 Vue 入口，由前端
  // catch-all 路由渲染统一 404 页。此前落到 Express 默认 "Cannot GET /xxx"，
  // 与 SPA 内部导航的 404 页体验割裂；未知路径本无服务端语义，统一交给前端处理。
  return res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// 禁用 JS/CSS/SVG/HTML 的浏览器/CDN 缓存，确保更新后立即生效
app.use((req, res, next) => {
  if (/\.(js|css|svg|html?)$/i.test(req.path)) {
    res.setHeader('Cache-Control', 'no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
  next();
});
const PUBLIC_DIR = path.join(__dirname, 'public');
app.use(express.static(PUBLIC_DIR, {
  // 浏览器/CDN 长缓存：仅 /assets/ —— 该目录由 server/web/scripts/clean-assets.js
  // 在每次构建前轮转（当前产物 → assets-prev → assets-prev2），是 Vite 构建产物
  // 独占目录，文件名带 content hash。
  // 其余文件（index.html、logo.png、flags/、themes/）无 hash，仍由上方中间件
  //（本文件 no-store 段）保持 no-store，避免更新后不生效。
  setHeaders(res, filePath) {
    if (filePath.startsWith(path.join(PUBLIC_DIR, 'assets') + path.sep)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.removeHeader('Pragma');
      res.removeHeader('Expires');
    }
  }
}));

// 旧版本产物回退：构建保留两代（assets-prev / assets-prev2）后，CDN 边缘或浏览器
// 缓存的旧 HTML 仍能取到对应 hash —— 因此发版不需要 CDN purge，也不需要用户配置
// 任何 token。只接受单层安全文件名，防止路径穿越。
const ASSET_PREV_DIRS = [
  path.join(PUBLIC_DIR, 'assets-prev'),
  path.join(PUBLIC_DIR, 'assets-prev2'),
];
app.use((req, res, next) => {
  if (!req.path.startsWith('/assets/')) return next();
  const rel = req.path.slice('/assets/'.length);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(rel)) return next();
  for (const dir of ASSET_PREV_DIRS) {
    const full = path.join(dir, rel);
    if (!full.startsWith(dir + path.sep)) continue;
    let st;
    try {
      st = fs.statSync(full);
    } catch {
      continue;
    }
    if (!st.isFile()) continue;
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.removeHeader('Pragma');
    res.removeHeader('Expires');
    return res.sendFile(full);
  }
  return next();
});

// 第三方社区主题兼容兜底：第三方主题硬编码以根路径
// /images/logo/* 与 /images/flags/* 取 OS logo / 国旗，而 diting 原生将其平铺在
// public/ 根（os-*.svg、flags/），目录层级不同会 404。此处仅在静态资源未命中时，
// 按当前启用主题回退到 themes/<id>/images/ 目录（那里本就含完整 logo/flags 集），
// 既满足社区主题约定，又不复制/改动 diting 原生 public/ 布局。
const KOMARI_IMAGE_PREFIXES = ['/images/logo/', '/images/flags/'];
app.use((req, res, next) => {
  const p = req.path;
  if (!KOMARI_IMAGE_PREFIXES.some(pre => p.startsWith(pre))) return next();
  const ui = db.getUiSettings();
  const theme = ui.public_theme;
  if (!theme || theme === 'default' || !/^[A-Za-z0-9_-]+$/.test(theme)) return next();
  const sub = p.slice('/images/'.length); // logo/os-x.svg 或 flags/CN.svg
  const assets = themeStore.resolveThemeAssets(theme);
  if (!assets) return next();
  const baseDir = path.join(assets.assetDir, 'images');
  const fp = path.join(baseDir, sub);
  if (!fp.startsWith(baseDir + path.sep)) return next(); // 防路径穿越
  if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) return next();
  const ext = path.extname(fp).toLowerCase();
  res.setHeader('Content-Type', THEME_MIME[ext] || 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store, must-revalidate');
  return serveFileStream(res, fp);
});

// periodic prune of old metrics
// 保留天数从后台设置动态读取（db.getRetentionDays），设置变更后下次清理自动生效。
let pruneFails = 0;
let lastRetention = 0;
function runPrune() {
  const retentionDays = db.getRetentionDays();
  if (retentionDays !== lastRetention) {
    console.log(`[prune] retention ${lastRetention}d → ${retentionDays}d`);
    lastRetention = retentionDays;
  }
  try {
    const n = db.prune(retentionDays);
    if (n > 0) console.log(`[prune] removed ${n} old metrics (retention ${retentionDays}d)`);
    // 同步清理 AI 报告（按 ai_config.log_retention_days，独立于 metrics 保留期）
    const aiRetention = db.getAiConfig().log_retention_days || 30;
    const na = db.pruneAiReports(aiRetention);
    if (na > 0) console.log(`[prune] removed ${na} old ai_reports (retention ${aiRetention}d)`);
    // 单节点分析历史共用同一保留期（§8 T17）
    const nn = db.pruneAiNodeReports(aiRetention);
    if (nn > 0) console.log(`[prune] removed ${nn} old ai_node_reports (retention ${aiRetention}d)`);
    // 审计日志独立保留期（体检 L-3）：默认 90 天，AUDIT_RETENTION_DAYS 可调（下限 7）。
    // 此前 pruneAudit 已实现且已导出但全仓无调用方 → audit_logs 无限增长，违背 90 天承诺。
    const auditDays = Math.max(7, Number(process.env.AUDIT_RETENTION_DAYS || 90));
    const nAud = db.pruneAudit(auditDays);
    if (nAud > 0) console.log(`[prune] removed ${nAud} old audit_logs (retention ${auditDays}d)`);
    // S2/F6：过期会话行清理。双条件（r1/P0-2）：① remember 长会话按 expires_at 到期删；
    // ② 旧格式行（expires_at 为空）按 last_seen + SESSION_TTL*2（倍率容错时钟抖动）删。
    // 不可再只按 ②——否则 30 天会话 24h 不活动即被删行、下次访问静默 401。
    // revoked 行一并清（其 last_seen 停留在最后活动时刻，同样会被规则覆盖）。
    const nSess = db.pruneSessions(Date.now(), Date.now() - SESSION_TTL * 2);
    if (nSess > 0) console.log(`[prune] removed ${nSess} expired sessions`);
    // F11：软删节点到期物理清理（7 天缓冲；先清状态表与缓存，再删行触发 CASCADE）。
    const nPurge = db.purgeDeletedAgents();
    if (nPurge > 0) console.log(`[prune] purged ${nPurge} soft-deleted agents`);
    pruneFails = 0;
  } catch (e) {
    console.error('[prune] error', e.message);
    pruneFails++;
    // 持续失败（每小时一次，第 3 次）才发告警，避免瞬态失败刷屏；长期不清理会导致 metrics 表无限膨胀。
    if (pruneFails >= 3) {
      alerts.sendAlert('[监控] 数据清理(prune)持续失败', `metrics 清理已连续 ${pruneFails} 次失败：${e.message}。若长期不清理，metrics 表将持续膨胀，请检查数据库权限/磁盘空间。`);
      pruneFails = 0;
    }
  }
}
// F8.6：恢复后一致性审查必须先于 prune —— prune 会按当前 retention 直接删掉
// 过期明细，而审查要先把「将删多少」算出来并提示；顺序反了用户就永远看不到预估。
// 结构完整性失败时计划要求「拒绝启动」：坏库继续跑只会写入更多不一致数据，
// 提示用户用 pre_restore_*.db 回滚。标记保留，修好后重启会再查一次。
try {
  const ra = restoreAudit.runRestoreAudit();
  if (ra && ra.fatal) {
    console.error('[restore-audit] 恢复后的数据库未通过完整性校验，拒绝启动。'
      + ' 请从 pre_restore_*.db（或 diting.sh --restore）回滚后重启。');
    process.exit(1);
  }
  if (ra) {
    const s = ra.report.summary;
    console.log(`[restore-audit] 恢复审查完成：${ra.report.backup.name || '(unknown)'}`
      + ` ok=${s.ok} warn=${s.warn} skipped=${s.skipped} fail=${s.fail}`
      + ` expired=${s.expired_rows}/${s.total_rows} orphans=${s.orphan_deleted}`
      + ` purged=${s.purged_agents} gaps=${s.traffic_gap_fixed}`);
  }
} catch (e) {
  // 审查是增强能力：自身异常不得让服务起不来。
  console.error('[restore-audit] error', e.message);
}
runPrune();
// unref：清理循环不应阻止进程退出（对集成测试尤其重要，否则测试进程会因该定时器挂起）
setInterval(runPrune, 3600 * 1000).unref();

// 汇率自动刷新（可选）：refresh 内部先看 ui_settings.billing.source，
// manual 模式直接返回、零外呼；api 模式按 24h 有效期判断，失败会退避 5 分钟。
// 启动 60s 后先试一次（给 DB 初始化留时间），之后每小时检查一次。
const fxTimer = setInterval(() => { require('./src/fx').refresh().catch(() => {}); }, 3600 * 1000);
if (fxTimer.unref) fxTimer.unref();
const fxBootTimer = setTimeout(() => { require('./src/fx').refresh().catch(() => {}); }, 60 * 1000);
if (fxBootTimer.unref) fxBootTimer.unref();

// AI Key 明文残留清理（审查修复 P1-3）：切到 AI_KEY_FROM_ENV=1 后，历史配置里的明文
// api_key 仍留在 admin_config；provider 侧已只读环境变量，但库泄露仍会暴露旧 Key。
// 只在 env 模式执行；无残留时零日志、零写入（否则每条集成测试都会产出噪音并改写配置）。
if (process.env.AI_KEY_FROM_ENV === '1') {
  try {
    if (db.clearAiApiKey()) {
      console.warn('[warn] AI_KEY_FROM_ENV=1：已清除数据库中的明文 api_key（历史残留）。');
    }
  } catch (e) {
    console.error('[warn] 清理 ai_config.api_key 失败:', e.message);
  }
}

const PORT = Number(process.env.PORT || 8081);
const server = app.listen(PORT, () => {
  console.log(`[monitor] server listening on :${PORT}`);
  alerts.start();
  ai.start();
  // S2 第一段：只折叠，不删明细、不改读取路由（灰度开关 METRICS_ROLLUP_ENABLED=0）
  rollup.start();
});

// 第三方主题兼容 WebSocket：主题通过 ws://host/api/clients 发送 "get" 获取实时快照。
// 依赖 ws 包；若未安装则降级（REST 兼容接口 /api/public、/api/nodes、/api/recent 仍可用）。
// M-5：公开快照端点无鉴权，需限制资源消耗：① 仅当 public_enabled 开启才开放；
// ② 按客户端 IP 限制并发连接数与新建速率，防资源耗尽型攻击。
const WS_MAX_CONCURRENT = 5;   // 单 IP 最大并发连接
const WS_MAX_PER_MIN = 20;     // 单 IP 每分钟最大新建连接数
// E1（SEC-02）：/api/rpc2 每连接消息级令牌桶。连接级限额挡不住「单连接高频发消息」
// （每条都触发 handleRpc，重方法可打满 worker）。阈值按真实社区主题流量校准：
// 最重的 glass 主题轮询下限 1s/次（dataUpdateInterval∈[1,60]，默认 3s）+ 60s 节点刷新
// ≈ 1.02 msg/s；purcarte 2s/次 = 0.5 msg/s；初始化突发 <10 条。burst 20 / refill 10/s
// 对最坏持续流量留 ~10 倍余量（2026-11-13 隔离实例 + headless 实测见方案 Batch E 验收）。
const WS_RPC_BURST = 20;          // 桶容量（初始化突发 + 详情页并发查询）
const WS_RPC_REFILL_PER_SEC = 10; // 每秒补充令牌数
const WS_RPC_MAX_VIOLATIONS = 100; // 累计超额次数超过即断连（正常主题永不触达）
const wsConns = new Map();     // ip -> Set(ws)
const wsHits = new Map();      // ip -> { reset, count }
// 审查 C3/C-3：计数走公共实现（惰性过期 + 淘汰最旧）；原整表 clear 定时器会把
// 60s 窗口截断到 1s，攻击者跨重置边界可得 2 倍新建配额，已移除。

// ── 公开快照共享缓存（PR-10 / 体检 Section 06）─────────────────────────────
// 原先 /api/clients（每连接 5s）、/api/clients/sse（每连接 5s）各自调用并序列化
// compat.snapshot()：N 个连接 = N 次 DB 读取 + N 次 JSON.stringify。
// 现提升到模块级，全局每 5s 只构造一次，所有消费者（WS 广播 + SSE 各自 write）复用。
let publicSnapStr = '';
setInterval(() => {
  try { publicSnapStr = JSON.stringify(compat.snapshot()); } catch { /* 保留上次快照 */ }
}, 5000).unref?.();
try { publicSnapStr = JSON.stringify(compat.snapshot()); } catch { /* 首连前构造失败则等下次定时器 */ }
function wsClientIp(req) {
  // 默认只用 TCP 源地址，不读 X-Forwarded-For——XFF 可被直连攻击者伪造，
  // 用于绕过 WebSocket 并发/速率限制。req.socket.remoteAddress 是真实连接源，不可伪造。
  // P2-3：连接来自可信反代（与 Express trust proxy 同判定，见 proxyLoopback）时才
  // 采信 X-Real-IP（本机 nginx 显式设置），兼顾反代拓扑下 per-IP 限额的公平性；
  // 不可信来源拿不到该待遇，伪造头无法绕过。
  const sock = (req.socket && req.socket.remoteAddress) || 'unknown';
  if (typeof TRUST_PROXY_RESOLVED === 'function' && TRUST_PROXY_RESOLVED(sock)) {
    const real = req.headers['x-real-ip'];
    if (real) return String(real).trim();
  }
  return sock;
}
// 共用限流函数：/api/clients 与 /api/rpc2 共享同一套并发/速率计数器
function wsRateLimit(ip) {
  if (!rateLimitTouch(wsHits, ip, 60000, WS_MAX_PER_MIN)) return false;
  let set = wsConns.get(ip);
  if (!set) { set = new Set(); wsConns.set(ip, set); }
  if (set.size >= WS_MAX_CONCURRENT) return false;
  return set;
}
try {
  const { WebSocketServer } = require('ws');

  // 单一 WebSocketServer（noServer 模式），在 upgrade 事件中按 path 分发给不同主题协议。
  // 注意：不可为 /api/clients 与 /api/rpc2 各建一个非 noServer 的 WSS 共享同一 server——
  // 那样 path 不匹配的 upgrade 会被第一个 WSS 以 HTTP 400 拒绝（ws 库默认行为），
  // 导致主题连接 /api/rpc2 失败、实时/负载数据全部拉不到。
  // maxPayload（P1-9）：匿名连接可发超大帧耗内存，限 1MiB（主题订阅/心跳远小于此），
  // 超限 ws 以 1009 关闭连接。
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

  function attachCommon(ws, req) {
    // P1-9 配套：超限帧（maxPayload）等会触发 error 事件，ws 连接上不挂监听
    // 会升级为 uncaughtException 直接崩进程；统一吞掉，由 close 事件收尾。
    ws.on('error', () => { /* 超限 1009 / 协议错误已由 close 收尾 */ });
    if (!db.getUiSettings().public_enabled) {
      try { ws.close(1008, 'public disabled'); } catch {}
      return;
    }
    const ip = wsClientIp(req);
    const set = wsRateLimit(ip);
    if (!set) {
      try { ws.close(1008, 'rate limited'); } catch {}
      return;
    }
    set.add(ws);
    return set;
  }

  // /api/clients 专用连接集合（与 /api/rpc2 隔离：后者收到 clients 快照会解析出错）。
  const clientsSockets = new Set();
  // 全局广播：替代原先「每连接一个 5s 定时器」，连接数增长时成本恒定。
  const clientsBroadcastTimer = setInterval(() => {
    if (!publicSnapStr) return;
    for (const c of clientsSockets) {
      try { c.send(publicSnapStr); } catch {}
    }
  }, 5000);
  if (clientsBroadcastTimer.unref) clientsBroadcastTimer.unref();

  // /api/clients：社区主题公开快照（发送 "get" 触发刷新）
  wss.on('connection', (ws, req, pathname) => {
    if (pathname !== '/api/clients') return;
    const set = attachCommon(ws, req);
    if (!set) return;
    // 发送共享快照字符串（零序列化成本）；空字符串表示尚未构造成功，跳过本轮
    const send = () => { if (publicSnapStr) { try { ws.send(publicSnapStr); } catch {} } };
    clientsSockets.add(ws);
    send();
    ws.on('message', () => send());
    ws.on('close', () => {
      clientsSockets.delete(ws);
      set.delete(ws);
      if (set.size === 0) wsConns.delete(wsClientIp(req));
    });
  });

  // /api/rpc2 的状态推送同样改为共享快照（PR-10）：
  // 原实现每连接每 5s 调一次 getNodesLatestStatus() + 序列化，连接数 × 全量构造。
  let statusSnapStr = '';
  const statusSnapTimer = setInterval(() => {
    try {
      statusSnapStr = JSON.stringify({ jsonrpc: '2.0', result: compat.getNodesLatestStatus(), id: null });
    } catch { /* 保留上次快照 */ }
  }, 5000);
  if (statusSnapTimer.unref) statusSnapTimer.unref();
  try {
    statusSnapStr = JSON.stringify({ jsonrpc: '2.0', result: compat.getNodesLatestStatus(), id: null });
  } catch { /* 首连前构造失败时保持空串，下次定时器再试 */ }

  // /api/rpc2：社区主题 JSON-RPC 网关
  wss.on('connection', (ws, req, pathname) => {
    if (pathname !== '/api/rpc2') return;
    const set = attachCommon(ws, req);
    if (!set) return;

    const pushStatus = () => { if (statusSnapStr) { try { ws.send(statusSnapStr); } catch {} } };
    pushStatus();

    // E1：每连接令牌桶（懒补充，无定时器）。所有入站帧都计费——含非法 JSON，
    // 否则攻击者可用解析失败帧免费耗 CPU。违规计数累计不清零：合法主题有 ~10 倍
    // 余量永不触达，只有持续滥用才会攒满断连。
    let rpcTokens = WS_RPC_BURST;
    let rpcLastRefill = Date.now();
    let rpcViolations = 0;

    ws.on('message', (data) => {
      const now = Date.now();
      rpcTokens = Math.min(WS_RPC_BURST, rpcTokens + (now - rpcLastRefill) / 1000 * WS_RPC_REFILL_PER_SEC);
      rpcLastRefill = now;
      if (rpcTokens < 1) {
        rpcViolations++;
        if (rpcViolations > WS_RPC_MAX_VIOLATIONS) {
          try { ws.close(1008, 'rate limited'); } catch {}
          return;
        }
        // id 未知（尚未解析）→ null，符合 JSON-RPC 对解析前错误的约定；
        // 主题客户端把 id=null 当推送忽略，不会误配对到正常请求。
        try { ws.send(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'rate limited' }, id: null })); } catch {}
        return;
      }
      rpcTokens -= 1;
      let msg = null;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        // 非法 JSON：msg 未解析成功，用 null id 回复，不抛出以免崩进程。
        try { ws.send(JSON.stringify({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null })); } catch {}
        return;
      }
      // 批量只在 HTTP POST /api/rpc2 支持：官方 WS 逐条 ReadJSON/WriteJSON，
      // 且主题 parseJsonRpcResponse 拒绝数组响应（方案 R9「WS 保持单条」）。
      if (Array.isArray(msg)) {
        try {
          ws.send(JSON.stringify({ jsonrpc: '2.0', error: { code: -32600, message: 'batch not supported over WebSocket' }, id: null }));
        } catch {}
        return;
      }
      // 审查 C4：handleRpc 异步化（内部重聚合走 worker 线程，不阻塞事件循环）
      Promise.resolve()
        .then(() => handleRpc(msg.method, msg.params))
        .then((result) => {
          try { ws.send(JSON.stringify({ jsonrpc: '2.0', result, id: msg.id })); } catch {}
        })
        .catch((err) => {
          try {
            ws.send(JSON.stringify({ jsonrpc: '2.0', error: { code: err.code || -32603, message: err.message || 'error' }, id: msg ? msg.id : null }));
          } catch {}
        });
    });

    // 无每连接定时器需清理（状态推送已改由模块级 statusSnapTimer 广播）
    ws.on('close', () => {
      set.delete(ws);
      if (set.size === 0) wsConns.delete(wsClientIp(req));
    });
  });

  server.on('upgrade', (req, socket, head) => {
    let pathname = req.url || '/';
    const q = pathname.indexOf('?');
    if (q >= 0) pathname = pathname.slice(0, q);
    if (pathname !== '/api/clients' && pathname !== '/api/rpc2') {
      // 非主题 WS 路径：交由其他 handler（若有），否则关闭避免悬挂。
      try { socket.destroy(); } catch {}
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, pathname);
    });
  });
  console.log('[monitor] theme-compat WebSocket (/api/clients, /api/rpc2) enabled');
} catch (e) {
  console.warn('[monitor] theme-compat WebSocket 未启用（缺少 ws 包，仅 REST 兼容可用）：', e.message);
}

// SSE 端点 /api/clients/sse：覆盖仅支持 SSE（不支持 WebSocket）的社区主题。
// 与 WebSocket /api/clients 同构：受 public_enabled 约束，每 5s 推送一次 compat.snapshot()，
// 事件格式为「data: <json>\n\n」（浏览器 EventSource 原生消费）。
//
// 审查 C1/C-2 加固：
//   C1 — 与 WS 对称地按源 IP 限制并发连接数与新建速率（此前 SSE 完全无限制，
//        未认证即可开任意条长连接，每条各持一个 5s setInterval）。
//   C-2 — 背压自保：客户端只建连不读 socket 时 Node 写缓冲持续累积，
//          write 返回 false 且缓冲超上限即断连清定时器，防单连接 OOM
//          （per-IP 并发限制对此无效，必须叠加）。
// 计数器独立于 WS（wsHits/wsConns）：避免 SSE 流量耗尽 WS 限额或相互干扰。
const SSE_MAX_CONCURRENT = 5;              // 单 IP 最大并发 SSE 连接
const SSE_MAX_PER_MIN = 20;                // 单 IP 每分钟最大新建连接数
const SSE_MAP_CAP = 10000;                 // sseHits Map 上限，防大量不同 IP 撑爆内存
const SSE_MAX_BUFFER_BYTES = 16 * 1024 * 1024; // 单连接写缓冲上限（16MB）
const sseConns = new Map();                // ip -> Set(res)
const sseHits = new Map();                 // ip -> { reset, count }
function sseRateLimit(ip) {
  const now = Date.now();
  // 惰性过期：只删过期条目，不清表——整表 clear 会把当前攻击者计数一并清零（审查 C3）
  if (sseHits.size >= SSE_MAP_CAP) {
    for (const [k, v] of sseHits) { if (now > v.reset) sseHits.delete(k); }
    if (sseHits.size >= SSE_MAP_CAP) return false; // 仍满：fail closed
  }
  let rec = sseHits.get(ip);
  if (!rec || now > rec.reset) rec = { reset: now + 60000, count: 0 };
  rec.count++;
  sseHits.set(ip, rec);
  if (rec.count > SSE_MAX_PER_MIN) return false;
  let set = sseConns.get(ip);
  if (!set) { set = new Set(); sseConns.set(ip, set); }
  if (set.size >= SSE_MAX_CONCURRENT) return false;
  return set;
}
try {
  app.get('/api/clients/sse', (req, res) => {
    if (!db.getUiSettings().public_enabled) {
      return res.status(403).json({ status: 'error', message: 'public page disabled' });
    }
    // 与 WS 一致：只用 TCP 源地址判定，不读可伪造的 X-Forwarded-For
    const ip = wsClientIp(req);
    const set = sseRateLimit(ip);
    if (!set) {
      return res.status(429).json({ status: 'error', message: 'too many sse connections' });
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no' // 禁用 Nginx 缓冲，确保实时推送
    });
    // PR-10：复用模块级共享快照，不再每连接独立序列化（N 连接 = N 次构造）
    let timer = null;
    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (timer) clearInterval(timer);
      set.delete(res);
      if (set.size === 0) sseConns.delete(ip);
    };
    const send = () => {
      if (closed || res.writableEnded || !publicSnapStr) return;
      let ok;
      try { ok = res.write('data: ' + publicSnapStr + '\n\n'); } catch { ok = false; }
      // 背压：write 返回 false 且 socket 缓冲超上限 → 客户端不读，断连自保
      if (!ok && res.socket && res.socket.writableLength > SSE_MAX_BUFFER_BYTES) {
        try { res.destroy(); } catch {}
        cleanup();
      }
    };
    send();
    timer = setInterval(send, 5000);
    req.on('close', cleanup);
    res.on('close', cleanup); // 双保险：req/res 的 close 时序在不同 Node 版本有差异
    set.add(res);
  });
  console.log('[monitor] theme-compat SSE /api/clients/sse enabled (per-ip limit + backpressure)');
} catch (e) {
  console.warn('[monitor] theme-compat SSE 未启用：', e.message);
}

// ---- 统一错误处理 ----
// 必须注册在所有路由/中间件之后：Express 的 next(err) 只会查找「之后注册」的错误中间件，
// 而本文件中 WebSocket(≈407 行起) 与 SSE(≈509 行起) 都注册在 app.listen 之后，
// 所以这里放在文件末尾才能覆盖全部路由。
// 覆盖三类：① express.json 非法 JSON ② 超过 16kb 负载 ③ asyncHandler 转发的 rejection / 同步 throw。
// 安全约束：绝不把 err.stack / err.message 返回客户端（信息泄露），只落地日志。
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  console.error('[error]', req.method, req.originalUrl, '->', err && err.message);
  if (err && (err.type === 'entity.parse.failed' || err instanceof SyntaxError)) {
    return res.status(400).json({ error: 'invalid json' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'payload too large' });
  }
  res.status(500).json({ error: 'internal error' });
});

// 导出 app / server 供集成测试（supertest）使用。被 require 时若未设置 PORT
// 仍会监听默认 8081，故测试必须在 require 前置 process.env.PORT = '0' 取随机端口。
module.exports = { app, server };
