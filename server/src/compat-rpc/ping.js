'use strict';
// 兼容 RPC 探针记录与统计（自 compat-rpc.js 机械搬移，行为零变化）。

const db = require('../db');
const { probeTaskId, PROBE_TASK_INTERVAL } = require('../compat-metrics');
const { metricsQuery } = require('../metrics-query');
const { clamp, publicAgentId } = require('./util');

async function getProbeRecords({ hours = 1, maxCount = 100, entityId } = {}) {
  // 公开可见性：指定隐藏节点时返回空，不做任何采样查询。
  if (entityId && !publicAgentId(entityId)) return [];
  hours = clamp(Math.floor(Number(hours) || 0), 0, 720);
  maxCount = clamp(Math.floor(Number(maxCount) || 0), 0, 5000);
  const since = Date.now() - hours * 3600 * 1000;
  const points = Math.max(200, maxCount);
  // 只取 ts+agent_id+probes 三列并按 agent 时间桶降采样（每 agent 最多 maxCount 点），
  // 规避 SELECT * 全表物化 + 330 万行读进内存触发 OOM。probes 周期采样不丢"出现过哪些 task"语义。
  // 审查 C4：跨节点全窗聚合（未认证 RPC 即可触发）移 worker 线程。
  // 指定实体时必须走单节点采样：跨节点 probesAll 的结果还要全局 slice(0, maxCount)，
  // 其它节点的记录排在前面会把目标实体挤空（实测请求 j4125 返回 count=0，全是 n5100 的记录）。
  // 上游官方同样按 uuid 取该实体记录（web/rpc/jsonrpc/common.record.go:177）。
  const raw = entityId
    ? await metricsQuery.probesOne(entityId, since, points)
    : await metricsQuery.probesAll(since, points);
  const rows = (raw || [])
    .filter(r => r.probes != null)
    .slice(0, maxCount * 10);

  const records = [];
  rows.forEach(r => {
    try {
      const probes = JSON.parse(r.probes || '{}');
      Object.entries(probes).forEach(([name, val]) => {
        records.push({
          // probesOne 只返回 ts+probes，不含 agent_id；实体已知故由调用方补上。
          client: entityId || r.agent_id,
          // task 标识用数字 id（与 series/stats/tasks 三处同源），中文名放 task_name
          task_id: probeTaskId(name),
          task_name: name,
          time: new Date(r.ts).toISOString(),
          value: (val && typeof val.ms === 'number') ? val.ms : -1
        });
      });
    } catch {}
  });
  return records.slice(0, maxCount);
}

function getPublicPingTasks(params = {}) {
  // D2（已拍板 A）：回归官方裸数组（public.go:208-234），与 GET /api/task/ping 同形。
  // R1 已证伪「主题依赖 {count,tasks} 信封」：主题 go() 把 result 原样交给 it()/Us(t.map)，
  // 信封会抛 t.map is not a function 并静默回退 legacy；信封才是主路径断开的元凶。
  // 官方 7 字段之外保留 diting 兼容超集（A3 登记），不影响官方对齐验收。
  const entityId = params.entity_id || params.uuid;
  return officialPingTasks(entityId).map(t => Object.assign({}, t, {
    entity_id: entityId || (t.clients[0] || ''),
    client: entityId || (t.clients[0] || ''),
    task_id: t.id,
    task_name: t.name,
    interval_seconds: t.interval
  }));
}

/**
 * 官方 GET /api/task/ping（router.go:62 → public:getPublicPingTasks）的 7 字段裸数组：
 * id/weight/name/clients/default_on/type/interval（public.go:213-221，不暴露 target）。
 * 官方方法无参、返回全局任务表；clients 按 probes 重新聚合。
 * entityId 是 diting 超集（官方方法无参），仅用于单节点详情页过滤，登记为 A3 偏差。
 */
