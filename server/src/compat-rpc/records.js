'use strict';
// 兼容 RPC 负载/记录查询（自 compat-rpc.js 机械搬移，行为零变化）。

const db = require('../db');
const { metricsQuery } = require('../metrics-query');
// H-1：字段映射单一事实源（diting metrics 列 ↔ 兼容命名）。
const { LOAD_FIELD_MAP, LOAD_TYPE_GROUPS, RECORD_FIELD_MAP } = require('../compat/field-map');
const { PROBE_TASK_INTERVAL } = require('../compat-metrics');
const { clamp, publicAgentId } = require('./util');
const { getProbeRecords, getPublicPingTasks, buildPingTasks } = require('./ping');

function getMetricsRange(agentId, { hours = 1, maxPoints = 100 } = {}) {
  // 公开可见性：隐藏节点不返回任何时序数据。
  if (!publicAgentId(agentId)) return Promise.resolve([]);
  hours = clamp(Math.floor(Number(hours) || 0), 0, 720);
  maxPoints = clamp(Math.floor(Number(maxPoints) || 0), 0, 5000);
  const since = Date.now() - hours * 3600 * 1000;
  // M-02：SQL 层均匀采样（保留首尾点），且只取负载列，不再「全量拉取 720h 后 JS filter」
  // 审查 C4：单节点 720h 仍要扫十余万行，移 worker 线程避免阻塞事件循环
  return metricsQuery.loadOne(agentId, since, Math.max(1, maxPoints));
}

// 审查 C4：异步化——内部 getProbeRecords/getMetricsRange 的重聚合走 worker 线程
async function getRecords(params = {}, defaultHours = 1) {
  // 兼容前端 LoadChart 实际传参：entity_id + metric_keys + hours + max_points
  // 也兼容旧调用：uuid + type + hours + maxPoints。
  // defaultHours 由注册包装层按官方方法分流：common:getRecords=1、public:getRecordsByUUID=4，
  // metrics:* 为 diting 自造方法无官方基准、保持 1（方案 §7 Phase 3 分流表）。
  const entityId = params.entity_id || params.uuid || (Array.isArray(params.entity_ids) ? params.entity_ids[0] : undefined);
  const hours = clamp(Math.floor(Number(params.hours || params.h || defaultHours) || 0), 0, 720);
  const maxPoints = clamp(Math.floor(Number(params.max_points || params.maxPoints || 100) || 0), 0, 5000);
  const metricKeys = Array.isArray(params.metric_keys) ? params.metric_keys : null;
  const nowIso = new Date().toISOString();
  const fromIso = new Date(Date.now() - hours * 3600 * 1000).toISOString();
  // 公开可见性：隐藏/待确认节点返回空结果，不暴露节点是否存在。
  if (entityId && !publicAgentId(entityId)) {
    return metricKeys ? { count: 0, recordsByClient: {}, from: fromIso, to: nowIso } : [];
  }

  // ping 类型：从 probes 抽延迟
  if (params.type === 'ping' || (metricKeys && metricKeys.some(k => k.startsWith('ping')))) {
    // 实体过滤已下推到 getProbeRecords 的单节点采样（probesOne）：此前「跨节点采样后
    // 再按 client 过滤」会让目标实体的记录先被全局 slice 挤空，最终只剩空数组。
    const records = await getProbeRecords({ hours, maxCount: maxPoints, entityId });
    const byClient = {};
    records.forEach(r => {
      (byClient[r.client] = byClient[r.client] || []).push(r);
    });
    // 按 (client, task_id) 聚合统计，对齐第三方社区皮肤 PingChart 期望的 stats 结构。
    // 前端 Ae() 读 o.value.stats，且只保留 total>0 && !loss_approximate && isFinite(loss) 的 task。
    const agg = {};
    records.forEach(r => {
      const k = r.client + ' ' + r.task_id;
      if (!agg[k]) agg[k] = { entity_id: r.client, task_id: r.task_id, name: r.task_name || String(r.task_id), values: [] };
      const a = agg[k];
      a.total = (a.total || 0) + 1;
      if (typeof r.value === 'number' && r.value >= 0) a.values.push(r.value);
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
      const p99_p50_ratio = p50 ? p99 / p50 : 0;
      return {
        entity_id: a.entity_id,
        // 官方 publicPingMetricTaskStats.TaskID 是 string（public.metric.go:100）；
        // 主题 re(o.task_id) 无条件调 .trim()，数字会让主路径抛错后回退 legacy（R11）。
        task_id: String(a.task_id),
        name: a.name,
        total: a.total,
        valid: vals.length,
        loss: 0,
        loss_approximate: false,
        interval: PROBE_TASK_INTERVAL,
        interval_seconds: PROBE_TASK_INTERVAL,
        type: 'icmp',
        avg, min, max, p50, p99, p99_p50_ratio, stddev,
        latest: vals.length ? vals[vals.length - 1] : 0
      };
    });
    return {
      count: records.length,
      records,
      recordsByClient: byClient,
      stats,
      // 上游官方 RecordsResp.tasks 除任务清单外还带窗口统计（loss/avg/min/max/...），
      // 主题 PingChart 直接对 loss 调 toFixed(2)，缺字段会让整个组件渲染抛错。
      tasks: buildPingTasks(getPublicPingTasks({ entity_id: entityId }), records),
      basic_info: [],
      from: fromIso,
      to: nowIso
    };
  }

  if (!entityId) return metricKeys ? { count: 0, recordsByClient: {}, from: fromIso, to: nowIso } : [];
  const rows = await getMetricsRange(entityId, { hours, maxPoints });

  // 参考面板契约：getRecords(type=load) 返回 []flatRecord（**裸数组**，字段扁平命名为
  // cpu / ram / ram_total / load / temp / disk / net_in ...）。社区主题 LoadChart 直接把它
  // 当数组渲染，此前返回 { count, records, ... } 信封会被判定为「暂无负载数据」。
  // 带 metric_keys 的调用（点分命名，diting 自有的兼容用法）保持原信封不变。
  if (!metricKeys || !metricKeys.length) {
    const fields = LOAD_TYPE_GROUPS[params.load_type] || LOAD_TYPE_GROUPS.all;
    return rows.map((m) => {
      const rec = { client: entityId, time: new Date(m.ts).toISOString() };
      for (const f of fields) {
        const col = LOAD_FIELD_MAP[f];
        if (col) rec[f] = Number(m[col]) || 0;
      }
      return rec;
    });
  }

  // 指定了 metric_keys：只返回这些字段（点分命名）
  const mapped = rows.map(m => {
    const rec = { time: new Date(m.ts).toISOString() };
    for (const k of metricKeys) {
      const col = RECORD_FIELD_MAP[k];
      if (col != null) rec[k] = Number(m[col]) || 0;
    }
    return rec;
  });

  return {
    count: mapped.length,
    records: mapped,
    recordsByClient: { [entityId]: mapped },
    from: fromIso,
    to: nowIso
  };
}

