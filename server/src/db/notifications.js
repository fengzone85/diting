'use strict';

module.exports = function createNotificationsStore(db, { getConfig, setConfig }) {
  const stmts = {
    getAlertState: db.prepare('SELECT * FROM alert_state WHERE agent_id=? AND type=?'),
    setAlertState: db.prepare('INSERT OR REPLACE INTO alert_state (agent_id, type, last_sent) VALUES (?,?,?)'),
    clearAlertState: db.prepare('DELETE FROM alert_state WHERE agent_id=? AND type=?'),
    purgeAlertState: db.prepare('DELETE FROM alert_state WHERE agent_id=?'),
    purgeAlertOverride: db.prepare('DELETE FROM alert_overrides WHERE agent_id=?'),
    getAlertOverride: db.prepare('SELECT * FROM alert_overrides WHERE agent_id=?'),
    listAlertOverrides: db.prepare('SELECT * FROM alert_overrides ORDER BY agent_id'),
    deleteAlertOverride: db.prepare('DELETE FROM alert_overrides WHERE agent_id=?'),
    upsertAlertOverride: db.prepare(`INSERT INTO alert_overrides
      (agent_id, offline_sec, cpu_pct, mem_pct, disk_pct, temp_c, cooldown, muted, updated_at)
      VALUES (@agent_id, @offline_sec, @cpu_pct, @mem_pct, @disk_pct, @temp_c, @cooldown, @muted, @updated_at)
      ON CONFLICT(agent_id) DO UPDATE SET
        offline_sec=@offline_sec, cpu_pct=@cpu_pct, mem_pct=@mem_pct, disk_pct=@disk_pct,
        temp_c=@temp_c, cooldown=@cooldown, muted=@muted, updated_at=@updated_at`),
    getGroupAlertOverride: db.prepare('SELECT * FROM alert_group_overrides WHERE grp=?'),
    listGroupAlertOverrides: db.prepare('SELECT * FROM alert_group_overrides ORDER BY grp'),
    deleteGroupAlertOverride: db.prepare('DELETE FROM alert_group_overrides WHERE grp=?'),
    upsertGroupAlertOverride: db.prepare(`INSERT INTO alert_group_overrides
      (grp, offline_sec, cpu_pct, mem_pct, disk_pct, temp_c, cooldown, muted, updated_at)
      VALUES (@grp, @offline_sec, @cpu_pct, @mem_pct, @disk_pct, @temp_c, @cooldown, @muted, @updated_at)
      ON CONFLICT(grp) DO UPDATE SET
        offline_sec=@offline_sec, cpu_pct=@cpu_pct, mem_pct=@mem_pct, disk_pct=@disk_pct,
        temp_c=@temp_c, cooldown=@cooldown, muted=@muted, updated_at=@updated_at`),
    insertChannelIfAbsent: db.prepare(`INSERT OR IGNORE INTO notify_channels
      (type, name, enabled, config, created_at, updated_at) VALUES (?,?,?,'{}',?,?)`),
    insertNotifyChannel: db.prepare(`INSERT INTO notify_channels
      (type, name, enabled, config, created_at, updated_at) VALUES (@type, @name, @enabled, @config, @created_at, @updated_at)`),
    getNotifyChannel: db.prepare('SELECT * FROM notify_channels WHERE id=?'),
    listNotifyChannels: db.prepare('SELECT * FROM notify_channels ORDER BY id'),
    updateNotifyChannel: db.prepare(`UPDATE notify_channels
      SET name=@name, enabled=@enabled, config=@config, updated_at=@updated_at WHERE id=@id`),
    deleteNotifyChannel: db.prepare('DELETE FROM notify_channels WHERE id=?'),
    countNotifyGroups: db.prepare('SELECT COUNT(*) AS n FROM notify_groups'),
    insertNotifyGroup: db.prepare(`INSERT INTO notify_groups
      (name, events, enabled, created_at, updated_at) VALUES (@name, @events, @enabled, @created_at, @updated_at)`),
    getNotifyGroup: db.prepare('SELECT * FROM notify_groups WHERE id=?'),
    listNotifyGroups: db.prepare('SELECT * FROM notify_groups ORDER BY id'),
    updateNotifyGroup: db.prepare(`UPDATE notify_groups
      SET name=@name, events=@events, enabled=@enabled, updated_at=@updated_at WHERE id=@id`),
    deleteNotifyGroup: db.prepare('DELETE FROM notify_groups WHERE id=?'),
    listEnabledGroupsForEvent: db.prepare('SELECT * FROM notify_groups WHERE enabled=1'),
    bindGroupChannel: db.prepare('INSERT OR IGNORE INTO notify_group_channels (group_id, channel_id) VALUES (?,?)'),
    clearGroupChannels: db.prepare('DELETE FROM notify_group_channels WHERE group_id=?'),
    deleteGroupChannelByChannel: db.prepare('DELETE FROM notify_group_channels WHERE channel_id=?'),
    listGroupChannelIds: db.prepare('SELECT channel_id FROM notify_group_channels WHERE group_id=?'),
    listGroupChannelRows: db.prepare(`SELECT g.group_id, g.channel_id FROM notify_group_channels g
      JOIN notify_channels c ON c.id=g.channel_id WHERE c.enabled=1`),
  };

  const getAlertState = (agent_id, type) => stmts.getAlertState.get(agent_id, type);
  const setAlertState = (agent_id, type, ts) => stmts.setAlertState.run(agent_id, type, ts);
  const clearAlertState = (agent_id, type) => stmts.clearAlertState.run(agent_id, type);

  const ALERT_OVERRIDE_LIMITS = {
    offline_sec: [10, 86400],
    cpu_pct: [1, 100],
    mem_pct: [1, 100],
    disk_pct: [1, 100],
    temp_c: [-50, 200],
    cooldown: [60, 86400]
  };
  const ALERT_OVERRIDE_KEYS = Object.keys(ALERT_OVERRIDE_LIMITS);

  function normAlertOverrideValue(key, v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    const [min, max] = ALERT_OVERRIDE_LIMITS[key];
    return Math.min(max, Math.max(min, n));
  }

  function mergeOverrideRow(base, fields) {
    const row = {};
    for (const k of ALERT_OVERRIDE_KEYS) {
      row[k] = Object.prototype.hasOwnProperty.call(fields, k)
        ? normAlertOverrideValue(k, fields[k])
        : (base && base[k] !== undefined ? base[k] : null);
    }
    row.muted = Object.prototype.hasOwnProperty.call(fields, 'muted')
      ? (fields.muted ? 1 : 0)
      : (base && base.muted ? 1 : 0);
    return row;
  }

  function upsertAlertOverride(agentId, fields) {
    const base = stmts.getAlertOverride.get(agentId);
    const row = mergeOverrideRow(base, fields || {});
    stmts.upsertAlertOverride.run(Object.assign({ agent_id: agentId, updated_at: Date.now() }, row));
    return stmts.getAlertOverride.get(agentId);
  }

  function upsertGroupAlertOverride(grp, fields) {
    const key = typeof grp === 'string' ? grp : '';
    const base = stmts.getGroupAlertOverride.get(key);
    const row = mergeOverrideRow(base, fields || {});
    stmts.upsertGroupAlertOverride.run(Object.assign({ grp: key, updated_at: Date.now() }, row));
    return stmts.getGroupAlertOverride.get(key);
  }

  const getAlertOverride = (agentId) => stmts.getAlertOverride.get(agentId) || null;
  const listAlertOverrides = () => stmts.listAlertOverrides.all();
  const deleteAlertOverride = (agentId) => stmts.deleteAlertOverride.run(agentId).changes > 0;
  const getGroupAlertOverride = (grp) => stmts.getGroupAlertOverride.get(grp || '') || null;
  const listGroupAlertOverrides = () => stmts.listGroupAlertOverrides.all();
  const deleteGroupAlertOverride = (grp) => stmts.deleteGroupAlertOverride.run(grp || '').changes > 0;

  function channelOut(r) {
    let config = {};
    try { config = JSON.parse(r.config || '{}'); } catch { config = {}; }
    return {
      id: r.id,
      type: r.type,
      name: r.name,
      enabled: !!r.enabled,
      config,
      created_at: r.created_at,
      updated_at: r.updated_at
    };
  }

  const listNotifyChannels = () => stmts.listNotifyChannels.all().map(channelOut);
  const getNotifyChannel = (id) => {
    const r = stmts.getNotifyChannel.get(Number(id));
    return r ? channelOut(r) : null;
  };

  function createNotifyChannel(input) {
    const now = Date.now();
    const r = stmts.insertNotifyChannel.run({
      type: input.type,
      name: input.name,
      enabled: input.enabled === false ? 0 : 1,
      config: JSON.stringify(input.config || {}),
      created_at: now,
      updated_at: now
    });
    return getNotifyChannel(Number(r.lastInsertRowid));
  }

  function updateNotifyChannel(id, patch) {
    const cur = getNotifyChannel(id);
    if (!cur) return null;
    stmts.updateNotifyChannel.run({
      id: Number(id),
      name: patch.name !== undefined ? String(patch.name) : cur.name,
      enabled: patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : (cur.enabled ? 1 : 0),
      config: patch.config !== undefined ? JSON.stringify(patch.config) : JSON.stringify(cur.config),
      updated_at: Date.now()
    });
    return getNotifyChannel(id);
  }

  function deleteNotifyChannel(id) {
    stmts.deleteGroupChannelByChannel.run(Number(id));
    return stmts.deleteNotifyChannel.run(Number(id)).changes > 0;
  }

  function groupOut(g) {
    let events = [];
    try { events = JSON.parse(g.events || '[]'); } catch { events = []; }
    return {
      id: g.id,
      name: g.name,
      enabled: !!g.enabled,
      events,
      channel_ids: stmts.listGroupChannelIds.all(g.id).map((r) => r.channel_id),
      created_at: g.created_at,
      updated_at: g.updated_at
    };
  }

  const listNotifyGroups = () => stmts.listNotifyGroups.all().map(groupOut);
  const getNotifyGroup = (id) => {
    const g = stmts.getNotifyGroup.get(Number(id));
    return g ? groupOut(g) : null;
  };

  function replaceGroupChannels(groupId, channelIds) {
    stmts.clearGroupChannels.run(groupId);
    for (const cid of channelIds || []) stmts.bindGroupChannel.run(groupId, Number(cid));
  }

  function createNotifyGroup(input) {
    const now = Date.now();
    const r = stmts.insertNotifyGroup.run({
      name: input.name,
      events: JSON.stringify(input.events || []),
      enabled: input.enabled === false ? 0 : 1,
      created_at: now,
      updated_at: now
    });
    const id = Number(r.lastInsertRowid);
    replaceGroupChannels(id, input.channel_ids);
    return getNotifyGroup(id);
  }

  function updateNotifyGroup(id, patch) {
    const cur = getNotifyGroup(id);
    if (!cur) return null;
    stmts.updateNotifyGroup.run({
      id: Number(id),
      name: patch.name !== undefined ? String(patch.name) : cur.name,
      events: patch.events !== undefined ? JSON.stringify(patch.events) : JSON.stringify(cur.events),
      enabled: patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : (cur.enabled ? 1 : 0),
      updated_at: Date.now()
    });
    if (patch.channel_ids !== undefined) replaceGroupChannels(Number(id), patch.channel_ids);
    return getNotifyGroup(id);
  }

  function deleteNotifyGroup(id) {
    stmts.clearGroupChannels.run(Number(id));
    return stmts.deleteNotifyGroup.run(Number(id)).changes > 0;
  }

  function listEnabledChannelsForEvent(event) {
    const groupIds = new Set();
    for (const g of stmts.listEnabledGroupsForEvent.all()) {
      let events = [];
      try { events = JSON.parse(g.events || '[]'); } catch { events = []; }
      if (events.includes('*') || events.includes(event)) groupIds.add(g.id);
    }
    if (!groupIds.size) return [];
    const channelIds = new Set();
    for (const row of stmts.listGroupChannelRows.all()) {
      if (groupIds.has(row.group_id)) channelIds.add(row.channel_id);
    }
    if (!channelIds.size) return [];
    return stmts.listNotifyChannels.all().map(channelOut).filter((c) => c.enabled && channelIds.has(c.id));
  }

  function initNotifyMigrationIfNeeded() {
    try {
      const now = Date.now();
      // mail 默认启用（未配置时由就绪过滤跳过）；telegram 未配置凭据，默认禁用，
      // 避免把「假装可用」的渠道展示给用户（存量库 INSERT OR IGNORE 不受影响）。
      stmts.insertChannelIfAbsent.run('mail', 'mail', 1, now, now);
      stmts.insertChannelIfAbsent.run('telegram', 'telegram', 0, now, now);
      if (stmts.countNotifyGroups.get().n === 0) {
        const r = stmts.insertNotifyGroup.run({
          name: 'default', events: JSON.stringify(['*']), enabled: 1, created_at: now, updated_at: now
        });
        const gid = Number(r.lastInsertRowid);
        for (const ch of stmts.listNotifyChannels.all()) stmts.bindGroupChannel.run(gid, ch.id);
      }
    } catch (e) {
      console.error('[db] notify seed migration failed:', e.message);
    }
  }

  const NOTIFY_KEY = 'notify_config';
  function getNotifyConfigRaw() {
    try { return JSON.parse(getConfig(NOTIFY_KEY) || '{}'); } catch { return {}; }
  }
  function getNotifyConfig() {
    const def = {
      smtp_host: process.env.SMTP_HOST || 'smtp.qq.com',
      smtp_port: Number(process.env.SMTP_PORT || 465),
      smtp_secure: process.env.SMTP_SECURE !== 'false',
      smtp_user: process.env.SMTP_USER || '',
      smtp_pass: process.env.SMTP_PASS || '',
      alert_from: process.env.ALERT_FROM || process.env.SMTP_USER || '',
      alert_to: process.env.ALERT_TO || process.env.SMTP_USER || '',
      telegram_bot_token: process.env.TELEGRAM_BOT_TOKEN || '',
      telegram_chat_id: process.env.TELEGRAM_CHAT_ID || ''
    };
    return Object.assign(def, getNotifyConfigRaw());
  }
  function setNotifyConfig(incoming) {
    const cur = getNotifyConfigRaw();
    const merged = Object.assign({}, cur, incoming || {});
    if (incoming && incoming.smtp_pass === '' && cur.smtp_pass) merged.smtp_pass = cur.smtp_pass;
    if (incoming && incoming.telegram_bot_token === '' && cur.telegram_bot_token) merged.telegram_bot_token = cur.telegram_bot_token;
    setConfig(NOTIFY_KEY, JSON.stringify(merged));
  }

  initNotifyMigrationIfNeeded();

  return {
    getAlertState, setAlertState, clearAlertState,
    getAlertOverride, listAlertOverrides, upsertAlertOverride, deleteAlertOverride,
    getGroupAlertOverride, listGroupAlertOverrides, upsertGroupAlertOverride, deleteGroupAlertOverride,
    ALERT_OVERRIDE_KEYS, ALERT_OVERRIDE_LIMITS,
    listNotifyChannels, getNotifyChannel, createNotifyChannel, updateNotifyChannel, deleteNotifyChannel,
    listNotifyGroups, getNotifyGroup, createNotifyGroup, updateNotifyGroup, deleteNotifyGroup,
    listEnabledChannelsForEvent, initNotifyMigrationIfNeeded,
    getNotifyConfig, setNotifyConfig,
    purgeAlertState: (agentId) => stmts.purgeAlertState.run(agentId),
    purgeAlertOverride: (agentId) => stmts.purgeAlertOverride.run(agentId),
  };
};
