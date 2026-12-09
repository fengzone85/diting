'use strict';

module.exports = function createAgentsStore(db, {
  hashToken,
  genId,
  genToken,
  normalizeRotate,
  observedIntervalSec,
}) {
  const stmts = {
    getAgent: db.prepare('SELECT * FROM agents WHERE id = ? AND deleted_at IS NULL'),
    getAgents: db.prepare('SELECT * FROM agents WHERE deleted_at IS NULL ORDER BY created_at DESC'),
    getDeletedAgents: db.prepare('SELECT * FROM agents WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC'),
    getAgentIncludingDeleted: db.prepare('SELECT * FROM agents WHERE id = ?'),
    insertAgent: db.prepare(`INSERT INTO agents
      (id, name, token_hash, merchant, note, expire_at, monthly_quota_gb, price, billing_cycle, currency, auto_renewal, grp, country, probe_targets, hw_profile, pending, created_at, last_seen)
      VALUES (@id, @name, @token_hash, @merchant, @note, @expire_at, @monthly_quota_gb, @price, @billing_cycle, @currency, @auto_renewal, @grp, @country, @probe_targets, @hw_profile, @pending, @created_at, 0)`),
    updateAgent: db.prepare(`UPDATE agents SET
      name=@name, merchant=@merchant, note=@note, expire_at=@expire_at, monthly_quota_gb=@monthly_quota_gb,
      month_rotate=@month_rotate,
      price=@price, billing_cycle=@billing_cycle, currency=@currency, auto_renewal=@auto_renewal,
      grp=@grp, country=@country, probe_targets=@probe_targets, hw_profile=@hw_profile, hidden=@hidden
      WHERE id=@id`),
    softDeleteAgent: db.prepare('UPDATE agents SET deleted_at=? WHERE id=? AND deleted_at IS NULL'),
    restoreAgentRow: db.prepare('UPDATE agents SET deleted_at=NULL WHERE id=? AND deleted_at IS NOT NULL'),
    hardDeleteAgent: db.prepare('DELETE FROM agents WHERE id = ?'),
    expiredDeletedAgents: db.prepare('SELECT id FROM agents WHERE deleted_at IS NOT NULL AND deleted_at < ?'),
    approveAgent: db.prepare('UPDATE agents SET pending=0 WHERE id=?'),
    touch: db.prepare("UPDATE agents SET last_seen=?, os=?, hostname=?, version=COALESCE(NULLIF(?,''), version) WHERE id=?"),
    setAgentCores: db.prepare('UPDATE agents SET cores=? WHERE id=? AND cores<>?'),
    setAgentBuild: db.prepare(`UPDATE agents SET build_sha=?, build_time=?, agent_platform=?
      WHERE id=? AND (build_sha<>? OR build_time<>? OR agent_platform<>?)`),
    setAgentBuildTag: db.prepare('UPDATE agents SET build_tag=? WHERE id=?'),
    getOpenOnlineSession: db.prepare('SELECT * FROM online_sessions WHERE agent_id=? AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1'),
    listOpenOnlineSessions: db.prepare('SELECT * FROM online_sessions WHERE ended_at IS NULL ORDER BY started_at ASC'),
    getLastOnlineSession: db.prepare('SELECT * FROM online_sessions WHERE agent_id=? ORDER BY started_at DESC LIMIT 1'),
    getLastClosedOnlineSession: db.prepare('SELECT * FROM online_sessions WHERE agent_id=? AND ended_at IS NOT NULL ORDER BY started_at DESC LIMIT 1'),
    openOnlineSession: db.prepare('INSERT INTO online_sessions(agent_id, started_at) VALUES (?, ?)'),
    closeOnlineSession: db.prepare('UPDATE online_sessions SET ended_at=?, end_reason=? WHERE id=? AND ended_at IS NULL'),
    onlineSessionsSince: db.prepare('SELECT * FROM online_sessions WHERE agent_id=? AND (ended_at IS NULL OR ended_at>=?) ORDER BY started_at ASC'),
    allOnlineSessionsSince: db.prepare('SELECT agent_id, started_at, ended_at FROM online_sessions WHERE ended_at IS NULL OR ended_at>=? ORDER BY agent_id ASC, started_at ASC'),
    deleteOnlineSessionsByAgent: db.prepare('DELETE FROM online_sessions WHERE agent_id=?'),
    deleteOrphanOnlineSessions: db.prepare('DELETE FROM online_sessions WHERE agent_id NOT IN (SELECT id FROM agents)'),
    pruneOnlineSessions: db.prepare('DELETE FROM online_sessions WHERE ended_at IS NOT NULL AND ended_at<?'),
    resetToken: db.prepare('UPDATE agents SET token_hash=? WHERE id=?'),
  };

  const createAgent = (fields) => {
    const id = genId();
    const token = genToken();
    stmts.insertAgent.run({
      id,
      name: fields.name || id,
      token_hash: hashToken(token),
      merchant: fields.merchant || '',
      note: fields.note || '',
      expire_at: fields.expire_at || '',
      monthly_quota_gb: Number(fields.monthly_quota_gb) || 0,
      price: Number(fields.price) || 0,
      billing_cycle: (fields.billing_cycle === undefined || fields.billing_cycle === null || fields.billing_cycle === '' || isNaN(Number(fields.billing_cycle))) ? 30 : Number(fields.billing_cycle),
      currency: fields.currency || '¥',
      auto_renewal: fields.auto_renewal !== false ? 1 : 0,
      grp: fields.grp || '',
      country: (fields.country || '').toUpperCase().slice(0, 2),
      probe_targets: fields.probe_targets || '',
      hw_profile: fields.hw_profile || '',
      pending: fields.pending ? 1 : 0,
      created_at: Date.now()
    });
    return { id, token };
  };

  const approveAgent = (id) => stmts.approveAgent.run(id).changes > 0;
  const getMonitoredAgents = () => stmts.getAgents.all().filter((a) => !a.pending);
  // 游客出口专用：排除待确认（pending）与管理员主动隐藏（hidden）的节点。
  // 后台、告警、AI 与计费继续使用 getMonitoredAgents()，不受 hidden 影响。
  const getPublicAgents = () => stmts.getAgents.all().filter((a) => !a.pending && !a.hidden);
  const getPublicAgent = (id) => {
    const a = stmts.getAgent.get(id);
    return a && !a.pending && !a.hidden ? a : null;
  };
  const getAgent = (id) => stmts.getAgent.get(id);
  const getAgents = () => stmts.getAgents.all();

  const resetAgentToken = (id) => {
    const a = stmts.getAgent.get(id);
    if (!a) return null;
    const token = genToken();
    stmts.resetToken.run(hashToken(token), id);
    return token;
  };

  const updateAgent = (id, f) => {
    const current = stmts.getAgent.get(id);
    const monthRotate = Object.prototype.hasOwnProperty.call(f, 'month_rotate')
      ? normalizeRotate(f.month_rotate)
      : (current ? current.month_rotate : null);
    const hwProfile = Object.prototype.hasOwnProperty.call(f, 'hw_profile')
      ? String(f.hw_profile || '')
      : (current ? (current.hw_profile || '') : '');
    // 公开可见性：仅当显式携带 hidden 时更新，否则保留原值（与 month_rotate 同口径）。
    const hidden = Object.prototype.hasOwnProperty.call(f, 'hidden')
      ? (f.hidden === true || f.hidden === 1 || f.hidden === '1' ? 1 : 0)
      : (current ? (current.hidden ? 1 : 0) : 0);
    return stmts.updateAgent.run({
      id,
      name: f.name,
      merchant: f.merchant || '',
      note: f.note || '',
      expire_at: f.expire_at || '',
      monthly_quota_gb: Number(f.monthly_quota_gb) || 0,
      month_rotate: monthRotate,
      price: Number(f.price) || 0,
      billing_cycle: (f.billing_cycle === undefined || f.billing_cycle === null || f.billing_cycle === '' || isNaN(Number(f.billing_cycle))) ? 30 : Number(f.billing_cycle),
      currency: f.currency || '¥',
      auto_renewal: f.auto_renewal !== false ? 1 : 0,
      grp: f.grp || '',
      country: (f.country || '').toUpperCase().slice(0, 2),
      probe_targets: f.probe_targets || '',
      hw_profile: hwProfile,
      hidden
    });
  };

  const deleteAgent = (id) => stmts.softDeleteAgent.run(Date.now(), id).changes;
  const listDeletedAgents = () => stmts.getDeletedAgents.all();
  const getAgentIncludingDeleted = (id) => stmts.getAgentIncludingDeleted.get(id);
  const restoreAgent = (id) => stmts.restoreAgentRow.run(id).changes;

  const DAY_MS = 86400000;
  const openOnlineSession = (agentId, startedAt) => {
    try {
      return Number(stmts.openOnlineSession.run(agentId, startedAt).lastInsertRowid);
    } catch (e) {
      if (String(e && e.message).includes('UNIQUE')) {
        const row = stmts.getOpenOnlineSession.get(agentId);
        return row ? row.id : null;
      }
      throw e;
    }
  };
  const getOpenOnlineSession = (agentId) => stmts.getOpenOnlineSession.get(agentId);
  const getLastOnlineSession = (agentId) => stmts.getLastOnlineSession.get(agentId);
  const getLastClosedOnlineSession = (agentId) => stmts.getLastClosedOnlineSession.get(agentId);
  const closeOnlineSession = (id, endedAt, reason) => stmts.closeOnlineSession.run(endedAt, reason || '', id).changes > 0;

  function localDayStart(ts) {
    const d = new Date(ts);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  }
  function localDayKey(ts) {
    const d = new Date(ts);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function nextLocalDayStart(ts) {
    const d = new Date(ts);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  }
  function addSessionByDay(map, s, from, to) {
    let cur = Math.max(s.started_at, from);
    const end = Math.min(s.ended_at == null ? to : s.ended_at, to);
    while (cur < end) {
      const segEnd = Math.min(end, nextLocalDayStart(cur));
      if (segEnd <= cur) break;
      const key = localDayKey(cur);
      map.set(key, (map.get(key) || 0) + Math.round((segEnd - cur) / 1000));
      cur = segEnd;
    }
  }

  function onlineHistory(agentId, days, nowMs) {
    const now = Number(nowMs) || Date.now();
    const n = Math.max(1, Math.min(90, Math.floor(Number(days) || 30)));
    const todayStart = localDayStart(now);
    const since = (() => {
      const d = new Date(todayStart);
      return new Date(d.getFullYear(), d.getMonth(), d.getDate() - (n - 1)).getTime();
    })();
    const rows = stmts.onlineSessionsSince.all(agentId, since);
    const perDay = new Map();
    for (const s of rows) addSessionByDay(perDay, s, since, now);

    const daily = [];
    let upTotal = 0;
    for (let t = since; t <= now;) {
      const key = localDayKey(t);
      const dayStart = localDayStart(t);
      const dayEnd = nextLocalDayStart(t);
      const up = perDay.get(key) || 0;
      const span = Math.max(0, Math.round((Math.min(dayEnd, now) - dayStart) / 1000));
      daily.push({ date: key, up_sec: up, pct: span > 0 ? Math.round((up / span) * 1000) / 10 : null });
      upTotal += up;
      t = dayEnd;
    }

    const firstStart = rows.length ? Math.max(rows[0].started_at, since) : now;
    const covered = Math.max(0, Math.round((now - firstStart) / 1000));
    const uptime_pct = covered > 0 ? Math.round(Math.min(100, (upTotal / covered) * 100) * 10) / 10 : null;
    const outages = [];
    let prevEnd = null;
    for (const s of rows) {
      if (prevEnd != null && s.started_at > prevEnd) {
        outages.push({ started_at: prevEnd, ended_at: s.started_at, duration_sec: Math.round((s.started_at - prevEnd) / 1000) });
      }
      if (s.ended_at != null) prevEnd = Math.max(prevEnd || 0, s.ended_at);
    }
    const last = rows[rows.length - 1];
    if (!last || last.ended_at != null) {
      if (prevEnd != null && now - prevEnd >= 60000) {
        outages.push({ started_at: prevEnd, ended_at: null, duration_sec: Math.round((now - prevEnd) / 1000) });
      }
    }
    outages.sort((a, b) => b.started_at - a.started_at);

    // 逐小时心跳（最近 24 个本地小时）：短时抖动在日粒度下不可见，这里单独给出。
    // 尾格为当前小时（span 按已过去时长）；早于首条 session 的小时 pct=null（无数据），
    // 不伪造成 0% 停机。小时边界用本地时间逐格回推，避免 DST 地区按 86400 硬算漂移。
    const hourStarts = [];
    {
      const d = new Date(now);
      d.setMinutes(0, 0, 0);
      for (let i = 0; i < 24; i++) {
        hourStarts.push(d.getTime());
        d.setHours(d.getHours() - 1);
      }
      hourStarts.reverse();
    }
    const hourly = hourStarts.map((start, i) => {
      const end = i === hourStarts.length - 1 ? now : hourStarts[i + 1];
      // 首条 session 落在小时中间时，分母从 session 起点起算（与 uptime_pct 同口径），
      // 避免把「节点还没上线」的第一小时误判成停机。
      const coveredFrom = Math.max(start, firstStart);
      const span = Math.max(0, Math.round((end - coveredFrom) / 1000));
      if (span <= 0) return { ts: start, up_sec: 0, span_sec: 0, pct: null };
      let up = 0;
      for (const s of rows) {
        const from = Math.max(s.started_at, coveredFrom);
        const to = Math.min(s.ended_at == null ? now : s.ended_at, end);
        if (to > from) up += (to - from) / 1000;
      }
      up = Math.min(up, span);
      return {
        ts: start,
        up_sec: Math.round(up),
        span_sec: span,
        pct: Math.round((up / span) * 1000) / 10,
      };
    });

    return { days: n, since, now, daily, outages: outages.slice(0, 20), uptime_pct, hourly };
  }

  function onlineUptimeAll(sinceTs, nowMs) {
    const now = Number(nowMs) || Date.now();
    const since = Number(sinceTs) || (now - 30 * DAY_MS);
    const rows = stmts.allOnlineSessionsSince.all(since);
    const sums = new Map();
    for (const s of rows) {
      const cur = sums.get(s.agent_id) || { up: 0, first: null };
      const from = Math.max(s.started_at, since);
      const to = Math.min(s.ended_at == null ? now : s.ended_at, now);
      if (to > from) cur.up += Math.round((to - from) / 1000);
      const start = Math.max(s.started_at, since);
      if (cur.first == null || start < cur.first) cur.first = start;
      sums.set(s.agent_id, cur);
    }
    const out = {};
    for (const [id, s] of sums) {
      const covered = Math.max(0, Math.round((now - s.first) / 1000));
      out[id] = covered > 0 ? Math.round(Math.min(100, (s.up / covered) * 100) * 10) / 10 : null;
    }
    return out;
  }

  function cleanupOnlineSessions(nowMs) {
    const now = Number(nowMs) || Date.now();
    const removed = stmts.deleteOrphanOnlineSessions.run().changes;
    let closed = 0;
    for (const s of stmts.listOpenOnlineSessions.all()) {
      const a = stmts.getAgent.get(s.agent_id);
      if (!a) continue;
      const iv = observedIntervalSec(a.id) || Number(process.env.AGENT_INTERVAL || 20);
      const staleMs = Math.max(24 * 3600 * 1000, iv * 48 * 1000);
      if (!a.last_seen || now - a.last_seen > staleMs) {
        const end = Math.max(a.last_seen || 0, s.started_at);
        if (stmts.closeOnlineSession.run(end, 'stale', s.id).changes > 0) closed++;
      }
    }
    return { removed, closed };
  }

  const touchAgent = (id, os, hostname, version) =>
    stmts.touch.run(Date.now(), os || '', hostname || '', version || '', id);
  const setAgentCores = (id, cores) => {
    const n = Math.floor(Number(cores));
    if (!Number.isFinite(n) || n < 1 || n > 1024) return 0;
    return stmts.setAgentCores.run(n, id, n).changes;
  };
  const setAgentBuild = (id, buildSha, buildTime, platform) => {
    const sha = String(buildSha || '');
    const tm = String(buildTime || '');
    const pf = String(platform || '');
    return stmts.setAgentBuild.run(sha, tm, pf, id, sha, tm, pf).changes > 0;
  };
  const setAgentBuildTag = (id, tag) => {
    const t = String(tag == null ? '' : tag).trim().slice(0, 32);
    return stmts.setAgentBuildTag.run(t, id).changes > 0;
  };

  return {
    createAgent, approveAgent, getMonitoredAgents, getPublicAgents, getPublicAgent,
    getAgent, getAgents, resetAgentToken,
    updateAgent, deleteAgent, listDeletedAgents, getAgentIncludingDeleted, restoreAgent,
    getOpenOnlineSession, getLastOnlineSession, getLastClosedOnlineSession,
    openOnlineSession, closeOnlineSession, onlineHistory, onlineUptimeAll, cleanupOnlineSessions,
    touchAgent, setAgentCores, setAgentBuild, setAgentBuildTag,
    listExpiredDeletedAgentIds: (cutoff) => stmts.expiredDeletedAgents.all(cutoff).map((row) => row.id),
    hardDeleteAgent: (id) => stmts.hardDeleteAgent.run(id),
    purgeAgentOnlineSessions: (id) => stmts.deleteOnlineSessionsByAgent.run(id),
    pruneOnlineSessions: (cutoff) => stmts.pruneOnlineSessions.run(cutoff).changes,
  };
};
