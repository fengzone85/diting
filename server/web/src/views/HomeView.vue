<script setup lang="ts">
import { ref, watch, computed, nextTick, markRaw } from 'vue';
import type { Component } from 'vue';
import AppHeader from '../components/AppHeader.vue';
import NodeCard from '../components/NodeCard.vue';
import NodeCardSimple from '../components/NodeCardSimple.vue';
import NodeRow from '../components/NodeRow.vue';
import StatCard from '../components/ui/StatCard.vue';
import Loading from '../components/ui/Loading.vue';
import EmptyState from '../components/ui/EmptyState.vue';
import ErrorMessage from '../components/ui/ErrorMessage.vue';
import { useApp, cardSchemeKeys, customTag } from '../composables/useApp';
import { useDisplayCurrency } from '../composables/useDisplayCurrency';
import { CURRENCY_OPTIONS } from '../utils/billing';
import { useI18n } from '../composables/useI18n';
import type { Agent } from '../services/types';
import { aggregateNetworkRates } from '../utils/trafficRates';
import {
  GridFour, ListTwo, LayoutOne, LayoutFour, ApplicationMenu, GridTwo, Search,
  Star, Server, Wifi, SpeedOne, Time, Wallet,
  Cpu, Memory, HardDisk, TransferData, DashboardOne,
} from '../components/icons';

const { state, visibleAgents, groupedAgents, setLayout, setTemplate, setSearch, reorderAgents, isFavoriteNode } = useApp();
const { t } = useI18n();

const searchInput = ref(state.search);
watch(searchInput, (v) => setSearch(v));

// 可展开搜索框（2026-10-12）：图标按钮 toggle；展开自动聚焦，收起清空
// （避免列表仍被过滤而看不出原因；有搜索词时图标保持高亮提示）。
const searchOpen = ref(!!state.search);
const searchEl = ref<HTMLInputElement | null>(null);
function toggleSearch() {
  searchOpen.value = !searchOpen.value;
  if (searchOpen.value) {
    nextTick(() => searchEl.value?.focus());
  } else {
    searchInput.value = '';
  }
}

const dragId = ref<string | null>(null);
const dragOverId = ref<string | null>(null);

function onDragStart(agent: Agent, e: DragEvent) {
  dragId.value = agent.id;
  (e.dataTransfer as DataTransfer).effectAllowed = 'move';
  try {
    (e.dataTransfer as DataTransfer).setData('text/plain', agent.id);
  } catch {}
}
function onDragEnd() {
  dragId.value = null;
  dragOverId.value = null;
}
function onDragOver(agent: Agent, e: DragEvent) {
  e.preventDefault();
  if (!dragId.value || dragId.value === agent.id) return;
  dragOverId.value = agent.id;
}
function onDrop(target: Agent, e: DragEvent) {
  e.preventDefault();
  if (!dragId.value || dragId.value === target.id) return;
  const ids = visibleAgents.value.map((a) => a.id);
  const from = ids.indexOf(dragId.value);
  const to = ids.indexOf(target.id);
  if (from < 0 || to < 0) return;
  ids.splice(from, 1);
  ids.splice(to, 0, dragId.value);
  reorderAgents(ids);
  dragId.value = null;
  dragOverId.value = null;
}

function groupOrder(groups: Record<string, Agent[]>) {
  return Object.keys(groups).sort((a, b) => a.localeCompare(b));
}

// 卡片尺寸 → 网格列数（2026-10-21：档位此前在 ≥1280px 下 3/4 名同列数，现改为 3/4/5/6 递进）
const cardSizeClass = computed(() => {
  const size = (state.meta?.card_size as string) || 'comfortable';
  return {
    'grid-cols-1 md:grid-cols-2 lg:grid-cols-3': size === 'large',
    'grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4': size === 'comfortable',
    'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5': size === 'compact',
    'grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6': size === 'mini',
  };
});

// 卡片单卡最大宽度也随档位变化：卡片组件里写死的 max-width:330/360px 会让
// large 档在 ≥1280px 下只比 comfortable 宽一点点，并在单元格右侧留白。
const cardMaxWidth = computed(() => {
  const size = (state.meta?.card_size as string) || 'comfortable';
  const map: Record<string, string> = { mini: '340px', compact: '380px', comfortable: '420px', large: '520px' };
  return map[size] || map.comfortable;
});

