'use strict';
// ============================================================
// 集成测试：对真实 Express app 发 HTTP 请求（supertest）。
//
// 运行前提（必须在 require('../server') 之前设置）：
//   1. PORT=0            —— 随机端口，避免与 systemd 服务(8081)冲突；dotenv 不会覆盖已设 env
//   2. ADMIN_ALLOW_HTTP=1 —— 绕过 requireProto 的 HTTPS 强制（仅测试环境）
//   3. ADMIN_TOKEN / READONLY_TOKEN —— 测试专用凭证（覆盖 .env 同名项）
//   4. DB_PATH 指向 /tmp 临时库 —— 绝不触碰生产 monitor.db
//
// 回归护栏：本文件锚定三条关键修复的行为——
//   统一错误中间件（400 JSON / 413）、getPublicBaseUrl 显式化（400 server_url_not_configured）、
//   鉴权矩阵（adminOnly / adminOrReadonly / metrics Bearer）。
// ============================================================

process.env.PORT = '0';
process.env.ADMIN_ALLOW_HTTP = '1';
process.env.ADMIN_TOKEN = 'itest-admin-token-0123456789abcdef';
process.env.READONLY_TOKEN = 'itest-readonly-token-0123456789abcdef';
process.env.DB_PATH = '/tmp/diting-integration-test.db';

const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const request = require('supertest');

// 必须在 require('../server') 之前清理上次残留的库文件：
// db.js 在 require 链中就会打开 DB，若之后才 unlink，写入会落到已断链的 inode 上
// 并报「attempt to write a readonly database」。
for (const suffix of ['', '-journal', '-wal', '-shm']) {
  try { fs.unlinkSync(process.env.DB_PATH + suffix); } catch { /* 不存在则忽略 */ }
}

// require 即构建 app 并以随机端口 listen（回调里启动的 alerts/ai 定时器均已 unref）
const { app, server } = require('../server');
const alerts = require('../src/alerts');
const ai = require('../src/ai');

const ADMIN = { 'X-Admin-Token': process.env.ADMIN_TOKEN, 'X-Forwarded-Proto': 'https' };
const READONLY = { 'X-Readonly-Token': process.env.READONLY_TOKEN, 'X-Forwarded-Proto': 'https' };

after(async () => {
  // 释放定时器与连接，让测试进程能自然退出（node --test 会等待 event loop 清空）
  alerts.stop();
  ai.stop();
  try { server.closeAllConnections?.(); } catch { /* 旧版 Node 无此 API */ }
  try { await new Promise((r) => server.close(r)); } catch { /* 已关闭 */ }
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    try { fs.unlinkSync(process.env.DB_PATH + suffix); } catch { /* 忽略 */ }
  }
});

// ---- 公开接口 ----

test('GET /api/public/agents 返回 200 与数组', async () => {
  const res = await request(app).get('/api/public/agents');
  assert.strictEqual(res.status, 200);
  assert.ok(Array.isArray(res.body), '应为数组');
});

// ---- 鉴权矩阵 ----

