const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const heavyQueries = require('./heavy-queries');
const { normalizeRotate } = require('./traffic');
const { runMigrations } = require('./migrations');
const createConfigStore = require('./db/config');
const createSettingsStore = require('./db/settings');
const createMetricsStore = require('./db/metrics');
const createAgentsStore = require('./db/agents');
const createTrafficStateStore = require('./db/traffic-state');
const createArtifactsStore = require('./db/artifacts');
const createThemesStore = require('./db/themes');
const createAiReportsStore = require('./db/ai-reports');
const createAuditStore = require('./db/audit');
const createIdentityStore = require('./db/identity');
const createNotificationsStore = require('./db/notifications');
const createRestoreQueriesStore = require('./db/restore-queries');

const DB_PATH = process.env.DB_PATH || (() => {
  try {
    if (fs.existsSync('/data') && fs.statSync('/data').isDirectory()) return '/data/monitor.db';
  } catch {}
  return path.join(__dirname, '..', 'data', 'monitor.db');
})();
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
try { fs.chmodSync(DB_PATH, 0o600); } catch { /* 某些挂载文件系统不支持 chmod，忽略 */ }
try { db.pragma('auto_vacuum = INCREMENTAL'); } catch (e) {
  console.warn('[db] auto_vacuum 设置失败（不影响读写）:', e.message);
}
// 性能优化 1.6：SQLite 调优（借鉴 monitor-probe）
try { db.pragma('cache_size = -8192'); } catch { /* 8MB 页缓存 */ }
try { db.pragma('journal_size_limit = 1048576'); } catch { /* WAL 上限 1MB */ }
try { db.pragma('mmap_size = 268435456'); } catch { /* 256MB 内存映射 */ }

runMigrations(db);

const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const genToken = () => crypto.randomBytes(24).toString('hex');
const genId = () => 'agt_' + crypto.randomBytes(6).toString('hex');

const configStore = createConfigStore(db);
const { getConfig, setConfig } = configStore;
const settingsStore = createSettingsStore(db, configStore);
const { getAiConfig } = settingsStore;
const metricsStore = createMetricsStore(db, { getConfig, setConfig });
const {
  pruneMetrics, purgeAgentHour, getLatestMetricId, updateMetricMonth,
  getMetricsWatermark, ...metricsExports
} = metricsStore;
const agentsStore = createAgentsStore(db, {
  hashToken,
  genId,
  genToken,
  normalizeRotate,
  observedIntervalSec: metricsStore.observedIntervalSec,
});
const {
  listExpiredDeletedAgentIds, hardDeleteAgent, purgeAgentOnlineSessions,
  pruneOnlineSessions, ...agentsExports
} = agentsStore;
const trafficStateStore = createTrafficStateStore(db, {
  getAgent: agentsStore.getAgent,
  getAiConfig,
  getLatestMetricId,
  updateMetricMonth,
});
const { evictTrafficCache, ...trafficStateExports } = trafficStateStore;

const heavyQuerySync = (fn, args) => {
  const fns = {
    loadOne: (...a) => heavyQueries.loadOne(db, ...a),
    loadAll: (...a) => heavyQueries.loadAll(db, ...a),
    sparklinesAllSampled: (...a) => heavyQueries.sparklinesAllSampled(db, ...a),
    clusterAvg: (...a) => heavyQueries.clusterAvg(db, ...a),
    diskTrendAll: (...a) => heavyQueries.diskTrendAll(db, ...a),
    probesAll: (...a) => heavyQueries.probesAll(db, ...a),
    probesOne: (...a) => heavyQueries.probesOne(db, ...a),
  };
  if (!fns[fn]) throw new Error('unknown heavy fn: ' + fn);
  return fns[fn](...(args || []));
};

const prune = (retentionDays) => {
  const now = Date.now();
  const keepCutoff = now - retentionDays * 86400000;
  const changes = pruneMetrics(keepCutoff, getMetricsWatermark(), now);
  try { pruneOnlineSessions(keepCutoff); } catch (e) {
    console.warn('[db] prune online_sessions 失败（不影响清理）:', e.message);
  }
  if (changes > 0) {
    try { db.pragma('incremental_vacuum'); } catch (e) {
      console.warn('[db] incremental_vacuum 失败（不影响清理）:', e.message);
    }
  }
  return changes;
};

const tableExists = (name) => Boolean(
  db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)
);

function getDbFileSize() {
  let size = 0;
  for (const p of [DB_PATH, `${DB_PATH}-journal`]) {
    try { size += fs.statSync(p).size; } catch { /* 文件不存在则忽略 */ }
  }
  return size;
}

const backupTo = (dest) => db.backup(dest);

const identityStore = createIdentityStore(db, hashToken, configStore);
const notificationsStore = createNotificationsStore(db, configStore);
const { purgeAlertState, purgeAlertOverride, ...notificationsExports } = notificationsStore;
const restoreQueriesStore = createRestoreQueriesStore(db);
const artifactsStore = createArtifactsStore(db);
const themesStore = createThemesStore(db, { getConfig, setConfig });
const aiReportsStore = createAiReportsStore(db);
const auditStore = createAuditStore(db);

const SOFT_DELETE_GRACE_MS = 7 * 86400000;
const purgeDeletedAgents = (now = Date.now()) => {
  const rows = listExpiredDeletedAgentIds(now - SOFT_DELETE_GRACE_MS);
  if (!rows.length) return 0;
  const hasHour = tableExists('metrics_hour');
  const purgeOne = db.transaction((id) => {
    purgeAlertState(id);
    purgeAlertOverride(id);
    if (hasHour) purgeAgentHour(id);
    try { purgeAgentOnlineSessions(id); } catch { /* 老库无该表时忽略 */ }
    evictTrafficCache(id);
    hardDeleteAgent(id);
  });
  for (const id of rows) purgeOne(id);
  return rows.length;
};

const trafficFlushTimer = setInterval(trafficStateExports.flushTraffic, 60000);
trafficFlushTimer.unref();
process.once('exit', () => {
  try { if (fs.existsSync(DB_PATH)) trafficStateExports.flushTraffic(); } catch { /* 退出兜底失败不阻断 */ }
});

module.exports = {
  db, DB_PATH, getDbFileSize, hashToken, genToken,
  heavyQuerySync, prune, purgeDeletedAgents, backupTo,
  getMetricsWatermark: metricsStore.getMetricsWatermark,
  ...configStore,
  ...metricsExports,
  ...agentsExports,
  ...trafficStateExports,
  ...identityStore,
  ...notificationsExports,
  ...settingsStore,
  ...restoreQueriesStore,
  ...artifactsStore,
  ...themesStore,
  ...aiReportsStore,
  ...auditStore
};
