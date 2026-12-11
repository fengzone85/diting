// 首页简约节点卡的派生数据（2026-12-09 从 NodeCardSimple.vue 拆出，逻辑原样搬移）。
// 2026-12-10：价格周期、剩余价值、按运营商分行的探针当前快照、结构化标签。
// 只做展示计算，不发起任何请求。
import { computed, type ComputedRef } from 'vue';
import type { Agent } from '../services/types';
import { formatBitsPerSecond, formatBytes } from '../utils/format';
import { providerAlias } from './useApp';
import { useI18n } from './useI18n';

export interface SimpleProbeRow {
  key: string;
  label: string;
  dotColor: string;
  latency: string;
  loss: string;
  latencyClass: string;
  lossClass: string;
}

type ProbeValue = { ts?: number; ms?: number; ok?: boolean | null; loss?: number };

// 固定 20 段（对齐参考面板的 ps=20）
export const SIMPLE_BAR_COUNT = 20;

// 运营商探针：默认标签 CM/CT/CU/GG，兼容中文/英文别名
const PROBE_META: Record<string, { labelKey: string; dotColor: string; order: number }> = {
  CU: { labelKey: 'card.isp.cu', dotColor: '#ef4444', order: 0 },
  CT: { labelKey: 'card.isp.ct', dotColor: '#3b82f6', order: 1 },
  CM: { labelKey: 'card.isp.cm', dotColor: '#22c55e', order: 2 },
  GG: { labelKey: 'card.isp.gg', dotColor: '#94a3b8', order: 3 },
};

const PROBE_ALIASES: Record<string, string> = {
  '联通': 'CU',
  '电信': 'CT',
  '移动': 'CM',
  '公共': 'GG',
  '国际': 'GG',
  UNICOM: 'CU',
  TELECOM: 'CT',
  MOBILE: 'CM',
  GLOBAL: 'GG',
};

function probeKey(raw: string): string {
  const upper = raw.trim().toUpperCase();
  if (PROBE_META[upper]) return upper;
  return PROBE_ALIASES[raw.trim()] || PROBE_ALIASES[upper] || upper;
}

