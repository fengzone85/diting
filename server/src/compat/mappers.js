'use strict';
// 兼容层数据映射（自 compat.js 机械搬移，行为零变化）。

const db = require('../db');
const online = require('../online');
const hardware = require('../hardware-profile');
const {
  LOAD_FIELD_MAP, LATEST_STATUS_FIELDS, REALTIME_GROUPS,
} = require('./field-map');

// ISO 3166-1 alpha-2 -> 国旗 emoji（region 字段用国旗表情）
function flagEmoji(iso) {
  if (!iso || iso.length !== 2) return '';
  const cc = iso.toUpperCase();
  const A = 0x1F1E6;
  const base = 'A'.charCodeAt(0);
  if (!/^[A-Z]{2}$/.test(cc)) return '';
  return String.fromCodePoint(A + cc.charCodeAt(0) - base) + String.fromCodePoint(A + cc.charCodeAt(1) - base);
}

// 公开接口是否透出业务字段（与 /api/public/* 同源开关 ui_settings.public_show_business）
function businessVisible() {
  const ui = db.getUiSettings();
  return ui.public_show_business !== false;
}

// 公开接口是否透出硬件档案（管理员手工录入）：全局开关 ui_settings.public_show_hardware。
function hardwareVisible() {
  const ui = db.getUiSettings();
  return ui.public_show_hardware !== false;
}

// 计费口径换算（diting ↔ 上游，见 字段换算方案文档 §3.1）：
//   price: diting 0（未设置）→ 上游 -1（主题显示「—」）；diting <0（白嫖）→ 0；diting >0 原值
//   cycle: diting null/空/非数 → 30；0（白嫖/一次性）必须原样保留，不能被 || 30 吞掉
function komariPrice(a) {
  const p = Number(a.price);
  if (!Number.isFinite(p) || p === 0) return -1;
  return p < 0 ? 0 : p;
}
function komariBillingCycle(a) {
  const raw = a.billing_cycle;
  if (raw === null || raw === undefined || raw === '') return 30;
  const c = Number(raw);
  return Number.isFinite(c) ? c : 30;
}

// diting agent -> 社区主题 node 列表项（/api/nodes）
function toNode(a, showBusiness, octx, now, showHardware) {
  const m = db.getLatestMetric(a.id) || {};
  const show = showBusiness === undefined ? businessVisible() : showBusiness !== false;
  // 硬件档案：管理员手工录入（受控端不自动采集）。全局开关关闭或字段 hidden 时输出空值；
  // arch 未填写时从 agent_platform（构建目标）派生，属于「零采集」的粗粒度信息。
  const hw = hardware.publicFields(a, showHardware === undefined ? hardwareVisible() : showHardware);
  return {
    uuid: a.id,
    name: a.name,
    cpu_name: hw.cpu_name,
    virtualization: hw.virtualization,
    arch: hw.arch,
    cpu_cores: Number(a.cores) || 0,
    // 物理核心数需受控端探测（红线不采），恒 0 = 未知
    cpu_physical_cores: 0,
    os: a.os || '',
    // 内核版本：管理员手工录入（受控端不采集），未填写/隐藏/全局关闭时为空串。
    // 绝不回填 hostname 冒充。
    kernel_version: hw.kernel_version,
    // 参考面板约定：无 GPU 时 gpu_name = 'None'（玻璃拟态设计据此整行隐藏）
    gpu_name: hw.gpu_name || 'None',
    region: flagEmoji(a.country),
    mem_total: Number(m[LOAD_FIELD_MAP.ram_total]) || 0,
    swap_total: Number(m[LOAD_FIELD_MAP.swap_total]) || 0,
    disk_total: Number(m[LOAD_FIELD_MAP.disk_total]) || 0,
    weight: 0,
    // 业务字段：受 public_show_business 控制，关闭时回退到主题约定的「未设置」值
    price: show ? komariPrice(a) : -1,
    billing_cycle: show ? komariBillingCycle(a) : 30,
    // 协议占位：仅表示「支持该标记」，diting 没有自动续费周期任务。
    // 主题据此渲染「自动续费」徽标，不代表服务端会真的自动延期。
    auto_renewal: true,
    currency: show ? (a.currency || '¥') : '$',
    // 真实到期时间属业务字段，受 public_show_business 控制；关闭时回退到主题约定的"未设置"零值
    expired_at: show && a.expire_at ? a.expire_at : '0001-01-01T00:00:00.0000000+00:00',
    group: a.grp || '',
    // 玻璃拟态设计的「厂商」不是独立字段：它从 name/public_remark/remark/tags/group/region
    // 里做关键词匹配。把 diting 的 merchant 放进 tags，主题才能识别到商家（tags 默认不显示）。
    // 属业务字段：public_show_business 关闭时一并清空。
    tags: show ? (a.merchant || '') : '',
    hidden: false,
    public_remark: show ? (a.note || '') : '',
    // monthly_quota_gb 为 GiB 口径（与 alerts/前端/AI 一致），对主题边界换算成字节。
    traffic_limit: Number(a.monthly_quota_gb) > 0 ? Math.round(a.monthly_quota_gb * 1024 * 1024 * 1024) : 0,
    traffic_limit_type: 'max',
    created_at: new Date(a.created_at).toISOString(),
    updated_at: new Date(a.last_seen || a.created_at).toISOString(),
    // now 可选：批量/测试场景传入同一时刻，避免同一快照里各节点 ttl 因 Date.now() 漂移。
    online: online.isOnline(a, now, octx),
    ttl: online.onlineTtl(a, now, octx)
  };
}

