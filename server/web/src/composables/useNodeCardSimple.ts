// 首页简约节点卡的派生数据（2026-12-09 从 NodeCardSimple.vue 拆出，逻辑原样搬移）。
// 只做展示计算：CPU/内存/磁盘/流量、探针柱状数据与标签解析；不发起任何请求。
import { computed, type ComputedRef } from 'vue';
import type { Agent } from '../services/types';
import { formatBitsPerSecond, formatBytes } from '../utils/format';
import { providerAlias } from './useApp';
import { useI18n } from './useI18n';

export interface SimplePingBar {
  key: string;
  className: string;
  tooltip: string;
}

type AgentWithTags = Agent & { tags?: unknown };
type ProbeValue = { ts?: number; ms?: number; ok?: boolean | null; loss?: number };

// 固定 20 根柱子（对齐参考面板的 ps=20）
export const SIMPLE_BAR_COUNT = 20;

export function useNodeCardSimple(agent: ComputedRef<Agent>) {
  const { t } = useI18n();

  const cpu = computed(() => agent.value.cpu ?? agent.value.cpu_percent ?? 0);
  const memPct = computed(() => agent.value.mem_pct ?? 0);
  const merchantName = computed(() => providerAlias(agent.value.id, agent.value.merchant));
  // 价格周期文案：按 billing_cycle（天）折月/季/半年/年，长周期优先折年
  function cycleLabel(days: number): string {
    if (days === 30) return t('card.cycle.month');
    if (days === 90) return t('card.cycle.quarter');
    if (days === 180) return t('card.cycle.halfYear');
    if (days === 365) return t('card.cycle.year');
    if (days % 365 === 0) return t('card.cycle.years', { n: days / 365 });
    if (days % 30 === 0) return t('card.cycle.months', { n: days / 30 });
    return t('card.cycle.days', { n: days });
  }
  // 价格胶囊：0/未填 → 不显示；-1 → 免费；>0 → 货币 + 金额 + 周期（一次性不标周期）
  const priceLabel = computed(() => {
    const a = agent.value;
    const p = a.price;
    if (typeof p !== 'number' || p === 0) return '';
    if (p < 0) return t('public.free');
    const symbol = a.currency || '¥';
    // 一次性/无周期：只显示总价，避免把总价误标成 /mo
    if (a.billing_status === 'one_off' || (typeof a.billing_cycle === 'number' && a.billing_cycle <= 0)) {
      return `${symbol}${p}`;
    }
    const days = typeof a.billing_cycle === 'number' && a.billing_cycle > 0 ? a.billing_cycle : 30;
    return `${symbol}${p}/${cycleLabel(days)}`;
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

  // 延迟柱状图数据 - 对齐参考面板的 latencyRenderBars
  // 注意：参考面板的柱子高度完全相同（h-full），视觉区分只靠颜色和图案
  const latencyBars = computed<SimplePingBar[]>(() => {
    const probes = parseProbes();
    const entries = Object.entries(probes);
    if (entries.length === 0) {
      return Array.from({ length: SIMPLE_BAR_COUNT }, (_, i) => ({
        key: `empty-${i}`,
        className: 'bg-muted-foreground/10',
        tooltip: '',
      }));
    }
    // 有数据时：用当前探针值循环填充 20 根柱子
    return Array.from({ length: SIMPLE_BAR_COUNT }, (_, i) => {
      const [target, v] = entries[i % entries.length];
      const ms = v.ms ?? 0;
      const ok = v.ok !== false;
      return {
        key: `${target}-${i}`,
        className: !ok ? 'bg-signal-5' : latencyColorClass(ms),
        tooltip: `${target}: ${ok ? ms.toFixed(0) + 'ms' : 'timeout'}`,
      };
    });
  });

  // 丢包柱状图数据 - 对齐参考面板的 lossRenderBars
  const lossBars = computed<SimplePingBar[]>(() => {
    const probes = parseProbes();
    const entries = Object.entries(probes);
    if (entries.length === 0) {
      return Array.from({ length: SIMPLE_BAR_COUNT }, (_, i) => ({
        key: `empty-${i}`,
        className: 'bg-muted-foreground/10',
        tooltip: '',
      }));
    }
    return Array.from({ length: SIMPLE_BAR_COUNT }, (_, i) => {
      const [target, v] = entries[i % entries.length];
      // 三态：无采样给中性样式，不能渲染成 timeout/最差信号
      if (v.ok === null) {
        return { key: `${target}-${i}`, className: 'bg-muted-foreground/20', tooltip: `${target}: —` };
      }
      const loss = v.loss ?? 0;
      const ok = v.ok !== false;
      return {
        key: `${target}-${i}`,
        className: !ok ? 'bg-signal-5 ping-signal-pattern-4' : lossColorClass(loss),
        tooltip: `${target}: ${ok ? loss.toFixed(1) + '%' : 'timeout'}`,
      };
    });
  });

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

  const avgLatency = computed(() => {
    const probes = parseProbes();
    const entries = Object.entries(probes).filter(([, v]) => v.ok === true && v.ms != null);
    if (entries.length === 0) return '—';
    const avg = entries.reduce((s, [, v]) => s + (v.ms || 0), 0) / entries.length;
    return avg.toFixed(0) + 'ms';
  });

  const avgLoss = computed(() => {
    const probes = parseProbes();
    const sampled = Object.values(probes).filter((v) => v.ok !== null && v.loss != null);
    if (sampled.length === 0) return '—';
    const failed = sampled.filter((v) => v.ok === false).length;
    return ((failed / sampled.length) * 100).toFixed(1) + '%';
  });

  const tags = computed(() => {
    const a = agent.value as AgentWithTags;
    const result: string[] = [];
    if (a.tags) {
      try {
        const parsed = typeof a.tags === 'string' ? JSON.parse(a.tags) : a.tags;
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (typeof item === 'string') result.push(item);
            else if (item && typeof item === 'object' && 'name' in item) result.push(String(item.name));
            else if (item && typeof item === 'object' && 'text' in item) result.push(String(item.text));
          }
        }
      } catch { /* ignore */ }
    }
    return result;
  });

  return {
    cpu, memPct, merchantName, priceLabel, isWindows, memUsed, diskUsed, diskPct,
    trafficUsed, trafficPct, barStatus, barBg, uptimeDays, expireDays,
    netOut, netIn, totalUp, totalDown, latencyBars, lossBars, avgLatency, avgLoss, tags,
  };
}
