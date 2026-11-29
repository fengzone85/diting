'use strict';

module.exports = function createSettingsStore(db, { getConfig, setConfig, deleteConfig }) {
  const SETTINGS_KEY = 'ui_settings';
  const AI_CONFIG_KEY = 'ai_config';
  const AI_STATE_KEY = 'ai_state';
  const BACKUP_STATE_KEY = 'backup_state';
  const RESTORE_AUDIT_PENDING_KEY = 'restore_audit_pending';
  const RESTORE_AUDIT_LAST_KEY = 'restore_audit_last';

  function getUiSettings() {
    const def = { site_title: '', site_description: '', site_url: '', custom_css: '', custom_head: '', custom_body: '', default_sort: 'created', group_order: [], agent_server_url: '', admin_allow_ips: '', alert: { cpu_pct: 90, mem_pct: 90, offline_sec: 60 }, public_enabled: true,
      public_show_business: true,
      public_show_hardware: true,
      home_layout: 'grid', public_theme: 'default', probe_targets: 'CM:www.10086.cn:443,CT:101.226.4.6,CU:202.106.0.20,GG:8.8.8.8', retention_days: 30, social_email: '', social_telegram: '', social_qq: '', social_website: '',
      glass_preset: 'emerald',
      glass_custom: {},
      color_vision: 'normal',
      card_scheme: 'official',
      card_size: 'comfortable',
      admin_dashboard_layout: null,
      background: { enabled: false, type: 'image', url: '', blur: 8, overlay: 50 },
      announcement: { enabled: false, title: '', content: '' },
      provider_aliases: {},
      custom_tags: {},
      visitor_info: false,
      backup_schedule: 'off',
      backup_hour: 3,
      backup_keep_days: 14,
      backup_keep_count: 10,
      capacity_enabled: true,
      capacity_max_rows: 2000000,
      capacity_max_mb: 2048,
      backup_compress: true,
      billing: {
        base_currency: 'CNY',
        rates: {},
        updated_at: 0,
        source: 'manual',
        api: { provider: '', base: 'CNY', rates: {}, updated_at: 0, last_try_at: 0, status: 'never', error: '' },
      }
    };
    try {
      const o = JSON.parse(getConfig(SETTINGS_KEY) || '{}');
      const merged = Object.assign(def, o);
      merged.alert = Object.assign(def.alert, (o && o.alert) || {});
      merged.billing = Object.assign({
        base_currency: 'CNY',
        rates: {},
        updated_at: 0,
        source: 'manual',
        api: { provider: '', base: 'CNY', rates: {}, updated_at: 0, last_try_at: 0, status: 'never', error: '' },
      }, (o && o.billing) || {});
      merged.billing.rates = Object.assign({}, (o && o.billing && o.billing.rates) || {});
      merged.billing.api = Object.assign(
        { provider: '', base: merged.billing.base_currency || 'CNY', rates: {}, updated_at: 0, last_try_at: 0, status: 'never', error: '' },
        (o && o.billing && o.billing.api) || {},
      );
      merged.billing.api.rates = Object.assign({}, (o && o.billing && o.billing.api && o.billing.api.rates) || {});
      return merged;
    }
    catch { return def; }
  }
  function setUiSettings(o) { setConfig(SETTINGS_KEY, JSON.stringify(o || {})); }

  function getRetentionDays() {
    try {
      const raw = getConfig(SETTINGS_KEY);
      if (raw) {
        const o = JSON.parse(raw);
        if (o && o.retention_days !== undefined && o.retention_days !== null && o.retention_days !== '') {
          const n = Number(o.retention_days);
          if (Number.isFinite(n) && n > 0) return Math.min(3650, Math.max(7, Math.floor(n)));
        }
      }
    } catch {}
    const env = Number(process.env.RETENTION_DAYS);
    if (Number.isFinite(env) && env > 0) return Math.min(3650, Math.max(7, Math.floor(env)));
    return 30;
  }

  function resolveAlertThresholds() {
    let storedAlert = {};
    try {
      const raw = getConfig(SETTINGS_KEY);
      if (raw) {
        const o = JSON.parse(raw);
        if (o && typeof o.alert === 'object' && o.alert) storedAlert = o.alert;
      }
    } catch {}
    const pick = (key, envName, def, min, max) => {
      const v = storedAlert[key];
      if (v !== undefined && v !== null && v !== '') {
        const n = Number(v);
        if (Number.isFinite(n)) return Math.min(max, Math.max(min, Math.floor(n)));
      }
      const env = Number(process.env[envName]);
      if (Number.isFinite(env) && env > 0) return Math.min(max, Math.max(min, Math.floor(env)));
      return def;
    };
    return {
      offline_sec: pick('offline_sec', 'OFFLINE_THRESHOLD_SEC', 60, 10, 86400),
      cpu_pct: pick('cpu_pct', 'ALERT_CPU_PCT', 90, 1, 100),
      mem_pct: pick('mem_pct', 'ALERT_MEM_PCT', 90, 1, 100),
      disk_pct: pick('disk_pct', 'DISK_ALERT_PCT', 90, 1, 100),
      temp_c: pick('temp_c', 'TEMP_ALERT_C', 80, 1, 200)
    };
  }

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

  function getAiConfig() {
    const def = {
      enabled: false,
      provider: 'openai',
      base_url: '',
      model: 'gpt-4o-mini',
      api_key: '',
      schedule_freq: 'daily',
      schedule_time: '08:00',
      tz_offset_hours: 8,
      locale: 'zh-CN',
      log_retention_days: 30,
      silent_days: 3,
      node_cache_ttl_minutes: 30,
      period_hours: 24
    };
    try {
      const o = JSON.parse(getConfig(AI_CONFIG_KEY) || '{}');
      return Object.assign(def, o);
    } catch { return def; }
  }
  function getAiConfigRaw() {
    try { return JSON.parse(getConfig(AI_CONFIG_KEY) || '{}'); } catch { return {}; }
  }
  function setAiConfig(incoming) {
    const cur = getAiConfigRaw();
    const merged = Object.assign({}, cur, incoming || {});
    if (incoming && incoming.api_key === '' && cur.api_key) merged.api_key = cur.api_key;
    if (process.env.AI_KEY_FROM_ENV === '1') delete merged.api_key;
    setConfig(AI_CONFIG_KEY, JSON.stringify(merged));
  }
  function clearAiApiKey() {
    const raw = getAiConfigRaw();
    if (!raw || !Object.prototype.hasOwnProperty.call(raw, 'api_key')) return false;
    delete raw.api_key;
    setConfig(AI_CONFIG_KEY, JSON.stringify(raw));
    return true;
  }
  function getAiState() {
    const def = { last_run_ts: 0, last_status: 'idle', last_error: '', last_duration_ms: 0 };
    try {
      const o = JSON.parse(getConfig(AI_STATE_KEY) || '{}');
      return Object.assign(def, o);
    } catch { return def; }
  }
  function setAiState(s) { setConfig(AI_STATE_KEY, JSON.stringify(s)); }

  function getBackupState() {
    const def = {
      last_run_ts: 0,
      last_status: 'unknown',
      last_file: '',
      last_size_bytes: 0,
      last_raw_bytes: 0,
      last_duration_ms: 0,
      last_error: '',
      last_pruned: 0,
      backup_count: 0,
      total_bytes: 0,
      updated_at: 0
    };
    try {
      const o = JSON.parse(getConfig(BACKUP_STATE_KEY) || '{}');
      return Object.assign(def, o);
    } catch { return def; }
  }
  function setBackupState(s) {
    const merged = Object.assign(getBackupState(), s || {}, { updated_at: Date.now() });
    setConfig(BACKUP_STATE_KEY, JSON.stringify(merged));
  }

  function parseJsonConfig(key) {
    try {
      const o = JSON.parse(getConfig(key) || 'null');
      return o && typeof o === 'object' ? o : null;
    } catch { return null; }
  }
  function getRestoreAuditPending() { return parseJsonConfig(RESTORE_AUDIT_PENDING_KEY); }
  function setRestoreAuditPending(v) { setConfig(RESTORE_AUDIT_PENDING_KEY, JSON.stringify(v || {})); }
  function clearRestoreAuditPending() { deleteConfig(RESTORE_AUDIT_PENDING_KEY); }
  function getRestoreAuditReport() { return parseJsonConfig(RESTORE_AUDIT_LAST_KEY); }
  function setRestoreAuditReport(r) { setConfig(RESTORE_AUDIT_LAST_KEY, JSON.stringify(r || {})); }

  return {
    getUiSettings, setUiSettings, getRetentionDays, resolveAlertThresholds, observedIntervalSec,
    getAiConfig, setAiConfig, clearAiApiKey, getAiState, setAiState,
    getBackupState, setBackupState,
    getRestoreAuditPending, setRestoreAuditPending, clearRestoreAuditPending,
    getRestoreAuditReport, setRestoreAuditReport,
  };
};
