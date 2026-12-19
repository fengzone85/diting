'use strict';

process.env.DB_PATH = ':memory:';
process.env.SMTP_HOST = 'smtp.contract.test';
process.env.SMTP_PORT = '2525';
process.env.SMTP_SECURE = 'false';
process.env.SMTP_USER = 'contract-user';
process.env.ALERT_TO = 'contract-to';
process.env.TELEGRAM_BOT_TOKEN = 'contract-bot';
process.env.TELEGRAM_CHAT_ID = 'contract-chat';
delete process.env.AI_KEY_FROM_ENV;

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../src/db');

const T = Date.UTC(2026, 10, 29, 12, 0, 0);
const H = 3600000;
const D = 86400000;
const realNow = Date.now;

function withClock(value, fn) {
  Date.now = () => value;
  try { return fn(); } finally { Date.now = realNow; }
}

function metric(agentId, ts, extra) {
  return db.insertMetric(agentId, Object.assign({ ts }, extra || {}));
}

function count(sql, ...args) {
  return db.db.prepare(sql).get(...args).n;
}

after(() => {
  Date.now = realNow;
  db.db.close();
});

test('门面导出仍为 187 个，1C 内部清理方法不公开', () => {
  // 185 = 原 183 + getPublicAgents/getPublicAgent（2026-12-09 节点公开可见性）
  // 187 = +insertMetricBackfill/getTrafficSnapshot（2026-12-20 短缓冲补传）
  assert.equal(Object.keys(db).length, 187);
  for (const key of [
    'purgeAlertState', 'purgeAlertOverride', 'listExpiredDeletedAgentIds', 'hardDeleteAgent',
    'purgeAgentOnlineSessions', 'purgeAgentHour', 'evictTrafficCache', 'pruneMetrics',
    'pruneOnlineSessions', 'getLatestMetricId', 'updateMetricMonth',
  ]) {
    assert.equal(Object.hasOwn(db, key), false, `${key} 不应进入公共导出`);
  }
});

test('metrics：默认值、latest、recent、计数、水位线与观测间隔不变', () => {
  const a = db.createAgent({ name: 'metrics-basic' });
  withClock(T, () => {
    metric(a.id, T - 60000, { cpu: 11, interval: 20 });
    metric(a.id, T - 40000, { cpu: 22, interval: 20 });
    metric(a.id, T - 20000, { cpu: 33, interval: 20 });
  });
  const latest = db.getLatestMetric(a.id);
  assert.equal(latest.cpu, 33);
  assert.equal(latest.interval, 20);
  assert.equal(latest.probes, '{}');
  assert.equal(latest.disks, '[]');
  assert.deepEqual(db.getRecentMetrics(a.id, 2).map((row) => row.cpu), [22, 33]);
  assert.equal(db.getLatestMetricsMap().get(a.id).cpu, 33);
  assert.equal(db.countActiveAgents(T - H), 1);
  assert.ok(db.countMetricsRows() >= 3);
  assert.equal(db.getMetricsWatermark(), 0);
  db.setMetricsWatermark(T - H);
  assert.equal(db.getMetricsWatermark(), T - H);
  assert.equal(db.observedIntervalSec(a.id, H), 20);
  assert.equal(db.observedIntervalSec('missing', H), null);
});

test('metrics：采样首末点、轻量列集、probes 与 heavy fallback 语义不变', () => {
  const a = db.createAgent({ name: 'metrics-sample' });
  const points = [100, 200, 300, 400, 500];
  for (let i = 0; i < points.length; i++) {
    metric(a.id, T - (points.length - i) * 60000, {
      cpu: points[i], disk_used: points[i] * 10,
      probes: JSON.stringify({ CM: { ms: points[i], ok: true, loss: 0 } }),
    });
  }
  const sampled = db.getMetricsSampled(a.id, T - H, 3);
  assert.ok(sampled.length > 0 && sampled.length <= 3);
  assert.ok(sampled[0].ts >= T - H);
  assert.ok(sampled[sampled.length - 1].ts <= T);
  assert.ok(sampled[sampled.length - 1].ts >= sampled[0].ts);

  const load = db.getMetricsLoadOne(a.id, T - H, 10);
  assert.ok(load.length > 0 && load.length <= 5);
  assert.equal(Object.hasOwn(load[0], 'probes'), false);
  assert.equal(Object.hasOwn(load[0], 'disks'), false);
  assert.deepEqual(db.heavyQuerySync('loadOne', [a.id, T - H, 10]), load);

  const probes = db.getMetricsProbesOne(a.id, T - H, 10);
  assert.ok(probes.length > 0 && probes.length <= 5);
  const probeRows = probes.map((row) => JSON.parse(row.probes).CM);
  assert.equal(probeRows.reduce((sum, probe) => sum + probe.n_samp, 0), points.length);
  assert.ok(probeRows.every((probe) => probe.ms >= points[0] && probe.ms <= points[points.length - 1]));
  assert.deepEqual(db.heavyQuerySync('probesOne', [a.id, T - H, 10]), probes);
  assert.ok(db.metricsProbesAll(T - H, 10).some((row) => row.agent_id === a.id));
  assert.ok(db.metricsSparklinesAllSampled(T - H, 10, T).some((row) => row.agent_id === a.id));
  assert.ok(db.metricsClusterAvg(T - H, H, 10).length > 0);
  assert.ok(db.metricsDiskTrendAll(T - H, H).length > 0);
});

