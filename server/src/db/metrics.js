'use strict';

const heavyQueries = require('../heavy-queries');
const merge = require('../metrics-merge');
const {
  INSERT_SQL, METRIC_DEFAULTS, SPARK_LEGACY_COLS_SQL, SPARK_COLS_SQL,
} = require('../metric-schema');

module.exports = function createMetricsStore(db, { getConfig, setConfig }) {
  const stmts = {
    recentMetrics: db.prepare('SELECT * FROM metrics WHERE agent_id=? ORDER BY ts DESC LIMIT ?'),
    insertMetric: db.prepare(INSERT_SQL.sql),
    hasMetricAt: db.prepare('SELECT 1 FROM metrics WHERE agent_id=? AND ts=? LIMIT 1'),
    countActiveAgents: db.prepare('SELECT COUNT(DISTINCT agent_id) AS c FROM metrics WHERE ts>=?'),
    latestMetric: db.prepare('SELECT * FROM metrics WHERE agent_id=? ORDER BY ts DESC LIMIT 1'),
    latestMetricsAll: db.prepare(`SELECT * FROM metrics
      WHERE (agent_id, ts) IN (SELECT agent_id, MAX(ts) FROM metrics GROUP BY agent_id)`),
    latestMetricId: db.prepare('SELECT id FROM metrics WHERE agent_id=? ORDER BY ts DESC LIMIT 1'),
    updateMetricMonth: db.prepare('UPDATE metrics SET net_rx_month=?, net_tx_month=? WHERE id=?'),
    metricsRangeSampled: (agentId, sinceTs, maxPoints) => {
      const step = Math.max(1, Math.floor(Number(maxPoints) || 1));
      return db.prepare(`
        WITH numbered AS (
          SELECT *,
                 ROW_NUMBER() OVER (ORDER BY ts ASC) AS rn,
                 COUNT(*) OVER () AS cnt
          FROM metrics WHERE agent_id=@agentId AND ts>=@since
        )
        SELECT * FROM numbered
        WHERE rn = 1 OR rn = cnt OR rn % MAX(1, CAST(cnt/CAST(@step AS INTEGER) AS INTEGER)) = 0
        ORDER BY ts ASC`).all({ agentId, since: sinceTs, step });
    },
    metricsLoadOne: (agentId, sinceTs, maxPoints) => heavyQueries.loadOne(db, agentId, sinceTs, maxPoints),
    metricsLoadAll: (sinceTs, maxPoints) => heavyQueries.loadAll(db, sinceTs, maxPoints),
    metricsProbes: db.prepare('SELECT ts, probes FROM metrics WHERE agent_id=? AND ts>=? ORDER BY ts ASC'),
    metricsProbesOne: (agentId, sinceTs, maxPoints) => {
      const step = Math.max(1, Math.floor(Number(maxPoints) || 1));
      return db.prepare(`
        WITH numbered AS (
          SELECT ts, probes,
                 ROW_NUMBER() OVER (ORDER BY ts ASC) AS rn,
                 COUNT(*) OVER () AS cnt
          FROM metrics WHERE agent_id=@agentId AND ts>=@since AND probes IS NOT NULL
        )
        SELECT ts, probes
        FROM numbered
        WHERE rn = 1 OR rn = cnt OR rn % MAX(1, CAST(cnt/CAST(@step AS INTEGER) AS INTEGER)) = 0
        ORDER BY ts ASC`).all({ agentId, since: sinceTs, step });
    },
    prune: db.prepare('DELETE FROM metrics WHERE ts < ?'),
    deleteMetricsHourByAgent: db.prepare('DELETE FROM metrics_hour WHERE agent_id = ?'),
    metricsDiskTrendAll: (sinceTs, bucketMs) => heavyQueries.diskTrendAll(db, sinceTs, bucketMs),
    metricsSparklines: db.prepare(`SELECT ${SPARK_LEGACY_COLS_SQL} FROM metrics WHERE agent_id=? AND ts>=? ORDER BY ts ASC`),
    metricsSparklinesAllSampled: (sinceTs, maxPoints, untilTs) => heavyQueries.sparklinesAllSampled(db, sinceTs, maxPoints, untilTs),
    metricsSparklinesOne: (agentId, sinceTs, maxPoints, untilTs) => {
      const step = Math.max(1, Math.floor(Number(maxPoints) || 1));
      return db.prepare(`
        WITH numbered AS (
          SELECT ${SPARK_COLS_SQL},
                 ROW_NUMBER() OVER (ORDER BY ts ASC) AS rn,
                 COUNT(*) OVER () AS cnt
          FROM metrics WHERE agent_id=@agentId AND ts>=@since AND (@until IS NULL OR ts<@until)
        )
        SELECT ${SPARK_COLS_SQL}
        FROM numbered
        WHERE rn = 1 OR rn = cnt OR rn % MAX(1, CAST(cnt/CAST(@step AS INTEGER) AS INTEGER)) = 0
        ORDER BY ts ASC`).all({ agentId, since: sinceTs, step, until: untilTs == null ? null : Number(untilTs) });
    },
    metricsClusterAvg: (sinceTs, spanMs, maxPoints) => heavyQueries.clusterAvg(db, sinceTs, spanMs, maxPoints),
    countMetricsRows: db.prepare('SELECT COUNT(*) AS n FROM metrics'),
  };

  const getRecentMetrics = (agentId, n) =>
    stmts.recentMetrics.all(agentId, Math.max(1, Math.floor(Number(n)) || 1)).reverse();
  const metricsSparklinesAllSampled = (sinceTs, maxPoints, untilTs) =>
    stmts.metricsSparklinesAllSampled(sinceTs, maxPoints, untilTs);
  const metricsClusterAvg = (sinceTs, spanMs, maxPoints) => stmts.metricsClusterAvg(sinceTs, spanMs, maxPoints);
  const metricsDiskTrendAll = (sinceTs, bucketMs) => stmts.metricsDiskTrendAll(sinceTs, bucketMs);
  const getMetricsSparklinesOne = (agentId, sinceTs, maxPoints, untilTs) =>
    merge.sparklinesOne(db, agentId, sinceTs, maxPoints, untilTs);
  // 磁盘耗尽预测专用：只取 disk_used / disk_total 三列（2026-12-05，见 metrics-merge.diskTrendOne）。
  // 与 getMetricsSparklinesOne 同为单节点有界查询，走主线程同步路径（不经 worker）。
  const getMetricsDiskTrendOne = (agentId, sinceTs, maxPoints, untilTs) =>
    merge.diskTrendOne(db, agentId, sinceTs, maxPoints, untilTs);
  const getMetricsProbesOne = (agentId, sinceTs, maxPoints, untilTs) =>
    merge.probesOne(db, agentId, sinceTs, maxPoints, untilTs);
  const metricsProbesAll = (sinceTs, maxPoints) => heavyQueries.probesAll(db, sinceTs, maxPoints);
  const getMetricsSparklines = (agentId, sinceTs) => stmts.metricsSparklines.all(agentId, sinceTs);
  const insertMetric = (agent_id, m) => stmts.insertMetric.run(Object.assign({}, METRIC_DEFAULTS, m, { agent_id }));
  // 补传落库：同一 (agent_id, ts) 已存在则跳过，保证重放幂等。
  // 事务内「查 + 插」由 better-sqlite3 同步执行，Node 单线程下无并发竞态。
  const insertBackfillTx = db.transaction((agentId, m) => {
    if (stmts.hasMetricAt.get(agentId, m.ts)) return false;
    stmts.insertMetric.run(Object.assign({}, METRIC_DEFAULTS, m, { agent_id: agentId }));
    return true;
  });
  const insertMetricBackfill = (agentId, m) => insertBackfillTx(agentId, m);
  const getLatestMetric = (agent_id) => stmts.latestMetric.get(agent_id);
  const getLatestMetricsMap = () => {
    const map = new Map();
    for (const r of stmts.latestMetricsAll.all()) map.set(r.agent_id, r);
    return map;
  };
  const countActiveAgents = (sinceTs) => (stmts.countActiveAgents.get(sinceTs) || {}).c || 0;
  const getMetricsSampled = (agent_id, sinceTs, maxPoints) => merge.rangeSampled(db, agent_id, sinceTs, maxPoints);
  const getMetricsLoadOne = (agent_id, sinceTs, maxPoints) => stmts.metricsLoadOne(agent_id, sinceTs, maxPoints);
  const getMetricsLoadAll = (sinceTs, maxPoints) => stmts.metricsLoadAll(sinceTs, maxPoints);
  const countMetricsRows = () => stmts.countMetricsRows.get().n || 0;

  function pruneMetricsDetail(cutoff) {
    if (!Number.isFinite(cutoff)) return 0;
    let total = 0;
    const agents = db.prepare('SELECT DISTINCT agent_id FROM metrics WHERE ts < ?').all(cutoff);
    const del = db.prepare('DELETE FROM metrics WHERE rowid IN (SELECT rowid FROM metrics WHERE agent_id=? AND ts<? LIMIT 5000)');
    for (const { agent_id } of agents) {
      for (let i = 0; i < 10000; i++) {
        const n = del.run(agent_id, cutoff).changes;
        total += n;
        if (n < 5000) break;
      }
    }
    return total;
  }

  function pruneMetrics(keepCutoff, watermark, now) {
    if (watermark > 0) {
      const detailCutoff = Math.min(now - merge.detailDays() * 86400000, watermark);
      const changes = pruneMetricsDetail(detailCutoff);
      try { db.prepare('DELETE FROM metrics_hour WHERE hour_ts < ?').run(keepCutoff); } catch (e) {
        console.warn('[db] prune metrics_hour 失败（不影响清理）:', e.message);
      }
      return changes;
    }
    return stmts.prune.run(keepCutoff).changes;
  }

  const METRICS_ROLLED_KEY = 'metrics_rolled';
  const getMetricsWatermark = () => {
    const v = Number(getConfig(METRICS_ROLLED_KEY));
    return Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
  };
  const setMetricsWatermark = (ts) =>
    setConfig(METRICS_ROLLED_KEY, String(Math.max(0, Math.floor(Number(ts) || 0))));

  function observedIntervalSec(agentId, windowMs) {
    const since = Date.now() - (windowMs || 2 * 3600000);
    const rows = db.prepare('SELECT ts FROM metrics WHERE agent_id=? AND ts>=? ORDER BY ts ASC').all(agentId, since);
    if (rows.length < 3) {
      try {
        const row = db.prepare('SELECT interval FROM metrics WHERE agent_id=? AND interval>0 ORDER BY ts DESC LIMIT 1').get(agentId);
        if (row && row.interval > 0) return row.interval;
      } catch {}
      return null;
    }
    const diffs = [];
    for (let i = 1; i < rows.length; i++) {
      const d = (rows[i].ts - rows[i - 1].ts) / 1000;
      if (d > 0) diffs.push(d);
    }
    if (!diffs.length) return null;
    diffs.sort((a, b) => a - b);
    const mid = diffs.length >> 1;
    const median = diffs.length % 2 ? diffs[mid] : (diffs[mid - 1] + diffs[mid]) / 2;
    return Math.max(1, Math.round(median));
  }

  return {
    getRecentMetrics, metricsSparklinesAllSampled, metricsClusterAvg, metricsDiskTrendAll,
    getMetricsSparklinesOne, getMetricsProbesOne, metricsProbesAll, getMetricsSparklines,
    getMetricsDiskTrendOne,
    insertMetric, insertMetricBackfill, getLatestMetric, getLatestMetricsMap, countActiveAgents, getMetricsSampled,
    getMetricsLoadOne, getMetricsLoadAll, countMetricsRows,
    getMetricsWatermark, setMetricsWatermark, observedIntervalSec,
    pruneMetrics,
    purgeAgentHour: (agentId) => stmts.deleteMetricsHourByAgent.run(agentId),
    getLatestMetricId: (agentId) => stmts.latestMetricId.get(agentId),
    updateMetricMonth: (rx, tx, id) => stmts.updateMetricMonth.run(rx, tx, id),
  };
};