test('P1：网络无效轮仍写 NULL 速率与心跳，但不推进流量基线', async () => {
  const a = db.createAgent({ name: 'itest-net-invalid' });
  const auth = { 'X-Agent-ID': a.id, Authorization: `Bearer ${a.token}` };
  const base = {
    cpu: 7, mem_used: 1, mem_total: 2, mem_pct: 50,
    os: 'Linux', hostname: 'itest-net-invalid', month_rotate: 0,
  };
  const first = await request(app).post('/api/report').set(auth).set('X-Forwarded-Proto', 'https')
    .send(Object.assign({}, base, { net_rx: 1000, net_tx: 500, net_rx_rate: 10, net_tx_rate: 5, net_epoch: 'boot-a/abc' }));
  assert.strictEqual(first.status, 200);
  const seenBefore = db.getAgent(a.id).last_seen;

  const failed = await request(app).post('/api/report').set(auth).set('X-Forwarded-Proto', 'https')
    .send(Object.assign({}, base, {
      net_valid: false, net_rx: 0, net_tx: 0, net_rx_rate: 0, net_tx_rate: 0, net_epoch: '',
    }));
  assert.strictEqual(failed.status, 200);
  const metric = db.getLatestMetric(a.id);
  assert.strictEqual(metric.net_rx_rate, null);
  assert.strictEqual(metric.net_tx_rate, null);
  assert.strictEqual(metric.net_rx_month, 1000);
  assert.strictEqual(metric.net_tx_month, 500);
  assert.strictEqual(metric.cpu, 7);
  assert.ok(db.getAgent(a.id).last_seen >= seenBefore, '无效轮仍须更新心跳');

  const detail = await request(app).get(`/api/v1/nodes/${a.id}`);
  assert.strictEqual(detail.status, 200);
  assert.strictEqual(detail.body.data.realtime.network.down, null);
  assert.strictEqual(detail.body.data.realtime.network.up, null);
  const history = await request(app).get(`/api/v1/nodes/${a.id}/metrics?hours=1&max_points=100`);
  assert.strictEqual(history.status, 200);
  assert.ok(history.body.data.points.length >= 1);
  const point = history.body.data.points.find((p) => p.ts === new Date(metric.ts).toISOString());
  assert.ok(point, '最新无效轮应出现在历史响应中');
  assert.strictEqual(point.net_rx_rate, null);
  assert.strictEqual(point.net_tx_rate, null);

  const recovered = await request(app).post('/api/report').set(auth).set('X-Forwarded-Proto', 'https')
    .send(Object.assign({}, base, { net_rx: 1200, net_tx: 700, net_rx_rate: 20, net_tx_rate: 10, net_epoch: 'boot-a/abc' }));
  assert.strictEqual(recovered.status, 200);
  assert.strictEqual(db.getLatestMetric(a.id).net_rx_month, 1200);
  assert.strictEqual(db.getLatestMetric(a.id).net_tx_month, 700);
});

test('POST /api/login 错误 Token → 401 invalid credentials（与密码通道统一防枚举）', async () => {
  const res = await request(app)
    .post('/api/login')
    .set('X-Forwarded-Proto', 'https')
    .send({ token: 'wrong-token' });
  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.body.error, 'invalid credentials');
});

test('POST /api/login 正确 Token → 200 并下发 HttpOnly+SameSite=Strict Cookie', async () => {
  const res = await request(app)
    .post('/api/login')
    .set('X-Forwarded-Proto', 'https')
    .send({ token: process.env.ADMIN_TOKEN });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.ok, true);
  const cookie = res.headers['set-cookie'].join(';');
  assert.match(cookie, /hm_session=/);
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Strict/i);
});

test('POST /api/agents 无凭证 → 401（不创建资源）', async () => {
  const res = await request(app)
    .post('/api/agents')
    .set('X-Forwarded-Proto', 'https')
    .send({ name: 'no-auth-agent' });
  assert.strictEqual(res.status, 401);
});

test('GET /api/agents 只读 Token → 200（adminOrReadonly）', async () => {
  const res = await request(app).get('/api/agents').set(READONLY);
  assert.strictEqual(res.status, 200);
  assert.ok(Array.isArray(res.body));
});

test('GET /metrics 无 Authorization → 401', async () => {
  const res = await request(app).get('/metrics');
  assert.strictEqual(res.status, 401);
});

// ---- P1-2 回归护栏：服务器地址未显式配置时拒绝生成安装命令 ----

test('POST /api/agents 已登录但未配置服务器地址 → 400 server_url_not_configured', async () => {
  delete process.env.PUBLIC_URL; // getPublicBaseUrl 在请求时读取，require 后清除 .env 可能带入的值
  const res = await request(app)
    .post('/api/agents')
    .set(ADMIN)
    .send({ name: 'itest-agent' });
  assert.strictEqual(res.status, 400);
  assert.strictEqual(res.body.error, 'server_url_not_configured');
});

test('GET /api/agents/:id/commands 未配置服务器地址 → 400 server_url_not_configured', async () => {
  const res = await request(app).get('/api/agents/some-id/commands').set(ADMIN);
  assert.strictEqual(res.status, 400);
  assert.strictEqual(res.body.error, 'server_url_not_configured');
});

// ---- P0-2 回归护栏：统一错误中间件 ----