test('agents：软删、恢复、pending 与监控列表语义不变', () => {
  const a = db.createAgent({ name: 'agent-soft' });
  const p = db.createAgent({ name: 'agent-pending', pending: true });
  assert.equal(db.getAgent(a.id).name, 'agent-soft');
  assert.equal(db.getMonitoredAgents().some((row) => row.id === p.id), false);
  assert.equal(db.deleteAgent(a.id), 1);
  assert.equal(db.getAgent(a.id), undefined);
  assert.ok(db.getAgents().every((row) => row.id !== a.id));
  assert.ok(db.getAgentIncludingDeleted(a.id));
  assert.ok(db.listDeletedAgents().some((row) => row.id === a.id));
  assert.equal(db.restoreAgent(a.id), 1);
  assert.equal(db.getAgent(a.id).name, 'agent-soft');
  assert.equal(db.restoreAgent(a.id), 0);
});

test('agents：全字段更新、三态保留、核数与构建元信息语义不变', () => {
  const a = db.createAgent({ name: 'agent-update', month_rotate: 15, hw_profile: '{"cpu":"old"}' });
  db.updateAgent(a.id, {
    name: 'agent-updated', month_rotate: 0, hw_profile: '{"cpu":"new"}',
    merchant: 'm', note: 'n', expire_at: '2027-01-01', monthly_quota_gb: 10,
    price: 1.5, billing_cycle: 30, currency: 'CNY', auto_renewal: false,
    grp: 'g', country: 'cn', probe_targets: 'CM:example.test:443',
  });
  let row = db.getAgent(a.id);
  assert.equal(row.name, 'agent-updated');
  assert.equal(row.month_rotate, 0);
  assert.equal(row.hw_profile, '{"cpu":"new"}');
  assert.equal(row.auto_renewal, 0);

  db.updateAgent(a.id, {
    name: 'agent-updated', merchant: 'm', note: 'n', expire_at: '2027-01-01', monthly_quota_gb: 10,
    price: 1.5, billing_cycle: 30, currency: 'CNY', auto_renewal: false,
    grp: 'g', country: 'cn', probe_targets: 'CM:example.test:443',
  });
  row = db.getAgent(a.id);
  assert.equal(row.month_rotate, 0);
  assert.equal(row.hw_profile, '{"cpu":"new"}');

  withClock(T, () => db.touchAgent(a.id, 'linux', 'host-a', 'v9'));
  assert.equal(db.setAgentCores(a.id, 16), 1);
  assert.equal(db.setAgentCores(a.id, 16), 0);
  assert.equal(db.setAgentCores(a.id, 0), 0);
  assert.equal(db.setAgentBuild(a.id, 'abcdef1', '2026-11-29T00:00:00Z', 'linux-amd64'), true);
  assert.equal(db.setAgentBuild(a.id, 'abcdef1', '2026-11-29T00:00:00Z', 'linux-amd64'), false);
  assert.equal(db.setAgentBuildTag(a.id, 'tag'), true);
  row = db.getAgent(a.id);
  assert.equal(row.cores, 16);
  assert.equal(row.build_sha, 'abcdef1');
  assert.equal(row.build_tag, 'tag');
});

test('online：幂等开段、跨日聚合、覆盖率与 outage 语义不变', () => {
  const a = db.createAgent({ name: 'online-history' });
  const now = T;
  const today0 = new Date(new Date(now).getFullYear(), new Date(now).getMonth(), new Date(now).getDate()).getTime();
  const y0 = today0 - D;
  const id = db.openOnlineSession(a.id, y0 + 23 * H);
  assert.equal(db.openOnlineSession(a.id, y0 + 23 * H + 1000), id);
  assert.equal(db.closeOnlineSession(id, today0 + H, 'offline'), true);
  assert.equal(db.closeOnlineSession(id, today0 + H, 'offline'), false);
  const history = db.onlineHistory(a.id, 2, now);
  assert.equal(history.daily.length, 2);
  const dates = history.daily.map((row) => row.date);
  assert.equal(new Set(dates).size, 2);
  const totalUp = history.daily.reduce((sum, row) => sum + row.up_sec, 0);
  assert.equal(totalUp, 2 * 3600);
  assert.ok(history.uptime_pct > 0 && history.uptime_pct < 100);
  assert.ok(history.outages.some((row) => row.ended_at === null));
  assert.ok(db.onlineUptimeAll(today0 - D, now)[a.id] > 0);
});

