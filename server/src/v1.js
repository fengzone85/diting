'use strict';
// 标准公开只读 API 层（/api/v1/*）—— 方案 C 的「标准 API」层
// 与任何皮肤/主题协议解耦：diting 只暴露语义清晰的 RESTful 资源，
// 参考面板/玻璃拟态设计等协议的翻译由独立 adapter 仓库负责。
// 仅暴露只读、脱敏数据，且受 ui_settings.public_enabled 门控（与 /api/public/* 一致）。
const express = require('express');
const db = require('./db');
const router = express.Router();

// 在线判定统一走 src/online.js（节点覆盖 > 分组覆盖 > 全局，与告警同源）。
// 改造前这里只看 OFFLINE_THRESHOLD_SEC env —— 面板调过阈值或给节点设了覆盖后，
// 会出现「v1 接口说在线、告警说离线」的分裂。
const online = require('./online');
// 管理员手工录入的硬件档案（受控端不自动采集）
const hardware = require('./hardware-profile');
const { rateLimitTouch, bucketKey } = require('./ratelimit');

// 统一响应信封：{ code, message, data }
function ok(res, data) { res.json({ code: 0, message: '', data }); }
function disabled(res) {
  res.status(403).json({ code: 1, message: 'public page disabled', data: null });
}

// 能力声明：adapter/模板据此隐藏 diting 不采集的字段
const CAPABILITY = {
  gpu: false,
  connections: false,
  // 2026-10-12 起 agent 真实采集进程总数（聚合计数，无个体明细）→ 能力置 true
  process: true,
  // 以下三项自 PR2 起可提供：值来自管理员手工录入的硬件档案（或 arch 的构建目标派生），
  // 受控端不自动采集；具体节点是否为空取决于管理员是否填写。
  virtualization: true,
  arch: true,
  // agents.cores 真实存在且已写库（S1/T18），此处声明 false 会让 adapter/模板主动隐藏核数
  cpu_cores: true,
  cpu_name: true,
  temperature: true,
  disks: true,
  probes: true
};

// 公开接口是否透出业务字段（商家/到期/备注/月流量配额）：由 ui_settings.public_show_business 控制，
// 默认 true（与旧版一致）。公开页面向外部访客时可在后台关闭，见 db.js getUiSettings 默认值注释。
function businessVisible() {
  const ui = db.getUiSettings();
  return ui.public_show_business !== false;
}

// 公开接口是否透出硬件档案（管理员手工录入）：全局开关 ui_settings.public_show_hardware。
function hardwareVisible() {
  const ui = db.getUiSettings();
  return ui.public_show_hardware !== false;
}

// 节点基础信息（标准字段语义，缺失统一 null / 空对象，不猜默认值）
// showBusiness 由调用方（列表/详情 handler）传入，避免每个节点各读一次 ui_settings。
function toNode(a, showBusiness, octx, showHardware) {
  const m = db.getLatestMetric(a.id) || {};
  const show = showBusiness === undefined ? businessVisible() : showBusiness !== false;
  const hw = hardware.publicFields(a, showHardware === undefined ? hardwareVisible() : showHardware);
  return {
    uuid: a.id,
    name: a.name,
    os: a.os || null,
    // 内核版本：管理员手工录入（受控端不采集），未填写/隐藏/全局关闭时为 null。
    // 绝不回填 hostname 冒充。
    kernel: hw.kernel_version || null,
    // 主机名原本就经 kernel 字段泄露，现独立成字段（暴露面不变，语义正确）
    hostname: a.hostname || null,
    // CPU 核心数：agents.cores 真实采集值（0 = 未上报 → null，不猜默认值）
    cpu_cores: Number(a.cores) || null,
    // 硬件档案：管理员手工录入（受控端不自动采集），未填写/隐藏/全局关闭时统一 null。
    // arch 未填写时由 agent_platform（构建目标）派生。
    cpu_name: hw.cpu_name || null,
    arch: hw.arch || null,
    virtualization: hw.virtualization || null,
    // gpu.model 为粗粒度类目（核显/独显）或手填文本；count/detailed_info 需实时采集，恒未知。
    gpu: { model: hw.gpu_name || null, count: null, detailed_info: [] },
    ram: { total: Number(m.mem_total) || null, used: Number(m.mem_used) || null },
    swap: { total: Number(m.swap_total) || null, used: Number(m.swap_used) || null },
    disk_total: Number(m.disk_total) || null,
    connections: { tcp: null, udp: null }, // diting 不采集连接数
    process: Number.isFinite(Number(m.process_count)) && Number(m.process_count) > 0 ? Number(m.process_count) : null,
    temperature: m.temp != null ? Number(m.temp) : null,
    online: online.isOnline(a, undefined, octx),
    region: a.country || null,
    group: a.grp || null,
    remark: show ? (a.note || null) : null,              // 公开备注（受 public_show_business 控制）
    expired_at: show ? (a.expire_at || null) : null,     // 到期时间（同上）
    // monthly_quota_gb 为 GiB 口径（与 alerts/compat/前端/AI 一致），标准 API 边界换算成字节。
    traffic_limit: show && Number(a.monthly_quota_gb) > 0 ? Math.round(a.monthly_quota_gb * 1024 * 1024 * 1024) : 0,
    traffic_limit_type: 'max',
    created_at: new Date(a.created_at).toISOString(),
    updated_at: new Date(a.last_seen || a.created_at).toISOString()
  };
}

