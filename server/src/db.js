const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');
// 审查 C4：重聚合 SQL 与 db 句柄解耦后放这里——主线程（db.js 委派）与
// worker 线程（dbworker.js 只读连接）共用同一份实现，避免两条路径语义分叉。
const heavyQueries = require('./heavy-queries');
const traffic = require('./traffic');
const merge = require('./metrics-merge');
const { runMigrations } = require('./migrations');
const createConfigStore = require('./db/config');
const createArtifactsStore = require('./db/artifacts');
const createThemesStore = require('./db/themes');
const createAiReportsStore = require('./db/ai-reports');
const createAuditStore = require('./db/audit');
const createIdentityStore = require('./db/identity');
const createNotificationsStore = require('./db/notifications');
const createSettingsStore = require('./db/settings');
const createRestoreQueriesStore = require('./db/restore-queries');
// metrics 列定义单一事实源（insertMetric / sparklines / 默认值均由此派生）。
const {
  INSERT_SQL, METRIC_DEFAULTS, SPARK_LEGACY_COLS_SQL, SPARK_COLS_SQL,
} = require('./metric-schema');

// 数据库默认落盘位置：容器内若挂载了持久卷 /data（docker-compose 的 server-data），
// 则写入 /data/monitor.db，确保重建容器后数据仍在；否则回退到本地 server/data（开发/裸跑）。
const DB_PATH = process.env.DB_PATH || (() => {
  try {
    if (fs.existsSync('/data') && fs.statSync('/data').isDirectory()) return '/data/monitor.db';
  } catch {}
  return path.join(__dirname, '..', 'data', 'monitor.db');
})();
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
// 收紧数据库文件权限：仅属主可读写（默认 umask 常为 644，其他用户可读）。
// 库内虽无指纹指标，但含全部监控数据，按最小权限原则限制暴露面。
try { fs.chmodSync(DB_PATH, 0o600); } catch { /* 某些挂载文件系统不支持 chmod，忽略 */ }
// 增量回收（对齐方案附录 D.1）：保留策略删掉旧指标后，把空闲页归还文件系统。
// auto_vacuum 是写在库头里的持久标志：从 NONE 改成 INCREMENTAL 需要一次完整 VACUUM 才生效，
// 所以对存量库这里只是"置位"，真正回收发生在 `diting.sh --db-vacuum` 之后。
// 实测教训：本机库曾 96.4% 是 freelist（1510MB 里只有 54MB 有效数据）。
try { db.pragma('auto_vacuum = INCREMENTAL'); } catch (e) {
  console.warn('[db] auto_vacuum 设置失败（不影响读写）:', e.message);
}
// NOTE: intentionally NOT using WAL mode. WAL requires a -shm shared-memory file
// which fails on some mounted/network filesystems (SQLITE_IOERR_SHMOPEN).
// This app is single-writer, so the default rollback-journal mode is sufficient.


// ---- schema 迁移版本化（B 批）：001 建表基线，002–006 增量补列 ----
// 必须在下方 const stmts 之前完成，否则预编译语句会引用尚未补齐的列。
// 迁移只在主连接执行；dbworker.js 是只读连接且不 require 本文件。
runMigrations(db);

const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const genToken = () => crypto.randomBytes(24).toString('hex');
const genId = () => 'agt_' + crypto.randomBytes(6).toString('hex');