test('online：启动清理按观测间隔判断 stale，并删除孤儿会话', () => {
  const slow = db.createAgent({ name: 'online-slow' });
  for (const ts of [T - 2 * H, T - H, T]) metric(slow.id, ts, { interval: 3600 });
  db.db.prepare('UPDATE agents SET last_seen=? WHERE id=?').run(T - 25 * H, slow.id);
  db.openOnlineSession(slow.id, T - 30 * H);

  const fast = db.createAgent({ name: 'online-fast' });
  db.db.prepare('UPDATE agents SET last_seen=? WHERE id=?').run(T - 25 * H, fast.id);
  db.openOnlineSession(fast.id, T - 30 * H);
  db.db.prepare('INSERT INTO online_sessions(agent_id,started_at) VALUES (?,?)').run('agt_orphan', T - H);

  const result = db.cleanupOnlineSessions(T);
  assert.ok(result.removed >= 1);
  assert.equal(result.closed, 1);
  assert.ok(db.getOpenOnlineSession(slow.id), '48 小时阈值内的慢节点不应被关闭');
  const closed = db.getLastClosedOnlineSession(fast.id);
  assert.equal(closed.end_reason, 'stale');
  assert.equal(closed.ended_at, T - 25 * H);
});

test('traffic：累加、epoch 落盘、修正与 latest metric 同步不变', () => {
  const a = db.createAgent({ name: 'traffic-contract', month_rotate: 15 });
  db.setAiConfig({ tz_offset_hours: 8 });
  metric(a.id, T - H, { net_rx_month: 0, net_tx_month: 0 });
  const first = db.accumulateTraffic(a.id, {
    net_rx: 1000, net_tx: 500, net_epoch: 'boot-a/aaaa', uptime: 100, month_rotate: 15,
  }, T - 60000);
  assert.equal(first.used_rx, 0);
  const second = db.accumulateTraffic(a.id, {
    net_rx: 1600, net_tx: 800, net_epoch: 'boot-a/aaaa', uptime: 160, month_rotate: 15,
  }, T);
  assert.equal(second.used_rx, 600);
  assert.equal(second.used_tx, 300);
  assert.equal(db.hasTrafficCounter(a.id), true);
  db.flushTraffic();
  const row = db.db.prepare('SELECT * FROM traffic_state WHERE agent_id=?').get(a.id);
  assert.equal(row.epoch, 'boot-a/aaaa');
  assert.equal(row.used_rx, 600);

  const corrected = db.correctTraffic(a.id, { rx: 5000, tx: 2500 });
  assert.equal(corrected.used_rx, 5000);
  assert.equal(corrected.used_tx, 2500);
  assert.equal(db.getLatestMetric(a.id).net_rx_month, 5000);
  assert.equal(db.getLatestMetric(a.id).net_tx_month, 2500);
});

test('traffic：缺口标记先清内存基线再落盘，估算跨明细积分不变', () => {
  const a = db.createAgent({ name: 'traffic-gap', month_rotate: 15 });
  for (let i = 3; i >= 1; i--) metric(a.id, T - i * H, { net_rx_rate: 1000, net_tx_rate: 500 });
  db.accumulateTraffic(a.id, {
    net_rx: 1000, net_tx: 500, net_epoch: 'boot-b/bbbb', uptime: 100, month_rotate: 15,
  }, T - 60000);
  db.flushTraffic();
  db.markTrafficGap(a.id, T);
  assert.equal(db.hasTrafficCounter(a.id), false);
  db.flushTraffic();
  const row = db.db.prepare('SELECT * FROM traffic_state WHERE agent_id=?').get(a.id);
  assert.equal(row.last_rx, null);
  assert.equal(row.last_tx, null);
  assert.equal(row.last_ts, T);
  const estimate = db.trafficEstimateBucketed(a.id, T - 4 * H);
  assert.ok(estimate.rx > 0);
  assert.ok(estimate.tx > 0);
});