test('非法 JSON → 400 application/json（而非默认 HTML 页）', async () => {
  const res = await request(app)
    .post('/api/login')
    .set('Content-Type', 'application/json')
    .set('X-Forwarded-Proto', 'https')
    .send('{bad json');
  assert.strictEqual(res.status, 400);
  assert.match(res.headers['content-type'], /application\/json/);
  assert.strictEqual(res.body.error, 'invalid json');
});

test('超过 16kb 的请求体 → 413 payload too large', async () => {
  const res = await request(app)
    .post('/api/login')
    .set('Content-Type', 'application/json')
    .set('X-Forwarded-Proto', 'https')
    .send(`{"x":"${'a'.repeat(20000)}"}`);
  assert.strictEqual(res.status, 413);
  assert.strictEqual(res.body.error, 'payload too large');
});

// ---- P2-6 回归护栏：注销后旧会话被服务端吊销（而非仅清 Cookie）----

test('logout 后旧 Cookie 立即失效（服务端吊销水位线）', async () => {
  const login = await request(app)
    .post('/api/login')
    .set('X-Forwarded-Proto', 'https')
    .send({ token: process.env.ADMIN_TOKEN });
  assert.strictEqual(login.status, 200);
  const cookie = login.headers['set-cookie'];

  // 登录态可用
  const before = await request(app).get('/api/agents').set('Cookie', cookie).set('X-Forwarded-Proto', 'https');
  assert.strictEqual(before.status, 200);

  // 注销（默认吊销全部会话）
  const out = await request(app).post('/api/logout').set('Cookie', cookie);
  assert.strictEqual(out.status, 200);
  assert.strictEqual(out.body.revoked, true);

  // 旧 Cookie 立即 401 —— 这是「注销无效期」修复的核心断言
  const afterLogout = await request(app).get('/api/agents').set('Cookie', cookie).set('X-Forwarded-Proto', 'https');
  assert.strictEqual(afterLogout.status, 401);

  // 重新登录后恢复正常（确认吊销只影响水位线之前的会话）
  const relogin = await request(app)
    .post('/api/login')
    .set('X-Forwarded-Proto', 'https')
    .send({ token: process.env.ADMIN_TOKEN });
  assert.strictEqual(relogin.status, 200);
  const ok = await request(app).get('/api/agents')
    .set('Cookie', relogin.headers['set-cookie'])
    .set('X-Forwarded-Proto', 'https');
  assert.strictEqual(ok.status, 200);
});

// ---- H-01/H-04 回归护栏：公开数据边界 ----

const db = require('../src/db');

// 造一个带业务字段与 probes 的节点，供下面几条断言使用
const bizAgent = db.createAgent('itest-biz-agent');
db.updateAgent(bizAgent.id, {
  name: 'itest-biz-agent', merchant: 'ACME 云', note: '内部备注：勿外传',
  expire_at: '2030-01-01', monthly_quota_gb: 500, price: 99, billing_cycle: 30, currency: '¥'
});
// 直接写全列（insertMetric 是 named 绑定，缺列会以 undefined 触发 SQLite 绑定报错）
db.insertMetric(bizAgent.id, {
  ts: Date.now(),
  cpu: 10, mem_used: 100, mem_total: 1000, mem_pct: 10,
  disk_used: 1, disk_total: 2, disk_pct: 50, process_count: 0,
  load1: 0.1, load5: 0.2, load15: 0.3,
  net_rx_rate: 1, net_tx_rate: 2, net_rx_month: 3, net_tx_month: 4,
  uptime: 100, temp: null, swap_used: 0, swap_total: 0, swap_pct: 0,
  disk_r_rate: 0, disk_w_rate: 0,
  // 与 validateReport 落库格式一致：对象而非数组
  probes: JSON.stringify({ '移动': { ms: 12, ok: true, loss: 0, type: 'http', code: 200, cert_days: 30 } }),
  disks: '[]'
});

const withUi = async (patch, fn) => {
  const ui = db.getUiSettings();
  db.setUiSettings(Object.assign({}, ui, patch));
  try { return await fn(); } finally { db.setUiSettings(ui); }
};

