'use strict';
// 兼容 RPC 方法表与注册（自 compat-rpc.js 机械搬移，行为零变化）。

const db = require('../db');
const { toNode, toRealtime, publicSettings, getNodesLatestStatus } = require('../compat');
// PROBE_TASK_INTERVAL 与 task id 一样必须三侧同源，统一在 compat-metrics 定义。
const { METRIC_DEFINITIONS, queryMetrics } = require('../compat-metrics');
const { getRecords, toFlatRecent, nodeFilter } = require('./records');
const { getPublicPingTasks, getPublicPingRecords, getPingMetricStats } = require('./ping');

const METHODS = new Map();
// E2（SEC-03）：重查询方法集。走 heavyQuery worker 的方法（loadOne/probesOne/probesAll）
// 单次可扫数十万行；queryMetrics 虽在主线程，但单调用最多 50 实体 × 2 条采样 SQL，
// 同属未认证可触发的重查询放大面，一并计入。别名注册时继承标记。
const HEAVY_METHODS = new Set();

function registerMethod(name, handler, heavy = false) {
  if (METHODS.has(name)) throw new Error(`method ${name} already registered`);
  METHODS.set(name, handler);
  if (heavy) HEAVY_METHODS.add(name);
}

function getPublicInfo() {
  // 与 GET /api/public 共用单一真源（C5）：theme_settings 不再是恒空的写死字段。
  return publicSettings();
}

// ===== 方法表注册 =====
registerMethod('rpc.ping', () => 'pong');
// diting 自造原名，主题服务层直接调用，必须保留；官方名另行补在下方。
registerMethod('rpc.getVersion', () => ({ hash: '-', version: 'diting-compat' }));
registerMethod('rpc.getMethods', () => Array.from(METHODS.keys()));

// 官方内建方法（上游/pkg/rpc/internal.go:26-90）。rpc.version 返回协议版本字符串。
const RPC_VERSION = '2.0'; // 上游/pkg/rpc/rpc.go:4
registerMethod('rpc.version', () => RPC_VERSION);
registerMethod('rpc.methods', (params = {}) => {
  const internal = !!(params && params.internal);
  return Array.from(METHODS.keys())
    .filter(m => internal || !m.startsWith('rpc.'))
    .sort();
});
// diting 无 MethodMeta 注册表，这里按官方 []MethodMeta 形状返回可实现的降级元数据
// （name/summary/returns），不编造参数说明；指定 method 时返回单项。
function rpcMethodMeta(name) {
  return {
    name,
    summary: name.startsWith('rpc.') ? 'Internal RPC method' : 'Komari compatible method',
    returns: 'any'
  };
}
registerMethod('rpc.help', (params = {}) => {
  const name = params && params.method;
  if (name) return METHODS.has(name) ? rpcMethodMeta(name) : null;
  return Array.from(METHODS.keys()).filter(m => !m.startsWith('rpc.')).sort().map(rpcMethodMeta);
});
registerMethod('rpc.getHelp', (params = {}) => METHODS.get('rpc.help')(params));

registerMethod('common:getNodes', (params = {}) => {
  const wanted = nodeFilter(params);
  const agents = db.getPublicAgents().filter(a => !wanted || wanted.has(a.id));
  return Object.fromEntries(agents.map(a => [a.id, toNode(a)]));
});
registerMethod('common:getNodesLatestStatus', (params = {}) => {
  const wanted = nodeFilter(params);
  const all = getNodesLatestStatus();
  if (!wanted || !all || typeof all !== 'object') return all;
  return Object.fromEntries(Object.entries(all).filter(([id]) => wanted.has(id)));
});
// 上游官方返回 { count, records: []flatRecord }（web/rpc/jsonrpc/common.go:536-542），
// 默认主题 LoadChart 的实时页签读 e.records 并按扁平字段取值；此前返回嵌套结构的裸数组 → 空图。
registerMethod('common:getNodeRecentStatus', (params = {}) => {
  const a = db.getPublicAgent(params.uuid);
  if (!a) return { count: 0, records: [] };
  const m = db.getLatestMetric(a.id);
  if (!m) return { count: 0, records: [] };
  return { count: 1, records: [toFlatRecent(a.id, m)] };
});
// 官方 common:getRecords 默认 hours=1（common.record.go:56-59）。
registerMethod('common:getRecords', (params = {}) => getRecords(params, 1), true);
// 官方 Common RPC（上游/web/rpc/jsonrpc/README.md）：与 public:* 共用同一真源。
registerMethod('common:getMe', () => ({ logged_in: false, username: 'Guest', sso_id: '', sso_type: '', uuid: '' }));
registerMethod('common:getPublicInfo', getPublicInfo);
registerMethod('common:getVersion', () => ({ hash: '-', version: 'diting-compat' }));
// 主题服务层实际会调用的自造名，补齐避免静默 -32601。
registerMethod('common:getBackendVersion', () => ({ hash: '-', version: 'diting-compat' }));