// 实时快照（标准字段，与 toNode 同语义）
function toRealtime(m) {
  if (!m) return null;
  return {
    cpu: { usage: Number(m.cpu) || 0 },
    ram: { total: Number(m.mem_total) || null, used: Number(m.mem_used) || null },
    swap: { total: Number(m.swap_total) || null, used: Number(m.swap_used) || null },
    load: { load1: Number(m.load1) || 0, load5: Number(m.load5) || 0, load15: Number(m.load15) || 0 },
    disk: { total: Number(m.disk_total) || null, used: Number(m.disk_used) || null },
    network: {
      up: m.net_tx_rate != null ? Number(m.net_tx_rate) : null,
      down: m.net_rx_rate != null ? Number(m.net_rx_rate) : null,
      totalUp: Number(m.net_tx_month) || 0,
      totalDown: Number(m.net_rx_month) || 0
    },
    connections: { tcp: null, udp: null },
    process: Number.isFinite(Number(m.process_count)) && Number(m.process_count) > 0 ? Number(m.process_count) : null,
    temperature: m.temp != null ? Number(m.temp) : null,
    uptime: Number(m.uptime) || 0
  };
}

function publicOpen() {
  const ui = db.getUiSettings();
  return ui.public_enabled !== false;
}

// 通用门控中间件：所有 /api/v1 只读接口均要求公开页开启
router.use((req, res, next) => {
  if (!publicOpen()) return disabled(res);
  next();
});

// 应用层限流（兜底，Nginx 限流才是真实边界）：每 IP 每 10s 最多 30 次。
// 统一走 src/ratelimit.js：惰性过期+淘汰最旧+当前 IP 永不淘汰；
// 旧版 setInterval 整表清（窗口截断）与容量满整表清（审查 C3/C-3）已移除。
const V1_RATE_WINDOW = 10000, V1_RATE_MAX = 30;
const v1RateHits = new Map();
router.use((req, res, next) => {
  if (!rateLimitTouch(v1RateHits, bucketKey(req.ip || req.socket.remoteAddress), V1_RATE_WINDOW, V1_RATE_MAX)) {
    return res.status(429).json({ code: 1, message: 'too many requests', data: null });
  }
  next();
});

function clamp(v, min, max) { return Math.max(min, Math.min(v, max)); }

// GET /api/v1/sites —— 站点公开信息
router.get('/sites', (req, res) => {
  const ui = db.getUiSettings();
  ok(res, {
    name: ui.site_title || 'diting',
    description: '',
    public_enabled: true,
    locale: 'zh-CN'
  });
});

// GET /api/v1/nodes —— 节点列表（不含实时负载）
router.get('/nodes', (req, res) => {
  const show = businessVisible();
  const showHw = hardwareVisible();
  // 批量：一次预取阈值上下文，避免逐节点查库
  const octx = online.buildCtx();
  // 游客出口：排除 pending 与 hidden 节点。
  ok(res, db.getPublicAgents().map((a) => toNode(a, show, octx, showHw)));
});

