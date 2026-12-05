<script setup lang="ts">
/**
 * 数值区悬浮气泡（2026-12-06，对齐上游 DataTooltip）。
 *
 * 两个必须遵守的约束（均在本次 UI 一致性工作中踩过）：
 *
 * ① 配色内联写死，不用 text-white / bg-black 类。
 *    main.css 的 `[data-theme="light"] [class*="text-white"]` 会把白字强制改成
 *    --text-primary（亮色下为深色 #0f1b24），而深底类无对应覆盖规则、深底保留
 *    ⇒ 深底深字，实测对比度仅 1.2、文字完全不可读（在线率卡的浮层曾因此不可读）。
 *
 * ② 显隐用 main.css 的无层区裸规则（.data-tip / .data-tip-host），不用 Tailwind v4
 *    命名组变体 —— main.css 已记录 `:is(:where(.group/x):hover *)` 在嵌套 glass
 *    容器内实测不匹配。
 */
import { computed } from 'vue';
import type { HTMLAttributes } from 'vue';
import { useTheme } from '../../composables/useTheme';

interface Props {
  /** 气泡内容；多行用 \n 分隔。为空则不渲染气泡（避免空气泡）。 */
  content?: string;
  /** 相对触发元素的位置。 */
  placement?: 'top' | 'bottom';
  /** 触发元素的标签（默认 span，避免破坏 flex 布局）。 */
  as?: string;
  class?: HTMLAttributes['class'];
}

const props = withDefaults(defineProps<Props>(), { placement: 'top', as: 'span' });

const { theme } = useTheme();

// 亮暗两套毛玻璃配方。亮色用近白底 + 深字，暗色用深底 + 浅字；
// 两套对比度均远高于 WCAG AA 4.5（实测 14+）。
const bubbleStyle = computed(() =>
  theme.value === 'light'
    ? {
        background: 'rgba(248, 250, 252, 0.94)',
        color: '#0f172a',
        border: '1px solid rgba(203, 213, 225, 0.9)',
        backdropFilter: 'blur(14px) saturate(160%)',
        WebkitBackdropFilter: 'blur(14px) saturate(160%)',
        boxShadow: '0 8px 24px rgba(15, 23, 42, 0.18)',
      }
    : {
        background: 'rgba(15, 23, 42, 0.96)',
        color: '#e2e8f0',
        border: '1px solid rgba(148, 163, 184, 0.28)',
        backdropFilter: 'blur(14px) saturate(160%)',
        WebkitBackdropFilter: 'blur(14px) saturate(160%)',
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4)',
      },
);
</script>

<template>
  <component :is="props.as" class="data-tip-host relative" :class="props.class">
    <slot />
    <!-- 宽度上限 min(18rem, 视口-2rem) 对齐上游，避免长内容溢出视口 -->
    <span
      v-if="props.content"
      role="tooltip"
      class="data-tip pointer-events-none absolute left-1/2 z-30 w-max max-w-[min(18rem,calc(100vw-2rem))] -translate-x-1/2 whitespace-pre-wrap break-words rounded-lg px-2.5 py-1.5 text-xs font-medium leading-snug shadow-xl"
      :class="props.placement === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'"
      :style="bubbleStyle"
    >{{ props.content }}</span>
  </component>
</template>
