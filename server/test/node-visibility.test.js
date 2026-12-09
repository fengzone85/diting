'use strict';
// ============================================================
// 节点公开可见性（hidden）集成测试。
//
// 语义：hidden=1 的节点从全部游客出口消失（/api/public/*、兼容层、/api/v1），
// 但后台列表、告警、AI 与计费仍可见/可用（后台走 getAgents()/getMonitoredAgents()）。
//
// 运行前提与 integration.api.test.js 一致：PORT=0 / ADMIN_ALLOW_HTTP=1 /
// 测试 Token / /tmp 临时库；必须在 require('../server') 之前设置。
// ============================================================

process.env.PORT = '0';
process.env.ADMIN_ALLOW_HTTP = '1';
process.env.ADMIN_TOKEN = 'nvis-admin-token-0123456789abcdef';
process.env.READONLY_TOKEN = 'nvis-readonly-token-0123456789abcdef';
process.env.DB_PATH = '/tmp/diting-node-visibility-test.db';

const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const request = require('supertest');

for (const suffix of ['', '-journal', '-wal', '-shm']) {
  try { fs.unlinkSync(process.env.DB_PATH + suffix); } catch { /* 不存在则忽略 */ }
}

const { app, server } = require('../server');
const db = require('../src/db');
const alerts = require('../src/alerts');
const ai = require('../src/ai');

const ADMIN = { 'X-Admin-Token': process.env.ADMIN_TOKEN, 'X-Forwarded-Proto': 'https' };
const rpc = (method, params = {}) => request(app)
  .post('/api/rpc2')
  .send({ jsonrpc: '2.0', id: 1, method, params })
  .then((r) => r.body.result);

// 节点 A 公开、B 隐藏；另建一个 pending 节点验证旧行为一致性。
const a = db.createAgent({ name: 'visible-a' });
const b = db.createAgent({ name: 'hidden-b' });
const p = db.createAgent({ name: 'pending-p', pending: true });
db.updateAgent(b.id, { name: 'hidden-b', hidden: 1 });

// 写入一条近期指标，保证迷你图/明细有数据可查（否则「过滤生效」与「本来没数据」不可区分）。
const now = Date.now();
for (const id of [a.id, b.id]) {
  db.insertMetric(id, {
    ts: now - 1000,
    cpu: 10, mem_used: 1024, mem_total: 2048, mem_pct: 50,
    disk_used: 1024, disk_total: 2048, disk_pct: 50,
    load1: 0.1, load5: 0.1, load15: 0.1,
    net_rx_rate: 0, net_tx_rate: 0, net_rx_month: 0, net_tx_month: 0,
    uptime: 100, process_count: 1,
  });
}

after(async () => {
  alerts.stop();
  ai.stop();
  try { server.closeAllConnections?.(); } catch { /* 旧版 Node 无此 API */ }
  try { await new Promise((r) => server.close(r)); } catch { /* 已关闭 */ }
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    try { fs.unlinkSync(process.env.DB_PATH + suffix); } catch { /* 忽略 */ }
  }
});

test('公开概览只统计可见节点（hidden/pending 均排除）', async () => {
  const res = await request(app).get('/api/public/overview');
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.total, 1);
  assert.strictEqual(res.body.groups.reduce((n, g) => n + g.total, 0), 1);
});

test('公开列表不含隐藏与待确认节点', async () => {
  const res = await request(app).get('/api/public/agents');
  assert.strictEqual(res.status, 200);
  const ids = res.body.map((x) => x.id);
  assert.deepStrictEqual(ids, [a.id]);
});

test('公开迷你图不含隐藏节点的序列', async () => {
  const res = await request(app).get('/api/public/agents/sparklines?range=1h');
  assert.strictEqual(res.status, 200);
  assert.ok(Object.prototype.hasOwnProperty.call(res.body, a.id), '可见节点应有序列');
  assert.ok(!Object.prototype.hasOwnProperty.call(res.body, b.id), '隐藏节点不得出现');
});

test('隐藏节点的公开详情子接口一律 404', async () => {
  for (const path of ['probes?range=1h', 'online-history', 'disk-trend']) {
    const res = await request(app).get(`/api/public/agents/${b.id}/${path}`);
    assert.strictEqual(res.status, 404, `${path} 应 404`);
  }
});

test('待确认节点的公开详情同样 404（旧行为缺口一并收口）', async () => {
  const res = await request(app).get(`/api/public/agents/${p.id}/probes?range=1h`);
  assert.strictEqual(res.status, 404);
});

test('兼容层 REST：列表、单节点与记录均不含隐藏节点', async () => {
  const nodes = await request(app).get('/api/nodes');
  assert.deepStrictEqual(nodes.body.data.map((x) => x.uuid || x.id), [a.id]);

  const node = await request(app).get(`/api/node/${b.id}`);
  assert.strictEqual(node.body.status, 'error');

  const recent = await request(app).get(`/api/recent/${b.id}`);
  assert.deepStrictEqual(recent.body.data, []);

  const load = await request(app).get(`/api/records/load?uuid=${b.id}`);
  assert.strictEqual(load.body.data.count, 0);

  const ping = await request(app).get(`/api/records/ping?uuid=${b.id}`);
  assert.strictEqual(ping.body.data.count, 0);
});

test('v1：列表与单节点均不含隐藏节点', async () => {
  const list = await request(app).get('/api/v1/nodes');
  assert.deepStrictEqual(list.body.data.map((x) => x.uuid), [a.id]);

  for (const path of ['', '/metrics?hours=1', '/records?hours=1', '/capability']) {
    const res = await request(app).get(`/api/v1/nodes/${b.id}${path}`);
    assert.strictEqual(res.status, 404, `${path || '/'} 应 404`);
  }
});

test('JSON-RPC：节点列表与按 uuid 取记录均不含隐藏节点', async () => {
  const nodes = await rpc('common:getNodes');
  assert.deepStrictEqual(Object.keys(nodes), [a.id]);

  const info = await rpc('public:getNodesInformation');
  assert.ok(!Object.prototype.hasOwnProperty.call(info, b.id));

  const records = await rpc('public:getRecordsByUUID', { uuid: b.id, hours: 1 });
  assert.ok(!JSON.stringify(records).includes(b.id), '记录响应不得出现隐藏节点 id');
});

test('后台列表仍包含隐藏节点且带 hidden=1', async () => {
  const res = await request(app).get('/api/agents').set(ADMIN);
  assert.strictEqual(res.status, 200);
  const row = res.body.find((x) => x.id === b.id);
  assert.ok(row, '后台应能看到隐藏节点');
  assert.strictEqual(Number(row.hidden), 1);
});

test('取消隐藏后公开出口恢复可见（负向对照）', async () => {
  const put = await request(app)
    .put(`/api/agents/${b.id}`)
    .set(ADMIN)
    .send({ name: 'hidden-b', hidden: false });
  assert.strictEqual(put.status, 200);

  const list = await request(app).get('/api/public/agents');
  assert.ok(list.body.some((x) => x.id === b.id), '取消隐藏后应恢复公开');

  const back = await request(app).put(`/api/agents/${b.id}`).set(ADMIN).send({ name: 'hidden-b', hidden: true });
  assert.strictEqual(back.status, 200);
});
