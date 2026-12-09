// 首页总览卡的纯函数层（2026-12-09 从 HomeView.vue 拆出，逻辑原样搬移）。
// 注意：这里刻意保留 HomeView 原有的格式化口径，不要与 utils/format.ts 的通用函数混用。
import type { Agent } from '../services/types';
import { t } from '../composables/useI18n';

// 有值节点的算术平均（无有效值返回 null，前端显示 '-'）。
// 分组联动后 cpu_avg / mem_avg 不能读 state.overview（服务端全局汇总），改由此重算。
export function avgOf(list: Agent[], pick: (a: Agent) => number | null | undefined): number | null {
  const vals = list.map(pick).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
}

// 顶部卡数值区悬浮明细：最多列 8 条，超出用「等 N 台」收尾。
const TIP_MAX = 8;
export function tipList(rows: string[]): string | undefined {
  if (!rows.length) return undefined;
  if (rows.length <= TIP_MAX) return rows.join('\n');
  return [...rows.slice(0, TIP_MAX), t('public.tipMore', { n: rows.length - TIP_MAX })].join('\n');
}

/** 按数值降序取前 N 条「名称 值」明细；pick 返回 null 的节点跳过。 */
export function tipTop(list: Agent[], pick: (a: Agent) => string | null): string | undefined {
  const rows = list
    .map((a) => { const v = pick(a); return v == null ? null : { name: a.name, v }; })
    .filter((x): x is { name: string; v: string } => x != null)
    .sort((x, y) => (parseFloat(y.v) || 0) - (parseFloat(x.v) || 0))
    .map((x) => `${x.name}  ${x.v}`);
  return tipList(rows);
}
export function tipNames(list: Agent[]): string | undefined {
  return tipList(list.map((a) => a.name));
}
/** 距到期天数（向上取整，负数表示已过期）；无 expire_at 返回 null。 */
export function daysLeft(ts?: string | number | null): number | null {
  if (!ts) return null;
  const ms = new Date(ts).getTime();
  return Number.isFinite(ms) ? Math.ceil((ms - Date.now()) / 864e5) : null;
}

export function fmtBytes(n: number): string {
  if (!n) return '-';
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(1)} ${u[i]}`;
}
// 流量概览卡专用：保留两位小数（如 "4.12 GB"），与总览其余卡片的整数位口径区分
export function fmtTraffic(n: number): string {
  if (!n || n <= 0) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(2)} ${u[i]}`;
}
// 紧凑速率格式（总即时流量卡专用）：无空格、单位缩写——如 "1.2M"、"340K"、"0B"
export function fmtRateCompact(n: number): string {
  if (!n || n <= 0) return '0B';
  const u = ['B', 'K', 'M', 'G', 'T', 'P'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(1)}${u[i]}`;
}

// 多币种金额汇总：¥ / $ / € 之间没有固定汇率，直接相加是错的（100 USD + 100 CNY ≠ 200），
// 因此按节点自带 currency 分桶后各自求和，不做任何汇率换算（不联网、不引外部汇率源）。
export function sumByCurrency(list: Agent[], pick: (a: Agent) => number | null | undefined) {
  const buckets = new Map<string, number>();
  for (const a of list) {
    const v = pick(a);
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) continue;
    const c = a.currency || '¥';
    buckets.set(c, (buckets.get(c) || 0) + v);
  }
  return [...buckets.entries()]
    .sort((x, y) => y[1] - x[1])
    .map(([currency, amount]) => `${currency}${amount.toFixed(2)}`);
}
// 单行展示：≤2 种币种全列，多于 2 种截断，完整明细放 title
export function joinCurrencyParts(parts: string[]) {
  return parts.length > 2 ? `${parts.slice(0, 2).join(' + ')} …` : parts.join(' + ');
}
