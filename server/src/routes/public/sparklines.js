'use strict';
// 公开历史曲线（自 routes/public.js 机械搬移，行为零变化）。

const express = require('express');
const db = require('../../db');
const { metricsQuery } = require('../../metrics-query');
const { asyncHandler } = require('../../util');
const {
  publicDisabled, parseCustomWindow, RANGES,
  clampInt, sparkMaxPoints, downsampleSparklines,
} = require('../_public-helpers');

const router = express.Router();

// 公开历史曲线（脱敏，仅指标时序，无 token / 备注 / 商家等敏感字段）。
// 供「视觉版」首页卡片渲染 sparkline。受 ui.public_enabled 控制。
// 注意：无 id 的全量查询在 100 台规模下数据量巨大，后端做时间桶降采样（见 downsampleSparklines）
// 并把结果按 range+id 缓存 30s，避免前端并发刷新时重复跑大查询把服务端打挂（DoS 级瓶颈）。

const sparkCache = new Map(); // key: `${range}|${onlyId}` 或 `c:${since}:${until}|${id}` -> { ts, data }
const SPARK_CACHE_TTL = 30000;
// 自定义窗口的 cacheKey 含毫秒级时间戳，键空间无限；公开端点可被灌入不同窗口撑大内存。
// 写入前先清过期项，再按容量淘汰最旧（Map 保插入序），把缓存条目数钉死。
const SPARK_CACHE_MAX = 256;
function sparkCachePut(key, data) {
  const now = Date.now();
  for (const [k, v] of sparkCache) {
    if (now - v.ts >= SPARK_CACHE_TTL) sparkCache.delete(k);
  }
  while (sparkCache.size >= SPARK_CACHE_MAX) {
    const oldest = sparkCache.keys().next().value;
    if (oldest === undefined) break;
    sparkCache.delete(oldest);
  }
  sparkCache.set(key, { ts: now, data });
}


// 无 id 全量请求（首页卡片迷你图）每 agent 点数上限：100 台规模下控制传输量
const SPARK_ALL_MAX_POINTS = 120;
router.get('/public/agents/sparklines', asyncHandler(async (req, res) => {
  const ui = db.getUiSettings();
  if (ui.public_enabled === false) return publicDisabled(res);
  const range = RANGES[req.query.range] ? req.query.range : '7d'; // 无效 range 兜底 7d
  const win = parseCustomWindow(req.query);
  if (win && win.error) return res.status(400).json({ error: win.error });
  const custom = !!win;
  const since = custom ? win.since : Date.now() - RANGES[range] * 1000;
  const until = custom ? win.until : Date.now();
  // 非自定义窗口传 null，保持既有「不设上界」行为不变。
  const sqlUntil = custom ? until : null;
  const onlyId = typeof req.query.id === 'string' && req.query.id ? req.query.id : null;
  const cacheKey = custom ? `c:${since}:${until}|${onlyId || '*'}` : `${range}|${onlyId || '*'}`;
  // 公开可见性：隐藏节点不得出现在迷你图中（含缓存命中的旧数据）。
  // hidden 切换后最多延迟一个缓存 TTL（SPARK_CACHE_TTL）被全量视图感知。
  const visible = new Set(db.getPublicAgents().map((a) => a.id));
  if (onlyId && !visible.has(onlyId)) return res.json({});
  const cached = sparkCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < SPARK_CACHE_TTL) {
    const filtered = {};
    for (const [id, v] of Object.entries(cached.data)) {
      if (visible.has(id)) filtered[id] = v;
    }
    return res.json(filtered);
  }
  // 游客详情页只需单节点历史，避免拉全量；缺省行为保持全量兼容。
  // 用只含指标列（不含 probes 大字段）的轻量查询，避免 SELECT * 物化全行（30d 5.3s -> 2.3s）
  // 无 id 全量请求：SQL 层窗口函数采样（757K 行→~7200 行，减少 100x 传输+JS 处理）。
  // 有 id 单节点请求（详情页）：同样走 SQL 层采样 metricsSparklinesOne。
  //   此前单节点是「全量拉 10.8 万行 → Node 侧降采样」，每次 2.77s + 220MB 峰值，
  //   30s 缓存一过就慢/偶发超时（详情页图表"慢/有时无法显示"）。SQL 层直接只返回 maxPoints 行。
  const mp = clampInt(req.query.max_points, 60, 20000)
    || (onlyId ? (custom ? 2000 : sparkMaxPoints(range)) : SPARK_ALL_MAX_POINTS);
  // 审查 C4：全量分支（首页卡片迷你图，100 台规模最重）移 worker 线程；
  // 单节点分支（详情页）行数有界，保留主线程同步路径。
  // until 必须下推到 SQL：merge 层用 (until - since) 反推桶宽，并在 WHERE 里加 ts < until。
  // 否则历史窗口会按 (now - since) 定桶宽、把窗口内数据稀释，末点还会被窗口外的明细覆盖后丢掉。
  const rows = onlyId
    ? db.getMetricsSparklinesOne(onlyId, since, mp, sqlUntil)
    : await metricsQuery.sparklinesAllSampled(since, mp, sqlUntil);
  // 后端降采样（对齐参考面板 max_points 契约）。
  // 无 id 的全量请求（首页卡片迷你图，只需 ~120 点/agent）：用独立小上限 SPARK_ALL_MAX_POINTS，
  // 避免 100 台规模下返回 1500 点/agent 造成 40MB+ 传输灾难。
  // 有 id 的单节点请求（详情页磁盘耗尽预测）：SQL 层已按 range 上限采样（30d→2000 足够线性外推），
  // 此处 downsampleSparklines 仅作幂等兜底（SQL 采样已保留首尾点，若点数已≤mp 会原样返回）。
  // since/until 均已由 SQL WHERE 限定；这里保留一次兜底过滤，防御 worker 回落路径的口径差异。
  const byAgent = downsampleSparklines(rows.filter(r => visible.has(r.agent_id) && r.ts >= since && r.ts <= until), mp);
  for (const id of Object.keys(byAgent)) {
    byAgent[id] = byAgent[id].map(r => ({
      ts: r.ts, cpu: r.cpu, mem_pct: r.mem_pct, disk_pct: r.disk_pct,
      net_rx_rate: r.net_rx_rate, net_tx_rate: r.net_tx_rate,
      load1: r.load1, temp: r.temp, swap_pct: r.swap_pct, uptime: r.uptime,
      disk_r_rate: r.disk_r_rate, disk_w_rate: r.disk_w_rate,
      // Windows 卡片进程胶囊的迷你图（0/未采集 → null，前端显示 '—'）
      process_count: r.process_count || null,
      // 磁盘耗尽预测用：整机已用/总字节时序（对齐上游 MetricDisk 口径）
      disk_used: r.disk_used, disk_total: r.disk_total
    }));
  }
  sparkCachePut(cacheKey, byAgent);
  res.json(byAgent);
}));

module.exports = router;
