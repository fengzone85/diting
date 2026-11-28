'use strict';

module.exports = function createAuditStore(db) {
  const insertAuditLog = db.prepare(`INSERT INTO audit_logs (ts, admin, ip, action, detail, via)
    VALUES (@ts, @admin, @ip, @action, @detail, @via)`);
  const listAuditLogs = db.prepare('SELECT * FROM audit_logs ORDER BY ts DESC LIMIT ? OFFSET ?');
  const countAuditLogs = db.prepare('SELECT COUNT(*) AS n FROM audit_logs');
  const pruneAuditLogs = db.prepare('DELETE FROM audit_logs WHERE ts < ?');

  function addAuditLog(ts, admin, ip, action, detail, via) {
    insertAuditLog.run({ ts, admin, ip, action, detail: detail || '', via: via || '' });
  }

  function getAuditLogs(limit, offset) {
    return listAuditLogs.all(Math.max(1, Number(limit) || 100), Math.max(0, Number(offset) || 0));
  }

  function countAudit() { return countAuditLogs.get().n; }

  function pruneAudit(retentionDays) {
    const cutoff = Date.now() - retentionDays * 86400000;
    return pruneAuditLogs.run(cutoff).changes;
  }

  return { addAuditLog, getAuditLogs, countAudit, pruneAudit };
};