// diting metric -> 社区主题实时嵌套结构（/api/recent/{uuid} 与 WS 同构）
// online/ttl 由调用方注入（toRealtime 不知 agent 心跳），故此处不填，
// 由 snapshot()/recent 路由在组装时附加，避免重复计算。
function toRealtime(m) {
  if (!m) return null;
  const out = {};
  for (const [group, fields] of REALTIME_GROUPS) {
    const nested = {};
    for (const [key, col] of fields) nested[key] = Number(m[col]) || 0;
    out[group] = nested;
  }
  out.connections = { tcp: 0, udp: 0 };
  out.uptime = Number(m[LOAD_FIELD_MAP.uptime]) || 0;
  out.process = Number(m[LOAD_FIELD_MAP.process]) || 0;
  out.message = '';
  out.updated_at = new Date(m.ts).toISOString();
  return out;
}

function publicOpen() {
  const ui = db.getUiSettings();
  return ui.public_enabled !== false;
}

// 实时状态映射（供 JSON-RPC /api/rpc2 的 common:getNodesLatestStatus 使用）
// 注意：这里返回的是参考面板原版 recordLike 扁平格式（含 online 字段），
// 而非 toRealtime 的嵌套结构。主题 updateNodeStatuses 期望扁平字段：
// L(node, status) => { online, time, cpu, ram, ram_total, swap, ... }
function getNodesLatestStatus() {
  if (!publicOpen()) return {};
  // 游客出口：排除 pending 与 hidden 节点。
  const agents = db.getPublicAgents();
  // 批量场景一次性预取阈值上下文（3 次查询，与节点数无关），避免逐节点 N×2 查库
  const octx = online.buildCtx();
  const data = {};
  for (const a of agents) {
    const m = db.getLatestMetric(a.id);
    if (!m) continue;
    const rec = {
      client: a.id,
      time: new Date(m.ts).toISOString()
    };
    // 字段与顺序全部取自 LATEST_STATUS_FIELDS；null 列（gpu/connections）固定 0。
    for (const [field, col] of LATEST_STATUS_FIELDS) {
      rec[field] = col == null ? 0 : Number(m[col]) || 0;
    }
    rec.online = online.isOnline(a, undefined, octx);
    rec.ttl = online.onlineTtl(a, undefined, octx);
    rec.uptime = Number(m[LOAD_FIELD_MAP.uptime]) || 0;
    data[a.id] = rec;
  }
  return data;
}

// 全量快照（供 WebSocket /api/clients 使用，结构与社区主题一致）。
// 在每个 node 实时结构里透出 online 布尔与 ttl（精确心跳语义），
// 社区主题既可用 online 数组也可逐节点判断，兼容官方两种取数方式。
function snapshot() {
  if (!publicOpen()) return { data: { online: [], data: {} }, status: 'success' };
  // 游客出口：排除 pending 与 hidden 节点。
  const agents = db.getPublicAgents();
  const octx = online.buildCtx();
  const onlineIds = [];
  const data = {};
  for (const a of agents) {
    const on = online.isOnline(a, undefined, octx);
    if (on) onlineIds.push(a.id);
    const rt = toRealtime(db.getLatestMetric(a.id));
    if (rt) data[a.id] = { ...rt, online: on, ttl: online.onlineTtl(a, undefined, octx) };
  }
  return { data: { online: onlineIds, data }, status: 'success' };
}

module.exports = {
  flagEmoji, businessVisible, hardwareVisible, komariPrice, komariBillingCycle,
  toNode, toRealtime, publicOpen, getNodesLatestStatus, snapshot,
};
