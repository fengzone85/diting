// 首页总览卡数据模型（2026-12-09 从 HomeView.vue 拆出，逻辑原样搬移）。
// 计费金额/明细由 useHomeBilling 注入（显式依赖，便于独立单测），本文件不重复实现计费。
import { computed, markRaw } from 'vue';
import type { Component, ComputedRef } from 'vue';
import { useApp, cardSchemeKeys } from './useApp';
import { useI18n } from './useI18n';
import type { BillingField } from './useHomeBilling';
import type { Agent } from '../services/types';
import { aggregateNetworkRates } from '../utils/trafficRates';
import {
  Server, Wifi, SpeedOne, Time, Wallet,
  Cpu, Memory, HardDisk, TransferData, DashboardOne,
} from '../components/icons';
import {
  avgOf, daysLeft, fmtBytes, fmtRateCompact, fmtTraffic,
  joinCurrencyParts, sumByCurrency, tipList, tipNames, tipTop,
} from '../utils/homeFormat';

export interface OverviewCardItem {
  label: string;
  value: string;
  sub?: string;
  compact?: boolean;
  subBig?: boolean;
  spread?: boolean;
  boldSub?: boolean;
  variant: 'default' | 'success' | 'danger' | 'warning';
  icon?: Component;
  tooltip?: string;
  valueTone?: 'success' | 'warning' | 'danger';
  valueParts?: { text: string; cls?: string }[];
}

export interface OverviewBillingDeps {
  billingMoney: (field: BillingField) => string | null;
  billingTitle: (field: BillingField) => string | undefined;
}

