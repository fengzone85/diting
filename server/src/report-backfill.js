'use strict';
// 短缓冲补传（plans/2026-12-18-agent-offline-buffer.md）。
//
// 只接受 { backfill: { ts, sample } } 这一种形状：
//   - 旧服务端会把该形状判为非法 payload（缺 cpu/mem_total）→ 400，Agent 自动停用补传；
//   - 新服务端只写 metrics，不碰 traffic_state / last_seen / 告警 / 容量之外的任何状态。
//
// 复杂度刻意压到最低：单条补传、窗口 10 分钟、无批量、无数据库迁移。

const db = require('./db');
const capacity = require('./capacity');
const { validateReport } = require('./validation/report');

const MAX_AGE_MS = 10 * 60 * 1000;
const MAX_FUTURE_MS = 60 * 1000;

// 只接受正的有限整数毫秒；字符串/浮点/NaN 一律视为非法。
function normalizeTs(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function inWindow(ts, now) {
  return ts >= now - MAX_AGE_MS && ts <= now + MAX_FUTURE_MS;
}

// 用只读流量快照反推「采样时刻」的月累计展示值：
//   used_sample = used_now - max(counter_now - counter_sample, 0)
// rotate=0 时 used_now 就是绝对计数器，公式自然退化为 counter_sample。
// 快照缺失或计数器非数时退化为当前 used，避免历史曲线掉 0。
function monthAtSample(snap, m) {
  if (!snap) return { rx: 0, tx: 0 };
  const used = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const back = (nowUsed, last, cur) => {
    if (!Number.isFinite(Number(last)) || !Number.isFinite(Number(cur))) return used(nowUsed);
    return Math.max(0, used(nowUsed) - Math.max(Number(last) - Number(cur), 0));
  };
  return {
    rx: back(snap.used_rx, snap.last_rx, m.net_rx),
    tx: back(snap.used_tx, snap.last_tx, m.net_tx),
  };
}

function handleBackfill(req, res) {
  const b = req.body && req.body.backfill;
  if (!b || typeof b !== 'object' || Array.isArray(b)) {
    return res.status(400).json({ error: 'invalid backfill payload' });
  }
  const ts = normalizeTs(b.ts);
  if (ts === null) {
    return res.status(400).json({ error: 'invalid backfill payload' });
  }
  if (!inWindow(ts, Date.now())) {
    // 越界不是协议错误：Agent 时钟漂移或缓冲过期，静默丢弃。
    return res.json({ ok: true, inserted: 0 });
  }
  const m = validateReport(b.sample);
  if (!m || m.cpu === null || m.mem_total === null) {
    return res.status(400).json({ error: 'invalid payload' });
  }
  // 容量硬限与实时上报同口径：只停写历史，仍返回 200。
  if (!capacity.shouldWriteHistory()) return res.json({ ok: true, inserted: 0 });
  const month = monthAtSample(db.getTrafficSnapshot(req.agent.id), m);
  const inserted = db.insertMetricBackfill(req.agent.id, Object.assign({}, m, {
    ts,
    net_rx_month: month.rx,
    net_tx_month: month.tx,
  }));
  res.json({ ok: true, inserted: inserted ? 1 : 0 });
}

module.exports = { handleBackfill, monthAtSample, MAX_AGE_MS, MAX_FUTURE_MS };
