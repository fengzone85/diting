'use strict';
// 公开单节点历史：在线时段 / 磁盘趋势 / 探针延迟（自 routes/public.js 机械搬移，行为零变化）。

const express = require('express');
const db = require('../../db');
const { metricsQuery } = require('../../metrics-query');
const { asyncHandler } = require('../../util');
const {
  publicDisabled, parseCustomWindow, RANGES,
  PROBES_DOWNSAMPLE, PROBES_MAX_POINTS, clampInt,
} = require('../_public-helpers');

const router = express.Router();

// 公开单节点在线时段历史（F7，脱敏）：详情页在线率卡用。
// 与 admin 版同一份口径，只是去掉权限；受 ui.public_enabled 控制。
router.get('/public/agents/:id/online-history', (req, res) => {
  const ui = db.getUiSettings();
  if (ui.public_enabled === false) return publicDisabled(res);
  const a = db.getPublicAgent(req.params.id);
  if (!a) return res.status(404).json({ error: 'agent not found' });
  const days = Math.min(90, Math.max(1, Math.floor(Number(req.query.days) || 30)));
  res.json(db.onlineHistory(a.id, days));
});

// 公开单节点磁盘趋势（2026-12-05）：详情页「磁盘耗尽预测」专用。
// 该预测是首末两点线性外推（NodeDetailView.vue diskPredict），只需要 disk_used /
// disk_total 两列；此前复用 /public/agents/sparklines?range=30d 会带回 15 列 650 点
// （251KB），其中 12 列对预测无用。这里只取 3 列并按 max_points 降采样。
// 默认 60 点足够线性外推（首末点由 applyEdges 用明细行覆盖，精度与 sparklines 一致）。
// 不做缓存：单节点有界查询，与 online-history 同口径。
const DISK_TREND_DEFAULT_POINTS = 60;
const DISK_TREND_MAX_POINTS = 300;
router.get('/public/agents/:id/disk-trend', (req, res) => {
  const ui = db.getUiSettings();
  if (ui.public_enabled === false) return publicDisabled(res);
  const a = db.getPublicAgent(req.params.id);
  if (!a) return res.status(404).json({ error: 'agent not found' });
  const days = Math.min(30, Math.max(1, Math.floor(Number(req.query.days) || 30)));
  const mp = clampInt(req.query.max_points, 2, DISK_TREND_MAX_POINTS) || DISK_TREND_DEFAULT_POINTS;
  const since = Date.now() - days * 86400000;
  const rows = db.getMetricsDiskTrendOne(a.id, since, mp, null);
  res.json({
    agent_id: a.id,
    since,
    days,
    // 仅供前端识别「数据不足以外推」（<2 点时预测显示「增长平稳」而非报错）
    points: rows.length,
    // 归一为 undefined（JSON 省略）而非 null：与前端 SparklinePoint 的
    // `disk_used?: number` 对齐 —— weightedRows 的加权平均带 NULLIF 兜底，
    // 整桶无样本时会给出 null，直接透传会与该类型不符（sparklines 端点也有同样
    // 宽松之处，但那里前端只读不校验；这里显式归一避免类型漂移）。
    rows: rows.map((r) => ({
      ts: r.ts,
      ...(r.disk_used == null ? {} : { disk_used: r.disk_used }),
      ...(r.disk_total == null ? {} : { disk_total: r.disk_total }),
    })),
  });
});