registerMethod('public:getMe', () => ({ logged_in: false, username: 'Guest', sso_id: '', sso_type: '', uuid: '' }));
registerMethod('public:getVersion', () => ({ hash: '-', version: 'diting-compat' }));
registerMethod('public:getPublicSettings', getPublicInfo);
registerMethod('public:getNodesInformation', () => Object.fromEntries(db.getPublicAgents().map(a => [a.id, toNode(a)])));
registerMethod('public:getClientRecentRecords', (params = {}) => {
  const a = db.getPublicAgent(params.uuid);
  if (!a) return [];
  const rt = toRealtime(db.getLatestMetric(a.id));
  return rt ? [rt] : [];
});
// 官方 public:getRecordsByUUID 默认 hours=4（public.go:148-151），与 common:getRecords 不同。
registerMethod('public:getRecordsByUUID', (params = {}) => getRecords(params, 4), true);
registerMethod('public:getPublicPingTasks', getPublicPingTasks);
// 官方记录端点（router.go:61），与 /api/records/ping 是两条不同绑定。
registerMethod('public:getPingRecords', getPublicPingRecords, true);
registerMethod('public:listMetricDefinitions', () => METRIC_DEFINITIONS);
// 返回结构：保持 { start, end, series } 信封。实测玻璃拟态设计 v3.4.4 的 LoadChart 直接读
// `o.series`（`We(o.series)`），若按上游 Go 侧的 []publicMetricSeries 裸数组返回，`o.series`
// 为 undefined → 全部图表判定「暂无数据」。（曾按官方 Go 结构改成裸数组，实测反而六张负载图全空，
// 已回退——以真实主题行为为准。）
registerMethod('public:queryMetrics', queryMetrics, true);
registerMethod('public:getPingMetricStats', getPingMetricStats, true);

// 上游官方社区主题（玻璃拟态设计）底层 MetricsService 调用的原生方法名
// metrics:query 使用【位置参数数组】而非对象：
//   [metric_keys, entity_id, entity_ids, hours, start_time, end_time, max_points, aggregation, fill_empty, ...]
// metrics:definitions / metrics:ping 为普通对象参数。
registerMethod('metrics:definitions', () => METRIC_DEFINITIONS);
registerMethod('metrics:query', (params) => {
  // 兼容数组与对象两种参数形态
  let p = params;
  if (Array.isArray(params)) {
    const [metric_keys, entity_id, entity_ids, hours, start_time, end_time, max_points, aggregation, fill_empty] = params;
    p = { metric_keys, entity_id, entity_ids, hours, start_time, end_time, max_points, aggregation, fill_empty };
  }
  return queryMetrics(p);
}, true);
registerMethod('metrics:ping', (params = {}) => {
  const p = Array.isArray(params) ? (params[0] || {}) : params;
  // metrics:* 是 diting 自造方法，官方源码无此命名空间、无 hours 基准，保持 1（Phase 3 登记）。
  return getRecords({ ...p, type: 'ping' }, 1);
}, true);

// 别名注册：第三方社区主题（如上游官方玻璃拟态设计）常以「无命名空间」形式
// 调用方法（getNodes / getNodesLatestStatus / ping / getVersion 等），而非 common:* / rpc.* 前缀。
// 为兼容不同主题实现，此处为每个已注册方法补一个「去掉前缀」的别名（同时处理冒号与点分隔）。
(function registerAliases() {
  for (const full of Array.from(METHODS.keys())) {
    const idx = full.search(/[:.]/);
    if (idx > 0) {
      const short = full.slice(idx + 1);
      if (short && !METHODS.has(short)) {
        METHODS.set(short, METHODS.get(full));
        // E2：别名继承 heavy 标记，否则主题用无命名空间名即可绕过批内配额。
        if (HEAVY_METHODS.has(full)) HEAVY_METHODS.add(short);
      }
    }
  }
})();

// 审查 C4：handler 可能异步（内部重聚合走 worker 线程），故 handleRpc 返回
// Promise——调用方（rpcMiddleware / WS 消息处理）必须 await。
async function handleRpc(method, params) {
  if (method.startsWith('admin:')) throw { code: -32000, message: 'admin not supported' };
  if (!METHODS.has(method)) throw { code: -32601, message: 'method not found' };
  return await METHODS.get(method)(params);
}

// 官方 response.go 的 `omitempty`：id / result 为 nil 时省略字段，不输出 null。
function rpcResponse(id, payload) {
  const body = { jsonrpc: '2.0' };
  if (id !== undefined && id !== null) body.id = id;
  return Object.assign(body, payload);
}
function rpcSuccess(id, result) {
  return result === undefined || result === null
    ? rpcResponse(id, {})
    : rpcResponse(id, { result });
}
function rpcError(id, code, message) {
  return rpcResponse(id, { error: { code, message } });
}

// 批量上限：官方无此限制，diting 为防未认证请求放大 heavyQuery worker 附加（方案 R9）。
const MAX_RPC_BATCH = 50;
// E2（SEC-03）：单批 heavy 调用上限。50 条全 heavy 时最坏可独占 worker ~7.5s；
// 限 5 把最坏独占压到 ~750ms。真实社区主题单批 heavy 极少 >5（联调校准见方案 Batch E），
// 轻方法（getNodes/getNodesLatestStatus/getVersion 等）不受此配额影响。
const MAX_HEAVY_PER_BATCH = 5;

module.exports = {
  METHODS, HEAVY_METHODS, registerMethod, handleRpc,
  rpcSuccess, rpcError, MAX_RPC_BATCH, MAX_HEAVY_PER_BATCH,
};