export function useHomeOverview(scopedAgents: ComputedRef<Agent[]>, deps: OverviewBillingDeps) {
  const { state, groupedAgents } = useApp();
  const { t } = useI18n();
  const { billingMoney, billingTitle } = deps;

  // 总览卡片方案（对齐上游首页总览卡片方案）
  const overviewCards = computed<{ items: OverviewCardItem[] }>(() => {
    // 分组后 state.overview（服务端全局汇总）不再适用：online/offline/total/cpu_avg/mem_avg
    // 全部由 scopedAgents 重算，避免「切了分组但数值还是全量」。
    const ags = scopedAgents.value;
    const o = {
      online: ags.filter((a) => a.online).length,
      offline: ags.filter((a) => !a.online).length,
      total: ags.length,
      cpu_avg: avgOf(ags, (a) => a.cpu_percent ?? a.cpu),
      mem_avg: avgOf(ags, (a) => a.mem_pct),
    };
    const sum = (f: (a: Agent) => number) => ags.reduce((s, a) => s + (f(a) || 0), 0);
    const expiring = ags.filter((a) => a.expire_at && new Date(a.expire_at).getTime() - Date.now() < 30 * 864e5).length;
    const highLoad = ags.filter((a) => (a.cpu_percent ?? a.cpu ?? 0) >= 80).length;
    // 「当前在线」数值的三档配色：0 台在线=危险、有离线=警告、全部在线=正常
    const onlineN = ags.filter((a) => a.online).length;
    const onlineTone: 'danger' | 'warning' | 'success' =
      onlineN === 0 ? 'danger' : onlineN < ags.length ? 'warning' : 'success';
    const totalRx = sum((a) => a.net_rx_month || 0);
    const totalTx = sum((a) => a.net_tx_month || 0);
    // 总即时流量：只累计已测速率；某方向完全无数据时保持未知（null）。
    const rates = aggregateNetworkRates(ags);
    const totalRxRate = rates.rx;
    const totalTxRate = rates.tx;
    // 紧凑速率文案（无空格、单位缩写）：如 "1.2M/s"、"340K/s"、"0B/s"
    const rateText = (n: number | null) => n == null ? '-' : `${fmtRateCompact(n)}/s`;
    // 实时速率卡（2026-10-21 用户指定）：上行主行 + 下行副行，与「流量概览」的上下顺序一致。
    // official 方案的「实时速率」与 traffic 方案的「实时速率」共用同一份数据。
    const liveTraffic = {
      value: `↑${rateText(totalTxRate)}`,
      sub: `↓${rateText(totalRxRate)}${rates.incomplete ? ` · ${t('public.netRatePartial')}` : ''}`,
      compact: true,
      spread: true,
      // 数值大的一行加粗：下行速率更大时副行加粗
      boldSub: (totalRxRate ?? 0) > (totalTxRate ?? 0),
      variant: 'default' as const,
      icon: markRaw(TransferData),
      tooltip: tipList(ags.filter((a) => a.net_tx_rate != null || a.net_rx_rate != null)
        .map((a) => `${a.name}  ↑${rateText(a.net_tx_rate ?? null)} ↓${rateText(a.net_rx_rate ?? null)}`)),
    };
    // 流量配额（finance 方案）：各节点月配额汇总 vs 本月已用流量（下行+上行）
    const totalQuotaGb = sum((a) => a.monthly_quota_gb || 0);
    const trafficUsed = totalRx + totalTx;
    const quotaBytes = totalQuotaGb * 1024 ** 3;
    const quotaPct = quotaBytes > 0 ? (trafficUsed / quotaBytes) * 100 : 0;
    const usedText = trafficUsed > 0 ? fmtBytes(trafficUsed) : '0B';
    // 月度费用：优先用服务端按标准货币折算、再按访客「显示币种」换算的总价；
    // 无 billing 数据时回退为分币种并列（避免把 ¥/$/€ 混加成一个数）。
    // 免费口径：价格为 -1 视为免费；全未填写（0）则显示 '—'。
    const priced = ags.filter((a) => typeof a.price === 'number');
    const anyFree = priced.some((a) => a.price! < 0);
    const priceParts = sumByCurrency(priced, (a) => a.price);
    const monthlyCostText = billingMoney('monthly_cost')
      || (priceParts.length ? joinCurrencyParts(priceParts) : (anyFree ? t('public.free') : '—'));
    // 剩余价值 / 总价值：优先用服务端按标准货币折算的结果（billing），
    // 没有折算结果时回退到分币种并列（避免出现「$100 + ¥100」被加成一个数）。
    const remainingParts = sumByCurrency(ags, (a) => a.remaining_value);
    const assetTotalText = billingMoney('total_value') || (priceParts.length ? joinCurrencyParts(priceParts) : '—');
    const remainingText = billingMoney('remaining_value')
      || (remainingParts.length ? joinCurrencyParts(remainingParts) : (anyFree ? t('public.free') : '—'));
    // 平均系统负载（ops 方案）：仅统计有 load1 上报的节点
    const loadValues = ags.map((a) => a.load1).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const avgLoad = loadValues.length ? loadValues.reduce((s, v) => s + v, 0) / loadValues.length : null;
    // 磁盘占用：按容量加权的总占用率（Σ已用 / Σ总量），避免小盘把均值拉偏；
    // 节点未上报磁盘时不计入，全部无数据则显示 '-'。
    const diskUsed = sum((a) => a.disk_used || 0);
    const diskTotal = sum((a) => a.disk_total || 0);
    const diskPct = diskTotal > 0 ? (diskUsed / diskTotal) * 100 : null;
    const map: Record<string, OverviewCardItem> = {
      online: { label: t('public.online'), value: String(o?.online ?? '-'), variant: 'success', valueTone: 'success', icon: markRaw(Wifi), tooltip: tipNames(ags.filter((a) => a.online)) },
      offline: { label: t('public.offline'), value: String(o?.offline ?? '-'), variant: 'danger', valueTone: 'danger', icon: markRaw(Wifi), tooltip: tipNames(ags.filter((a) => !a.online)) },
      warn: { label: t('public.highLoad'), value: String(highLoad), variant: 'warning', valueTone: 'warning', icon: markRaw(SpeedOne), tooltip: tipTop(ags, (a) => { const c = a.cpu_percent ?? a.cpu; return c != null && c >= 80 ? `${c.toFixed(0)}%` : null; }) },
      total: { label: t('public.totalAgents'), value: String(o?.total ?? '-'), variant: 'default', icon: markRaw(Server) },
      cpu: { label: t('public.avgCpu'), value: o?.cpu_avg != null ? `${o.cpu_avg.toFixed(1)}%` : '-', variant: 'warning', icon: markRaw(Cpu), tooltip: tipTop(ags, (a) => { const c = a.cpu_percent ?? a.cpu; return c != null ? `${c.toFixed(1)}%` : null; }) },
      mem: { label: t('public.avgMem'), value: o?.mem_avg != null ? `${o.mem_avg.toFixed(1)}%` : '-', variant: 'default', icon: markRaw(Memory), tooltip: tipTop(ags, (a) => a.mem_pct != null ? `${a.mem_pct.toFixed(1)}%` : null) },
      // 「系统负载」≠「高负载节点数」：原先与 warn 共用 highLoad 计数和同一个
      // i18n 文案，导致 ops 方案里出现两张一模一样的「高负载」卡。
      // 这里改为各节点 load1 的均值。
      load: { label: t('public.avgLoad'), value: avgLoad != null ? avgLoad.toFixed(2) : '-', variant: 'default', icon: markRaw(DashboardOne), tooltip: tipTop(ags, (a) => a.load1 != null ? a.load1.toFixed(2) : null) },
      disk: {
        label: t('public.diskUsage'),
        value: diskPct != null ? `${diskPct.toFixed(1)}%` : '-',
        sub: diskTotal > 0 ? `${fmtBytes(diskUsed)} / ${fmtBytes(diskTotal)}` : undefined,
        variant: 'default',
        icon: markRaw(HardDisk),
        tooltip: tipTop(ags, (a) => {
          const pct = a.disk_pct ?? (a.disk_total && a.disk_total > 0 ? ((a.disk_used || 0) / a.disk_total) * 100 : null);
          return pct != null ? `${pct.toFixed(1)}%` : null;
        }),
      },
      net: { label: t('public.netRate'), ...liveTraffic },
      swap: { label: t('public.swap'), value: '-', variant: 'default', icon: markRaw(Memory) },
      // 总即时流量（2026-10-12 用户指定）：替换原「运行时间(uptime)」占位卡
      // （其 value 一直是 '-' 未实现）。下行主行 + 上行副行；空闲显示 0 B/s 而非 '-'。
      instant_traffic: { label: t('public.instantTraffic'), ...liveTraffic },
      // 当前在线（2026-10-21 用户指定）：合并原「在线」+「受控端总数」两张卡，值为 在线 / 总数
      online_total: {
        label: t('public.currentOnline'),
        value: `${o?.online ?? '-'} / ${o?.total ?? '-'}`,
        // 复合值只给「在线数」上色：整段单色会让「全部在线」与「部分在线」看起来一样。
        // 三档：0 台在线=红、有离线=黄、全部在线=绿；总数恒为默认色。
        valueParts: [
          { text: String(o?.online ?? '-'), cls: onlineTone === 'danger' ? 'num-danger' : onlineTone === 'warning' ? 'num-warning' : 'num-success' },
          { text: ' / ' },
          { text: String(o?.total ?? '-') },
        ],
        variant: 'success',
        icon: markRaw(Server),
        tooltip: tipNames(ags.filter((a) => !a.online)) || tipNames(ags.filter((a) => a.online)),
      },
      // 流量概览（2026-10-21 用户指定）：原「TFC」卡改为双排显示本月上行/下行
      // spread：上行贴标题、下行贴卡底，两行在卡内上下分布
      traffic: {
        label: t('public.trafficOverview'),
        value: `↑ ${fmtTraffic(totalTx)}`,
        sub: `↓ ${fmtTraffic(totalRx)}`,
        compact: true,
        spread: true,
        // 数值大的一行加粗：下行累计更大时副行加粗
        boldSub: totalRx > totalTx,
        variant: 'default',
        icon: markRaw(TransferData),
        tooltip: tipTop(ags, (a) => {
          const up = a.net_tx_month || 0, down = a.net_rx_month || 0;
          return up + down > 0 ? `↑${fmtBytes(up)} ↓${fmtBytes(down)}` : null;
        }),
      },
      traffic_total: { label: t('public.trafficTotal'), value: fmtBytes(totalRx + totalTx), variant: 'default', icon: markRaw(TransferData), tooltip: tipTop(ags, (a) => { const v = (a.net_rx_month || 0) + (a.net_tx_month || 0); return v > 0 ? fmtBytes(v) : null; }) },
      rx_month: { label: t('public.rxMonth'), value: fmtBytes(totalRx), variant: 'default', icon: markRaw(TransferData), tooltip: tipTop(ags, (a) => (a.net_rx_month || 0) > 0 ? fmtBytes(a.net_rx_month!) : null) },
      tx_month: { label: t('public.txMonth'), value: fmtBytes(totalTx), variant: 'default', icon: markRaw(TransferData), tooltip: tipTop(ags, (a) => (a.net_tx_month || 0) > 0 ? fmtBytes(a.net_tx_month!) : null) },
      price: { label: t('public.monthlyCost'), value: monthlyCostText, variant: 'default', icon: markRaw(Wallet), tooltip: billingTitle('monthly_cost') || tipTop(priced, (a) => typeof a.price === 'number' && a.price > 0 ? `${a.currency || '¥'}${a.price.toFixed(2)}` : null) },
      remaining: {
        label: t('public.remainingValue'),
        value: remainingText,
        sub: `${t('public.totalValue')} ${assetTotalText}`,
        variant: 'success',
        icon: markRaw(Wallet),
        tooltip: billingTitle('remaining_value'),
      },
      expire: { label: t('public.expiring'), value: String(expiring), variant: 'warning', valueTone: 'warning', icon: markRaw(Time), tooltip: tipTop(ags, (a) => { const d = daysLeft(a.expire_at); return d != null && d <= 30 ? t('public.tipDays', { n: d }) : null; }) },
      // 流量配额（2026-10-21）：原为写死 '-'。有配额时主值显示使用率、
      // 副行显示「已用 / 配额」；未配置配额（全为 0）时显示已用量 + ∞。
      quota: totalQuotaGb > 0
        ? {
            label: t('public.quota'),
            value: `${quotaPct.toFixed(1)}%`,
            sub: `${usedText} / ${fmtBytes(quotaBytes)}`,
            variant: quotaPct >= 90 ? 'danger' : quotaPct >= 75 ? 'warning' : 'default',
            valueTone: quotaPct >= 90 ? 'danger' : quotaPct >= 75 ? 'warning' : undefined,
            icon: markRaw(TransferData),
            tooltip: tipTop(ags, (a) => { const q = (a.monthly_quota_gb || 0) * 1024 ** 3; if (!(q > 0)) return null; const u = (a.net_rx_month || 0) + (a.net_tx_month || 0); return `${fmtBytes(u)} / ${fmtBytes(q)}`; }),
          }
        : { label: t('public.quota'), value: usedText, sub: `/ ∞`, variant: 'default', icon: markRaw(TransferData), tooltip: tipTop(ags, (a) => { const u = (a.net_rx_month || 0) + (a.net_tx_month || 0); return u > 0 ? fmtBytes(u) : null; }) },
      // 以下三张是**系统全局维度**统计（有几个分组 / 国家 / 厂商），刻意不跟随分组：
      // 跟随的话切到任一分组都会恒显示 1，语义从「系统有几个分组」变成「当前分组有几个子组」，
      // 而系统没有子组概念。故继续读 state.agents / groupedAgents。
      groups: { label: t('public.groups'), value: String(Object.keys(groupedAgents.value).length), variant: 'default', icon: markRaw(Server), tooltip: tipList(Object.entries(groupedAgents.value).map(([k, v]) => `${k}  ${v.length}`)) },
      country: { label: t('public.countries'), value: String(new Set(state.agents.map((a) => a.country_code).filter(Boolean)).size), variant: 'default', icon: markRaw(Server), tooltip: tipList([...new Set(state.agents.map((a) => a.country_code).filter(Boolean))] as string[]) },
      merchant: { label: t('public.merchants'), value: String(new Set(state.agents.map((a) => a.merchant).filter(Boolean)).size), variant: 'default', icon: markRaw(Server), tooltip: tipList([...new Set(state.agents.map((a) => a.merchant).filter(Boolean))] as string[]) },
      gpu: { label: t('public.gpu'), value: '-', variant: 'default', icon: markRaw(Cpu) },
    };
    const keys = [...cardSchemeKeys()];
    // 剩余价值卡固定在顶部总览的第一张：原先放在快捷统计行，用户要求移到顶部。
    if (!keys.includes('remaining')) keys.unshift('remaining');
    return { items: keys.map((k) => map[k]).filter(Boolean) as OverviewCardItem[] };
  });

  return { overviewCards };
}
