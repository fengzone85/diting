'use strict';

const traffic = require('../traffic');
const merge = require('../metrics-merge');

module.exports = function createTrafficStateStore(db, {
  getAgent,
  getAiConfig,
  getLatestMetricId,
  updateMetricMonth,
}) {
  const stmts = {
    upsertTrafficState: db.prepare(`INSERT OR REPLACE INTO traffic_state
      (agent_id, cycle_key, cycle_start, used_rx, used_tx, last_rx, last_tx, last_ts, epoch, updated_at)
      VALUES (@agent_id, @cycle_key, @cycle_start, @used_rx, @used_tx, @last_rx, @last_tx, @last_ts, @epoch, @updated_at)`),
    allTrafficState: db.prepare('SELECT * FROM traffic_state'),
  };

  const trafficCache = new Map(stmts.allTrafficState.all().map((r) => [r.agent_id, r]));
  const trafficDirty = new Set();

  const accumulateTraffic = (agentId, report, nowMs = Date.now()) => {
    const agent = getAgent(agentId);
    if (!agent) return null;
    let state = trafficCache.get(agentId);
    if (!state) {
      state = traffic.emptyState(agentId);
      trafficCache.set(agentId, state);
    }
    const tzOffsetHours = Number(getAiConfig().tz_offset_hours) || 0;
    const out = traffic.accumulate(state, agent, report, nowMs, tzOffsetHours);
    report.net_rx_month = out.used_rx;
    report.net_tx_month = out.used_tx;
    if (out.state_changed !== false) trafficDirty.add(agentId);
    return out;
  };

  const hasTrafficCounter = (agentId) => {
    const s = trafficCache.get(agentId);
    return !!(s && s.last_rx !== null && s.last_rx !== undefined && s.last_tx !== null && s.last_tx !== undefined);
  };

  const correctTraffic = (agentId, patch) => {
    const agent = getAgent(agentId);
    if (!agent) return null;
    const tzOffsetHours = Number(getAiConfig().tz_offset_hours) || 0;
    const rotate = traffic.normalizeRotate(agent.month_rotate) ?? 0;
    const cycleStart = rotate === 0 ? null : traffic.lastResetDate(rotate, Date.now(), tzOffsetHours);
    const cycleKey = rotate === 0 ? 'cumulative' : traffic.cycleKeyOf(cycleStart, tzOffsetHours);

    let state = trafficCache.get(agentId);
    if (!state) {
      state = traffic.emptyState(agentId);
      trafficCache.set(agentId, state);
    }
    state.cycle_key = cycleKey;
    state.cycle_start = cycleStart;
    if (patch && patch.rx !== undefined) state.used_rx = traffic.clampCounter(patch.rx);
    if (patch && patch.tx !== undefined) state.used_tx = traffic.clampCounter(patch.tx);
    state.updated_at = Date.now();
    trafficDirty.add(agentId);

    const row = getLatestMetricId(agentId);
    if (row) {
      try {
        updateMetricMonth(state.used_rx, state.used_tx, row.id);
      } catch (e) {
        console.warn('[db] correctTraffic 同步 latest metric 失败（不影响修正本身）:', e.message);
      }
    }
    return {
      cycle_key: state.cycle_key,
      cycle_start: state.cycle_start,
      used_rx: state.used_rx,
      used_tx: state.used_tx,
    };
  };

  const flushTraffic = () => {
    if (!trafficDirty.size) return;
    const rows = [];
    for (const id of trafficDirty) {
      const s = trafficCache.get(id);
      if (s) rows.push(s);
    }
    if (!rows.length) { trafficDirty.clear(); return; }
    const tx = db.transaction((list) => {
      for (const s of list) stmts.upsertTrafficState.run(s);
    });
    tx(rows);
    trafficDirty.clear();
  };

  const markTrafficGap = (agentId, nowMs = Date.now()) => {
    const s = trafficCache.get(agentId);
    if (s) {
      s.last_rx = null;
      s.last_tx = null;
      s.last_ts = nowMs;
      s.updated_at = nowMs;
      trafficDirty.add(agentId);
    }
    db.prepare('UPDATE traffic_state SET last_rx=NULL, last_tx=NULL, last_ts=?, updated_at=? WHERE agent_id=?')
      .run(nowMs, nowMs, agentId);
  };

  function trafficEstimateBucketed(agentId, sinceTs) {
    const rows = merge.trafficEstimate(db, agentId, sinceTs);
    let rx = 0, tx = 0;
    for (let i = 1; i < rows.length; i++) {
      const gapSec = (rows[i].bucket - rows[i - 1].bucket) * 3600;
      if (gapSec <= 0 || gapSec > 3600) continue;
      rx += (rows[i - 1].rx || 0) * gapSec;
      tx += (rows[i - 1].tx || 0) * gapSec;
    }
    return { rx, tx };
  }

  // 只读快照：补传路径用它反推历史月份的展示值，绝不回写 traffic_state。
  const getTrafficSnapshot = (agentId) => {
    const s = trafficCache.get(agentId);
    if (!s) return null;
    return {
      used_rx: s.used_rx,
      used_tx: s.used_tx,
      last_rx: s.last_rx,
      last_tx: s.last_tx,
      cycle_key: s.cycle_key,
    };
  };

  return {
    accumulateTraffic, flushTraffic, hasTrafficCounter, correctTraffic, markTrafficGap,
    trafficEstimateBucketed, getTrafficSnapshot,
    evictTrafficCache: (id) => trafficCache.delete(id),
  };
};