test('prune：水位线保护、小时行与在线时段保留清理由门面编排', () => {
  // 必须锁时钟到 T：db.prune 内部用 Date.now() 算 keepCutoff / detailCutoff，
  // 而本文件的 T 是固定时刻（2026-11-29）。不锁的话「今天」相对 T 越走越远，
  // detailCutoff = min(now - detailDays, watermark) 会逐渐越过后面的样本 ——
  // 实测 2026-12-06 时两条样本（T-10d / T-1d）都被删、prune 返回 2 而非 1，
  // 与本用例名字要保护的「水位线语义」无关，纯属时间漂移。
  withClock(T, () => {
    const a = db.createAgent({ name: 'prune-contract' });
    db.setMetricsWatermark(T - 20 * D);
    metric(a.id, T - 10 * D, { cpu: 1 });
    metric(a.id, T - D, { cpu: 2 });
    db.prune(30);
    assert.equal(count('SELECT COUNT(*) AS n FROM metrics WHERE agent_id=?', a.id), 2);

    db.setMetricsWatermark(T - H);
    db.db.prepare('INSERT INTO metrics_hour(agent_id,hour_ts,n) VALUES (?,?,?)').run(a.id, T - 40 * D, 1);
    db.db.prepare('INSERT INTO metrics_hour(agent_id,hour_ts,n) VALUES (?,?,?)').run(a.id, T - D, 1);
    db.db.prepare('INSERT INTO online_sessions(agent_id,started_at,ended_at,end_reason) VALUES (?,?,?,?)')
      .run(a.id, T - 40 * D, T - 40 * D + 60000, 'offline');
    db.db.prepare('INSERT INTO online_sessions(agent_id,started_at) VALUES (?,?)').run(a.id, T - 40 * D);
    assert.equal(db.prune(30), 1);
    assert.deepEqual(db.db.prepare('SELECT ts FROM metrics WHERE agent_id=? ORDER BY ts').all(a.id).map((row) => row.ts), [T - D]);
    assert.deepEqual(db.db.prepare('SELECT hour_ts FROM metrics_hour WHERE agent_id=?').all(a.id).map((row) => row.hour_ts), [T - D]);
    const sessions = db.db.prepare('SELECT ended_at FROM online_sessions WHERE agent_id=?').all(a.id);
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].ended_at, null);
  });
});

test('purge：跨域事务失败回滚，成功后清理小时、在线与流量缓存', () => {
  withClock(T, () => {
    const a = db.createAgent({ name: 'purge-1c' });
    db.setAlertState(a.id, 'offline', T);
    db.upsertAlertOverride(a.id, { cpu_pct: 55 });
    metric(a.id, T - H);
    db.db.prepare('INSERT INTO metrics_hour(agent_id,hour_ts,n) VALUES (?,?,?)').run(a.id, T - H, 1);
    db.openOnlineSession(a.id, T - H);
    db.accumulateTraffic(a.id, { net_rx: 100, net_tx: 200, net_epoch: 'boot-c/cccc', uptime: 10 }, T);
    db.flushTraffic();
    db.deleteAgent(a.id);
    db.db.prepare('UPDATE agents SET deleted_at=? WHERE id=?').run(T - 8 * D, a.id);
    db.db.exec(`CREATE TRIGGER fail_1c_purge BEFORE DELETE ON agents
      WHEN OLD.id='${a.id}' BEGIN SELECT RAISE(ABORT, '1c purge failure'); END`);
    assert.throws(() => db.purgeDeletedAgents(T), /1c purge failure/);
    assert.ok(db.getAgentIncludingDeleted(a.id));
    assert.ok(db.getAlertState(a.id, 'offline'));
    assert.ok(db.getAlertOverride(a.id));
    assert.equal(count('SELECT COUNT(*) AS n FROM metrics WHERE agent_id=?', a.id), 1);
    assert.equal(count('SELECT COUNT(*) AS n FROM traffic_state WHERE agent_id=?', a.id), 1);
    db.db.exec('DROP TRIGGER fail_1c_purge');

    assert.equal(db.purgeDeletedAgents(T), 1);
    assert.equal(db.purgeDeletedAgents(T), 0);
    assert.equal(db.getAgentIncludingDeleted(a.id), undefined);
    assert.equal(db.getAlertState(a.id, 'offline'), undefined);
    assert.equal(db.getAlertOverride(a.id), null);
    assert.equal(count('SELECT COUNT(*) AS n FROM metrics WHERE agent_id=?', a.id), 0);
    assert.equal(count('SELECT COUNT(*) AS n FROM metrics_hour WHERE agent_id=?', a.id), 0);
    assert.equal(count('SELECT COUNT(*) AS n FROM online_sessions WHERE agent_id=?', a.id), 0);
    assert.equal(count('SELECT COUNT(*) AS n FROM traffic_state WHERE agent_id=?', a.id), 0);
    assert.equal(db.hasTrafficCounter(a.id), false);
  });
});
