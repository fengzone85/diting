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

// 亮色下把常见的高亮序列色映射为同色系的深色档，保证曲线/图例在浅底上 ≥3:1。
// 暗色保持原色不变；未知颜色原样返回。
const LIGHT_SERIES_COLORS: Record<string, string> = {
  '#38bdf8': '#0284c7',
  '#a78bfa': '#7c3aed',
  '#34d399': '#047857',
  '#22d3ee': '#0e7490',
  '#c084fc': '#7e22ce',
  '#fb923c': '#c2410c',
  '#f87171': '#b91c1c',
  '#fbbf24': '#b45309',
  '#f472b6': '#db2777',
  '#fb7185': '#be123c',
  '#5cb6a5': '#0f766e',
  '#ffce5c': '#a16207',
  '#4ea5d9': '#0369a1',
  '#ff9f59': '#c2410c',
  '#6c9eff': '#3b5bdb',
  '#ff7a59': '#b91c1c',
  '#a06bff': '#6d28d9',
  '#4dd591': '#047857',
  '#fca5a5': '#b91c1c',
  '#6ee7b7': '#047857',
};

export function resolveSeriesColor(color: string): string {
  if (!isLight()) return color;
  return LIGHT_SERIES_COLORS[color.toLowerCase()] || color;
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