// GET /api/v1/nodes/:uuid —— 单节点详情（基础信息 + 实时 + 能力声明）
router.get('/nodes/:uuid', (req, res) => {
  const a = db.getPublicAgent(req.params.uuid);
  if (!a) return res.status(404).json({ code: 1, message: 'node not found', data: null });
  ok(res, { node: toNode(a, businessVisible(), undefined, hardwareVisible()), realtime: toRealtime(db.getLatestMetric(a.id)), capability: CAPABILITY });
});

// GET /api/v1/nodes/:uuid/metrics?hours=24&max_points=100 —— 时序指标（标准字段）
router.get('/nodes/:uuid/metrics', (req, res) => {
  const a = db.getPublicAgent(req.params.uuid);
  if (!a) return res.status(404).json({ code: 1, message: 'node not found', data: null });
  const hours = clamp(Math.floor(Number(req.query.hours) || 0), 0, 720);
  const maxPoints = clamp(Math.floor(Number(req.query.max_points) || 0), 0, 5000);
  const since = Date.now() - hours * 3600 * 1000;
  // M-02：SQL 层均匀采样（保留首尾点），只取负载列，不再「全量拉取 720h 后 JS filter」
  const rows = db.getMetricsLoadOne(a.id, since, maxPoints);
  const points = rows.map(r => ({
    ts: new Date(r.ts).toISOString(),
    cpu: Number(r.cpu) || 0,
    mem_used: Number(r.mem_used) || 0,
    mem_total: Number(r.mem_total) || 0,
    load1: Number(r.load1) || 0,
    load5: Number(r.load5) || 0,
    load15: Number(r.load15) || 0,
    process_count: Number(r.process_count) || 0,
    net_rx_rate: r.net_rx_rate != null ? Number(r.net_rx_rate) : null,
    net_tx_rate: r.net_tx_rate != null ? Number(r.net_tx_rate) : null,
    net_rx_month: Number(r.net_rx_month) || 0,
    net_tx_month: Number(r.net_tx_month) || 0,
    disk_used: Number(r.disk_used) || 0,
    disk_total: Number(r.disk_total) || 0,
    swap_pct: Number(r.swap_pct) || 0,
    temperature: r.temp != null ? Number(r.temp) : null
  }));
  // 采样已在 SQL 层完成，此处仅如实声明是否发生了降采样（供 adapter 判断是否提示精度损失）
  ok(res, { uuid: a.id, points, downsampled: rows.length > 0 && points.length >= maxPoints, hours });
});

// GET /api/v1/nodes/:uuid/records?hours=24&max_points=100 —— 历史探针记录（ping）
router.get('/nodes/:uuid/records', (req, res) => {
  const a = db.getPublicAgent(req.params.uuid);
  if (!a) return res.status(404).json({ code: 1, message: 'node not found', data: null });
  const hours = clamp(Math.floor(Number(req.query.hours) || 0), 0, 720);
  const maxCount = clamp(Math.floor(Number(req.query.max_points) || 0), 0, 5000);
  const since = Date.now() - hours * 3600 * 1000;
  // M-02：只取 ts+probes 两列并在 SQL 层采样（原先是全量拉取后 slice(maxCount*10)）
  const rows = db.getMetricsProbesOne(a.id, since, maxCount) || [];
  const records = [];
  rows.forEach(r => {
    try {
      const probes = JSON.parse(r.probes || '{}');
      Object.entries(probes).forEach(([label, val]) => {
        if (val && typeof val.ms === 'number') {
          records.push({ task_id: label, time: new Date(r.ts).toISOString(), value: val.ms });
        }
      });
    } catch {}
  });
  ok(res, { uuid: a.id, records: records.slice(0, maxCount) });
});

// GET /api/v1/nodes/:uuid/capability —— 能力声明（adapter/模板据此隐藏字段）
router.get('/nodes/:uuid/capability', (req, res) => {
  const a = db.getPublicAgent(req.params.uuid);
  if (!a) return res.status(404).json({ code: 1, message: 'node not found', data: null });
  ok(res, Object.assign({}, CAPABILITY, { probes_targets: (a.probe_targets || '').split(',').filter(Boolean) }));
});

module.exports = { router, toNode, toRealtime, isOnline: online.isOnline, publicOpen, CAPABILITY };
