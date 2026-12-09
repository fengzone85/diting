// 后台节点详情的纯函数层（2026-12-09 从 AgentDetailView.vue 拆出，逻辑原样搬移）。
import type { Agent, ChartPoint } from '../services/types';
import type { MetricRow } from '../services/adminApi';
import { combinedNetworkRate } from './trafficRates';

// 表单回填映射：字段顺序与原 resetForm 一致（billing_cycle/currency/group 有默认值兜底）。
export function toAgentForm(src: Agent): Partial<Agent> {
  return {
    name: src.name,
    merchant: src.merchant,
    note: src.note,
    expire_at: src.expire_at,
    monthly_quota_gb: src.monthly_quota_gb,
    month_rotate: src.month_rotate ?? null,
    price: src.price,
    billing_cycle: src.billing_cycle ?? 30,
    currency: src.currency || '¥',
    auto_renewal: src.auto_renewal ?? false,
    group: src.group || src.grp || '',
    country: src.country || '',
    probe_targets: src.probe_targets || '',
    hidden: !!src.hidden,
  };
}

// 流量周期输入：空串/undefined/null → null（采纳 agent 上报），否则转数字。
export function normalizeMonthRotate(v: string | number | boolean | null | undefined): number | null {
  if (v === '' || v === undefined || v === null) return null;
  return Number(v);
}

export interface AgentTrends {
  cpu: ChartPoint[];
  mem: ChartPoint[];
  net: ChartPoint[];
}

// metrics 行 → 三张趋势图数据；net 只统计双向都有上报的样本（combinedNetworkRate），未知保持 null。
export function metricRowsToTrends(rows: MetricRow[]): AgentTrends {
  return {
    cpu: rows.map((r) => ({ t: r.ts, v: r.cpu ?? 0 })),
    mem: rows.map((r) => ({ t: r.ts, v: r.mem_pct ?? 0 })),
    net: rows.map((r) => {
      const rate = combinedNetworkRate(r);
      return { t: r.ts, v: rate == null ? null : rate / 1024 / 1024 };
    }),
  };
}

export function formatTimestamp(ts?: number): string {
  if (!ts) return '-';
  return new Date(ts).toLocaleString();
}