test('P1：POST /api/report 用服务端累加器覆盖 metrics 月流量', async () => {
  const a = db.createAgent({ name: 'itest-traffic-report' });
  const auth = { 'X-Agent-ID': a.id, Authorization: `Bearer ${a.token}` };
  const base = {
    cpu: 1, mem_used: 1, mem_total: 2, mem_pct: 50,
    net_rx_rate: 0, net_tx_rate: 0, net_rx_month: 0, net_tx_month: 0,
    os: 'Linux', hostname: 'itest-traffic-report'
  };
  const first = await request(app).post('/api/report').set(auth).set('X-Forwarded-Proto', 'https')
    .send(Object.assign({}, base, { net_rx: 1000, net_tx: 500, month_rotate: 0 }));
  assert.strictEqual(first.status, 200);
  let m = db.getLatestMetric(a.id);
  assert.strictEqual(m.net_rx_month, 1000);
  assert.strictEqual(m.net_tx_month, 500);

  const second = await request(app).post('/api/report').set(auth).set('X-Forwarded-Proto', 'https')
    .send(Object.assign({}, base, { net_rx: 1600, net_tx: 800, month_rotate: 0 }));
  assert.strictEqual(second.status, 200);
  m = db.getLatestMetric(a.id);
  assert.strictEqual(m.net_rx_month, 1600, 'cumulative 应等于最新绝对计数器');
  assert.strictEqual(m.net_tx_month, 800);
  db.flushTraffic();
  const st = db.db.prepare('SELECT * FROM traffic_state WHERE agent_id=?').get(a.id);
  assert.strictEqual(st.used_rx, 1600);
  assert.strictEqual(st.cycle_key, 'cumulative');
});

test('P3：agents API 透出 month_rotate/has_counter，PUT 支持三态更新', async () => {
  const a = db.createAgent({ name: 'itest-p3-agent' });
  const auth = { 'X-Agent-ID': a.id, Authorization: `Bearer ${a.token}` };

  let res = await request(app).get('/api/agents').set(READONLY);
  let row = res.body.find((x) => x.id === a.id);
  assert.ok(row, 'GET /api/agents 应包含新 agent');
  assert.strictEqual(row.month_rotate, null);
  assert.strictEqual(row.has_counter, false);

  const report = await request(app).post('/api/report').set(auth).set('X-Forwarded-Proto', 'https')
    .send({ cpu: 1, mem_total: 1, net_rx_rate: 0, net_tx_rate: 0, net_rx_month: 0, net_tx_month: 0, net_rx: 100, net_tx: 50, month_rotate: 0 });
  assert.strictEqual(report.status, 200);

  res = await request(app).get('/api/agents').set(READONLY);
  row = res.body.find((x) => x.id === a.id);
  assert.strictEqual(row.has_counter, true, '上报绝对计数器后 has_counter 应为 true');

  res = await request(app).get('/api/public/agents');
  row = res.body.find((x) => x.id === a.id);
  assert.ok(row, '公开 agents 应包含该节点');
  assert.strictEqual(row.has_counter, true);
  assert.strictEqual(row.month_rotate, null);

  res = await request(app).put(`/api/agents/${a.id}`).set(ADMIN).send({ name: 'itest-p3-agent', month_rotate: 15 });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(db.getAgent(a.id).month_rotate, 15);

  res = await request(app).put(`/api/agents/${a.id}`).set(ADMIN).send({ name: 'itest-p3-agent' });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(db.getAgent(a.id).month_rotate, 15, '未携带 month_rotate 不得改写原值');

  res = await request(app).put(`/api/agents/${a.id}`).set(ADMIN).send({ name: 'itest-p3-agent', month_rotate: null });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(db.getAgent(a.id).month_rotate, null, '显式 null 应清除 UI 覆盖');

  res = await request(app).put(`/api/agents/${a.id}`).set(ADMIN).send({ name: 'itest-p3-agent', month_rotate: 32 });
  assert.strictEqual(res.status, 400);
});

test('P3：compat/v1 traffic_limit 使用 GiB 换算', async () => {
  const a = db.createAgent({ name: 'itest-gib' });
  db.updateAgent(a.id, { name: 'itest-gib', monthly_quota_gb: 2 });

  let res = await request(app).get('/api/nodes');
  let node = res.body.data.find((n) => n.uuid === a.id);
  assert.ok(node, '/api/nodes 应包含该节点');
  assert.strictEqual(node.traffic_limit, 2 * 1024 * 1024 * 1024);

  res = await request(app).get('/api/v1/nodes');
  node = res.body.data.find((n) => n.uuid === a.id);
  assert.ok(node, '/api/v1/nodes 应包含该节点');
  assert.strictEqual(node.traffic_limit, 2 * 1024 * 1024 * 1024);
});