function officialPingTasks(entityId) {
  // 公开可见性：隐藏/待确认节点不产生任务，也不出现在 clients 聚合里。
  if (entityId && !publicAgentId(entityId)) return [];
  const visible = new Set(db.getPublicAgents().map((a) => a.id));
  const since = Date.now() - 24 * 3600 * 1000;
  const rows = (db.metricsProbesAll(since, 2000) || [])
    .filter(r => r.probes != null && visible.has(r.agent_id) && (!entityId || r.agent_id === entityId));
  const byName = new Map();
  rows.forEach(r => {
    try {
      const probes = JSON.parse(r.probes || '{}');
      Object.keys(probes).forEach(name => {
        if (!byName.has(name)) {
          byName.set(name, { id: probeTaskId(name), name, clients: new Set() });
        }
        byName.get(name).clients.add(r.agent_id);
      });
    } catch { /* 坏 probes JSON 跳过 */ }
  });
  return Array.from(byName.values()).map(t => ({
    id: t.id,
    weight: 0,
    name: t.name,
    clients: Array.from(t.clients),
    // diting 无「任务默认开启」开关语义，按约定恒 true 并登记为偏差（A3）。
    default_on: true,
    type: 'icmp',
    interval: PROBE_TASK_INTERVAL
  }));
}

/**
 * 官方 public:getPingRecords（web/rpc/jsonrpc/public.go:300-320）记录端点。
 * 参数 uuid / task_id 至少一个，hours 默认 4；返回 { count, basic_info, records }，
 * records 项为 { task_id, time, value, client? }。与 /api/records/ping 是两条不同绑定。
 */
async function getPublicPingRecords(params = {}) {
  const entityId = params.uuid || params.entity_id;
  const taskId = params.task_id != null && params.task_id !== '' ? Number(params.task_id) : null;
  const hours = clamp(Math.floor(Number(params.hours || 4) || 0), 0, 720);
  const maxCount = clamp(Math.floor(Number(params.max_count || params.maxCount || 4000) || 0), 0, 5000) || 4000;
  let records = await getProbeRecords({ hours, maxCount, entityId });
  if (Number.isFinite(taskId)) records = records.filter(r => r.task_id === taskId);
  const out = records.map(r => ({
    task_id: r.task_id,
    time: r.time,
    value: r.value,
    client: r.client
  }));
  // 官方 basic_info 按 client 聚合窗口内的丢包率与最小/最大延迟。
  const byClient = new Map();
  out.forEach(r => {
    if (!byClient.has(r.client)) byClient.set(r.client, { client: r.client, total: 0, loss: 0, min: 0, max: 0 });
    const s = byClient.get(r.client);
    s.total++;
    if (r.value < 0) s.loss++;
    else {
      if (s.min === 0 || r.value < s.min) s.min = r.value;
      if (r.value > s.max) s.max = r.value;
    }
  });
  const basic_info = Array.from(byClient.values()).map(s => ({
    client: s.client,
    loss: s.total ? s.loss / s.total * 100 : 0,
    min: s.min,
    max: s.max
  }));
  return { count: out.length, basic_info, records: out };
}

// 上游官方 getRecords(type=ping).tasks 每项带窗口统计字段
// （web/rpc/jsonrpc/common.record.go:362-383）；其中 loss 会被 PingChart 直接用于
// toFixed(2)，缺字段会让整个延迟图组件渲染抛错。diting 此前直接复用 getPublicPingTasks()
// 的任务清单（纯元数据、无 loss），故在窗口记录上补齐官方统计。
function buildPingTasks(baseTasks, records) {
  return (baseTasks || []).map(t => {
    const pts = records.filter(r => r.task_id === t.task_id);
    const total = pts.length;
    const vals = pts
      .map(r => r.value)
      .filter(v => typeof v === 'number' && v >= 0)
      .sort((a, b) => a - b);
    const sum = vals.reduce((s, v) => s + v, 0);
    const avg = vals.length ? sum / vals.length : 0;
    const min = vals.length ? vals[0] : 0;
    const max = vals.length ? vals[vals.length - 1] : 0;
    const p50 = vals.length ? vals[Math.floor(vals.length * 0.5)] : 0;
    const p99 = vals.length ? vals[Math.floor(vals.length * 0.99)] : 0;
    const jitterBase = Math.max(Math.min(p50, 50), 10);
    let latest = -1;
    for (let i = pts.length - 1; i >= 0; i--) {
      if (typeof pts[i].value === 'number' && pts[i].value >= 0) { latest = pts[i].value; break; }
    }
    return Object.assign({}, t, {
      default_on: true,
      loss: total ? (total - vals.length) / total * 100 : 0,
      min, max, avg, latest, total, p50, p99,
      p99_p50_ratio: p50 > 0 && p99 >= p50 ? (p99 - p50) / jitterBase : 0
    });
  });
}

