import { ref, computed, onMounted, onUnmounted } from 'vue';

export interface ChartThemeColors {
  text: string;
  splitLine: string;
  axisLine: string;
  tooltipBg: string;
  tooltipBorder: string;
}

export const DEFAULT_CHART_PALETTE = [
  '#f472b6', '#38bdf8', '#a78bfa', '#34d399', '#fbbf24', '#fb7185',
];

function isLight(): boolean {
  return document.documentElement.getAttribute('data-theme') === 'light';
}

function currentPalette(): string {
  return document.documentElement.getAttribute('data-palette') || 'emerald';
}

export function getChartPalette(): string[] {
  try {
    const styles = getComputedStyle(document.documentElement);
    const colors = [1, 2, 3, 4, 5, 6]
      .map((index) => styles.getPropertyValue(`--chart-${index}`).trim())
      .filter(Boolean);
    return colors.length >= 6 ? colors : DEFAULT_CHART_PALETTE;
  } catch {
    return DEFAULT_CHART_PALETTE;
  }
}

export function useChartTheme() {
  const light = ref(isLight());
  const palette = ref(currentPalette());

  function update() {
    light.value = isLight();
    palette.value = currentPalette();
  }

  let observer: MutationObserver | null = null;
  onMounted(() => {
    observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette'] });
  });
  onUnmounted(() => observer?.disconnect());

  const colors = computed<ChartThemeColors>(() => {
    // palette 参与依赖：配色变化时让图表 option 重建，序列色由 getChartPalette 读取。
    void palette.value;
    if (light.value) {
      return {
        text: '#475569',
        splitLine: 'rgba(15, 23, 42, 0.08)',
        axisLine: 'rgba(15, 23, 42, 0.2)',
        tooltipBg: 'rgba(255, 255, 255, 0.95)',
        tooltipBorder: 'rgba(15, 23, 42, 0.12)',
      };
    }
    return {
      text: '#94a3b8',
      splitLine: '#334155',
      axisLine: '#475569',
      tooltipBg: 'rgba(15, 23, 42, 0.95)',
      tooltipBorder: 'rgba(148, 163, 184, 0.2)',
    };
  });

  return { light, palette, colors };
}
