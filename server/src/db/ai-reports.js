'use strict';

module.exports = function createAiReportsStore(db) {
  const stmts = {
    insertAiReport: db.prepare(`INSERT INTO ai_reports
      (period, risk_level, summary, suggestion, report_json, prompt_version, created_at,
       prompt_tokens, completion_tokens, total_tokens, duration_ms, degraded)
      VALUES (@period, @risk_level, @summary, @suggestion, @report_json, @prompt_version, @created_at,
       @prompt_tokens, @completion_tokens, @total_tokens, @duration_ms, @degraded)`),
    getAiReport: db.prepare('SELECT * FROM ai_reports WHERE id = ?'),
    listAiReports: db.prepare('SELECT id, period, risk_level, summary, suggestion, prompt_version, created_at FROM ai_reports ORDER BY created_at DESC LIMIT ? OFFSET ?'),
    countAiReports: db.prepare('SELECT COUNT(*) AS n FROM ai_reports'),
    pruneAiReports: db.prepare('DELETE FROM ai_reports WHERE created_at < ?'),
    insertAiNodeReport: db.prepare(`INSERT INTO ai_node_reports
      (agent_id, period_hours, status, risk_level, report_json, prompt_version, created_at,
       prompt_tokens, completion_tokens, total_tokens, duration_ms)
      VALUES (@agent_id, @period_hours, @status, @risk_level, @report_json, @prompt_version, @created_at,
       @prompt_tokens, @completion_tokens, @total_tokens, @duration_ms)`),
    listAiNodeReports: db.prepare(`SELECT id, agent_id, period_hours, status, risk_level, prompt_version,
        prompt_tokens, completion_tokens, total_tokens, duration_ms, created_at
      FROM ai_node_reports WHERE agent_id = ? ORDER BY created_at DESC LIMIT ?`),
    pruneAiNodeReports: db.prepare('DELETE FROM ai_node_reports WHERE created_at < ?'),
    aiUsageDaily: db.prepare(`SELECT CAST(created_at / 86400000 AS INTEGER) AS day,
        COUNT(*) AS reports,
        SUM(prompt_tokens) AS prompt_tokens,
        SUM(completion_tokens) AS completion_tokens,
        SUM(total_tokens) AS total_tokens
      FROM ai_reports WHERE created_at >= ? GROUP BY day ORDER BY day ASC`),
  };

  function insertAiReport(r) {
    const info = stmts.insertAiReport.run({
      period: r.period || '',
      risk_level: r.risk_level || '',
      summary: r.summary || '',
      suggestion: r.suggestion || '',
      report_json: r.report_json || '',
      prompt_version: r.prompt_version || '',
      created_at: r.created_at || Date.now(),
      prompt_tokens: Number(r.prompt_tokens) || 0,
      completion_tokens: Number(r.completion_tokens) || 0,
      total_tokens: Number(r.total_tokens) || 0,
      duration_ms: Number(r.duration_ms) || 0,
      degraded: r.degraded ? 1 : 0
    });
    return stmts.getAiReport.get(info.lastInsertRowid);
  }

  function getAiReport(id) { return stmts.getAiReport.get(id); }
  function listAiReports(limit, offset) {
    return stmts.listAiReports.all(Math.max(1, Number(limit) || 20), Math.max(0, Number(offset) || 0));
  }
  function countAiReports() { return stmts.countAiReports.get().n; }
  function aiUsageDaily(sinceTs) { return stmts.aiUsageDaily.all(sinceTs); }
  function pruneAiReports(retentionDays) {
    const cutoff = Date.now() - retentionDays * 86400000;
    return stmts.pruneAiReports.run(cutoff).changes;
  }

  function insertAiNodeReport(r) {
    const info = stmts.insertAiNodeReport.run({
      agent_id: String(r.agent_id || ''),
      period_hours: Number(r.period_hours) || 24,
      status: r.status || 'ok',
      risk_level: r.risk_level || '',
      report_json: r.report_json || '',
      prompt_version: r.prompt_version || '',
      created_at: r.created_at || Date.now(),
      prompt_tokens: Number(r.prompt_tokens) || 0,
      completion_tokens: Number(r.completion_tokens) || 0,
      total_tokens: Number(r.total_tokens) || 0,
      duration_ms: Number(r.duration_ms) || 0
    });
    return info.lastInsertRowid;
  }

  function listAiNodeReports(agentId, limit) {
    const n = Math.max(1, Math.min(50, Number(limit) || 10));
    return stmts.listAiNodeReports.all(String(agentId), n);
  }

  function pruneAiNodeReports(retentionDays) {
    const cutoff = Date.now() - retentionDays * 86400000;
    return stmts.pruneAiNodeReports.run(cutoff).changes;
  }

  return {
    insertAiReport, getAiReport, listAiReports, countAiReports, pruneAiReports, aiUsageDaily,
    insertAiNodeReport, listAiNodeReports, pruneAiNodeReports,
  };
};