test('P4：一键安装命令贯通 MONTH_ROTATE', async () => {
  const a = db.createAgent({ name: 'itest-p4-install' });
  db.updateAgent(a.id, { name: 'itest-p4-install', month_rotate: 7 });

  await withUi({ agent_server_url: 'https://agent.example.com' }, async () => {
    const res = await request(app).get(`/api/agents/${a.id}/commands`).set(ADMIN);
    assert.strictEqual(res.status, 200);
    const install = res.body.install;
    assert.strictEqual(install.month_rotate, 7);
    assert.ok(install.native_cmd.includes('--month-rotate 7'), 'native_cmd 应带 --month-rotate');
    assert.ok(install.docker_cmd.includes('-e MONTH_ROTATE=7'), 'docker_cmd 应带 MONTH_ROTATE env');
    assert.ok(install.windows_cmd.includes('-MonthRotate 7'), 'windows_cmd 应带 -MonthRotate');
  });
});

test('参考面板 REST 外壳：/api/records/load 结果包在 data 里', async () => {
  const res = await request(app).get('/api/records/load?hours=1');
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.status, 'success');
  // 与 ping 同口径：React 系主题读 resp.data.records，顶层结构会让负载图恒「暂无数据」。
  assert.ok(res.body.data, '应含 data 外壳');
  assert.ok(Array.isArray(res.body.data.records), 'records 应为数组');
  assert.strictEqual(typeof res.body.data.count, 'number');
});

test('M-01：/api/records/ping 能解析对象格式 probes（此前恒返回空）', async () => {
  const res = await request(app).get('/api/records/ping?hours=1');
  assert.strictEqual(res.status, 200);
  // 参考面板 REST 标准外壳：结果必须包在 data 里（React 系主题读 resp.data.records）
  assert.ok(res.body.data, '应含 data 外壳');
  assert.ok(res.body.data.records.length >= 1, 'records 不应为空');
  assert.ok(res.body.data.tasks.some((t) => t.name === '移动'), 'tasks 应包含「移动」');
  const rec = res.body.data.records.find((r) => r.value === 12);
  assert.ok(rec, '应存在 value=12 的延迟记录');
});

// 主题延迟图可能同时读 REST(/records/ping) 与 RPC(getPublicPingTasks/queryMetrics)：
// 两侧 task id 口径必须完全相同，否则主题里永远关联不上（此前 REST 用 1/2/3 顺序 id，
// RPC 用哈希 id，正是延迟图恒空的一个原因）。
test('task id 同源：/api/records/ping 的 id 与 RPC 探针任务一致', async () => {
  const { probeTaskId } = require('../src/compat-metrics');
  const res = await request(app).get('/api/records/ping?hours=1');
  assert.strictEqual(res.status, 200);
  const t = res.body.data.tasks.find((x) => x.name === '移动');
  assert.ok(t, 'tasks 应包含「移动」');
  assert.strictEqual(t.id, probeTaskId('移动'), 'REST 侧必须用与 RPC 相同的稳定哈希 id');
  assert.ok(
    res.body.data.records.some((r) => r.task_id === t.id),
    'records 的 task_id 必须与 tasks.id 对齐',
  );
});

// F4 收口：compat 层除 type/code 外也要透传 cert_days（社区主题消费时可显示证书到期）。
test('F4：/api/records/ping 的 tasks 透传 type/code/cert_days', async () => {
  const res = await request(app).get('/api/records/ping?hours=1');
  assert.strictEqual(res.status, 200);
  const t = res.body.data.tasks.find((x) => x.name === '移动');
  assert.ok(t, 'tasks 应包含「移动」');
  assert.strictEqual(t.type, 'http', 'type 应透传');
  assert.strictEqual(t.code, 200, 'code 应透传');
  assert.strictEqual(t.cert_days, 30, 'cert_days 应透传（F4 收口项）');
});

