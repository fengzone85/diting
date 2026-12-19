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
const { spawnSync } = require('node:child_process');
const db = require('../src/db');

const T = 1760000000000;
const realNow = Date.now;
const envKeys = ['RETENTION_DAYS', 'ALERT_CPU_PCT', 'ALERT_MEM_PCT', 'OFFLINE_THRESHOLD_SEC', 'DISK_ALERT_PCT', 'TEMP_ALERT_C', 'AI_KEY_FROM_ENV'];
const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

function withClock(value, fn) {
  Date.now = () => value;
  try { return fn(); } finally { Date.now = realNow; }
}

function restoreEnv() {
  for (const key of envKeys) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
}

function runIsolated(source) {
  const r = spawnSync(process.execPath, ['-e', source], {
    cwd: require('node:path').join(__dirname, '..'),
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.equal(r.status, 0, r.stderr);
  const line = (r.stdout || '').split('\n').find((item) => item.startsWith('OUT:'));
  assert.ok(line, `子进程未输出。stdout=${r.stdout}\nstderr=${r.stderr}`);
  return JSON.parse(line.slice(4));
}

after(() => {
  restoreEnv();
  Date.now = realNow;
  db.db.close();
});

test('门面导出仍为 187 个，通知内部清理方法不公开', () => {
  // 185 = 原 183 + getPublicAgents/getPublicAgent（2026-12-09 节点公开可见性）
  // 187 = +insertMetricBackfill/getTrafficSnapshot（2026-12-20 短缓冲补传）
  assert.equal(Object.keys(db).length, 187);
  assert.equal(Object.hasOwn(db, 'purgeAlertState'), false);
  assert.equal(Object.hasOwn(db, 'purgeAlertOverride'), false);
});

test('恢复查询：空库哨兵、表列与只读结果形态不变', () => {
  const result = runIsolated(`
    process.env.DB_PATH = ':memory:';
    const db = require('./src/db');
    process.stdout.write('OUT:' + JSON.stringify({
      exists: db.auditTableExists('agents'),
      missing: db.auditTableExists('missing_table'),
      columns: db.auditTableColumns('agents'),
      stats: db.auditMetricsStats(123),
      histogram: db.auditMetricsHistogram(123, 1000, 10),
      range: db.auditMetricsRange(),
      traffic: db.auditTrafficState(),
      expired: db.auditExpiredDeleted(123),
    }) + '\\n');
    db.db.close();
  `);
  assert.equal(result.exists, true);
  assert.equal(result.missing, false);
  assert.ok(result.columns.includes('id'));
  assert.deepEqual(result.stats, { total: 0, stats: { n: 0, mn: 0, mx: 0 } });
  assert.deepEqual(result.histogram, []);
  assert.deepEqual(result.range, { mn: null, mx: null });
  assert.deepEqual(result.traffic, []);
  assert.equal(result.expired, 0);
});

test('恢复查询：metrics 统计、直方图分组与范围保持 SQL 语义', () => {
  const result = runIsolated(`
    process.env.DB_PATH = ':memory:';
    const db = require('./src/db');
    const a = db.createAgent({ name: 'metrics' });
    db.insertMetric(a.id, { ts: 9500, interval: 10 });
    db.insertMetric(a.id, { ts: 8500, interval: 10 });
    db.insertMetric(a.id, { ts: 7500, interval: 10 });
    process.stdout.write('OUT:' + JSON.stringify({
      stats: db.auditMetricsStats(10000),
      histogram: db.auditMetricsHistogram(10000, 1000, 10),
      range: db.auditMetricsRange(),
    }) + '\\n');
    db.db.close();
  `);
  assert.deepEqual(result.stats, { total: 3, stats: { n: 3, mn: 7500, mx: 9500 } });
  assert.deepEqual(result.histogram, [
    { idx: 2, rows: 1, from_ts: 7500, to_ts: 7500 },
    { idx: 1, rows: 1, from_ts: 8500, to_ts: 8500 },
    { idx: 0, rows: 1, from_ts: 9500, to_ts: 9500 },
  ]);
  assert.deepEqual(result.range, { mn: 7500, mx: 9500 });
});

test('identity：自注册计数、管理员凭据、Setup Token 与 2FA 包装不变', () => {
  assert.equal(db.getSelfRegisteredCount(), 0);
  assert.equal(db.bumpSelfRegisteredCount(), 1);
  assert.equal(db.bumpSelfRegisteredCount(), 2);

  assert.equal(db.getAdminTokenHash(), '');
  assert.equal(db.setAdminTokenHashIfAbsent('hash-a'), true);
  assert.equal(db.setAdminTokenHashIfAbsent('hash-b'), false);
  assert.equal(db.getAdminTokenHash(), 'hash-a');
  db.clearAdminTokenHash();
  assert.equal(db.getAdminTokenHash(), '');

  db.setAdminPasswordHash('password-hash');
  assert.equal(db.getAdminPasswordHash(), 'password-hash');
  db.clearAdminPasswordHash();
  assert.equal(db.getAdminPasswordHash(), '');

  db.setConfig('login_guard_global', '{');
  assert.equal(db.getLoginGuardGlobal(), null);
  db.setLoginGuardGlobal({ fails: 3, bannedUntil: T });
  assert.deepEqual(db.getLoginGuardGlobal(), { fails: 3, bannedUntil: T });
  db.clearLoginGuardGlobal();
  assert.equal(db.getLoginGuardGlobal(), null);

  assert.equal(db.getSetupToken(), '');
  assert.equal(db.isSetupTokenCleared(), false);
  db.setSetupToken('setup-token');
  db.markSetupTokenCleared();
  assert.equal(db.getSetupToken(), 'setup-token');
  assert.equal(db.isSetupTokenCleared(), true);
  db.clearSetupToken();
  db.unmarkSetupTokenCleared();
  assert.equal(db.getSetupToken(), '');
  assert.equal(db.isSetupTokenCleared(), false);

  assert.equal(db.get2FASecret(), null);
  assert.equal(db.is2FAEnabled(), false);
  db.set2FASecret('secret');
  db.set2FAEnabled(true);
  assert.equal(db.get2FASecret(), 'secret');
  assert.equal(db.is2FAEnabled(), true);
  db.set2FAEnabled(false);
  assert.equal(db.is2FAEnabled(), false);
});

test('identity：API Token 与 Session 的 60 秒节流及失败容忍不变', () => {
  withClock(T, () => {
    const created = db.createApiToken({ name: 'contract', agentIds: ['a', 2], expiresAt: T + 1000 });
    assert.match(created.id, /^tok_[0-9a-f]+$/);
    assert.match(created.token, /^diting_[0-9a-f]{48}$/);
    assert.deepEqual(db.findApiTokenByHash(db.hashToken(created.token)).agent_ids, ['a', '2']);

    db.touchApiToken(created.id, '192.0.2.1');
    assert.equal(db.getApiToken(created.id).last_used_at, T);
    Date.now = () => T + 59000;
    db.touchApiToken(created.id, '192.0.2.2');
    assert.equal(db.getApiToken(created.id).last_used_at, T);
    assert.equal(db.getApiToken(created.id).last_used_ip, '192.0.2.1');
    Date.now = () => T + 60000;
    db.touchApiToken(created.id, '192.0.2.3');
    assert.equal(db.getApiToken(created.id).last_used_at, T + 60000);
    assert.equal(db.getApiToken(created.id).last_used_ip, '192.0.2.3');
    assert.doesNotThrow(() => db.touchApiToken('missing', '192.0.2.4'));

    db.createSessionRow({ id: 'throttle-session', expiresAt: T + 100000, remember: true });
    db.touchSession('throttle-session');
    assert.equal(db.getSessionRow('throttle-session').last_seen, T + 60000);
    Date.now = () => T + 119000;
    db.touchSession('throttle-session');
    assert.equal(db.getSessionRow('throttle-session').last_seen, T + 60000);
    Date.now = () => T + 120000;
    db.touchSession('throttle-session');
    assert.equal(db.getSessionRow('throttle-session').last_seen, T + 120000);
    assert.doesNotThrow(() => db.touchSession('missing'));
  });
});

test('identity：会话到期/旧格式清理、批量吊销与恢复码消费不变', () => {
  withClock(T, () => {
    db.createSessionRow({ id: 'expiring', expiresAt: T + 1000, remember: true });
    db.createSessionRow({ id: 'legacy', expiresAt: 0, remember: false });
    db.createSessionRow({ id: 'kept', expiresAt: T + 100000, remember: true });
    assert.equal(db.revokeAllSessionRowsExcept('kept'), 3);
    assert.deepEqual(db.listSessions().map((row) => row.id), ['kept']);
    assert.equal(db.pruneSessions(T + 2000, T + 2000), 2);
    assert.deepEqual(db.listSessions().map((row) => row.id), ['kept']);

    assert.equal(db.countRecoveryCodes(), 0);
    assert.equal(db.addRecoveryCode('recovery-contract', T), true);
    assert.equal(db.addRecoveryCode('', T), true);
    assert.equal(db.countRecoveryCodes(), 2);
    assert.equal(db.consumeRecoveryCode(''), false);
    assert.equal(db.consumeRecoveryCode('recovery-contract'), true);
    assert.equal(db.consumeRecoveryCode('recovery-contract'), false);
    assert.equal(db.countRecoveryCodes(), 1);
    assert.equal(db.clearRecoveryCodes(), 1);
    assert.equal(db.countRecoveryCodes(), 0);
  });
});

test('notifications：种子幂等、告警覆盖归一与部分合并不变', () => {
  const channelCount = db.listNotifyChannels().length;
  const groupCount = db.listNotifyGroups().length;
  db.initNotifyMigrationIfNeeded();
  db.initNotifyMigrationIfNeeded();
  assert.equal(db.listNotifyChannels().length, channelCount);
  assert.equal(db.listNotifyGroups().length, groupCount);
  assert.ok(db.listNotifyChannels().some((row) => row.type === 'mail' && row.name === 'mail'));
  assert.ok(db.listNotifyChannels().some((row) => row.type === 'telegram' && row.name === 'telegram'));

  const first = db.upsertAlertOverride('contract-agent', {
    offline_sec: 1, cpu_pct: 200, mem_pct: 'bad', disk_pct: '', temp_c: -100, cooldown: 999999, muted: 1,
  });
  assert.equal(first.offline_sec, 10);
  assert.equal(first.cpu_pct, 100);
  assert.equal(first.mem_pct, null);
  assert.equal(first.disk_pct, null);
  assert.equal(first.temp_c, -50);
  assert.equal(first.cooldown, 86400);
  assert.equal(first.muted, 1);
  const second = db.upsertAlertOverride('contract-agent', { cpu_pct: 55, muted: 0 });
  assert.equal(second.offline_sec, 10);
  assert.equal(second.cpu_pct, 55);
  assert.equal(second.muted, 0);
  assert.equal(db.upsertAlertOverride('contract-agent', { cpu_pct: null }).cpu_pct, null);

  assert.equal(db.upsertGroupAlertOverride('contract-group', { cpu_pct: 70 }).cpu_pct, 70);
  assert.equal(db.upsertGroupAlertOverride('contract-group', { cpu_pct: null }).cpu_pct, null);
});

test('notifications：渠道/组事件路由、禁用与删除语义不变', () => {
  db.db.prepare('UPDATE notify_groups SET enabled=0').run();
  db.db.prepare('UPDATE notify_channels SET enabled=0').run();
  const c1 = db.createNotifyChannel({ type: 'webhook', name: 'contract-one', config: { url: 'https://example.test/1' } });
  const c2 = db.createNotifyChannel({ type: 'webhook', name: 'contract-two', config: { url: 'https://example.test/2' } });
  db.createNotifyGroup({ name: 'contract-offline', events: ['offline'], channel_ids: [c1.id, c2.id] });
  assert.deepEqual(db.listEnabledChannelsForEvent('offline').map((row) => row.id).sort((a, b) => a - b), [c1.id, c2.id].sort((a, b) => a - b));
  assert.deepEqual(db.listEnabledChannelsForEvent('other'), []);

  db.updateNotifyChannel(c2.id, { enabled: false });
  assert.deepEqual(db.listEnabledChannelsForEvent('offline').map((row) => row.id), [c1.id]);
  assert.equal(db.deleteNotifyChannel(c1.id), true);
  assert.equal(db.deleteNotifyChannel(c1.id), false);
  assert.deepEqual(db.listEnabledChannelsForEvent('offline'), []);
});

test('settings：UI 分层合并、整体替换与通知秘密字段保留不变', () => {
  db.deleteConfig('ui_settings');
  db.deleteConfig('notify_config');
  const defaults = db.getUiSettings();
  assert.equal(defaults.site_title, '');
  assert.equal(defaults.public_enabled, true);
  assert.deepEqual(defaults.alert, { cpu_pct: 90, mem_pct: 90, offline_sec: 60 });

  db.setUiSettings({ site_title: 'Contract', relay_enabled: true, alert: { cpu_pct: 67 }, billing: { rates: { USD: 7.2 }, api: { rates: { EUR: 7.8 } } } });
  const merged = db.getUiSettings();
  assert.equal(merged.site_title, 'Contract');
  assert.equal(merged.relay_enabled, true);
  assert.deepEqual(merged.alert, { cpu_pct: 67 });
  assert.deepEqual(merged.billing.rates, { USD: 7.2 });
  assert.deepEqual(merged.billing.api.rates, { EUR: 7.8 });
  db.setUiSettings({ site_title: 'Replacement' });
  assert.deepEqual(db.getUiSettings().alert, { cpu_pct: 90, mem_pct: 90, offline_sec: 60 });
  assert.equal(db.getUiSettings().relay_enabled, process.env.RELAY_ENABLED === '1');

  const notifyDefaults = db.getNotifyConfig();
  assert.equal(notifyDefaults.smtp_host, 'smtp.contract.test');
  assert.equal(notifyDefaults.smtp_port, 2525);
  assert.equal(notifyDefaults.smtp_secure, false);
  db.setNotifyConfig({ smtp_host: 'smtp.saved.test', smtp_pass: 'saved-pass', telegram_bot_token: 'saved-bot' });
  db.setNotifyConfig({ smtp_host: 'smtp.changed.test', smtp_pass: '', telegram_bot_token: '' });
  assert.equal(db.getNotifyConfig().smtp_host, 'smtp.changed.test');
  assert.equal(db.getNotifyConfig().smtp_pass, 'saved-pass');
  assert.equal(db.getNotifyConfig().telegram_bot_token, 'saved-bot');
});

test('settings：保留期与告警阈值保持 DB > env > default 优先级', () => {
  db.setUiSettings({ retention_days: 5, alert: { offline_sec: 5, cpu_pct: 200, mem_pct: 'bad' } });
  process.env.RETENTION_DAYS = '45';
  process.env.OFFLINE_THRESHOLD_SEC = '75';
  process.env.ALERT_CPU_PCT = '81';
  process.env.ALERT_MEM_PCT = '82';
  process.env.DISK_ALERT_PCT = '83';
  process.env.TEMP_ALERT_C = '84';
  assert.equal(db.getRetentionDays(), 7);
  assert.deepEqual(db.resolveAlertThresholds(), {
    offline_sec: 10, cpu_pct: 100, mem_pct: 82, disk_pct: 83, temp_c: 84,
  });

  db.setUiSettings({ retention_days: 'bad', alert: {} });
  assert.equal(db.getRetentionDays(), 45);
  assert.deepEqual(db.resolveAlertThresholds(), {
    offline_sec: 75, cpu_pct: 81, mem_pct: 82, disk_pct: 83, temp_c: 84,
  });
  process.env.RETENTION_DAYS = 'bad';
  delete process.env.OFFLINE_THRESHOLD_SEC;
  delete process.env.ALERT_CPU_PCT;
  delete process.env.ALERT_MEM_PCT;
  delete process.env.DISK_ALERT_PCT;
  delete process.env.TEMP_ALERT_C;
  assert.equal(db.getRetentionDays(), 30);
  assert.deepEqual(db.resolveAlertThresholds(), {
    offline_sec: 60, cpu_pct: 90, mem_pct: 90, disk_pct: 90, temp_c: 80,
  });
});

test('settings：观测间隔、AI 密钥、状态合并、备份与恢复审查状态不变', () => {
  const a = db.createAgent({ name: 'observed-contract' });
  db.insertMetric(a.id, { ts: T - 3000, interval: 15 });
  db.insertMetric(a.id, { ts: T - 2000, interval: 15 });
  db.insertMetric(a.id, { ts: T - 1000, interval: 15 });
  withClock(T, () => assert.equal(db.observedIntervalSec(a.id, 10000), 1));
  const fallback = db.createAgent({ name: 'observed-fallback' });
  db.insertMetric(fallback.id, { ts: T - 2000, interval: 17 });
  db.insertMetric(fallback.id, { ts: T - 1000, interval: 17 });
  withClock(T, () => {
    assert.equal(db.observedIntervalSec(fallback.id, 10000), 17);
    assert.equal(db.observedIntervalSec('missing', 10000), null);
  });

  db.deleteConfig('ai_config');
  assert.equal(db.getAiConfig().base_url, '');
  db.setAiConfig({ base_url: 'https://example.test/v1', api_key: 'secret-key', schedule_time: '09:30' });
  db.setAiConfig({ model: 'contract-model', api_key: '' });
  assert.equal(db.getAiConfig().api_key, 'secret-key');
  assert.equal(db.getAiConfig().base_url, 'https://example.test/v1');
  process.env.AI_KEY_FROM_ENV = '1';
  db.setAiConfig({ api_key: 'must-not-persist' });
  assert.equal(db.getAiConfig().api_key, '');
  assert.equal(db.clearAiApiKey(), false);
  assert.equal(db.clearAiApiKey(), false);
  delete process.env.AI_KEY_FROM_ENV;
  db.setConfig('ai_config', JSON.stringify({ api_key: 'legacy-key' }));
  assert.equal(db.clearAiApiKey(), true);
  assert.equal(db.clearAiApiKey(), false);

  assert.deepEqual(db.getAiState(), { last_run_ts: 0, last_status: 'idle', last_error: '', last_duration_ms: 0 });
  db.setAiState({ last_run_ts: T, last_status: 'ok', last_duration_ms: 123 });
  assert.deepEqual(db.getAiState(), { last_run_ts: T, last_status: 'ok', last_error: '', last_duration_ms: 123 });

  db.deleteConfig('backup_state');
  withClock(T, () => db.setBackupState({ last_status: 'ok', last_size_bytes: 100 }));
  withClock(T + 1000, () => db.setBackupState({ last_file: 'contract.db.gz' }));
  assert.equal(db.getBackupState().last_status, 'ok');
  assert.equal(db.getBackupState().last_file, 'contract.db.gz');
  assert.equal(db.getBackupState().updated_at, T + 1000);

  db.clearRestoreAuditPending();
  db.deleteConfig('restore_audit_last');
  assert.equal(db.getRestoreAuditPending(), null);
  assert.equal(db.getRestoreAuditReport(), null);
  db.setRestoreAuditPending({ reason: 'contract' });
  db.setRestoreAuditReport({ ok: true, checks: 2 });
  assert.deepEqual(db.getRestoreAuditPending(), { reason: 'contract' });
  assert.deepEqual(db.getRestoreAuditReport(), { ok: true, checks: 2 });
  db.clearRestoreAuditPending();
  assert.equal(db.getRestoreAuditPending(), null);
});

test('purgeDeletedAgents：跨域清理保持在门面事务内且失败可回滚', () => {
  withClock(T, () => {
    const agent = db.createAgent({ name: 'purge-contract' });
    db.db.prepare('UPDATE agents SET deleted_at=? WHERE id=?').run(T - 8 * 86400000, agent.id);
    db.setAlertState(agent.id, 'offline', T);
    db.upsertAlertOverride(agent.id, { cpu_pct: 55 });
    db.insertMetric(agent.id, { ts: T - 1000 });
    db.db.prepare('INSERT INTO metrics_hour(agent_id,hour_ts,n) VALUES (?,?,?)').run(agent.id, T - 3600000, 1);
    db.openOnlineSession(agent.id, T - 10000);
    db.accumulateTraffic(agent.id, { net_rx: 1000, net_tx: 2000 }, T);
    db.flushTraffic();

    db.db.exec(`CREATE TRIGGER fail_contract_purge BEFORE DELETE ON agents
      WHEN OLD.id='${agent.id}' BEGIN SELECT RAISE(ABORT, 'contract purge failure'); END`);
    assert.throws(() => db.purgeDeletedAgents(T), /contract purge failure/);
    assert.ok(db.getAgentIncludingDeleted(agent.id));
    assert.ok(db.getAlertState(agent.id, 'offline'));
    assert.ok(db.getAlertOverride(agent.id));
    assert.equal(db.db.prepare('SELECT COUNT(*) AS n FROM metrics WHERE agent_id=?').get(agent.id).n, 1);
    db.db.exec('DROP TRIGGER fail_contract_purge');

    assert.equal(db.purgeDeletedAgents(T), 1);
    assert.equal(db.purgeDeletedAgents(T), 0);
    assert.equal(db.getAgentIncludingDeleted(agent.id), undefined);
    assert.equal(db.getAlertState(agent.id, 'offline'), undefined);
    assert.equal(db.getAlertOverride(agent.id), null);
    assert.equal(db.db.prepare('SELECT COUNT(*) AS n FROM metrics WHERE agent_id=?').get(agent.id).n, 0);
    assert.equal(db.db.prepare('SELECT COUNT(*) AS n FROM metrics_hour WHERE agent_id=?').get(agent.id).n, 0);
    assert.equal(db.db.prepare('SELECT COUNT(*) AS n FROM online_sessions WHERE agent_id=?').get(agent.id).n, 0);
    assert.equal(db.db.prepare('SELECT COUNT(*) AS n FROM traffic_state WHERE agent_id=?').get(agent.id).n, 0);
    assert.equal(db.hasTrafficCounter(agent.id), false);
  });
});
