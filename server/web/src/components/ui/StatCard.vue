<script setup lang="ts">
import { computed } from 'vue';
import type { Component } from 'vue';
import DataTooltip from './DataTooltip.vue';

interface Props {
  label: string;
  value: string | number;
  sub?: string;
  /** 双行紧凑型卡片（如实时流量）：主值降档字号，避免长数值在窄卡中拥挤 */
  compact?: boolean;
  /** 「谁大谁大」场景：副行放大字、主值收小字——位置不变，仅字号随活跃方向切换 */
  subBig?: boolean;
  variant?: 'default' | 'success' | 'warning' | 'danger';
  /** sm：前台总览这类「一排多张」的场景用更小的字与内边距；md 为默认（后台卡片） */
  size?: 'sm' | 'md';
  /** 双行上下分布：主值贴标题、副行贴卡底（用于「上行/下行」这类成对指标） */
  spread?: boolean;
  /** spread 专用：副行数值更大时为 true——副行加粗、主行常规（两行字号始终一致） */
  boldSub?: boolean;
  /** 右上角图标（2026-12-05 对齐上游 NodeGeneralCards；仅 sm 档渲染） */
  icon?: Component;
  /**
   * 数值切换动画的 key（2026-12-05）：传分组标识时，分组切换走 metric-switch 过渡。
   * 不传则无动画（后台 md 卡、以及无分组场景）。
   */
  transitionKey?: string | number;
  /**
   * 数值区悬浮明细（2026-12-06，对齐上游 GeneralMetricCard.tooltip）。
   * 多行用 \n 分隔；不传则不渲染气泡（避免空气泡）。
   * 仅 sm 档生效 —— 后台 md 卡不需要。
   */
  tooltip?: string;
  /**
   * 数值颜色（2026-12-06）。**与 variant 解耦** —— variant 只管描边。
   *
   * 为什么不能按 variant 映射：方案要求「平均 CPU」与「剩余价值」保持默认色
   * （前者是中性指标、后者是资产而非状态，着色会暗示异常），但它们的 variant
   * 分别是 warning 与 success（描边需要）。若按 variant 映射数值色，这两张会被
   * 迫着色，与要求冲突。故数值色由调用方显式指定，不传即保持默认。
   */
  valueTone?: 'success' | 'warning' | 'danger';
  /**
   * 数值分段着色（2026-12-06）：用于「在线 / 总数」这类复合值 —— 整段单色会让
   * 「全部在线」与「部分在线」看起来一样，故只给需要表达状态的片段上色。
   *
   * 与 spread **互斥**（spread 的 value/sub 各自独立着色，与「单值拆段」模型冲突），
   * 与 valueTone **二选一**（同时传时 valueParts 生效）。
   */
  valueParts?: { text: string; cls?: string }[];
}

const props = withDefaults(defineProps<Props>(), { variant: 'default', size: 'md' });

// variant 只表达语义状态，边框/阴影跟随语义 token（不再硬编码 emerald/amber/rose）。
// 2026-12-05：原实现用 border-emerald-500/30 等 Tailwind 类，但 .glass 的
// `border: 1px solid ... !important` 位于所有 @layer 之外，会覆盖 @layer utilities
// 里的 border-color —— 也就是说这些边框色此前根本没生效。改用同样位于无层区的
// .border-*-soft 才能真正落地（见 main.css 语义色段）。
const variantClass = {
  default: 'border-divider',
  success: 'border-success-soft',
  warning: 'border-warning-soft',
  danger: 'border-danger-soft',
}[props.variant];

const isSm = props.size === 'sm';
// 前台总览（sm）取 p-3，对齐上游 NodeGeneralCards 的 content-class="h-full !p-3"；
// 后台卡片（md）维持 p-5 不变。
const padClass = isSm ? 'p-3' : 'p-5';
// 前台总览：标签对齐上游 `text-xs font-medium tracking-wider`；
// 后台卡片维持原 text-sm。
const labelClass = isSm ? 'text-xs font-medium tracking-wider' : 'text-sm';
// spread（上行/下行成对指标，流量概览/实时速率）：两行 14px，比单值卡轻一档；
// 非 spread 的单值卡 sm 档对齐上游 `text-2xl font-bold leading-none tracking-tight`，
// 突出核心数字（原为 text-xl）。
const spreadOn = props.spread === true;
const valueClass = spreadOn
  ? 'text-sm'
  : isSm
    ? 'text-2xl font-bold leading-none tracking-tight'
    : (props.compact ? (props.subBig ? 'text-xs' : 'text-base') : 'text-2xl font-semibold');
// 字重必须响应式：boldSub 随每次轮询数据变化（哪边数值大哪边加粗），
// 用普通常量只会在组件创建时求值一次，之后永不更新——这就是「加粗方向不变」的原因。
// sm 档单值卡的字重已并入 valueClass（font-bold），故此处留空。
const valueWeight = computed(() =>
  spreadOn ? (props.boldSub ? 'font-normal' : 'font-semibold') : (isSm ? '' : ''));