const stmts = {
  // F11：读路径统一排除软删节点；恢复/删除判定用 getAgentIncludingDeleted。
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
    grp=@grp, country=@country, probe_targets=@probe_targets, hw_profile=@hw_profile
    WHERE id=@id`),
  upsertTrafficState: db.prepare(`INSERT OR REPLACE INTO traffic_state
    (agent_id, cycle_key, cycle_start, used_rx, used_tx, last_rx, last_tx, last_ts, epoch, updated_at)
    VALUES (@agent_id, @cycle_key, @cycle_start, @used_rx, @used_tx, @last_rx, @last_tx, @last_ts, @epoch, @updated_at)`),
  allTrafficState: db.prepare('SELECT * FROM traffic_state'),
  // F11：软删（一条 UPDATE，7 天缓冲）；物理删除仅由 purgeDeletedAgents 使用。
  softDeleteAgent: db.prepare('UPDATE agents SET deleted_at=? WHERE id=? AND deleted_at IS NULL'),
  restoreAgentRow: db.prepare('UPDATE agents SET deleted_at=NULL WHERE id=? AND deleted_at IS NOT NULL'),
  hardDeleteAgent: db.prepare('DELETE FROM agents WHERE id = ?'),
  expiredDeletedAgents: db.prepare('SELECT id FROM agents WHERE deleted_at IS NOT NULL AND deleted_at < ?'),
  // S2：metrics_hour 无 FK，物理删除节点时显式清理（F11 后由 purgeDeletedAgents 调用）
  deleteMetricsHourByAgent: db.prepare('DELETE FROM metrics_hour WHERE agent_id = ?'),
  // 审查 G4：批准自助注册的待确认 agent（pending 1→0）
  approveAgent: db.prepare('UPDATE agents SET pending=0 WHERE id=?'),
  // 审查 E1：最近 N 条指标（旧→新），供告警"连续 N 个采样超限"判定
  recentMetrics: db.prepare('SELECT * FROM metrics WHERE agent_id=? ORDER BY ts DESC LIMIT ?'),
  // version 用 COALESCE(NULLIF(...)) 保留旧值：老 agent 或无法解析 UA 时不覆盖已知版本
  touch: db.prepare("UPDATE agents SET last_seen=?, os=?, hostname=?, version=COALESCE(NULLIF(?,''), version) WHERE id=?"),
  // 仅当核数变化时才写（静态属性，避免每次上报都触发写事务）；cores<=0 不写入
  setAgentCores: db.prepare('UPDATE agents SET cores=? WHERE id=? AND cores<>?'),
  // V.3：构建元信息落库。WHERE 带「值变化才写」条件：这三个字段是静态值，
  // 稳态下每 20s 一次的上报不该产生写事务（与 version 的 COALESCE 每次必写不同）。
  setAgentBuild: db.prepare(`UPDATE agents SET build_sha=?, build_time=?, agent_platform=?
    WHERE id=? AND (build_sha<>? OR build_time<>? OR agent_platform<>?)`),
  // V.4：管理员标注（build_tag）——直接写，不带变化判断（人工操作，频率极低）
  setAgentBuildTag: db.prepare('UPDATE agents SET build_tag=? WHERE id=?'),
  // 列清单与位次由 metric-schema.js 的 insertOrder 派生。
  insertMetric: db.prepare(INSERT_SQL.sql),
  // 窗口内实际有数据的节点数（用于历史接口的每节点点数分摊）
  countActiveAgents: db.prepare('SELECT COUNT(DISTINCT agent_id) AS c FROM metrics WHERE ts>=?'),
  latestMetric: db.prepare('SELECT * FROM metrics WHERE agent_id=? ORDER BY ts DESC LIMIT 1'),
  // P2-2：批量版（/agents 列表用）——一次取回全部节点最新指标，消除逐节点 N+1。
  // 行值 IN 走 idx_metrics_agent_ts 的分组最大值，外层按 (agent_id,ts) 回表。
  latestMetricsAll: db.prepare(`SELECT * FROM metrics
    WHERE (agent_id, ts) IN (SELECT agent_id, MAX(ts) FROM metrics GROUP BY agent_id)`),
  // S1.5：手工修正月流量后同步「最新一条」明细的月累计列——面板读的是 latest metric，
  // 不刷新的话修正要等下一轮上报才可见（rotate=0 节点甚至会永远看不到）。
  // 必须显式取主键：`SELECT *` 虽含 id，但绑定 undefined 会静默失败；
  // 也不能用 rowid——本表有显式 `id INTEGER PRIMARY KEY`，rowid 是它的别名，
  // 查出来字段名是 id，写 `row.rowid` 会拿到 undefined。
  latestMetricId: db.prepare('SELECT id FROM metrics WHERE agent_id=? ORDER BY ts DESC LIMIT 1'),
  updateMetricMonth: db.prepare('UPDATE metrics SET net_rx_month=?, net_tx_month=? WHERE id=?'),
  // metricsRange（SELECT * 单节点全量）已于 2026-09-13 删除：
  // 唯一调用方 /api/agents/:id/metrics 已改走 metricsRangeSampled（见 getMetricsSampled）。
  // 该路由此前会全量拉取（30d 约 12.9 万行 + probes/disks 大 JSON），apdex 极差。
  // 单节点全字段 SQL 层采样（兼容层 /records/load 与 /api/v1 历史专用）。
  // 此前这些接口走 metricsRange 全量拉取（100 台 × 720h 可达百万行）后在 JS 层 sort/slice，
  // 单次请求数百万次行物化 + 大数组排序，是典型的 DoS 放大器。
  // 与 metricsProbesOne 同构：窗口函数均匀抽样，保留首尾点；step 绑定必须是整型（内层 CAST）。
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
  // 负载曲线专用列集：刻意不含 probes / disks。
  // 这两列是 JSON 文本（probes 常 100B+、disks 可达数百 B），在窗口函数 CTE 里
  // 会被整行物化——720h 单节点 13.5 万行 × 大字段 ⇒ 数百 MB 临时集 + 25s 响应时间。
  // 实测：/api/records/load?hours=720 从 25.5s 降到亚秒级。
  // 审查 C4：SQL 本体移至 heavy-queries.js（主线程与 worker 线程共用）
  metricsLoadOne: (agentId, sinceTs, maxPoints) => heavyQueries.loadOne(db, agentId, sinceTs, maxPoints),
  // 跨节点版本：按「时间桶 + 取桶内最早一行」采样（每节点约 maxPoints 点）。
  // 不用窗口函数：实测 720h 全库（191 万行）窗口版 23.6s，分桶版 2.2s——
  // 窗口函数要把整段匹配行进临时 B-TREE 排序两遍（ROW_NUMBER 分区 + 最终 ORDER BY），
  // 分桶只做一次覆盖索引扫描 + 分组（同样保留首尾桶，不丢首尾点语义）。
  // 审查 C4：SQL 本体移至 heavy-queries.js（主线程与 worker 线程共用）
  metricsLoadAll: (sinceTs, maxPoints) => heavyQueries.loadAll(db, sinceTs, maxPoints),
  // probes 接口只需 ts+probes 两列；避免 SELECT * 物化全行（24 列，30d 近 9.5 万行）拖慢查询
  metricsProbes: db.prepare('SELECT ts, probes FROM metrics WHERE agent_id=? AND ts>=? ORDER BY ts ASC'),
  // 单节点探针 SQL 层采样（详情页延迟波形专用）：只返回 maxPoints 行，保留首尾点。
  // 此前全量拉 9.5 万行并逐行 JSON.parse(probes)（9.5 万次解析），是详情页"慢/有时无法显示"的
  // 另一半原因。SQL 层采样后只需解析 maxPoints 次，JS 层再做 avg 桶聚合（对 2000 点做聚合极轻）。
  // 注意：step 由绑定参数传入而非字符串内插（better-sqlite3 不允许 positional 与 named 混用，
  // 故 ts>/agent_id 一并改为 named）。内层 CAST 是必须的：绑定对象里的 number 会被绑成 REAL，
  // 导致 cnt/@step 变成浮点除法、rn % REAL 几乎永不等于 0，采样会静默退化为只返回首尾两行。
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
  // ---- 在线时段（F7）----
  getOpenOnlineSession: db.prepare('SELECT * FROM online_sessions WHERE agent_id=? AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1'),
  listOpenOnlineSessions: db.prepare('SELECT * FROM online_sessions WHERE ended_at IS NULL ORDER BY started_at ASC'),
  // 上一条（任意状态）session：用于把新 session 起点钳到上一段 ended_at 之后，避免重叠双计
  getLastOnlineSession: db.prepare('SELECT * FROM online_sessions WHERE agent_id=? ORDER BY started_at DESC LIMIT 1'),
  // 上一条已关闭 session：重启后恢复离线起点用（新开的 open 段 ended_at 为 NULL，不能用 getLastOnlineSession）
  getLastClosedOnlineSession: db.prepare('SELECT * FROM online_sessions WHERE agent_id=? AND ended_at IS NOT NULL ORDER BY started_at DESC LIMIT 1'),
  openOnlineSession: db.prepare('INSERT INTO online_sessions(agent_id, started_at) VALUES (?, ?)'),
  closeOnlineSession: db.prepare('UPDATE online_sessions SET ended_at=?, end_reason=? WHERE id=? AND ended_at IS NULL'),
  // 删除/清理用；window 查询取与 [since, now] 有交集的全部 session（含进行中）
  onlineSessionsSince: db.prepare('SELECT * FROM online_sessions WHERE agent_id=? AND (ended_at IS NULL OR ended_at>=?) ORDER BY started_at ASC'),
  allOnlineSessionsSince: db.prepare('SELECT agent_id, started_at, ended_at FROM online_sessions WHERE ended_at IS NULL OR ended_at>=? ORDER BY agent_id ASC, started_at ASC'),
  deleteOnlineSessionsByAgent: db.prepare('DELETE FROM online_sessions WHERE agent_id=?'),
  deleteOrphanOnlineSessions: db.prepare('DELETE FROM online_sessions WHERE agent_id NOT IN (SELECT id FROM agents)'),
  pruneOnlineSessions: db.prepare('DELETE FROM online_sessions WHERE ended_at IS NOT NULL AND ended_at<?'),
  resetToken: db.prepare('UPDATE agents SET token_hash=? WHERE id=?'),
  // 磁盘趋势专用：跨所有 agent 按时间桶取 disk_pct 均值。
  // 只取三列、单次扫描、无窗口函数；**必须输出 MIN(ts) AS ts** —— 若只返回桶号，
  // 调用方用 last.ts - first.ts 求跨度会得到 NaN → 趋势分析静默失效。
  // 复刻 metricsClusterAvg 的 CAST 整数地板除法：绑定 number 会被 better-sqlite3 绑成 REAL，
  // 浮点除法会让每个值自成一组。
  // 审查 C4：SQL 本体移至 heavy-queries.js（主线程与 worker 线程共用）
  metricsDiskTrendAll: (sinceTs, bucketMs) => heavyQueries.diskTrendAll(db, sinceTs, bucketMs),
  // sparklines 只需要指标列（不含 probes 大字段）：单节点 30d 由 5.3s 降到 2.3s。
  // 列集由 metric-schema.js 的 sparkOrder（legacy 子集）派生。
  metricsSparklines: db.prepare(`SELECT ${SPARK_LEGACY_COLS_SQL} FROM metrics WHERE agent_id=? AND ts>=? ORDER BY ts ASC`),
  // 全量 sparklines SQL 层采样：窗口函数按 agent 分组，每 agent 最多保留 maxPoints 点（首尾+均匀间隔）。
  // 7d 窗口 757K 行→~7200 行（减少 100x 传输+JS 处理），max_points 由 clampInt 钳为整数故安全内插。
  // 审查 C4：SQL 本体移至 heavy-queries.js（主线程与 worker 线程共用）
  metricsSparklinesAllSampled: (sinceTs, maxPoints, untilTs) => heavyQueries.sparklinesAllSampled(db, sinceTs, maxPoints, untilTs),
  // 单节点 sparklines SQL 层采样（节点详情页专用）：与全量版同构，但按 agent_id 过滤。
  // 此前详情页单节点走「全量拉取 10.8 万行 → Node 侧 downsampleSparklines 降到 2000 点」，
  // 每次请求 2.77s + 220MB 峰值，30s 缓存一过就卡/偶发超时。SQL 层直接只返回 maxPoints 行。
  // 必须保留首尾点（rn=1 OR rn=cnt）：详情页磁盘耗尽预测依赖 disk_used 首末值做线性外推。
  // untilTs（可选）：取「前一等长窗口」时的上界——ts < untilTs。null 表示不设上界（现状行为）。
  metricsSparklinesOne: (agentId, sinceTs, maxPoints, untilTs) => {
    const step = Math.max(1, Math.floor(Number(maxPoints) || 1));
    // 列集由 metric-schema.js 的 sparkOrder（全量采样版）派生。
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
  // 集群级时间桶聚合（仪表盘平均 CPU/内存趋势专用）：跨所有 agent 按固定时间桶 GROUP BY，
  // 直接算出每个桶的 cpu/mem 平均值。返回行数=桶数（≤maxPoints），彻底规避「62 台 × 每 agent 2000 点
  // 全量拉到前端再逐点聚合」的主线程卡顿。SQL 引擎做聚合，只传输最终曲线。
  // spanMs: 窗口总时长（毫秒），用于按目标点数反推桶宽 = spanMs/maxPoints。
  // 注意：better-sqlite3 对绑定对象里的 number 默认绑成 REAL，导致 (ts-@since)/@bucket 变浮点除法、
  // 每个浮点值自成一组。故用 CAST(... AS INTEGER) 强制整数地板除法，保证分组数≈maxPoints。
  // 审查 C4：SQL 本体移至 heavy-queries.js（主线程与 worker 线程共用）
  metricsClusterAvg: (sinceTs, spanMs, maxPoints) => heavyQueries.clusterAvg(db, sinceTs, spanMs, maxPoints),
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
    // 硬件档案（管理员手工录入的 JSON；'' = 未填写）
    hw_profile: fields.hw_profile || '',
    // 审查 G4：自助注册默认待确认（pending=1）；后台手动创建不传即为 0
    pending: fields.pending ? 1 : 0,
    created_at: Date.now()
  });
  return { id, token };
};

// 审查 E1：取最近 N 条指标，按时间正序（旧→新）返回。
const getRecentMetrics = (agentId, n) => stmts.recentMetrics.all(agentId, Math.max(1, Math.floor(Number(n)) || 1)).reverse();

// 审查 G4：批准待确认 agent（管理员后台一键放行）。返回是否确有更新。
const approveAgent = (id) => stmts.approveAgent.run(id).changes > 0;

// 审查 E5：服务端侧月流量估算——按小时桶聚合 net_rx/tx_rate 后积分，
// 用于交叉校验受控端上报的月累计（接口计数重置 / state.json 丢失时上报值被
// 钳零而静默漏报）。桶聚合而非逐行积分：30 天原始行可达 17 万行/台，桶化后
// ≤720 行/台，成本可忽略；间隔异常（>1h，如断连）的桶间不计。
function trafficEstimateBucketed(agentId, sinceTs) {
  // S2：小时行 + 明细行加权合并（按小时桶），跨水位线后长窗口不再丢数据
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

// 审查 G4：监控面 agent 列表——排除待确认（pending=1）的 agent。
// 待确认 agent 尚未获准上报，若进入统计会被误判为"离线节点"（刷误报）、
// 污染看板/公开页/AI 摘要。后台管理列表（GET /agents）仍用全量 getAgents()，
// 以便管理员看到待确认项并批准。
const getMonitoredAgents = () => stmts.getAgents.all().filter((a) => !a.pending);

const getAgent = (id) => stmts.getAgent.get(id);
const getAgents = () => stmts.getAgents.all();
// 全量 sparklines SQL 层采样：窗口函数按 agent 分组，每 agent 最多保留 maxPoints 点。
const metricsSparklinesAllSampled = (sinceTs, maxPoints, untilTs) => stmts.metricsSparklinesAllSampled(sinceTs, maxPoints, untilTs);

// 集群级时间桶聚合（仪表盘平均曲线）：跨所有 agent 按时间桶求 cpu/mem 平均，返回行数≤maxPoints。
const metricsClusterAvg = (sinceTs, spanMs, maxPoints) => stmts.metricsClusterAvg(sinceTs, spanMs, maxPoints);

// 磁盘趋势：跨所有 agent 的桶聚合 disk_pct 序列（仅 ts/agent_id/disk_pct 三列），供 AI 日报趋势估计。
const metricsDiskTrendAll = (sinceTs, bucketMs) => stmts.metricsDiskTrendAll(sinceTs, bucketMs);

// 单节点 sparklines SQL 层采样（节点详情页）：只返回 maxPoints 行，保留首尾点供磁盘耗尽预测。
const getMetricsSparklinesOne = (agentId, sinceTs, maxPoints, untilTs) => merge.sparklinesOne(db, agentId, sinceTs, maxPoints, untilTs);

// 重置某 Agent 的 Token：生成新 token 并写入哈希，旧 token 立即失效。返回新明文 token。
const resetAgentToken = (id) => {
  const a = stmts.getAgent.get(id);
  if (!a) return null;
  const token = genToken();
  stmts.resetToken.run(hashToken(token), id);
  return token;
};


// 单节点探针 SQL 层采样（详情页延迟波形）：只返回 maxPoints 行，规避 9.5 万次 JSON.parse。
const getMetricsProbesOne = (agentId, sinceTs, maxPoints, untilTs) => merge.probesOne(db, agentId, sinceTs, maxPoints, untilTs);

// 全量探针：只取 ts/agent_id/probes 三列，并按 agent 时间桶降采样（每 agent 最多 maxPoints 点），
// 规避 SELECT * 物化全列 + 330 万行全量读进内存触发 OOM（see getMetricsAll 教训）。
// 审查 C4：SQL 本体移至 heavy-queries.js（主线程与 worker 线程共用）
const metricsProbesAll = (sinceTs, maxPoints) => heavyQueries.probesAll(db, sinceTs, maxPoints);

// 审查 C4：重查询的主线程同步路径——worker 不可用（启动失败/崩溃/超时）时由
// heavy-db.js 回调至此，行为与改造前完全一致（可用性优先）。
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

// sparkline 专用：只取指标列（不含 probes 大字段），规避 SELECT * 全行物化。
const getMetricsSparklines = (agentId, sinceTs) => stmts.metricsSparklines.all(agentId, sinceTs);

const updateAgent = (id, f) => {
  // P1 三态：仅当调用方显式携带 month_rotate 才更新；否则保留库中原值（可能是 NULL）。
  const current = stmts.getAgent.get(id);
  const monthRotate = Object.prototype.hasOwnProperty.call(f, 'month_rotate')
    ? traffic.normalizeRotate(f.month_rotate)
    : (current ? current.month_rotate : null);
  // 硬件档案同样三态：调用方未携带该字段时保留库中原值，避免设置页/其他局部更新把档案抹掉。
  const hwProfile = Object.prototype.hasOwnProperty.call(f, 'hw_profile')
    ? String(f.hw_profile || '')
    : (current ? (current.hw_profile || '') : '');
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
    hw_profile: hwProfile
  });
};

// F11（2026-10-24）：删除改为软删——一条 UPDATE，不碰 alert_state / alert_overrides
//（7 天内恢复时告警冷却连续，不会立刻重复通知）。物理清理见 purgeDeletedAgents()。
const deleteAgent = (id) => stmts.softDeleteAgent.run(Date.now(), id).changes;
const listDeletedAgents = () => stmts.getDeletedAgents.all();
const getAgentIncludingDeleted = (id) => stmts.getAgentIncludingDeleted.get(id);
const restoreAgent = (id) => stmts.restoreAgentRow.run(id).changes;

// F11：软删缓冲期（固定 7 天，见 IMPLEMENTATION_PLAN §5 F11）。
const SOFT_DELETE_GRACE_MS = 7 * 86400000;

const tableExists = (name) => Boolean(
  db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)
);

// F11：物理清理过期软删节点。顺序不可换：
//   ① 显式清无 FK 的状态表（alert_state / alert_overrides）+ 内存 trafficCache；
//   ② metrics_hour（S2 折叠表）按约定不声明 FK，存在时显式删；
//   ③ 最后删 agents 行 —— 此时 metrics / traffic_state 由 FK CASCADE 带走。
// 每条节点清理包在 db.transaction 内：任一语句失败整体回滚，不留「半清理」。
const purgeDeletedAgents = (now = Date.now()) => {
  const rows = stmts.expiredDeletedAgents.all(now - SOFT_DELETE_GRACE_MS);
  if (!rows.length) return 0;
  const delHour = tableExists('metrics_hour')
    ? db.prepare('DELETE FROM metrics_hour WHERE agent_id=?')
    : null;
  const purgeOne = db.transaction((id) => {
    purgeAlertState(id);
    purgeAlertOverride(id);
    if (delHour) delHour.run(id);
    // F7：online_sessions 无 FK，同样显式清理（软删期间保留，恢复后在线时段可延续）
    try { stmts.deleteOnlineSessionsByAgent.run(id); } catch { /* 老库无该表时忽略 */ }
    trafficCache.delete(id);
    stmts.hardDeleteAgent.run(id);
  });
  for (const r of rows) purgeOne(r.id);
  return rows.length;

};

// ---- 在线时段（F7）-----------------------------------------------------------
// 状态机在 alerts.checkAgent 里驱动：online → 确保有 open session；offline → 关闭。
// 这里只负责持久化与聚合，不重复判定在线。
const DAY_MS = 86400000;

const openOnlineSession = (agentId, startedAt) => {
  try {
    return Number(stmts.openOnlineSession.run(agentId, startedAt).lastInsertRowid);
  } catch (e) {
    // 唯一索引冲突（并发下已有 open session）→ 幂等返回现有行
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

// 本地日 0 点（按主机时区；跨 DST 由 Date 构造器处理）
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

// 把 session 与 [from,to] 的交集按本地日累加（session 可跨天）。
function addSessionByDay(map, s, from, to) {
  let cur = Math.max(s.started_at, from);
  const end = Math.min(s.ended_at == null ? to : s.ended_at, to);
  while (cur < end) {
    const segEnd = Math.min(end, nextLocalDayStart(cur));
    if (segEnd <= cur) break; // 防御：异常时间戳防死循环
    const key = localDayKey(cur);
    map.set(key, (map.get(key) || 0) + Math.round((segEnd - cur) / 1000));
    cur = segEnd;
  }
}

// 单节点在线历史：daily（按本地日切分）+ outages（离线缺口）+ 窗口总体 uptime。
// pct 分母是「当天已过去的时间」，不是 86400——否则今天永远显示 50%。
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

  // 覆盖率分母从「窗口内第一条 session 起点」算起：功能上线前/新节点没有历史，
  // 把那段算成停机会让上线率长期失真（参考面板同样只按已有观测统计）。
  const firstStart = rows.length ? Math.max(rows[0].started_at, since) : now;
  const covered = Math.max(0, Math.round((now - firstStart) / 1000));
  const uptime_pct = covered > 0 ? Math.round(Math.min(100, (upTotal / covered) * 100) * 10) / 10 : null;

  // 停机缺口：相邻 session 之间（窗口内）+ 当前仍未恢复的尾部。
  // 窗口起点之前的缺口不完整，不统计（避免每天把「上线前」算一次停机）。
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

  return { days: n, since, now, daily, outages: outages.slice(0, 20), uptime_pct };
}

// 全节点窗口在线率（公开列表用，一次查询扫全表，避免 N 个 agent 各查一次）。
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

// 启动时清理（崩溃安全）：孤儿 session 直接删；stale open session 关闭到 last_seen。
// stale 阈值 = max(24h, 观测上报间隔 × 48)：不硬编码 24h，避免把「1 小时上报一次」
// 的慢节点误判为崩溃；无观测样本时回退 24h。
function cleanupOnlineSessions(nowMs) {
  const now = Number(nowMs) || Date.now();
  const removed = stmts.deleteOrphanOnlineSessions.run().changes;
  let closed = 0;
  for (const s of stmts.listOpenOnlineSessions.all()) {
    const a = stmts.getAgent.get(s.agent_id);
    if (!a) continue; // 上一步已按孤儿删除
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

// 记录受控端核数（§9 T18）：仅接受 1–1024 的整数；其余（含老 agent 的缺失）一律忽略，
// 保持库中为 0 = 未知——摘要侧据此输出 cores_unknown，绝不用 0/1 冒充分母。
const setAgentCores = (id, cores) => {
  const n = Math.floor(Number(cores));
  if (!Number.isFinite(n) || n < 1 || n > 1024) return 0;
  return stmts.setAgentCores.run(n, id, n).changes;
};

// V.3：写入构建元信息（仅变化才写；返回是否真的改了行）。
// 入参已由 validate.js 按口径清洗（sha 为 7–40 hex、time 为 RFC3339、platform 白名单字形）。
const setAgentBuild = (id, buildSha, buildTime, platform) => {
  const sha = String(buildSha || '');
  const tm = String(buildTime || '');
  const pf = String(platform || '');
  return stmts.setAgentBuild.run(sha, tm, pf, id, sha, tm, pf).changes > 0;
};

// V.4：管理员标注构建标签（'' = 清除；'custom' 或自由标签，≤32 字符）。
const setAgentBuildTag = (id, tag) => {
  const t = String(tag == null ? '' : tag).trim().slice(0, 32);
  return stmts.setAgentBuildTag.run(t, id).changes > 0;
};

// 先展开默认值再展开 m，保证 m 中的真实值覆盖默认。
// insertMetric 列默认值：新列（interval 等）与老调用方（测试/脚本）字段不齐全时
// 统一补默认，避免 better-sqlite3 "Missing named parameter" 直接抛错。
// 生产路径由 validateReport 始终提供齐全字段，此处仅为兜底（曾只给 process_count
// 补默认，新增 interval 列时测试即暴露了其余列仍会抛错的调用方陷阱）。
const insertMetric = (agent_id, m) => stmts.insertMetric.run(Object.assign({}, METRIC_DEFAULTS, m, { agent_id }));

// ---- P1 服务端流量累加器：内存 Map + 节流落盘，/report 热路径不打 SQLite ----
const trafficCache = new Map(stmts.allTrafficState.all().map((r) => [r.agent_id, r]));
const trafficDirty = new Set();

const accumulateTraffic = (agentId, report, nowMs = Date.now()) => {
  const agent = stmts.getAgent.get(agentId);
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

// has_counter：traffic_state 已有绝对计数器基线（last_rx/last_tx 非 NULL）即视为 Go 口径节点。
const hasTrafficCounter = (agentId) => {
  const s = trafficCache.get(agentId);
  return !!(s && s.last_rx !== null && s.last_rx !== undefined && s.last_tx !== null && s.last_tx !== undefined);
};

// S1.5 手工修正月流量（对齐 monitor set_traffic，db.rs:1604-1630）。
//
// 关键点：修正值必须**打当前周期戳**（cycle_key/cycle_start）。否则 state 里残留的是旧
// 周期键，下一轮上报一进来就判定 newCycle → used 清零 → 修正被静默丢弃。
// 语义与 monitor 一致：
//   - 只修提供的字段（rx/tx 可单独给）；
//   - 周期键一律刷新为「当前周期」（节点跨周期未上报时也按当前周期修，不继承旧值）；
//   - last_rx/last_tx 基线不动，后续上报在修正值上继续累加 delta。
// rotate=0（绝对累计）注意：下一轮上报会把 used 直接设为计数器绝对值，修正会被覆盖——
// 该口径下计数器即事实源，此为用户可见的预期行为（CHANGELOG 已注明）。
const correctTraffic = (agentId, patch) => {
  const agent = stmts.getAgent.get(agentId);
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

  // 同步最新一条明细，保证面板立刻可见（best-effort：没有上报过就算了）
  const row = stmts.latestMetricId.get(agentId);
  if (row) {
    try {
      stmts.updateMetricMonth.run(state.used_rx, state.used_tx, row.id);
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

// F8.6：恢复后检测到流量缺口时重置基线。
// last_rx/last_tx 置 NULL 表示「下一条上报只建基线」——traffic.js 的
// `last_rx !== null` 分支不成立，缺口期间累计的增量不会被一次性算进当月
// （否则 max(baseRx - last_rx, 0) 会把整段缺口算成当月用量，可能误触配额告警）。
// 内存缓存必须同步修改：否则下一次 flush 会把旧 last_rx 写回，覆盖刚做的修复。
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

// F8.1：应用内一致性快照。better-sqlite3 的 db.backup() 是异步在线备份
// （逐页拷贝已提交内容），无需停服，也不受 rollback journal 写窗口影响。
// 返回 Promise；调用方负责目录创建、目标名冲突检查与权限收紧。
const backupTo = (dest) => db.backup(dest);

const trafficFlushTimer = setInterval(flushTraffic, 60000);
trafficFlushTimer.unref();
process.once('exit', () => {
  try { if (fs.existsSync(DB_PATH)) flushTraffic(); } catch { /* 退出兜底失败不阻断 */ }
});

const getLatestMetric = (agent_id) => stmts.latestMetric.get(agent_id);

// P2-2：批量取全部节点最新指标（agent_id → 行），/agents 列表单查询消除 N+1
const getLatestMetricsMap = () => {
  const map = new Map();
  for (const r of stmts.latestMetricsAll.all()) map.set(r.agent_id, r);
  return map;
};

// 窗口内有上报数据的节点数（走 idx_metrics_ts 覆盖扫描，毫秒级）
const countActiveAgents = (sinceTs) => (stmts.countActiveAgents.get(sinceTs) || {}).c || 0;
// 单节点全字段采样：只返回 ≤maxPoints 行（保留首尾），替代 getMetrics 全量拉取。
const getMetricsSampled = (agent_id, sinceTs, maxPoints) =>
  merge.rangeSampled(db, agent_id, sinceTs, maxPoints);

// 负载曲线采样（不含 probes/disks 大字段）：单节点 / 跨节点两版
const getMetricsLoadOne = (agent_id, sinceTs, maxPoints) =>
  stmts.metricsLoadOne(agent_id, sinceTs, maxPoints);
const getMetricsLoadAll = (sinceTs, maxPoints) => stmts.metricsLoadAll(sinceTs, maxPoints);

// 明细分批删除：一次最多 5000 行，避免单条大 DELETE 长时间持有写锁把 /report 卡住。
// better-sqlite3 是同步 API，无法在语句之间真正让出事件循环；用行数上限把单次
// 持锁时间压到毫秒级（100 节点 × 30 天量级下每节点几轮即可删净）。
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

const prune = (retentionDays) => {
  const now = Date.now();
  const keepCutoff = now - retentionDays * 86400000;
  const wm = getMetricsWatermark();
  let changes = 0;

  if (wm > 0) {
    // 明细上限 = min(now - DETAIL_DAYS, 水位线)：rollup 落后时绝不删除未折叠明细
    const detailCutoff = Math.min(now - merge.detailDays() * 86400000, wm);
    changes = pruneMetricsDetail(detailCutoff);
    // 小时行按整体保留期清理（wm 之后的小时行尚未生成，不存在）
    try { db.prepare('DELETE FROM metrics_hour WHERE hour_ts < ?').run(keepCutoff); } catch (e) {
      console.warn('[db] prune metrics_hour 失败（不影响清理）:', e.message);
    }
  } else {
    // 折叠任务未启用 / 尚未初始化：保持旧口径（只按 RETENTION_DAYS 删明细）
    changes = stmts.prune.run(keepCutoff).changes;
  }

  // F7：在线时段随同一保留期清理（只删已结束的；进行中的继续累计）。
  // 出错不影响指标清理主流程（老库可能还没有该表）。
  try { stmts.pruneOnlineSessions.run(keepCutoff); } catch (e) {
    console.warn('[db] prune online_sessions 失败（不影响清理）:', e.message);
  }
  // 删完立刻把空闲页还给文件系统（仅 auto_vacuum=INCREMENTAL 时有效；
  // 其它模式是 no-op，不会报错）。不这么做的话文件只涨不缩。
  if (changes > 0) {
    try { db.pragma('incremental_vacuum'); } catch (e) {
      console.warn('[db] incremental_vacuum 失败（不影响清理）:', e.message);
    }
  }
  return changes;
};

const configStore = createConfigStore(db);
const { getConfig, setConfig } = configStore;

// ---- 小时折叠水位线（S2）----
// metrics_rolled = 已折叠到的小时上界（epoch ms，整点）。0 = 尚未初始化。
// 存 admin_config 而不新建表：单值、与其它运行态开关同源（monitor 同款）。
const METRICS_ROLLED_KEY = 'metrics_rolled';
const getMetricsWatermark = () => {
  const v = Number(getConfig(METRICS_ROLLED_KEY));
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
};
const setMetricsWatermark = (ts) => setConfig(METRICS_ROLLED_KEY, String(Math.max(0, Math.floor(Number(ts) || 0))));

// 数据库文件大小（字节）。含主库文件 + rollback-journal（写入中暂存的 -journal），不含 WAL/SHM
//（本应用刻意不用 WAL 模式）。用于后台仪表盘展示数据库占用监控。
function getDbFileSize() {
  let size = 0;
  for (const p of [DB_PATH, `${DB_PATH}-journal`]) {
    try { size += fs.statSync(p).size; } catch { /* 文件不存在则忽略 */ }
  }
  return size;
}

// metrics 总行数（容量保险丝 F12 用）：只 COUNT，不把任何指标带出数据面。
const countMetricsRows = () => db.prepare('SELECT COUNT(*) AS n FROM metrics').get().n || 0;

const identityStore = createIdentityStore(db, hashToken, configStore);
const notificationsStore = createNotificationsStore(db, configStore);
const settingsStore = createSettingsStore(db, configStore);
const restoreQueriesStore = createRestoreQueriesStore(db);
const { purgeAlertState, purgeAlertOverride, ...notificationsExports } = notificationsStore;
const { getAiConfig, observedIntervalSec } = settingsStore;
const artifactsStore = createArtifactsStore(db);
const themesStore = createThemesStore(db, { getConfig, setConfig });
const aiReportsStore = createAiReportsStore(db);
const auditStore = createAuditStore(db);

module.exports = {
  db, DB_PATH, getDbFileSize, countMetricsRows, hashToken, genToken,
  createAgent, getAgent, getAgents, getMonitoredAgents, approveAgent,
  listDeletedAgents, getAgentIncludingDeleted, restoreAgent, purgeDeletedAgents,
  updateAgent, deleteAgent, resetAgentToken,
  touchAgent, setAgentCores, setAgentBuild, setAgentBuildTag, insertMetric, getLatestMetric, getLatestMetricsMap, getMetricsSampled, getMetricsProbesOne,
  getRecentMetrics, trafficEstimateBucketed, accumulateTraffic, flushTraffic, hasTrafficCounter, correctTraffic,
  getMetricsLoadOne, getMetricsLoadAll, countActiveAgents,
  // metricsSparklinesAllSampled 是活函数（api.js + ai/summarizer.js 共 4 处），勿随 metricsSparklinesAll 一并删除。
  getMetricsSparklines, getMetricsSparklinesOne, metricsSparklinesAllSampled, metricsProbesAll, metricsClusterAvg, metricsDiskTrendAll,
  prune,
  // F7 在线时段
  getOpenOnlineSession, getLastOnlineSession, getLastClosedOnlineSession, openOnlineSession, closeOnlineSession,
  onlineHistory, onlineUptimeAll, cleanupOnlineSessions,
  heavyQuerySync,
  getMetricsWatermark, setMetricsWatermark,
  markTrafficGap,
  backupTo,
  ...configStore,
  ...identityStore,
  ...notificationsExports,
  ...settingsStore,
  ...restoreQueriesStore,
  ...artifactsStore,
  ...themesStore,
  ...aiReportsStore,
  ...auditStore
};
