<script setup lang="ts">
// F7 在线率 + 磁盘耗尽预测：横排共用一行（仅一张卡时占满）。
import { computed, ref } from 'vue';
import { t } from '../../composables/useI18n';
import { formatBytes, formatDuration, formatPercent } from '../../utils/format';
import type { OnlineHistory, OnlineHour } from '../../services/types';

interface DiskPredictDTO {
  eta: string | null;
  pct: number;
  days: number | null;
  total: number;
  used: number;
  stable: boolean;
}

const props = defineProps<{
  online: OnlineHistory | null;
  diskPredict: DiskPredictDTO | null;
}>();

// 停机信息并入日柱图（2026-12-05 第二版）。
// 原先在柱图下方另起一条「停机时段轴」，实测两者信息 1:1 对应 —— pct<100 的天正好
// 就是有停机的天（生产实测 6 天对 6 段），且按天拆分后总时长守恒，故合并到柱图 hover
// 不丢信息，还省掉整块空间并消除「同一天信息分两处看」的割裂。
// 数据形态：outages 来自 online_sessions 的**会话间隙**（db/agents.js onlineHistory），
// 时段从秒级到数天不等，跨天的会按本地自然日拆成多段分别落到各自的柱上。
interface DayOutage {
  startedAt: number;
  endedAt: number;
  ongoing: boolean;
  /** 当天内的时长（秒）——跨天段只算落在当天的那部分 */
  sec: number;
  /** 该段是否从前一天延续而来（tooltip 提示「延续」用） */
  carriedFromPrev: boolean;
  /** 该段是否延续到次日 */
  carriesToNext: boolean;
}

interface DayInfo {
  date: string;
  pct: number | null;
  outages: DayOutage[];
  downSec: number;
}