// 分组 Tabs（2026-11-11）：原先按组分段铺开，组内数量差异大（1 台 / 十几台）会在每组
// 末尾留下「小尾巴」，首页整体错落。改为单一网格 + Tabs 过滤：任意时刻只有一张网格，
// 列数仍由 cardSizeClass 决定（comfortable 档 ≥1280px 即一行四个）。
// 2026-12-05：定义上移到 overviewCards 之前 —— 顶部卡要跟随分组（scopedAgents）。
const GROUP_STORAGE_KEY = 'diting-group';
const selectedGroup = ref<string>(localStorage.getItem(GROUP_STORAGE_KEY) || 'all');
function setGroup(key: string) {
  selectedGroup.value = key;
  localStorage.setItem(GROUP_STORAGE_KEY, key);
}

// 顶部卡与快捷统计卡的数据域（2026-12-05，对齐上游 HomeView 的 :nodes="groupNodeList"）。
// 上游小卡片跟随分组切换；diting 此前固定用 state.agents（全部节点），
// 切到某分组后顶部卡仍显示全量，用户会以为没更新。
// 口径：只跟随「分组」这一导航维度，**不跟随**搜索词与快捷筛选（否则每敲一个字符卡片就跳）。
const scopedAgents = computed(() => {
  const ags = state.agents;
  if (selectedGroup.value === 'all') return ags;
  return ags.filter((a) => (a.group || a.grp || '默认分组') === selectedGroup.value);
});

// 总览卡片方案（对齐上游首页总览卡片方案）
const overviewCards = computed(() => {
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
    tooltip: tipList(ags.filter((a) => a.net_tx_rate != null || a.net_rx_rate != null)
      .map((a) => `${a.name}  ↑${rateText(a.net_tx_rate ?? null)} ↓${rateText(a.net_rx_rate ?? null)}`)),
  };
  // 流量配额（finance 方案）：各节点月配额汇总 vs 本月已用流量（下行+上行）
  const totalQuotaGb = sum((a) => a.monthly_quota_gb || 0);
  const trafficUsed = totalRx + totalTx;
  const quotaBytes = totalQuotaGb * 1024 ** 3;
  const quotaPct = quotaBytes > 0 ? (trafficUsed / quotaBytes) * 100 : 0;
  const usedText = trafficUsed > 0 ? fmtBytes(trafficUsed) : '0B';
  // 月度费用（价格口径对齐参考面板）：>0 求和显示；全为 -1（免费）显示「免费」；
  // 全为 0（未填写，不显示）则显示 '—'。
  const priced = ags.filter((a) => typeof a.price === 'number');
  const anyFree = priced.some((a) => a.price! < 0);
  // 价格类汇总按币种分桶（见 sumByCurrency），不再把 ¥/$/€ 混加成一个数
  const priceParts = sumByCurrency(priced, (a) => a.price);
  const monthlyCostText = priceParts.length ? joinCurrencyParts(priceParts) : (anyFree ? t('public.free') : '—');
  // 剩余价值 / 总价值：优先用服务端按标准货币折算的结果（billing），
  // 没有折算结果时回退到分币种并列（避免出现「$100 + ¥100」被加成一个数）。
  const remainingParts = sumByCurrency(ags, (a) => a.remaining_value);
  const assetTotalText = billingMoney('total_value') || (priceParts.length ? joinCurrencyParts(priceParts) : '—');
  const remainingText = billingMoney('remaining_value')
    || (remainingParts.length ? joinCurrencyParts(remainingParts) : (anyFree ? t('public.free') : '—'));
  // 平均系统负载（ops 方案）：仅统计有 load1 上报的节点
  const loadValues = ags.map((a) => a.load1).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const avgLoad = loadValues.length ? loadValues.reduce((s, v) => s + v, 0) / loadValues.length : null;
  const map: Record<string, { label: string; value: string; sub?: string; compact?: boolean; subBig?: boolean; spread?: boolean; boldSub?: boolean; variant: 'default' | 'success' | 'danger' | 'warning'; icon?: Component; tooltip?: string; valueTone?: 'success' | 'warning' | 'danger'; valueParts?: { text: string; cls?: string }[] }> = {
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
    disk: { label: t('public.diskUsage'), value: '-', variant: 'default', icon: markRaw(HardDisk) },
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
  const keys = cardSchemeKeys();
  const cols = Math.min(keys.length, 4);
  return { items: keys.map((k) => map[k]).filter(Boolean), cols };
});

