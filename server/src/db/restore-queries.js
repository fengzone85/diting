'use strict';

module.exports = function createRestoreQueriesStore(db) {
  function auditTableExists(name) {
    return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(String(name)));
  }
  function auditTableColumns(name) {
    return db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name);
  }
  function auditMetricsStats(cutoff) {
    const total = db.prepare('SELECT COUNT(*) AS n FROM metrics').get().n || 0;
    const stats = total
      ? db.prepare('SELECT COUNT(*) AS n, MIN(ts) AS mn, MAX(ts) AS mx FROM metrics WHERE ts < ?').get(cutoff)
      : { n: 0, mn: 0, mx: 0 };
    return { total, stats: stats || { n: 0, mn: 0, mx: 0 } };
  }
  function auditMetricsHistogram(cutoff, span, limit) {
    return db.prepare(`SELECT CAST((? - ts) / ? AS INTEGER) AS idx,
        COUNT(*) AS rows, MIN(ts) AS from_ts, MAX(ts) AS to_ts
      FROM metrics WHERE ts < ?
      GROUP BY idx ORDER BY idx DESC LIMIT ?`).all(cutoff, span, cutoff, limit);
  }
  function auditMetricsRange() {
    return db.prepare('SELECT MIN(ts) AS mn, MAX(ts) AS mx FROM metrics').get();
  }
  function auditTrafficState() {
    return db.prepare('SELECT agent_id, last_ts FROM traffic_state').all();
  }
  function auditExpiredDeleted(threshold) {
    return db.prepare('SELECT COUNT(*) AS n FROM agents WHERE deleted_at IS NOT NULL AND deleted_at < ?')
      .get(threshold).n || 0;
  }

  return {
    auditTableExists, auditTableColumns, auditMetricsStats, auditMetricsHistogram,
    auditMetricsRange, auditTrafficState, auditExpiredDeleted,
  };
};