// 上游官方 flatRecord（web/rpc/jsonrpc/common.go:514-534）：扁平命名字段。
// GPU 不采集故刻意不输出，主题会把缺失值当 null，避免伪造 0 值。
function toFlatRecent(agentId, m) {
  const rec = { client: agentId, time: new Date(m.ts).toISOString() };
  // P2-2：三态——缺数返回 null 而不是伪 0（Number(x)||0 会把 null 压成 0 画出伪贴底线）。
  // 注：load 记录映射（本文件 :220/:231）依 flatRecord 契约刻意保留 0 伪值，不在此列。
  for (const [field, col] of Object.entries(LOAD_FIELD_MAP)) {
    if (col) rec[field] = m[col] == null ? null : Number(m[col]);
  }
  rec.connections = m.connections == null ? null : Number(m.connections);
  rec.connections_udp = m.connections_udp == null ? null : Number(m.connections_udp);
  return rec;
}

// 官方 common:getNodes{uuid}、getNodesLatestStatus{uuid,uuids[]} 的节点过滤
// （web/rpc/jsonrpc/common.go:217-221,287-291）。diting 仍返回 uuid→node 的 map，
// 只在 map 上做过滤（形状差异登记，不改既有主题依赖）。
function nodeFilter(params = {}) {
  const ids = [];
  if (typeof params.uuid === 'string' && params.uuid) ids.push(params.uuid);
  if (Array.isArray(params.uuids)) {
    for (const x of params.uuids) if (typeof x === 'string' && x) ids.push(x);
  }
  if (!ids.length) return null;
  // 公开可见性：隐藏/待确认的 uuid 直接从过滤集合中剔除。
  const visible = new Set(db.getPublicAgents().map((a) => a.id));
  return new Set(ids.filter((id) => visible.has(id)));
}

module.exports = { getMetricsRange, getRecords, toFlatRecent, nodeFilter };
