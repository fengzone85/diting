'use strict';
// 公开概览与公开节点列表（自 routes/public.js 机械搬移，行为零变化）。

const express = require('express');
const db = require('../../db');
const online = require('../../online');
const hardware = require('../../hardware-profile');
const { convertSummary, summarizeByCurrency, computeBilling } = require('../../billing');
const { publicDisabled, getUptime30d, shortHost, parseDisks } = require('../_public-helpers');

const router = express.Router();

// ---- Public（游客）视图：无需登录，受 ui_settings.public_enabled 控制 ----
// 返回脱敏概览（仅总数/在线/离线/分组），不含任何敏感指标均值。
router.get('/public/overview', (req, res) => {
  const ui = db.getUiSettings();
  if (ui.public_enabled === false) return publicDisabled(res);
  const octx = online.buildCtx();
  const now = Date.now();
  const agents = db.getPublicAgents();
  let onlineCount = 0;
  let cpuSum = 0, memSum = 0, cpuCount = 0, memCount = 0;
  const groups = {};
  for (const a of agents) {
    const isOn = online.isOnline(a, now, octx);
    if (isOn) {
      onlineCount++;
      const m = db.getLatestMetric(a.id);
      if (m) {
        if (typeof m.cpu === 'number') { cpuSum += m.cpu; cpuCount++; }
        if (typeof m.mem_pct === 'number') { memSum += m.mem_pct; memCount++; }
      }
    }
    const g = (a.grp || '').trim() || '未分组';
    const ge = groups[g] || (groups[g] = { total: 0, online: 0 });
    ge.total++; if (isOn) ge.online++;
  }
  res.json({
    total: agents.length, online: onlineCount, offline: agents.length - onlineCount,
    cpu_avg: cpuCount > 0 ? +(cpuSum / cpuCount).toFixed(1) : null,
    mem_avg: memCount > 0 ? +(memSum / memCount).toFixed(1) : null,
    groups: Object.keys(groups).map(name => ({ name, total: groups[name].total, online: groups[name].online })),
    // 资产汇总跟随 public_show_business：关闭业务字段时连总额也不下发，
    // 避免「开关已关但金额还挂在公开概览上」。公开页只拿折算结果，不下发汇率配置。
    ...(ui.public_show_business !== false
      ? { billing: convertSummary(summarizeByCurrency(agents, now), ui.billing) }
      : {})
  });
});

// 公开 agent 列表（游客可见，受 ui_settings.public_enabled 控制）。
// 默认透出商家/到期/备注/配额/套餐等业务字段——这是公开页首页「商家数、即将到期」
// 与详情页「备注、套餐卡片」的数据来源，故不能简单删除；
// 改由 ui_settings.public_show_business 统一开关：面向外部访客的站点可在后台关闭，
// 关闭后这些字段直接不出现在响应里（而非返回空串），避免"字段在但值为空"的误判。
router.get('/public/agents', (req, res) => {
  const ui = db.getUiSettings();
  if (ui.public_enabled === false) return publicDisabled(res);
  const showBiz = ui.public_show_business !== false;
  // 硬件档案全局开关：关闭后所有公开出口统一输出空值（字段级 hidden 仍生效）
  const showHw = ui.public_show_hardware !== false;
  // 在线判定统一走 src/online.js（此前只看 OFFLINE_THRESHOLD_SEC，
  // 公开首页的在线绿点会与告警/面板判定不一致）；批量场景预取上下文避免逐节点查库。
  const octx = online.buildCtx();
  const now = Date.now();
  const uptime30d = getUptime30d();
  const list = db.getPublicAgents().map((a) => {
    const latest = db.getLatestMetric(a.id);
    const isOn = online.isOnline(a, now, octx);
    const m = isOn && latest ? latest : null;
    const base = {
      id: a.id, name: a.name, group: a.grp || '',
      // F7：30 天在线率（%，1 位小数）；null = 窗口内还没有任何 session 记录
      uptime_30d: uptime30d[a.id] ?? null,
      country: a.country || '',
      online: !!isOn,
      cpu: m ? m.cpu : null,
      mem_pct: m ? m.mem_pct : null,
      mem_total: m ? m.mem_total : 0,
      mem_used: m ? m.mem_used : 0,
      disk_pct: m ? m.disk_pct : null,
      disk_used: m ? m.disk_used : 0,
      disk_total: m ? m.disk_total : 0,
      disk_r_rate: m ? m.disk_r_rate : 0,
      disk_w_rate: m ? m.disk_w_rate : 0,
      load1: m ? m.load1 : null,
      load5: m ? m.load5 : null,
      load15: m ? m.load15 : null,
      // 进程总数（Windows 卡片显示；0/未采集 → null，前端显示 '—'）
      process_count: m && m.process_count ? m.process_count : null,
      temp: m ? m.temp : null,
      swap_pct: m ? m.swap_pct : null,
      swap_used: m ? m.swap_used : 0,
      swap_total: m ? m.swap_total : 0,
      net_rx_rate: m ? m.net_rx_rate : 0,
      net_tx_rate: m ? m.net_tx_rate : 0,
      net_rx_month: m ? m.net_rx_month : 0,
      net_tx_month: m ? m.net_tx_month : 0,
      month_rotate: a.month_rotate ?? null,
      has_counter: db.hasTrafficCounter(a.id),
      uptime: m ? m.uptime : 0,
      os: (m && m.os) ? m.os : (a.os || ''),
      // CPU 核心数（agents.cores，S1/T18 采集；0 = 未上报，前端据此显示「—」）
      cores: Number(a.cores) || 0,
      // 硬件/系统档案（管理员手工录入，受控端不自动采集）：
      // cpu_name/arch/virtualization/gpu_name/kernel_version。未填写或隐藏时为空串。
      ...hardware.publicFields(a, showHw),
      probes: m ? (m.probes || '') : '',
      hostname: online ? shortHost(a.hostname) : '',
      disks: m ? parseDisks(m.disks) : []
    };
    if (!showBiz) return base;
    // 业务字段（商家/到期/备注/配额/套餐）：受 public_show_business 开关控制
    return Object.assign(base, {
      merchant: a.merchant || '',
      expire_at: a.expire_at || '',
      note: a.note || '',
      monthly_quota_gb: a.monthly_quota_gb || 0,
      price: a.price || 0,
      billing_cycle: a.billing_cycle || 30,
      currency: a.currency || '¥',
      // 剩余价值 / 月均支出 / 剩余天数（参考面板口径，见 src/billing.js）
      ...computeBilling(a)
    });
  });
  res.json(list);
});

module.exports = router;
