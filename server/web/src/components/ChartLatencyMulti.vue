<script setup lang="ts">
import { ref, onMounted, onUnmounted, watch, nextTick } from 'vue';
import { getChartPalette, resolveSeriesColor, useChartTheme } from '../composables/useChartTheme';
import * as echarts from 'echarts/core';
import { LineChart } from 'echarts/charts';
import {
  GridComponent,
  TooltipComponent,
  LegendComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { ChartPoint } from '../services/types';
import type { EChartsCoreOption } from 'echarts/core';
import { alignOnTimestamps, bridgeShortGaps, ewmaSmooth } from '../utils/latencyAlign';

echarts.use([LineChart, GridComponent, TooltipComponent, LegendComponent, CanvasRenderer]);

export interface LatencySeries {
  name: string;
  color: string;
  data: ChartPoint[];
}

const props = defineProps<{
  title?: string;
  /** EWMA 说明，仅用于标题悬停提示 */
  note?: string;
  series: LatencySeries[];
}>();

const { colors } = useChartTheme();
const chartRef = ref<HTMLDivElement | null>(null);
let chart: echarts.ECharts | null = null;
let ro: ResizeObserver | null = null;
// 当前横轴标签间隔与其对应的时间戳序列，resize 时据此判断是否需要重算标签密度
let curInterval = -1;
let lastLabels: number[] = [];
// tooltip 显示原始值；曲线使用 EWMA 平滑值
let lastRawValues: (number | null)[][] = [];
let lastTooltipLabels: string[] = [];

// 参考面板风格：线条下方从颜色向透明做垂直线性渐变
function areaGradient(color: string) {
  return new echarts.graphic.LinearGradient(0, 0, 0, 1, [
    { offset: 0, color: hexToRgba(color, 0.2) },
    { offset: 1, color: hexToRgba(color, 0) },
  ]);
}

function escapeHtml(value: string): string {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return value.replace(/[&<>"']/g, ch => entities[ch] || ch);
}

function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const n = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
  const r = parseInt(n.slice(0, 2), 16);
  const g = parseInt(n.slice(2, 4), 16);
  const b = parseInt(n.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// 探测数据上报间隔（ms）：从首个 series 的时间戳推断
function detectInterval(series: LatencySeries[]): number {
  for (const s of series) {
    const d = s.data;
    for (let i = 1; i < d.length; i++) {
      const dt = d[i].t - d[i - 1].t;
      if (dt > 0) return dt;
    }
  }
  return 30000; // 默认 30s
}

// 对齐参考面板：按探测间隔做时间桶聚合（最小 800ms / 最大 6000ms 桶宽）
// 同一桶内取最后一个有效点（null 跳过），把点数压到 ~区间长度/桶宽
function bucketDownsample(series: LatencySeries[]): LatencySeries[] {
  const interval = detectInterval(series); // 单位已是 ms，不要再乘 1000
  const bucket = Math.min(6000, Math.max(800, Math.floor(interval * 0.25)));
  return series.map((s) => {
    const map = new Map<number, { t: number; v: number | null }>();
    const order: number[] = [];
    for (const p of s.data) {
      const key = Math.floor(p.t / bucket) * bucket;
      if (!map.has(key)) { map.set(key, { t: p.t, v: p.v }); order.push(key); }
      else { map.get(key)!.t = p.t; if (p.v != null) map.get(key)!.v = p.v; }
    }
    const data = order
      .map(k => map.get(k)!)
      .sort((a, b) => a.t - b.t)
      .map(o => ({ t: o.t, v: o.v }));
    return { name: s.name, color: s.color, data };
  });
}

// 次级保护：桶聚合后若仍过多（如后端未限流），均匀抽稀到上限，避免 ECharts 卡顿
function capSeries(series: LatencySeries[], max = 2000): LatencySeries[] {
  return series.map((s) => {
    if (s.data.length <= max) return s;
    const step = s.data.length / max;
    const data = [];
    for (let i = 0; i < max; i++) data.push(s.data[Math.floor(i * step)]);
    return { name: s.name, color: s.color, data };
  });
}

function buildSeries() {
  const palette = getChartPalette();
  const ds = capSeries(bucketDownsample(props.series));
  // P1-10：按时间戳并集对齐、缺失填 null——此前用 ds[0] 的时间轴 + 索引取值，
  // 某序列缺点时后续值整体左移，图与真实时间错位。值与时间戳一一对应。
  const aligned = alignOnTimestamps(ds);
  // 曲线用 EWMA 平滑；先桥接短缺口（≤2 个连续失败点），长时间缺失仍保持 null 断线。
  // 统计/历史原值不动，tooltip 仍回读 rawValues。
  const displayValues = aligned.values.map((v) => ewmaSmooth(bridgeShortGaps(v)));
  return {
    labels: aligned.labels,
    rawValues: aligned.values,
    series: ds.map((s, i) => {
      const color = s.color ? resolveSeriesColor(s.color) : palette[i % palette.length];
      return {
        name: s.name,
        type: 'line' as const,
        showSymbol: false,
        smooth: 0.1,
        connectNulls: false,
        lineStyle: { color, width: 1.5 },
        areaStyle: { color: areaGradient(color) },
        data: displayValues[i],
      };
    }),
  };
}

function fmtTime(t: number, showDate: boolean): string {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  if (showDate) return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

// —— 横轴标签疏密控制 ——
// ECharts 的 hideOverlap 只保证标签「不重叠」，不保证留白：宽图上它会让标签首尾相接
// （实测 1200px 宽 / 1h 窗口下挤了 32 个 "15:49" 这类标签，视觉上连成一条线）。
// 故按可用宽度反推最多能放几个标签，显式给出 interval 拉开间距（对齐参考面板的疏朗刻度）。
// 单标签占宽（含留白）：HH:mm 约 30px、MM/DD HH:mm 约 63px（11px 字号），再各留 ~45px 间距。
function labelSpanPx(showDate: boolean): number {
  return showDate ? 110 : 78;
}

function labelInterval(count: number, width: number, showDate: boolean): number {
  const usable = Math.max(width - 84, 160); // 84 ≈ grid.left(52) + grid.right(20) + 余量
  const maxLabels = Math.max(2, Math.floor(usable / labelSpanPx(showDate)));
  if (count <= maxLabels) return 0;
  return Math.max(0, Math.ceil(count / maxLabels) - 1);
}

// 由时间戳序列推导横轴：标签文案 + 标签间隔。
// 间隔依赖当前容器宽度，故 resize 后需要重算（见 syncLabelInterval）。
function axisMeta(labels: number[]) {
  let span = 0;
  if (labels.length > 1) span = (labels[labels.length - 1] - labels[0]) / 3600000; // hours
  const showDate = span > 24;
  const width = chartRef.value?.clientWidth || 600;
  return {
    data: labels.map(t => fmtTime(t, showDate)),
    interval: labelInterval(labels.length, width, showDate),
  };
}

function baseOption(): EChartsCoreOption {
  const c = colors.value;
  const built = buildSeries();
  const meta = axisMeta(built.labels);
  lastLabels = built.labels;
  lastRawValues = built.rawValues;
  lastTooltipLabels = meta.data;
  curInterval = meta.interval;
  // legend 的图标颜色取自 ECharts 的【全局调色板 option.color】，而非 series 的 lineStyle.color。
  // 若只设 series.lineStyle.color 而不设顶层 color，legend 会退回默认调色板
  // (#5470c6/#91cc75/#fac858/#ee6666)，导致图例与曲线颜色不一致（实测图例像素即默认色）。
  // 故这里显式给出与 series 完全一致的颜色序列。
  const seriesColors = built.series.map(s => s.lineStyle.color);
  return {
    backgroundColor: 'transparent',
    animation: false,
    color: seriesColors,
    legend: {
      top: 2,
      textStyle: { fontSize: 11 },
      icon: 'roundRect',
      data: built.series.map(s => ({ name: s.name, textStyle: { color: s.lineStyle.color } })),
    },
    grid: { top: 34, right: 20, bottom: 30, left: 52 },
    tooltip: {
      trigger: 'axis',
      backgroundColor: c.tooltipBg,
      borderColor: c.tooltipBorder,
      textStyle: { color: c.text },
      // 曲线是 EWMA 显示值；tooltip 明确回读原始值，避免统计口径被平滑影响。
      formatter: (params: unknown) => {
        const list = Array.isArray(params) ? params : [params];
        if (!list.length) return '';
        const idx = (list[0] as { dataIndex?: number }).dataIndex;
        if (idx == null) return '';
        const rows = list.map((item) => {
          const p = item as { seriesIndex?: number; seriesName?: string; marker?: string };
          const raw = p.seriesIndex == null ? null : lastRawValues[p.seriesIndex]?.[idx];
          const value = raw == null ? '—' : `${raw.toFixed(2)} ms`;
          return `${p.marker || ''}${escapeHtml(p.seriesName || '')}: <b>${value}</b>`;
        });
        return `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(lastTooltipLabels[idx] || '')}</div>${rows.join('<br/>')}`;
      },
      axisPointer: { type: 'cross', label: { backgroundColor: c.splitLine } },
    },
    xAxis: {
      type: 'category',
      data: meta.data,
      boundaryGap: false,
      axisLine: { lineStyle: { color: c.axisLine } },
      axisLabel: { color: c.text, fontSize: 11, hideOverlap: true, interval: meta.interval },
      axisTick: { show: false },
      splitLine: { show: true, lineStyle: { color: c.splitLine } },
    },
    yAxis: {
      type: 'value',
      name: 'ms',
      nameTextStyle: { color: c.text },
      splitLine: { lineStyle: { color: c.splitLine, type: 'dashed' } },
      axisLabel: { color: c.text },
      axisLine: { show: true, lineStyle: { color: c.axisLine } },
    },
    series: built.series,
  };
}

function init() {
  if (!chartRef.value) return;
  chart = echarts.init(chartRef.value, undefined, { renderer: 'canvas' });
  chart.setOption(baseOption());
  ro = new ResizeObserver(() => { chart?.resize(); syncLabelInterval(); });
  ro.observe(chartRef.value);
}

// 容器变宽/变窄会改变可容纳的标签数，需重算 interval，
// 否则窄屏下标签又会被压到一起（hideOverlap 只挡重叠、不保证留白）。
function syncLabelInterval() {
  if (!chart || !lastLabels.length) return;
  const meta = axisMeta(lastLabels);
  if (meta.interval !== curInterval) {
    curInterval = meta.interval;
    chart.setOption({ xAxis: { data: meta.data, axisLabel: { interval: meta.interval } } });
  }
}

function resize() { nextTick(() => { chart?.resize(); syncLabelInterval(); }); }

watch(colors, () => chart?.setOption(baseOption(), true));

watch(() => props.series, () => {
  const built = buildSeries();
  const meta = axisMeta(built.labels);
  lastLabels = built.labels;
  lastRawValues = built.rawValues;
  lastTooltipLabels = meta.data;
  curInterval = meta.interval;
  chart?.setOption({
    // 同步更新调色板，保证 legend 图标/文字与曲线颜色始终一致（见 baseOption 注释）
    color: built.series.map(s => s.lineStyle.color),
    xAxis: { data: meta.data, axisLabel: { interval: meta.interval } },
    series: built.series,
    legend: { data: built.series.map(s => ({ name: s.name, textStyle: { color: s.lineStyle.color } })) },
  });
}, { deep: true });

onMounted(init);
onUnmounted(() => { ro?.disconnect(); chart?.dispose(); });

defineExpose({ resize });
</script>

<template>
  <div>
    <h4 v-if="title" class="mb-2 text-sm font-medium text-content" :title="note">
      {{ title }}
      <span v-if="note" class="ml-1 cursor-help text-[10px] font-normal text-muted">EWMA</span>
    </h4>
    <div ref="chartRef" class="h-56 w-full" />
  </div>
</template>