// 公开单节点探针延迟历史（脱敏）：详情页 ping 值延迟分析图表用。
// 从 metrics.probes 历史读取，按探测点 label 归并，返回每个探测点的延迟时间序列。
// 受 ui.public_enabled 控制；range 支持 1h/4h/6h/12h/24h/7d/30d，或自定义 start/end（≤30 天）。
// ?availability=1（F4）额外返回可用率聚合 { series, availability }，缺省保持原
// 「纯 series 对象」形状不变——社区主题/既有调用方零影响。
router.get('/public/agents/:id/probes', asyncHandler(async (req, res) => {
  const ui = db.getUiSettings();
  if (ui.public_enabled === false) return publicDisabled(res);
  const a = db.getPublicAgent(req.params.id);
  if (!a) return res.status(404).json({ error: 'agent not found' });
  // 自定义时间窗（对齐 Glass PingChart 的「自定义」），规则与 sparklines 完全一致。
  const win = parseCustomWindow(req.query);
  if (win && win.error) return res.status(400).json({ error: win.error });
  const custom = !!win;
  const since = custom ? win.since : Date.now() - (RANGES[req.query.range] || 21600) * 1000;
  const until = custom ? win.until : Date.now();
  // 提前算出本请求的每 label 点数上限（供 SQL 层采样 + 后续桶聚合共用）。
  const reqMaxPoints = clampInt(req.query.max_points) || PROBES_MAX_POINTS;
  // 仅取 ts+probes 两列：30d 近 9.5 万行，SELECT * 物化全行开销大（实测 5.4s vs 0.56s）
  // 再叠加 SQL 层采样：全量 9.5 万行 → maxPoints 行，逐行 JSON.parse 次数同比骤降。
  // 采样点数取 max(上限, 5000) 的 3 倍冗余，保证后续 avg 桶聚合仍有足够样本、统计不失真。
  //
  // F4 收口：取数走 **worker**（heavyQuery('probesOne')），不再在主线程跑这段 SQL。
  // 理由：公开端点未认证即可触发，30d 窗口的采样 + JSON.parse 在主线程会阻塞事件循环
  // （期间 /report 与告警全部挂起）。worker 不可用时 heavy-db 自动回落主线程同步执行，
  // 行为与改造前完全一致（可用性优先）。
  // until 下推到 worker 的 SQL：避免扫描/JSON.parse 窗口结束后的全部行，并让桶宽按窗口长度计算。
  const rows = await metricsQuery.probesOne(a.id, since, Math.min(20000, Math.max(reqMaxPoints, PROBES_MAX_POINTS) * 3), custom ? until : null);
  const wantAvail = req.query.availability === '1' || req.query.availability === 'true';
  const series = {}; // label -> [{ts, ms}]
  // 可用率累加器（F4）：只统计采样后的原始上报点，不受下面时间桶聚合影响；
  // SQL 采样是均匀抽样（metricsProbesOne 的 rn % step），对 up/down 比例无系统偏差。
  const stats = wantAvail ? {} : null;
  for (const r of rows) {
    if (r.ts > until) continue;
    if (!r.probes) continue;
    let probes;
    try { probes = JSON.parse(r.probes); } catch { continue; }
    if (!probes || typeof probes !== 'object') continue;
    for (const [label, p] of Object.entries(probes)) {
      if (!p || typeof p !== 'object') continue;
      // S3 三态：ok=null 表示无采样（解析超时），既不是成功也不是失败
      const ok = (p.ok === null || p.ok === undefined) ? null : p.ok !== false;
      const ms = typeof p.ms === 'number' ? Math.round(p.ms) : null;
      const loss = typeof p.loss === 'number'
        ? Math.round(p.loss)
        : (p.loss === null ? null : (ok === false ? 100 : (ok ? 0 : null)));
      // P0-3：桶内布尔样本计数透传（合并层 finishProbe 输出 n_ok/n_samp）；
      // 旧形状无计数时按单样本回退，保证加权口径统一
      const nSamp = Number.isFinite(Number(p.n_samp)) ? Number(p.n_samp) : (ok !== null ? 1 : 0);
      const nOk = nSamp > 0
        ? (Number.isFinite(Number(p.n_ok)) ? Math.min(Number(p.n_ok), nSamp) : (ok === true ? nSamp : 0))
        : 0;
      if (!series[label]) series[label] = [];
      series[label].push({
        ts: r.ts, ms, ok, loss, n_ok: nOk, n_samp: nSamp,
        ok_rate: nSamp ? Math.round((nOk / nSamp) * 10000) / 10000 : null,
      });
      // 可用率按样本数加权（Σn_ok/Σn_samp），不再按桶等权
      if (stats && nSamp > 0) {
        const st = stats[label] || (stats[label] = {
          samples: 0, up: 0, msSum: 0, msCnt: 0, maxMs: null, lastDownAt: null, latest: null
        });
        st.samples += nSamp;
        st.up += nOk;
        if (ms !== null) {
          st.msSum += ms;
          st.msCnt++;
          if (st.maxMs === null || ms > st.maxMs) st.maxMs = ms;
        }
        if (ok === false) st.lastDownAt = r.ts;
        // rows 按 ts ASC，最后写入即最新一条
        st.latest = {
          ts: r.ts,
          type: p.type === 'http' ? 'http' : 'tcp',
          code: typeof p.code === 'number' ? p.code : null,
          cert_days: typeof p.cert_days === 'number' ? p.cert_days : null
        };
      }
    }
  }
  if (PROBES_DOWNSAMPLE) {
    // 请求参数化降采样（对齐参考面板 downsample/max_points/aggregation 契约）：
    //   max_points=N：每 label 目标点数上限（缺省用 PROBES_MAX_POINTS）。以该值反推动态桶宽做时间桶聚合。
    //   aggregation=avg|last：avg（默认，对齐参考面板）取桶内延迟平均；last 取桶内最后一个点。
    const maxPoints = reqMaxPoints;
    const agg = req.query.aggregation === 'last' ? 'last' : 'avg';
    for (const label of Object.keys(series)) {
      const arr = series[label];
      if (arr.length <= maxPoints) continue; // 点数本就不多，无需聚合
      const span = arr[arr.length - 1].ts - arr[0].ts;
      const bucket = Math.max(1, Math.ceil(span / maxPoints)); // 以 max_points 为目标反推桶宽
      const map = new Map();
      const order = [];
      for (const pt of arr) {
        const key = Math.floor(pt.ts / bucket) * bucket;
        if (!map.has(key)) {
          map.set(key, {
            ts: pt.ts,
            ms: pt.ms, // last 模式用桶内第一个点
            ok: pt.ok, loss: pt.loss,
            // avg 累加器：ms/loss 只对有值样本求均值；可达计数按 n_ok/n_samp 加权（P0-3）
            sumMs: pt.ms != null ? pt.ms : 0, cntMs: pt.ms != null ? 1 : 0,
            okCnt: pt.n_ok || 0, sampCnt: pt.n_samp || 0,
            sumLoss: pt.loss != null ? pt.loss : 0, cntLoss: pt.loss != null ? 1 : 0
          });
          order.push(key);
        } else {
          const cur = map.get(key);
          cur.ts = pt.ts;
          if (pt.ms != null) { cur.sumMs += pt.ms; cur.cntMs++; }
          cur.okCnt += pt.n_ok || 0;
          cur.sampCnt += pt.n_samp || 0;
          if (pt.loss != null) { cur.sumLoss += pt.loss; cur.cntLoss++; }
          if (agg === 'last' && pt.ms != null) cur.ms = pt.ms; // last 模式覆盖为桶内最后一个有效点
        }
      }
      series[label] = order.map(k => {
        const b = map.get(k);
        if (agg === 'avg') {
          return {
            ts: b.ts,
            ms: b.cntMs ? Math.round(b.sumMs / b.cntMs) : null,
            // 桶内全无采样 → ok=null（不是失败）；ok 保留「任一成功即可达」供兼容，
            // 混合桶真实达成率看 ok_rate（P0-3：不再冒充 100%）
            ok: b.sampCnt ? b.okCnt > 0 : null,
            loss: b.cntLoss ? Math.round(b.sumLoss / b.cntLoss) : null,
            ok_rate: b.sampCnt ? Math.round((b.okCnt / b.sampCnt) * 10000) / 10000 : null
          };
        }
        return { ts: b.ts, ms: b.ms, ok: b.ok, loss: b.loss };
      });
    }
  }

  if (wantAvail) {
    const availability = {};
    for (const [label, st] of Object.entries(stats)) {
      availability[label] = {
        // 保留 1 位小数：99.9%/99.95% 的差异对可用性判断有意义，整数会把它们抹平。
        up_pct: st.samples ? Math.round((st.up / st.samples) * 1000) / 10 : null,
        samples: st.samples,
        down_samples: st.samples - st.up,
        avg_ms: st.msCnt ? Math.round((st.msSum / st.msCnt) * 10) / 10 : null,
        max_ms: st.maxMs,
        last_down_at: st.lastDownAt,
        // 窗口内全部失败 ≠ 「0% 可用」：多半是目标本身不可达（运营商 DNS 拒 TCP 等），
        // 前端据此显示「不可达」，避免被误判成探测链路故障。
        unreachable: st.samples > 0 && st.up === 0,
        type: st.latest ? st.latest.type : 'tcp',
        code: st.latest ? st.latest.code : null,
        cert_days: st.latest ? st.latest.cert_days : null,
        cert_ts: st.latest ? st.latest.ts : null
      };
    }
    return res.json({ series, availability });
  }
  res.json(series);
}));

module.exports = router;