function dayStartOf(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

const dayInfos = computed<DayInfo[]>(() => {
  const o = props.online;
  if (!o) return [];
  // 先按天归集停机段
  const byDay = new Map<string, DayOutage[]>();
  for (const out of o.outages) {
    const segEnd = out.ended_at ?? o.now;
    let cursor = dayStartOf(out.started_at);
    while (cursor <= segEnd) {
      const next = cursor + 86400000;
      const s = Math.max(out.started_at, cursor);
      const e = Math.min(segEnd, next);
      if (e > s) {
        const key = fmtDate(cursor);
        const list = byDay.get(key) || [];
        list.push({
          startedAt: s,
          endedAt: e,
          ongoing: out.ended_at == null && e >= o.now,
          sec: Math.round((e - s) / 1000),
          // 「从前一日延续」必须比对该段的**原始起点**是否早于当天 00:00，
          // 而不是看裁剪后的 s —— 否则当天 23:32 才开始的停机会被误判为延续（s > cursor）。
          carriedFromPrev: out.started_at < cursor,
          carriesToNext: e < segEnd,
        });
        byDay.set(key, list);
      }
      cursor = next;
    }
  }
  return o.daily.map((d) => {
    const list = byDay.get(d.date) || [];
    return {
      date: d.date,
      pct: d.pct,
      outages: list,
      downSec: list.reduce((a, b) => a + b.sec, 0),
    };
  });
});

// 日柱图配色：改用语义 class（.bar-day-*，见 main.css）而非 Tailwind 的
// bg-emerald-400/80 —— 后者会被 `[data-theme="light"] [class*="bg-emerald-400"]`
// 强制覆盖成 0.14 不透明度（实测 rgba(16,185,129,0.14)），比暗色的 0.8 淡约 5.7 倍，
// 亮色下柱子几乎看不见。语义 class 不受那套覆盖影响，亮暗同为 80% 观感。
function onlineDayClass(pct: number | null): string {
  if (pct == null) return 'bar-day-none';
  if (pct >= 99) return 'bar-day-ok';
  if (pct >= 95) return 'bar-day-warn';
  return 'bar-day-bad';
}

function onlineBarHeight(pct: number | null): number {
  // 0% 也保留一条可见的短柱，否则「全绿里夹一天全停」在视觉上会消失
  return pct == null ? 6 : Math.max(8, Math.min(100, pct));
}

function onlinePctClass(pct: number | null): string {
  if (pct == null) return 'text-muted';
  if (pct >= 99) return 'text-success';
  if (pct >= 95) return 'text-warning';
  return 'text-danger';
}

function fmtDateTime(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fmtDate(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function outageRange(o: DayOutage): string {
  const from = o.carriedFromPrev ? t('node.outagePrevDay') : fmtDateTime(o.startedAt);
  const to = o.ongoing ? t('node.outageOngoing') : (o.carriesToNext ? t('node.outageNextDay') : fmtDateTime(o.endedAt));
  return `${from} → ${to}`;
}
// 展示范围：30 天按天（默认，保持原有行为）/ 最近 24 小时按小时。
// 同一时刻只渲染一种粒度，避免两排柱子叠在一张卡里像「重复心跳图」。
const range = ref<'30d' | '24h'>('30d');

// 最近 24 个本地小时的逐小时心跳：日柱只能看出「哪天掉了」，短时抖动要靠这里定位。
// 旧服务端不返回 hourly 时数组为空，模板不渲染切换与 24 小时视图（向后兼容）。
const hourly = computed<OnlineHour[]>(() => props.online?.hourly ?? []);

function hourRange(h: OnlineHour): string {  return `${fmtDateTime(h.ts)} → ${fmtDateTime(h.ts + h.span_sec * 1000)}`;
}

function hourDownSec(h: OnlineHour): number {
  return Math.max(0, h.span_sec - h.up_sec);
}

function hourAria(h: OnlineHour): string {
  const rate = h.pct == null ? t('node.hourlyNoData') : `${h.pct.toFixed(1)}%`;
  const down = hourDownSec(h);
  return `${hourRange(h)} ${rate}${down > 0 ? ' ' + t('node.hourlyDown', { d: formatDuration(down) }) : ''}`;
}
</script>

<template>
  <!-- F7 在线率 + 磁盘耗尽预测：横排共用一行（仅一张卡时占满） -->
  <div v-if="online || diskPredict" class="grid grid-cols-1 gap-6" :class="online && diskPredict ? 'md:grid-cols-2' : ''">
  <div v-if="online" class="glass p-4">
    <div class="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h3 class="flex items-center gap-2 text-base font-semibold text-content">
        <svg class="h-4 w-4 text-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12h4l3 8 4-16 3 8h4"/></svg>
        {{ t('node.onlineTitle') }}
      </h3>
      <div class="flex flex-wrap items-center gap-2">
        <!-- 范围切换：对齐同类项目（Gatus / 哪吒）的「单图 + 范围选择」，
            避免把按天柱与按小时条同时铺开造成重复观感。 -->
        <div v-if="hourly.length" class="range-seg" role="tablist" :aria-label="t('node.onlineRange')">
          <button
            type="button"
            role="tab"
            :aria-selected="range === '30d'"
            :class="{ 'is-active': range === '30d' }"
            @click="range = '30d'"
          >{{ t('node.onlineRange30d') }}</button>
          <button
            type="button"
            role="tab"
            :aria-selected="range === '24h'"
            :class="{ 'is-active': range === '24h' }"
            @click="range = '24h'"
          >{{ t('node.onlineRange24h') }}</button>
        </div>
        <span v-if="online.uptime_pct != null" class="text-sm text-muted">
          {{ t('node.online30d') }}
          <span class="ml-1 text-lg font-semibold" :class="onlinePctClass(online.uptime_pct)">{{ online.uptime_pct.toFixed(1) }}%</span>
        </span>
      </div>
    </div>

    <template v-if="range === '30d'">
    <!-- 日柱图：柱高 = 当天在线率，hover 展开当天停机详情。
         停机信息并入这里而非另起一条时段轴 —— 实测 pct<100 的天与停机段 1:1 对应
         （生产 6 天对 6 段）、按天拆分后总时长守恒，合并不丢信息且省掉整块空间。
         配色用 .bar-day-* 语义 class：Tailwind 的 bg-emerald-400/80 会被亮色主题覆盖成
         0.14 不透明度（实测），比暗色的 0.8 淡约 5.7 倍，亮色下柱子几乎看不见。 -->
    <div class="flex h-10 items-end gap-[3px]">
      <div
        v-for="d in dayInfos"
        :key="d.date"
        class="outage-host relative flex-1 rounded-sm"
        :class="onlineDayClass(d.pct)"
        :style="{ height: `${onlineBarHeight(d.pct)}%` }"
        tabindex="0"
        role="img"
        :aria-label="`${d.date} ${d.pct == null ? '—' : d.pct.toFixed(1) + '%'}${d.outages.length ? ' ' + t('node.outageDown', { d: formatDuration(d.downSec) }) : ''}`"
      >
        <!-- 固定深底浮层：配色内联写死，不用 text-white / bg-black 类 ——
             亮色主题会把 text-white 覆盖成深色而深底保留（对比度实测仅 1.2，文字不可读）。
             靠 .outage-host:hover/:focus 展开（见 main.css .outage-tip）。 -->
        <div
          class="outage-tip pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 w-max -translate-x-1/2 rounded-lg px-2.5 py-2 text-xs shadow-xl"
          style="background: rgba(15, 23, 42, 0.96); color: #e2e8f0; border: 1px solid rgba(148, 163, 184, 0.28);"
        >
          <div class="mb-1 border-b pb-1 font-medium tabular-nums" style="color: #f8fafc; border-color: rgba(148, 163, 184, 0.28);">
            {{ d.date }}
          </div>
          <div class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
            <span style="color: #94a3b8;">{{ t('node.onlineRate') }}</span>
            <span class="tabular-nums" style="color: #f8fafc;">{{ d.pct == null ? '—' : `${d.pct.toFixed(1)}%` }}</span>
            <template v-if="d.outages.length">
              <span style="color: #94a3b8;">{{ t('node.outageDuration') }}</span>
              <span class="tabular-nums" style="color: #fca5a5;">{{ formatDuration(d.downSec) }}</span>
            </template>
          </div>
          <!-- 当天各停机段：跨天段按本地自然日拆开，标注「前日/次日」避免误读为整段时长 -->
          <div v-if="d.outages.length" class="mt-1 border-t pt-1" style="border-color: rgba(148, 163, 184, 0.28);">
            <div
              v-for="(o, i) in d.outages"
              :key="i"
              class="tabular-nums"
              :style="{ color: o.ongoing ? '#fca5a5' : '#cbd5e1' }"
            >{{ outageRange(o) }}</div>
          </div>
        </div>
      </div>
    </div>

    <div class="mt-2 flex items-center justify-between gap-2 text-xs">
      <span class="text-muted">{{ t('node.outages') }}</span>
      <span v-if="online.outages.length" class="tabular-nums text-muted">
        {{ t('node.outageCount', { n: online.outages.length }) }}
      </span>
      <span v-else class="text-success">{{ t('node.noOutages') }}</span>
    </div>
    </template>

    <!-- 逐小时心跳条：最近 24 个本地小时，颜色阈值与日柱一致（复用 .bar-day-*）。
         悬浮/键盘聚焦复用 .outage-host/.outage-tip 固定深色浮层。 -->
    <div v-if="range === '24h' && hourly.length" class="mt-0">
      <div class="mb-1.5 flex items-center justify-between text-xs text-muted">
        <span>{{ t('node.hourlyTitle') }}</span>
        <span class="tabular-nums">
          {{ fmtDateTime(hourly[0].ts) }} → {{ fmtDateTime(hourly[hourly.length - 1].ts + hourly[hourly.length - 1].span_sec * 1000) }}
        </span>
      </div>
      <div class="flex h-10 items-stretch gap-[3px]">
        <div
          v-for="g in hourly"
          :key="g.ts"
          class="outage-host relative flex-1 rounded-sm transition-opacity hover:opacity-80"
          :class="onlineDayClass(g.pct)"
          tabindex="0"
          role="img"
          :aria-label="hourAria(g)"
        >
          <div
            class="outage-tip pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 w-max -translate-x-1/2 rounded-lg px-2.5 py-2 text-xs shadow-xl"
            style="background: rgba(15, 23, 42, 0.96); color: #e2e8f0; border: 1px solid rgba(148, 163, 184, 0.28);"
          >
            <div class="mb-1 border-b pb-1 font-medium tabular-nums" style="color: #f8fafc; border-color: rgba(148, 163, 184, 0.28);">
              {{ hourRange(g) }}
            </div>
            <div class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
              <span style="color: #94a3b8;">{{ t('node.onlineRate') }}</span>
              <span class="tabular-nums" style="color: #f8fafc;">{{ g.pct == null ? t('node.hourlyNoData') : `${g.pct.toFixed(1)}%` }}</span>
              <template v-if="hourDownSec(g) > 0">
                <span style="color: #94a3b8;">{{ t('node.outageDuration') }}</span>
                <span class="tabular-nums" style="color: #fca5a5;">{{ formatDuration(hourDownSec(g)) }}</span>
              </template>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>

    <div v-if="diskPredict" class="glass p-4">
      <div class="mb-4 flex items-center justify-between">
        <h3 class="flex items-center gap-2 text-base font-semibold text-content">
          <svg class="h-4 w-4 text-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.7 4 3 9 3s9-1.3 9-3V5"/><path d="M3 12c0 1.7 4 3 9 3s9-1.3 9-3"/></svg>
          {{ t('node.diskEta') }}
        </h3>
        <span
          class="rounded-full px-2.5 py-0.5 text-xs font-medium"
          :class="diskPredict.pct >= 80 ? 'bg-danger-soft text-danger' : diskPredict.pct >= 50 ? 'bg-warning-soft text-warning' : 'bg-info-soft text-info'"
        >{{ formatPercent(diskPredict.pct) }}</span>
      </div>
      <!-- 占用率进度条：铺满「已用/总容量」内层胶囊的高度（背景层，半透明实色，宽度=占用率） -->
      <div class="relative mb-4 flex items-baseline justify-between overflow-hidden rounded-xl bg-surface/40 px-4 py-3">
        <div
          class="pointer-events-none absolute inset-y-0 left-0 rounded-xl transition-[width,background-color] duration-300 ease-out"
          :class="diskPredict.pct >= 80 ? 'bg-danger-soft' : diskPredict.pct >= 60 ? 'bg-warning-soft' : 'bg-success-soft'"
          :style="{ width: Math.min(diskPredict.pct, 100) + '%' }"
        ></div>
        <span class="relative z-10 text-2xl font-bold text-content">{{ formatBytes(diskPredict.used) }}</span>
        <span class="relative z-10 text-sm text-muted">/ {{ formatBytes(diskPredict.total) }}</span>
      </div>
      <div class="flex items-center justify-between rounded-xl bg-surface/60 px-4 py-3">
        <span class="flex items-center gap-2 text-sm text-muted">
          <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
          {{ t('node.etaLabel') }}
        </span>
        <span v-if="diskPredict.eta" class="text-sm font-semibold text-info">{{ t('node.etaIn', { eta: diskPredict.eta, days: diskPredict.days ?? 0 }) }}</span>
        <span v-else class="rounded-full bg-success-soft px-2.5 py-0.5 text-xs font-medium text-success">{{ t('node.growthFlat') }}</span>
      </div>
    </div>
  </div>
</template>