export function useNodeCardSimple(agent: ComputedRef<Agent>) {
  const { t } = useI18n();

  const cpu = computed(() => agent.value.cpu ?? agent.value.cpu_percent ?? 0);
  const memPct = computed(() => agent.value.mem_pct ?? 0);
  const merchantName = computed(() => providerAlias(agent.value.id, agent.value.merchant));

  function cycleLabel(days: number): string {
    if (days === 30) return t('card.cycle.month');
    if (days === 90) return t('card.cycle.quarter');
    if (days === 180) return t('card.cycle.halfYear');
    if (days === 365) return t('card.cycle.year');
    // 长周期优先折年（1095 天 → 3 年），再折月，最后按天
    if (days % 365 === 0) return t('card.cycle.years', { n: days / 365 });
    if (days % 30 === 0) return t('card.cycle.months', { n: days / 30 });
    return t('card.cycle.days', { n: days });
  }

  // 价格胶囊：0/未填 → 不显示；-1 → 免费；>0 → 货币 + 金额 + 周期（对齐参考面板后台口径）
  const priceLabel = computed(() => {
    const a = agent.value;
    const p = a.price;
    if (typeof p !== 'number' || p === 0) return '';
    if (p < 0) return t('public.free');
    const symbol = a.currency || '¥';
    // billing_status=one_off 或 cycle<=0：一次性，不标周期
    if (a.billing_status === 'one_off' || (typeof a.billing_cycle === 'number' && a.billing_cycle <= 0)) {
      return `${symbol}${p}`;
    }
    const days = typeof a.billing_cycle === 'number' && a.billing_cycle > 0 ? a.billing_cycle : 30;
    return `${symbol}${p} / ${cycleLabel(days)}`;
  });

  // Windows 无 Unix load（load1/5/15 恒 0）：卡片相应位置改显示进程总数
  const isWindows = computed(() => (agent.value.os || '').toLowerCase().includes('windows'));

  const memUsed = computed(() => {
    const a = agent.value;
    if (a.mem_used != null && a.mem_total != null) return `${formatBytes(a.mem_used)} / ${formatBytes(a.mem_total)}`;
    return '';
  });

  const diskUsed = computed(() => {
    const a = agent.value;
    const list = Array.isArray(a.disks) ? a.disks : [];
    if (list.length > 0) {
      let used = 0, total = 0;
      for (const d of list) { used += Number(d.used) || 0; total += Number(d.total) || 0; }
      if (total > 0) return `${formatBytes(used)} / ${formatBytes(total)}`;
    }
    if (a.disk_used != null && a.disk_total != null) return `${formatBytes(a.disk_used)} / ${formatBytes(a.disk_total)}`;
    return '';
  });
  const diskPct = computed(() => {
    const a = agent.value;
    const list = Array.isArray(a.disks) ? a.disks : [];
    if (list.length > 0) {
      let used = 0, total = 0;
      for (const d of list) { used += Number(d.used) || 0; total += Number(d.total) || 0; }
      return total > 0 ? (used / total) * 100 : 0;
    }
    return a.disk_pct ?? 0;
  });

  const trafficUsed = computed(() => {
    const a = agent.value;
    const used = (a.net_rx_month || 0) + (a.net_tx_month || 0);
    const limit = a.monthly_quota_gb ? a.monthly_quota_gb * 1073741824 : undefined;
    return { used, limit };
  });
  const trafficPct = computed(() => {
    const { used, limit } = trafficUsed.value;
    if (!limit || limit <= 0) return 0;
    return Math.min((used / limit) * 100, 100);
  });

  function barStatus(pct: number): string {
    if (pct >= 95) return 'error';
    if (pct >= 80) return 'warning';
    if (pct >= 60) return 'info';
    return 'success';
  }
  function barBg(status: string): string {
    switch (status) {
      case 'error': return 'var(--danger)';
      case 'warning': return 'var(--warning)';
      case 'info': return 'var(--accent)';
      default: return 'var(--success)';
    }
  }

  const uptimeDays = computed(() => {
    const s = agent.value.uptime;
    if (!s) return 0;
    return Math.floor(s / 86400);
  });

  function daysUntil(dateStr?: string) {
    if (!dateStr) return null;
    const d = new Date(dateStr + 'T00:00:00');
    if (isNaN(d.getTime())) return null;
    return Math.ceil((d.getTime() - Date.now()) / 86400000);
  }
  const expireDays = computed(() => daysUntil(agent.value.expire_at));

  // 到期天数：优先服务端 billing 口径，缺失时回退本地 expire_at
  const remainingDays = computed<number | null>(() => {
    const d = agent.value.remaining_days;
    if (typeof d === 'number' && Number.isFinite(d)) return d;
    return expireDays.value;
  });

  // 剩余价值：只在有效正数时显示，不伪造 0
  const remainingValueLabel = computed(() => {
    const v = agent.value.remaining_value;
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return '';
    const symbol = agent.value.currency || '¥';
    return `${symbol}${v.toFixed(2).replace(/\.?0+$/, '')}`;
  });

  const netOut = computed(() => formatBitsPerSecond(agent.value.net_tx_rate));
  const netIn = computed(() => formatBitsPerSecond(agent.value.net_rx_rate));

  const totalUp = computed(() => formatBytes(agent.value.net_tx_month ?? 0));
  const totalDown = computed(() => formatBytes(agent.value.net_rx_month ?? 0));

  // 探针数据解析
  function parseProbes(): Record<string, ProbeValue> {
    const p = agent.value.probes;
    if (!p) return {};
    if (typeof p === 'string') {
      try { return JSON.parse(p); } catch { return {}; }
    }
    return p || {};
  }

  // 延迟颜色分级 - 对齐参考面板的 ys 函数
  function latencyColorClass(ms: number): string {
    if (ms <= 60) return 'bg-signal-1';
    if (ms <= 100) return 'bg-signal-2';
    if (ms <= 160) return 'bg-signal-3 ping-signal-pattern-2';
    if (ms <= 200) return 'bg-signal-4 ping-signal-pattern-3';
    return 'bg-signal-5 ping-signal-pattern-4';
  }

  // 丢包颜色分级 - 对齐参考面板的 ws 函数
  function lossColorClass(loss: number): string {
    if (loss <= 1) return 'bg-signal-1';
    if (loss <= 3) return 'bg-signal-2';
    if (loss <= 6) return 'bg-signal-3 ping-signal-pattern-2';
    if (loss <= 9) return 'bg-signal-4 ping-signal-pattern-3';
    return 'bg-signal-5 ping-signal-pattern-4';
  }

  // 按运营商分行：每行使用当前 probes 快照，不额外请求历史
  const probeRows = computed<SimpleProbeRow[]>(() => {
    const rows: (SimpleProbeRow & { order: number })[] = Object.entries(parseProbes()).map(([rawKey, v]) => {
      const key = probeKey(rawKey);
      const meta = PROBE_META[key];
      const label = meta ? t(meta.labelKey) : rawKey;
      const dotColor = meta ? meta.dotColor : '#94a3b8';

      let latency = '—';
      let latencyClass = 'bg-muted-foreground/10';
      if (v.ok === false) {
        latency = t('card.timeout');
        latencyClass = 'bg-signal-5';
      } else if (v.ok === null) {
        latency = '—';
      } else if (v.ms != null && v.ms > 0) {
        latency = `${Math.round(v.ms)} ms`;
        latencyClass = latencyColorClass(v.ms);
      }

      let loss = '—';
      let lossClass = 'bg-muted-foreground/10';
      if (v.ok === false) {
        loss = `${(v.loss ?? 100).toFixed(1)}%`;
        lossClass = 'bg-signal-5 ping-signal-pattern-4';
      } else if (v.ok === null) {
        lossClass = 'bg-muted-foreground/20';
      } else if (v.loss != null) {
        loss = `${v.loss.toFixed(1)}%`;
        lossClass = lossColorClass(v.loss);
      } else if (v.ok === true) {
        loss = '0.0%';
        lossClass = 'bg-signal-1';
      }

      return {
        key: rawKey,
        label,
        dotColor,
        latency,
        loss,
        latencyClass,
        lossClass,
        order: meta ? meta.order : 10,
      };
    });
    rows.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
    return rows.map((r) => ({
      key: r.key,
      label: r.label,
      dotColor: r.dotColor,
      latency: r.latency,
      loss: r.loss,
      latencyClass: r.latencyClass,
      lossClass: r.lossClass,
    }));
  });

  // 结构化派生标签：重置日 + 月配额（custom_tags 由卡片 prop 注入）
  const derivedTags = computed<string[]>(() => {
    const tags: string[] = [];
    const rotate = agent.value.month_rotate;
    if (typeof rotate === 'number' && rotate >= 1 && rotate <= 31) {
      tags.push(t('card.tagRotate', { n: rotate }));
    }
    const quota = agent.value.monthly_quota_gb;
    if (typeof quota === 'number' && quota > 0) {
      tags.push(`${quota} GB`);
    }
    return tags;
  });

  return {
    cpu, memPct, merchantName, priceLabel, isWindows, memUsed, diskUsed, diskPct,
    trafficUsed, trafficPct, barStatus, barBg, uptimeDays, expireDays,
    remainingDays, remainingValueLabel,
    netOut, netIn, totalUp, totalDown, probeRows, derivedTags,
  };
}