function getPingMetricStats(params = {}) {
  // 官方 publicPingMetricStatsParams（public.metric.go:81-96）支持 start/end/start_time/end_time；
  // 响应为 { start, end, interval_seconds, stats, count }（:119-125）。
  const entityId = params.entity_id || params.uuid || (Array.isArray(params.entity_ids) ? params.entity_ids[0] : undefined);
  const startMs = Date.parse(params.start || params.start_time || '') || null;
  const endMs = Date.parse(params.end || params.end_time || '') || null;
  const hours = startMs && endMs
    ? Math.max(0, (endMs - startMs) / 3600000)
    : clamp(Math.floor(Number(params.hours || params.h || 1) || 0), 0, 720);
  const maxCount = clamp(Math.floor(Number(params.max_points || params.maxPoints || 5000) || 0), 0, 5000) || 5000;
  const since = startMs || (endMs ? endMs - hours * 3600000 : Date.now() - hours * 3600000);
  const until = endMs || Date.now();
  // 与 getRecords(type=ping) 同源：按实体走单节点采样，避免跨节点切片把本实体挤空。
  // getProbeRecords 只按 hours 采样，绝对时间窗在结果上二次过滤（不改 worker 采样接口）。
  return getProbeRecords({ hours, maxCount, entityId }).then((rawRecords) => {
    const records = rawRecords.filter(r => {
      const t = Date.parse(r.time);
      return t >= since && t <= until;
    });
    const agg = {};
    records.forEach(r => {
      if (entityId && r.client !== entityId) return;
      const k = r.client + '\x00' + r.task_id;
      if (!agg[k]) agg[k] = { entity_id: r.client, client: r.client, task_id: r.task_id, name: r.task_name || String(r.task_id), values: [], total: 0 };
      // 失败样本在 getProbeRecords 里编码为 value=-1；必须计入分母，否则全丢包任务
      // 会因 valid=0 被主题当成「无样本」丢掉，卡片丢包率永远显示 0。
      agg[k].total += 1;
      if (typeof r.value === 'number' && r.value >= 0) agg[k].values.push(r.value);
    });
    const stats = Object.values(agg).map(a => {
      const vals = a.values.slice().sort((x, y) => x - y);
      const sum = vals.reduce((s, v) => s + v, 0);
      const avg = vals.length ? sum / vals.length : 0;
      const min = vals.length ? vals[0] : 0;
      const max = vals.length ? vals[vals.length - 1] : 0;
      const p50 = vals.length ? vals[Math.floor(vals.length * 0.5)] : 0;
      const p99 = vals.length ? vals[Math.floor(vals.length * 0.99)] : 0;
      const stddev = vals.length ? Math.sqrt(vals.reduce((s, v) => s + (v - avg) ** 2, 0) / vals.length) : 0;
      return {
        entity_id: a.entity_id,
        client: a.client,
        // 官方 publicPingMetricTaskStats.TaskID 是 string（public.metric.go:100）；
        // 主题 re(o.task_id) 无条件调 .trim()，数字会让主路径抛错后回退 legacy（R11）。
        task_id: String(a.task_id),
        name: a.name,
        total: a.total,
        valid: vals.length,
        loss: a.total > 0 ? Math.max(0, ((a.total - vals.length) / a.total) * 100) : 0,
        loss_approximate: false,
        interval: PROBE_TASK_INTERVAL,
        interval_seconds: PROBE_TASK_INTERVAL,
        type: 'icmp',
        avg, min, max, p50, p99,
        p99_p50_ratio: p50 ? p99 / p50 : 0,
        stddev,
        latest: vals.length ? vals[vals.length - 1] : 0
      };
    });
    // 顶层 interval_seconds 是窗口降采样间隔（public.metric.go:483 interval.Seconds()），
    // 不是探测周期；照抄 PROBE_TASK_INTERVAL(60) 是错值。
    const intervalSeconds = maxCount > 0 ? (until - since) / 1000 / maxCount : 0;
    return {
      start: new Date(since).toISOString(),
      end: new Date(until).toISOString(),
      interval_seconds: intervalSeconds,
      count: stats.length,
      stats,
      tasks: buildPingTasks(getPublicPingTasks({ entity_id: entityId }), records),
      basic_info: []
    };
  });
}

module.exports = {
  getProbeRecords, getPublicPingTasks, officialPingTasks,
  getPublicPingRecords, buildPingTasks, getPingMetricStats,
};