const subClass = spreadOn ? 'text-sm' : (isSm ? 'text-xs' : (props.subBig ? 'text-base' : 'text-xs'));
const subWeight = computed(() =>
  spreadOn ? (props.boldSub ? 'font-semibold' : 'font-normal') : (isSm ? 'font-medium' : ''));

// 数值色：仅 sm 档生效（后台 md 卡保持原样）。不传则为空 = 保持 text-content。
// 用 .num-* 而非 .text-*：亮色玻璃卡底比气泡底更亮，全局语义 token 在其上对比度不足
// （实测 success 3.22 / warning 2.68，低于 AA 4.5）；.num-* 在亮色下单独加深。
// 必须用**字面量映射**而非 `num-${valueTone}` 模板拼接 —— Tailwind v4 按源码字面量
// 扫描类名，动态拼接会让这三条规则在构建产物里整组丢失（暗色数值退回默认色）。
const TONE_CLASS = {
  success: 'num-success',
  warning: 'num-warning',
  danger: 'num-danger',
} as const;
const valueToneClass = computed(() =>
  !isSm || !props.valueTone ? '' : TONE_CLASS[props.valueTone]);
</script>

<template>
  <!-- 成对指标卡（spread）：标题、主值、副行依次紧凑排列，两行数值间距固定 4px。
       非 spread 的 sm 卡对齐上游：整卡 group + 右上角图标 + 标签/数值上下分布。
       2026-12-05：`group` 提到 sm 档无条件 —— 原先与 spread 绑定，导致 spread 卡
       拿不到 group 类、图标 hover 永不亮起（`group-hover:text-slate-500` 失效）。 -->
  <div
    class="glass card-hover flex flex-col"
    :class="[padClass, variantClass, isSm ? 'group stat-surface' : '', isSm && !spreadOn ? 'justify-between gap-1' : '']"
  >
    <div class="flex items-start justify-between gap-2">
      <p :class="labelClass" class="shrink-0 text-secondary">{{ label }}</p>
      <component
        :is="icon"
        v-if="icon && isSm"
        :size="20"
        class="shrink-0 text-slate-500/20 transition-colors group-hover:text-slate-500"
      />
    </div>
    <!-- 数值区：分组切换时走 metric-switch 过渡（对齐上游 NodeGeneralCards 的
         Transition name="metric-switch" mode="out-in"）。仅 sm 档启用（后台 md 卡无分组切换）。
         transitionKey 由调用方传入（HomeView 传 selectedGroup），缺省时退化为无动画。
         外层 DataTooltip 只在 sm 档且传了 tooltip 时渲染气泡（对齐上游：触发范围是数值区而非整卡，
         整卡已有 card-hover 位移；md 档传 undefined 故不渲染）。 -->
    <DataTooltip :content="isSm ? tooltip : undefined" as="div" class="flex flex-col">
      <Transition v-if="isSm && transitionKey" name="metric-switch" mode="out-in">
        <div :key="transitionKey" class="flex flex-col">
          <!-- valueParts 优先（分段着色）；否则整段用 valueTone。
               valueParts 的片段不带 text-content，由各段 cls 自行决定颜色。 -->
          <p
            v-if="valueParts?.length"
            class="shrink-0"
            :class="[valueClass, valueWeight, isSm && !spreadOn ? '' : 'mt-1.5']"
          ><span v-for="(part, i) in valueParts" :key="i" :class="part.cls || 'text-content'">{{ part.text }}</span></p>
          <p
            v-else
            class="shrink-0 text-content"
            :class="[valueClass, valueWeight, valueToneClass, isSm && !spreadOn ? '' : 'mt-1.5']"
          >{{ value }}</p>
          <p
            v-if="sub"
            class="text-secondary"
            :class="[subClass, subWeight, isSm && !spreadOn ? '' : 'mt-1']"
          >{{ sub }}</p>
        </div>
      </Transition>
      <template v-else>
        <p
          v-if="valueParts?.length"
          class="shrink-0"
          :class="[valueClass, valueWeight, isSm && !spreadOn ? '' : 'mt-1.5']"
        ><span v-for="(part, i) in valueParts" :key="i" :class="part.cls || 'text-content'">{{ part.text }}</span></p>
        <p
          v-else
          class="shrink-0 text-content"
          :class="[valueClass, valueWeight, valueToneClass, isSm && !spreadOn ? '' : 'mt-1.5']"
        >{{ value }}</p>
        <p
          v-if="sub"
          class="text-secondary"
          :class="[subClass, subWeight, isSm && !spreadOn ? '' : 'mt-1']"
        >{{ sub }}</p>
      </template>
    </DataTooltip>
  </div>
</template>