// 有值节点的算术平均（无有效值返回 null，前端显示 '-'）。
// 分组联动后 cpu_avg / mem_avg 不能读 state.overview（服务端全局汇总），改由此重算。
function avgOf(list: Agent[], pick: (a: Agent) => number | null | undefined): number | null {
  const vals = list.map(pick).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
}

// 顶部卡数值区悬浮明细（2026-12-06，对齐上游 GeneralMetricCard.tooltip）。
// 数据源统一为 scopedAgents（当前分组内节点），与卡片数值同源 —— 否则切了分组
// 数值变了而明细还是全量，用户会看到自相矛盾的两份数据。
// 最多列 8 条，超出用「等 N 台」收尾（上游 tooltip 是多行明细，不是全量列表）。
const TIP_MAX = 8;
function tipList(rows: string[]): string | undefined {
  if (!rows.length) return undefined;
  if (rows.length <= TIP_MAX) return rows.join('\n');
  return [...rows.slice(0, TIP_MAX), t('public.tipMore', { n: rows.length - TIP_MAX })].join('\n');
}
/** 按数值降序取前 N 条「名称 值」明细；pick 返回 null 的节点跳过。 */
function tipTop(list: Agent[], pick: (a: Agent) => string | null): string | undefined {
  const rows = list
    .map((a) => { const v = pick(a); return v == null ? null : { name: a.name, v }; })
    .filter((x): x is { name: string; v: string } => x != null)
    .sort((x, y) => (parseFloat(y.v) || 0) - (parseFloat(x.v) || 0))
    .map((x) => `${x.name}  ${x.v}`);
  return tipList(rows);
}
function tipNames(list: Agent[]): string | undefined {
  return tipList(list.map((a) => a.name));
}
/** 距到期天数（向上取整，负数表示已过期）；无 expire_at 返回 null。 */
function daysLeft(ts?: string | number | null): number | null {
  if (!ts) return null;
  const ms = new Date(ts).getTime();
  return Number.isFinite(ms) ? Math.ceil((ms - Date.now()) / 864e5) : null;
}

