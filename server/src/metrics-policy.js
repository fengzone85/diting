'use strict';
// metrics-policy.js —— 指标保留策略单源（Q2-2）。
//
// detailDays() 读取 METRICS_DETAIL_DAYS 并钳制到 3–30 天。此前在 metrics-merge.js
// 与 rollup.js 各有一份相同实现（避免互相 require 造成环），现在收敛到这里，
// 两处改为 re-export，compat/db 调用方也从这里取值。
//
// 刻意不放入 MetricsQuery：保留策略是配置层，不是查询语义。

const DEFAULT_DETAIL_DAYS = 7;

function detailDays() {
  const raw = Number(process.env.METRICS_DETAIL_DAYS);
  const n = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_DETAIL_DAYS;
  return Math.min(30, Math.max(3, n));
}

module.exports = { detailDays, DEFAULT_DETAIL_DAYS };