test('H-04：public_enabled=false 时 /api/v1/nodes 与 /api/public/agents 同步 403', async () => {
  await withUi({ public_enabled: false }, async () => {
    const v1 = await request(app).get('/api/v1/nodes');
    assert.strictEqual(v1.status, 403);
    assert.strictEqual(v1.body.message, 'public page disabled');
    const pub = await request(app).get('/api/public/agents');
    assert.strictEqual(pub.status, 403);
  });
  // 恢复后可用
  const back = await request(app).get('/api/v1/nodes');
  assert.strictEqual(back.status, 200);
});

test('H-01：public_show_business=false 时公开接口不再透出业务字段', async () => {
  // 默认（true）应包含业务字段
  const on = await request(app).get('/api/public/agents');
  const withBiz = on.body.find((a) => a.id === bizAgent.id);
  assert.strictEqual(withBiz.merchant, 'ACME 云');
  assert.strictEqual(withBiz.note, '内部备注：勿外传');

  await withUi({ public_show_business: false }, async () => {
    const pub = await request(app).get('/api/public/agents');
    const a = pub.body.find((x) => x.id === bizAgent.id);
    assert.ok(a, '节点本身仍应可见');
    for (const k of ['merchant', 'expire_at', 'note', 'monthly_quota_gb', 'price', 'billing_cycle', 'currency']) {
      assert.strictEqual(a[k], undefined, `${k} 不应出现在公开响应中`);
    }
    const v1 = await request(app).get('/api/v1/nodes');
    const n = v1.body.data.find((x) => x.uuid === bizAgent.id);
    assert.strictEqual(n.remark, null);
    assert.strictEqual(n.expired_at, null);
    assert.strictEqual(n.traffic_limit, 0);
  });
});

// ---- H-02 配套：客户端 IP 诊断接口（后台设置页据此排障）----

test('GET /api/client-ip 未登录 → 401', async () => {
  const res = await request(app).get('/api/client-ip').set('X-Forwarded-Proto', 'https');
  assert.strictEqual(res.status, 401);
});

test('GET /api/client-ip 返回服务端识别到的 IP 与 trust proxy 配置', async () => {
  const res = await request(app).get('/api/client-ip').set(ADMIN);
  assert.strictEqual(res.status, 200);
  assert.ok(typeof res.body.ip === 'string' && res.body.ip.length > 0);
  // 默认收紧为 loopback（H-02）：不再信任任意来源的 X-Forwarded-*
  assert.strictEqual(String(res.body.trust_proxy), 'loopback');
});

test('白名单配错时 /api/client-ip 仍可用（排障入口不受白名单拦截）', async () => {
  await withUi({ admin_allow_ips: '203.0.113.9' }, async () => {
    // 普通管理接口被白名单拒绝
    const blocked = await request(app).get('/api/agents').set(ADMIN);
    assert.strictEqual(blocked.status, 403);
    // 诊断接口仍返回 200，管理员据此看清自己被识别成哪个 IP
    const diag = await request(app).get('/api/client-ip').set(ADMIN);
    assert.strictEqual(diag.status, 200);
    assert.ok(diag.body.ip);
  });
});

test('白名单开启时公开只读端点仍可访问（/api/public、/api/task/ping）', async () => {
  await withUi({ admin_allow_ips: '203.0.113.9' }, async () => {
    // 管理面仍被拦截，确认白名单确实生效（放行没有扩大成全放行）
    const blocked = await request(app).get('/api/agents').set(ADMIN);
    assert.strictEqual(blocked.status, 403);

    // app.use('/api') 内 req.path 是精确的 '/public'；此前只放行 '/public/' 前缀，
    // 导致第三方主题初始化拿不到 theme_settings（收口验证发现的 F1）。
    const pub = await request(app).get('/api/public');
    assert.strictEqual(pub.status, 200, '/api/public 不得被管理 IP 白名单拦截');
    assert.strictEqual(pub.body.status, 'success');
    assert.ok('theme_settings' in pub.body.data, '主题设置字段必须可达');

    // Phase 0+1 新增端点同样在放行清单
    const tasks = await request(app).get('/api/task/ping');
    assert.strictEqual(tasks.status, 200);
    assert.ok(Array.isArray(tasks.body.data));
  });
});
