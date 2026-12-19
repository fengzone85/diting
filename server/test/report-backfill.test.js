'use strict';
// ============================================================
// 短缓冲补传（report-backfill）集成测试。
//
// 覆盖：补传时间戳、幂等去重、窗口校验、月流量反推、traffic_state 不被修改、
// 实时扁平上报不受影响。
// ============================================================

process.env.PORT = '0';
process.env.ADMIN_ALLOW_HTTP = '1';
process.env.ADMIN_TOKEN = 'rb-admin-token-0123456789abcdef';
process.env.DB_PATH = '/tmp/diting-report-backfill-test.db';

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
const { monthAtSample, MAX_AGE_MS } = require('../src/report-backfill');

const a = db.createAgent({ name: 'backfill-node' });
const auth = { 'X-Agent-ID': a.id, Authorization: `Bearer ${a.token}` };
const report = (body) => request(app).post('/api/report').set(auth).set('X-Forwarded-Proto', 'https').send(body);
const backfill = (ts, sample) => report({ backfill: { ts, sample } });

const base = (over = {}) => Object.assign({
  cpu: 7, mem_used: 1, mem_total: 2, mem_pct: 50,
  disk_used: 1, disk_total: 2, disk_pct: 50,
  load1: 0.1, load5: 0.1, load15: 0.1,
  net_rx_rate: 10, net_tx_rate: 5, net_rx: 0, net_tx: 0,
  uptime: 100, process_count: 1, month_rotate: 0,
  os: 'Linux', hostname: 'backfill-node',
}, over);

const metricAt = (ts) => db.db.prepare(
  'SELECT ts, cpu, net_rx_month, net_tx_month FROM metrics WHERE agent_id=? AND ts=?'
).get(a.id, ts);
const countAt = (ts) => db.db.prepare(
  'SELECT COUNT(*) AS n FROM metrics WHERE agent_id=? AND ts=?'
).get(a.id, ts).n;

after(async () => {
  alerts.stop();
  ai.stop();
  try { server.closeAllConnections?.(); } catch { /* 旧版 Node 无此 API */ }
  try { await new Promise((r) => server.close(r)); } catch { /* 已关闭 */ }
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    try { fs.unlinkSync(process.env.DB_PATH + suffix); } catch { /* 忽略 */ }
  }
});

test('实时上报建立流量基线，补传按采样 ts 落库且不修改 traffic_state', async () => {
  const live = await report(base({ net_rx: 1000, net_tx: 500 }));
  assert.strictEqual(live.status, 200);
  const snapBefore = db.getTrafficSnapshot(a.id);
  assert.ok(snapBefore, '实时上报后应存在流量快照');
  const seenBefore = db.getAgent(a.id).last_seen;

  const ts = Date.now() - 60000;
  const res = await backfill(ts, base({ cpu: 42, net_rx: 400, net_tx: 200 }));
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.inserted, 1);

  const row = metricAt(ts);
  assert.ok(row, '补传行应存在');
  assert.strictEqual(row.ts, ts, 'ts 必须是采样时刻');
  assert.strictEqual(row.cpu, 42);
  // rotate=0：used_now=1000、counter_now=1000、counter_sample=400 → 400
  assert.strictEqual(row.net_rx_month, 400);
  assert.strictEqual(row.net_tx_month, 200);

  assert.deepStrictEqual(db.getTrafficSnapshot(a.id), snapBefore, 'traffic_state 必须完全不变');
  assert.strictEqual(db.getAgent(a.id).last_seen, seenBefore, '补传不得刷新 last_seen');
});

test('同一采样重放幂等：只保留一行', async () => {
  const ts = Date.now() - 120000;
  const first = await backfill(ts, base({ cpu: 33 }));
  assert.strictEqual(first.body.inserted, 1);
  const second = await backfill(ts, base({ cpu: 99 }));
  assert.strictEqual(second.status, 200);
  assert.strictEqual(second.body.inserted, 0);
  assert.strictEqual(countAt(ts), 1, '(agent_id, ts) 必须唯一');
  assert.strictEqual(metricAt(ts).cpu, 33, '重放不得覆盖首次写入');
});

test('窗口外时间戳静默丢弃，不写库也不报错', async () => {
  const oldTs = Date.now() - MAX_AGE_MS - 60000;
  const old = await backfill(oldTs, base());
  assert.strictEqual(old.status, 200);
  assert.strictEqual(old.body.inserted, 0);
  assert.strictEqual(countAt(oldTs), 0);

  const futureTs = Date.now() + 5 * 60 * 1000;
  const future = await backfill(futureTs, base());
  assert.strictEqual(future.status, 200);
  assert.strictEqual(future.body.inserted, 0);
  assert.strictEqual(countAt(futureTs), 0);
});

test('畸形补传体 400；缺鉴权 401', async () => {
  const bad = await backfill(Date.now(), {});
  assert.strictEqual(bad.status, 400);

  const missingTs = await backfill(undefined, base());
  assert.strictEqual(missingTs.status, 400);

  const anon = await request(app).post('/api/report')
    .set('X-Forwarded-Proto', 'https')
    .send({ backfill: { ts: Date.now(), sample: base() } });
  assert.strictEqual(anon.status, 401);
});

test('实时扁平上报行为不变：服务端授时并刷新 last_seen', async () => {
  const before = Date.now();
  const res = await report(base({ cpu: 11 }));
  assert.strictEqual(res.status, 200);
  const latest = db.getLatestMetric(a.id);
  assert.ok(latest.ts >= before, '实时上报仍用服务端接收时刻');
  assert.strictEqual(latest.cpu, 11);
  assert.ok(db.getAgent(a.id).last_seen >= before);
});

test('monthAtSample 纯函数：快照缺失退化、计数器回退 clamp', () => {
  assert.deepStrictEqual(monthAtSample(null, { net_rx: 1, net_tx: 1 }), { rx: 0, tx: 0 });
  const snap = { used_rx: 100, used_tx: 200, last_rx: 80, last_tx: 160 };
  assert.deepStrictEqual(monthAtSample(snap, { net_rx: 50, net_tx: 100 }), { rx: 70, tx: 140 });
  // 计数器回退（重启/换网卡）：不得减出负数
  assert.deepStrictEqual(monthAtSample(snap, { net_rx: 90, net_tx: 170 }), { rx: 100, tx: 200 });
});