function fmtBytes(n: number): string {
  if (!n) return '-';
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(1)} ${u[i]}`;
}
// 流量概览卡专用：保留两位小数（如 "4.12 GB"），与总览其余卡片的整数位口径区分
function fmtTraffic(n: number): string {
  if (!n || n <= 0) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(2)} ${u[i]}`;
}
// 紧凑速率格式（总即时流量卡专用）：无空格、单位缩写——如 "1.2M"、"340K"、"0B"
function fmtRateCompact(n: number): string {
  if (!n || n <= 0) return '0B';
  const u = ['B', 'K', 'M', 'G', 'T', 'P'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(1)}${u[i]}`;
}


// 多币种金额汇总：¥ / $ / € 之间没有固定汇率，直接相加是错的（100 USD + 100 CNY ≠ 200），
// 因此按节点自带 currency 分桶后各自求和，不做任何汇率换算（不联网、不引外部汇率源）。
function sumByCurrency(list: Agent[], pick: (a: Agent) => number | null | undefined) {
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
function joinCurrencyParts(parts: string[]) {
  return parts.length > 2 ? `${parts.slice(0, 2).join(' + ')} …` : parts.join(' + ');
}

// 服务端已按标准货币折算好的金额（/api/overview 与 /api/public/overview 的 billing）。
// 返回 null 表示该口径没有数据，调用方回退到前端分币种展示（旧响应 / 公开业务字段关闭）。
// 访客侧显示币种（纯展示偏好，localStorage 记住；计算仍以标准货币为准）
const {
  options: displayOptions,
  activeCode: displayActiveCode,
  symbol: displaySymbol,
  amount: toDisplayAmount,
  setCode: setDisplayCode,
} = useDisplayCurrency();

// 按当前分组重算的计费汇总（2026-12-05 分组联动）。
// state.overview.billing 是服务端对**全部节点**按汇率折算的结果；分组后金额口径变了，
// 但**汇率本身与节点无关**，故复用服务端的 by_currency[code].rate，只重算分组内的原币聚合。
// 缺 rate 的币种不并入总额（沿用服务端口径），只出现在 missing 里。
type BillingField = 'total_value' | 'remaining_value' | 'monthly_cost';
// 存量数据的 currency 存的是**符号**（'$' / '¥'），而服务端 by_currency 的键是 **ISO 码**
// （'USD' / 'CNY'）。直接拿符号去查 by_currency 会查不到 → rate 为 null → 误判「未折算」。
// 这里按 CURRENCY_OPTIONS 反查；符号本身已是 ISO 码时原样返回。
// 与 server/src/billing.js 的 LEGACY_SYMBOLS 同口径：只收无歧义符号（'$'→USD、'¥'→CNY），
// 歧义符号（如只写 '¥' 想表示 JPY）请显式写 ISO。
const SYMBOL_TO_ISO = new Map<string, string>(CURRENCY_OPTIONS.map((c) => [c.symbol, c.code]));
function toIsoCode(currency: string): string {
  return SYMBOL_TO_ISO.get(currency) || currency;
}
function agentAmount(a: Agent, field: BillingField): number {
  if (field === 'total_value') return typeof a.price === 'number' && a.price > 0 ? a.price : 0;
  if (field === 'remaining_value') return a.remaining_value && a.remaining_value > 0 ? a.remaining_value : 0;
  return a.monthly_cost && a.monthly_cost > 0 ? a.monthly_cost : 0;
}
const scopedBilling = computed(() => {
  const b = state.overview?.billing;
  if (!b) return null;
  // 分组内按币种聚合原币金额
  const originals = new Map<string, number>();
  for (const a of scopedAgents.value) {
    const code = toIsoCode(a.currency || '¥');
    for (const field of ['total_value', 'remaining_value', 'monthly_cost'] as BillingField[]) {
      const v = agentAmount(a, field);
      if (!(v > 0)) continue;
      const key = `${field}|${code}`;
      originals.set(key, (originals.get(key) || 0) + v);
    }
  }
  const sumOf = (field: BillingField): number => {
    let total = 0;
    for (const [key, amount] of originals) {
      const [f, code] = key.split('|');
      if (f !== field) continue;
      const rate = b.by_currency[code]?.rate;
      // 缺汇率的币种不计入总额（与服务端一致）
      if (rate == null) continue;
      total += amount * rate;
    }
    return total;
  };
  const byCurrency = new Map<string, { symbol: string; rate: number | null; original: Record<BillingField, number> }>();
  for (const [key, amount] of originals) {
    const [f, code] = key.split('|') as [BillingField, string];
    const srv = b.by_currency[code];
    const entry = byCurrency.get(code) || {
      symbol: srv?.symbol || code,
      rate: srv?.rate ?? null,
      original: { total_value: 0, remaining_value: 0, monthly_cost: 0 },
    };
    entry.original[f] = amount;
    byCurrency.set(code, entry);
  }
  const missing = [...byCurrency.entries()].filter(([, x]) => x.rate == null).map(([code]) => code);
  return {
    base_symbol: b.base_symbol,
    base_currency: b.base_currency,
    base_currency_code: b.base_currency_code,
    fx_updated_at: b.fx_updated_at,
    // 访客「显示币种」换算率与节点无关，直接沿用服务端
    display_rates: b.display_rates,
    total_value: sumOf('total_value'),
    remaining_value: sumOf('remaining_value'),
    monthly_cost: sumOf('monthly_cost'),
    by_currency: Object.fromEntries(byCurrency),
    missing,
  };
});

function billingMoney(field: BillingField): string | null {
  const b = scopedBilling.value;
  if (!b || !(b[field] > 0)) return null;
  return `${displaySymbol.value || b.base_symbol || b.base_currency}${toDisplayAmount(b[field]).toFixed(2)}`;
}
// 悬浮明细：原币金额 [×汇率 → 标准货币]，附未折算币种与汇率时间
function billingTitle(field: BillingField): string | undefined {
  const b = scopedBilling.value;
  if (!b) return undefined;
  const baseSym = b.base_symbol || b.base_currency;
  const rows = Object.entries(b.by_currency)
    .filter(([, x]) => (x.original[field] || 0) > 0)
    .map(([code, x]) => {
      const sym = x.symbol || code;
      const orig = `${sym}${x.original[field].toFixed(2)}`;
      if (x.rate == null) return `${orig}（未折算）`;
      const converted = x.original[field] * x.rate;
      return x.rate === 1 ? orig : `${orig} ×${x.rate} → ${baseSym}${converted.toFixed(2)}`;
    });
  if (b.missing.length) rows.push(t('public.fxMissing', { n: b.missing.length }));
  if (b.fx_updated_at) rows.push(t('public.fxBasis', { time: new Date(b.fx_updated_at).toLocaleString() }));
  // 访客切换了显示币种时，说明换算依据（避免误以为是后台改了标准货币）
  const disp = displayActiveCode.value;
  if (disp && disp !== b.base_currency_code) {
    rows.push(t('public.fxDisplay', {
      sym: displaySymbol.value,
      base: b.base_symbol || b.base_currency,
      rate: b.display_rates?.[disp] ?? '?',
    }));
  }
  return rows.length ? rows.join('\n') : undefined;
}

// 快捷统计卡片（对齐玻璃拟态设计首页统计卡）：图标 + 数值 + 标签，玻璃卡样式。
const QUICK_ICONS = {
  fav: markRaw(Star),
  total: markRaw(Server),
  offline: markRaw(Wifi),
  highload: markRaw(SpeedOne),
  expiring: markRaw(Time),
  remaining: markRaw(Wallet),
};
function quickIcon(key: string) {
  return (QUICK_ICONS as Record<string, unknown>)[key];
}
type QuickStat = {
  key: string;
  label: string;
  count: number;
  value?: string;        // 有值则显示它（金额类），否则显示 count
  title?: string;        // 悬浮提示，多币种明细
  filterable?: boolean;  // false = 纯展示，不参与节点筛选
};
const quickFilters = computed<QuickStat[]>(() => {
  // 语义（2026-12-05）：「**当前分组内**的节点数」，不随自身点击（activeQuick）变化 ——
  // 点击它只筛选下方列表，卡片数字不动。与顶部卡「只跟随分组」口径一致。
  const ags = scopedAgents.value;
  const remainingParts = sumByCurrency(ags, (a) => a.remaining_value);
  return [
    { key: 'fav', label: t('public.favorites'), count: ags.filter((a) => isFavoriteNode(a.id)).length },
    { key: 'total', label: t('public.totalAgents'), count: ags.length },
    { key: 'offline', label: t('public.offline'), count: ags.filter((a) => !a.online).length },
    { key: 'highload', label: t('public.highLoad'), count: ags.filter((a) => (a.cpu_percent ?? a.cpu ?? 0) >= 80).length },
    { key: 'expiring', label: t('public.expiring'), count: ags.filter((a) => a.expire_at && new Date(a.expire_at).getTime() - Date.now() < 30 * 864e5).length },
    {
      key: 'remaining',
      label: t('public.remainingValue'),
      count: 0,
      value: billingMoney('remaining_value') || (remainingParts.length ? joinCurrencyParts(remainingParts) : '—'),
      title: billingTitle('remaining_value') || (remainingParts.length ? remainingParts.join(' / ') : undefined),
      filterable: false,
    },
  ];
});
const activeQuick = ref<string | null>(null);
function onQuickClick(q: QuickStat) {
  if (q.filterable === false) return;
  activeQuick.value = activeQuick.value === q.key ? null : q.key;
}

// 列表模式形态：横排 1 列（全列宽行）/ 横排 2 列（精简行，2xl 屏并排两列）
// 离线节点后置（访客偏好，默认关；开启后在线整体在前，组内仍保持拖拽顺序）
const offlineLast = ref(localStorage.getItem('diting-offline-last') === '1');
function toggleOfflineLast() {
  offlineLast.value = !offlineLast.value;
  localStorage.setItem('diting-offline-last', offlineLast.value ? '1' : '0');
}
const listCols = ref<1 | 2>(localStorage.getItem('diting-list-cols') === '2' ? 2 : 1);
function setListCols(n: 1 | 2) {
  listCols.value = n;
  localStorage.setItem('diting-list-cols', String(n));
}

// 布局控制栏（2026-10-12 图标化 + 对齐参考面板精简）：去掉文字标签，按钮仅图标；
// compact 布局按钮已移除——其渲染与 grid 完全相同（cardSizeClass 只读 meta.card_size，
// 与 layout 无关），属与实现脱钩的死按钮。state.layout 类型保留 'compact' 兼容存量配置。
const LAYOUT_OPTS = [
  { key: 'grid' as const, icon: GridFour, label: 'public.grid' },
  { key: 'list' as const, icon: ListTwo, label: 'public.list' },
];
const TEMPLATE_OPTS = [
  { key: 'simple' as const, icon: LayoutOne, label: 'public.card_simple' },
  { key: 'full' as const, icon: LayoutFour, label: 'public.card_full' },
];
const COLS_OPTS = [
  { key: 1 as const, icon: ApplicationMenu, label: 'public.cols1' },
  { key: 2 as const, icon: GridTwo, label: 'public.cols2' },
];
const filteredAgents = computed(() => {
  if (activeQuick.value === 'fav') return visibleAgents.value.filter((a) => isFavoriteNode(a.id));
  if (!activeQuick.value || activeQuick.value === 'total') return visibleAgents.value;
  const ags = visibleAgents.value;
  if (activeQuick.value === 'offline') return ags.filter((a) => !a.online);
  if (activeQuick.value === 'highload') return ags.filter((a) => (a.cpu_percent ?? a.cpu ?? 0) >= 80);
  if (activeQuick.value === 'expiring') return ags.filter((a) => a.expire_at && new Date(a.expire_at).getTime() - Date.now() < 30 * 864e5);
  return ags;
});

// 计数按「当前搜索 / 快捷筛选后可见数」统计：点进去能看到多少台就显示多少台。
const groupTabs = computed(() => {
  const counts = new Map<string, number>();
  for (const a of filteredAgents.value) {
    const g = a.group || a.grp || '默认分组';
    counts.set(g, (counts.get(g) || 0) + 1);
  }
  return [
    { key: 'all', label: t('public.allGroups'), count: filteredAgents.value.length },
    ...groupOrder(groupedAgents.value).map((g) => ({ key: g, label: g, count: counts.get(g) || 0 })),
  ];
});
// 组被删除 / 改名，或当前筛选下该组不再有节点时回到「全部」，避免停在空标签上。
watch(groupTabs, (tabs) => {
  if (selectedGroup.value !== 'all' && !tabs.some((x) => x.key === selectedGroup.value)) {
    selectedGroup.value = 'all';
  }
});
const groupFilteredAgents = computed(() => {
  const base = selectedGroup.value === 'all'
    ? filteredAgents.value
    : filteredAgents.value.filter((a) => (a.group || a.grp || '默认分组') === selectedGroup.value);
  if (!offlineLast.value) return base;
  // 稳定分区：在线在前、离线整体后移（组内仍保持用户拖拽的顺序）
  return [...base.filter((a) => a.online), ...base.filter((a) => !a.online)];
});

// 公告：/api/public/meta 已下发；原生首页按纯文本渲染（CSP 禁 v-html，不解析 HTML/Markdown）
const announcement = computed(() => {
  const a = state.meta?.announcement;
  if (!a || !a.enabled) return null;
  const content = String(a.content || '').trim();
  if (!content) return null;
  return { title: String(a.title || '').trim(), content };
});
</script>

<template>
  <div class="min-h-screen">
    <AppHeader :title="state.meta?.site_title" :meta="state.meta" />
    <!-- 列表·横排 2 列在统一 max-w-7xl 容器内适配（用户要求：不改网页宽度）：
         2xl 视口下内容区 1232px，双列每列 612px、扣行内边距后可用 ~592px；
         dense 列集已压至 ~562px（固定/弹性最小 514 + gaps 48），由列集压缩
         而非放宽容器保证不溢出（余量 ~30px） -->
    <main class="mx-auto max-w-7xl px-4 pt-4 sm:px-6">
      <ErrorMessage v-if="state.error" class="mb-6" :message="state.error" />

      <!-- 公告：admin 在设置里开启后由 /api/public/meta 下发（纯文本，不渲染 HTML） -->
      <div v-if="announcement" class="glass mb-4 px-4 py-3">
        <h2 v-if="announcement.title" class="mb-1 text-sm font-semibold text-content">{{ announcement.title }}</h2>
        <p class="whitespace-pre-line text-xs leading-relaxed text-secondary">{{ announcement.content }}</p>
      </div>

      <!-- 总览卡片：列数随卡片数量自适应（合并卡片后不再固定 6 列留空格）。
           2026-12-06 固定行高 6.125rem（98px）：grid 默认 align-items: stretch 只让
           **同一行**等高，跨行仍会错位（实测 7 张 92px、3 张 98px —— 后者含「月度费用」
           这类数值换行成 48px 的卡）。取 98px 而非方案初稿的 92px：必须容纳最高的那张，
           否则「月度费用」的换行数值会被裁。 -->
      <div class="mb-4 grid auto-rows-[6.125rem] grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3 sm:gap-4">
        <StatCard
          v-for="(c, i) in overviewCards.items"
          :key="i"
          size="sm"
          :label="c.label"
          :value="c.value"
          :sub="c.sub"
          :compact="c.compact"
          :sub-big="c.subBig"
          :spread="c.spread"
          :bold-sub="c.boldSub"
          :variant="c.variant"
          :icon="c.icon"
          :tooltip="c.tooltip"
          :value-tone="c.valueTone"
          :value-parts="c.valueParts"
          :transition-key="selectedGroup"
        />
      </div>

      <!-- 快捷统计卡：与下方「分组 Tabs」同高——tabs 容器 = p-[3px]×2 + 按钮 h-8 = 38px，
           故卡片固定 h-[38px]，字号也对齐 tabs 的 text-sm -->
      <div class="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <button
          v-for="q in quickFilters"
          :key="q.key"
          class="glass group flex h-[38px] min-w-0 items-center gap-2 px-2.5 text-left transition-all"
          :class="[
            activeQuick === q.key ? 'ring-1 ring-sky-400/70' : '',
            q.filterable === false ? 'cursor-default' : 'hover:ring-1 hover:ring-slate-500/40',
          ]"
          :title="q.title"
          @click="onQuickClick(q)"
        >
          <component :is="quickIcon(q.key)" :size="15" class="shrink-0 text-secondary" />
          <span class="min-w-0 flex-1 truncate text-sm text-secondary">{{ q.label }}</span>
          <span class="shrink-0 max-w-[65%] truncate text-sm font-semibold leading-none tabular-nums text-content">{{ q.value ?? q.count }}</span>
        </button>
      </div>

      <div class="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div class="flex items-center gap-2">
          <!-- 搜索：图标按钮（点击展开/收起输入框，Esc 收起） -->
          <button
            class="flex h-7 w-7 items-center justify-center rounded-lg border"
            :class="searchOpen || searchInput ? 'border-sky-500 bg-sky-500/20 text-content' : 'border-slate-700 text-slate-400 hover:border-slate-500'"
            :title="t('public.search')"
            @click="toggleSearch"
          >
            <Search :size="16" />
          </button>
          <input
            v-if="searchOpen"
            ref="searchEl"
            v-model="searchInput"
            :placeholder="t('public.searchPlaceholder')"
            class="field-control field-sm h-7 sm:w-52"
            @keydown.esc="toggleSearch"
          />
          <span class="whitespace-nowrap text-xs text-slate-500">{{ t('public.nodeCount', { n: groupFilteredAgents.length }) }}</span>
        </div>
        <div class="flex flex-wrap items-center gap-1">
          <!-- 布局：网格 / 列表 / 紧凑（图标控制，hover 显示名称） -->
          <button
            v-for="o in LAYOUT_OPTS"
            :key="o.key"
            class="flex h-7 w-7 items-center justify-center rounded-lg border"
            :class="state.layout === o.key ? 'border-sky-500 bg-sky-500/20 text-content' : 'border-slate-700 text-slate-400 hover:border-slate-500'"
            :title="t(o.label)"
            @click="setLayout(o.key)"
          >
            <component :is="o.icon" :size="16" />
          </button>
          <span class="mx-1 h-4 w-px bg-slate-700"></span>
          <!-- 卡片模板：简约 / 完整 -->
          <button
            v-for="o in TEMPLATE_OPTS"
            :key="o.key"
            class="flex h-7 w-7 items-center justify-center rounded-lg border"
            :class="state.template === o.key ? 'border-sky-500 bg-sky-500/20 text-content' : 'border-slate-700 text-slate-400 hover:border-slate-500'"
            :title="t(o.label)"
            @click="setTemplate(o.key)"
          >
            <component :is="o.icon" :size="16" />
          </button>
          <!-- 列表模式专属：横排 1 列 / 2 列 形态切换 -->
          <template v-if="state.layout === 'list'">
            <span class="mx-1 h-4 w-px bg-slate-700"></span>
            <button
              v-for="o in COLS_OPTS"
              :key="o.key"
              class="flex h-7 w-7 items-center justify-center rounded-lg border"
              :class="listCols === o.key ? 'border-sky-500 bg-sky-500/20 text-content' : 'border-slate-700 text-slate-400 hover:border-slate-500'"
              :title="t(o.label)"
              @click="setListCols(o.key)"
            >
              <component :is="o.icon" :size="16" />
            </button>
          </template>
          <!-- 显示币种：纯访客偏好，只列服务端给出了换算率的币种 -->
          <template v-if="displayOptions.length > 1">
            <span class="mx-1 h-4 w-px bg-slate-700"></span>
            <select
              :value="displayActiveCode"
              class="field-control field-sm h-7"
              :title="t('public.displayCurrency')"
              @change="setDisplayCode(($event.target as HTMLSelectElement).value)"
            >
              <option v-for="c in displayOptions" :key="c.code" :value="c.code">{{ c.symbol }} {{ c.code }}</option>
            </select>
          </template>
          <!-- 离线节点后置（纯排序偏好，不改数据） -->
          <button
            class="flex h-7 items-center rounded-lg border px-2 text-xs"
            :class="offlineLast ? 'border-sky-500 bg-sky-500/20 text-content' : 'border-slate-700 text-slate-400 hover:border-slate-500'"
            :title="t('public.offlineLast')"
            @click="toggleOfflineLast"
          >↓</button>
        </div>
      </div>

      <!-- 分组 Tabs：对齐玻璃拟态设计的 segmented tabs——浅槽（bg-muted + p-[3px] +
           rounded-lg）内嵌分段按钮，选中项是「浅/深色块 + 细边框 + 主文字色」，
           而不是每个标签独立的毛玻璃卡片。 -->
      <div
        v-if="groupTabs.length > 1"
        class="mb-3 inline-flex w-fit flex-wrap items-center justify-center gap-0 rounded-lg p-[3px]"
        :style="{ backgroundColor: 'var(--bg-surface)', color: 'var(--text-secondary)' }"
      >
        <button
          v-for="g in groupTabs"
          :key="g.key"
          type="button"
          class="relative inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-transparent px-2.5 text-sm font-medium transition-colors hover-inner"
          :style="selectedGroup === g.key
            ? { backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-divider)', color: 'var(--text-primary)' }
            : undefined"
          @click="setGroup(g.key)"
        >
          <span class="truncate">{{ g.label }}</span>
          <span class="tabular-nums opacity-70">{{ g.count }}</span>
        </button>
      </div>

      <Loading v-if="!state.initialized && state.loading" />
      <EmptyState v-else-if="groupFilteredAgents.length === 0" />

      <template v-else>
        <div
          v-if="state.layout === 'list'"
          class="grid grid-cols-1 gap-2"
          :class="listCols === 2 ? '2xl:grid-cols-2' : ''"
        >
          <NodeRow v-for="agent in groupFilteredAgents" :key="agent.id" :agent="agent" :dense="listCols === 2" />
        </div>

        <template v-else>
          <!-- 简约卡片（默认）：单一网格，行内列数由 cardSizeClass 决定 -->
          <div v-if="state.template === 'simple'" class="grid gap-3" :class="cardSizeClass" :style="{ '--card-max': cardMaxWidth }">
            <NodeCardSimple
              v-for="agent in groupFilteredAgents"
              :key="agent.id"
              :agent="agent"
              :tag="customTag(agent.id)"
              :draggable="true"
              :class="{ 'opacity-50': dragOverId === agent.id && dragId !== agent.id }"
              @dragstart="onDragStart(agent, $event)"
              @dragend="onDragEnd"
              @dragover="onDragOver(agent, $event)"
              @drop="onDrop(agent, $event)"
            />
          </div>
          <!-- 完整卡片 -->
          <div v-else class="grid gap-3" :class="cardSizeClass" :style="{ '--card-max': cardMaxWidth }">
            <NodeCard
              v-for="agent in groupFilteredAgents"
              :key="agent.id"
              :agent="agent"
              :template="'full'"
              :size="(state.meta?.card_size as any) || 'comfortable'"
              :tag="customTag(agent.id)"
              :sparklines="state.sparklines"
              :draggable="true"
              :class="{ 'opacity-50': dragOverId === agent.id && dragId !== agent.id }"
              @dragstart="onDragStart(agent, $event)"
              @dragend="onDragEnd"
              @dragover="onDragOver(agent, $event)"
              @drop="onDrop(agent, $event)"
            />
          </div>
        </template>
      </template>

      <!-- 访客信息：设置里开启 visitor_info 才会下发（IP + 浏览器） -->
      <p v-if="state.visitor" class="mt-6 text-center text-xs text-slate-500">
        {{ state.visitor.ip }} · {{ state.visitor.browser }}
      </p>
    </main>
  </div>
</template>
