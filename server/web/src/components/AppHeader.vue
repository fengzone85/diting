<script setup lang="ts">
import { computed, markRaw, onMounted, onUnmounted, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { Computer, Logout, Moon, Refresh, Sun, Theme } from './icons';
import { useI18n } from '../composables/useI18n';
import { useTheme, type PaletteId } from '../composables/useTheme';
import type { PublicMeta } from '../services/types';

const { t, locale, setLocale } = useI18n();
const { theme, palettePreference, resolvedPalette, set: setTheme, setPalette } = useTheme();

const props = withDefaults(defineProps<{
  meta?: PublicMeta | null;
  /** 站名 / logo 覆盖（后台拿自己的 ui 设置，公开页不传则用 meta） */
  title?: string;
  logo?: string;
  /** 品牌链接目标，默认 '/'（后台传 '/admin'，避免跳出后台） */
  homeTo?: string;
  /** 右侧「管理后台」入口，默认显示；后台自身传 false */
  showAdminLink?: boolean;
  /** 后台：右侧显示退出 */
  showLogout?: boolean;
  /** 后台：左侧显示侧栏开关（桌面常驻） */
  showMenu?: boolean;
  /** 布局变体：public 居中 1280 + 滚动毛玻璃；admin 全宽 + 静态边框（应用壳内不滚 window） */
  variant?: 'public' | 'admin';
}>(), {
  // Boolean prop 未传时 Vue 会转成 false，这里显式给默认值，保证公开页仍显示「管理后台」入口
  showAdminLink: true,
  variant: 'public',
});

const emit = defineEmits<{
  (e: 'toggle-sidebar'): void;
  (e: 'logout'): void;
}>();

const isScrolled = ref(false);
function onScroll() { isScrolled.value = window.scrollY > 10; }
onMounted(() => window.addEventListener('scroll', onScroll, { passive: true }));
onUnmounted(() => window.removeEventListener('scroll', onScroll));

const themeMenu = ref(false);
const displayTitle = computed(() => props.title || props.meta?.site_title || 'DiTing');
// 默认始终显示 logo：后台未配置或清空 logo_url 时回退到内置谛听头像
const logoSrc = computed(() => props.logo || props.meta?.logo_url || '/logo.png');
const homeTo = computed(() => props.homeTo || '/');
const showAdminLink = computed(() => props.showAdminLink);
const isAdmin = computed(() => props.variant === 'admin');

const themeOptions = computed(() => [
  { id: 'auto' as const, label: t('theme.auto'), icon: markRaw(Computer) },
  { id: 'light' as const, label: t('theme.light'), icon: markRaw(Sun) },
  { id: 'dark' as const, label: t('theme.dark'), icon: markRaw(Moon) },
]);

const pickTheme = (mode: 'auto' | 'light' | 'dark') => {
  setTheme(mode);
  themeMenu.value = false;
};

const paletteOptions = computed<Array<{ id: PaletteId; label: string; light: string; dark: string }>>(() => [
  { id: 'emerald', label: t('theme.palette.emerald'), light: '#067a56', dark: '#3ccf91' },
  { id: 'soft', label: t('theme.palette.soft'), light: '#0f766e', dark: '#5eead4' },
  { id: 'high-contrast', label: t('theme.palette.highContrast'), light: '#047857', dark: '#22c55e' },
  { id: 'midnight', label: t('theme.palette.midnight'), light: '#3b5bdb', dark: '#6d8bff' },
  { id: 'red', label: t('theme.palette.red'), light: '#be123c', dark: '#ef4444' },
]);

const followPalette = computed(() =>
  paletteOptions.value.find((option) => option.id === resolvedPalette.value) || paletteOptions.value[0],
);

function paletteLabel(id: PaletteId) {
  return paletteOptions.value.find((option) => option.id === id)?.label || id;
}

const resolvedPaletteLabel = computed(() => paletteLabel(resolvedPalette.value));

function pickPalette(palette: PaletteId | null) {
  setPalette(palette);
}

async function switchLang() {
  await setLocale(locale.value === 'zh-CN' ? 'en-US' : 'zh-CN');
}

const themeIconComponent = computed(() => {
  if (theme.value === 'dark') return Moon;
  if (theme.value === 'light') return Sun;
  return Computer;
});
</script>

<template>
  <!-- public: 无 <header> 标签、滚动才出现 blur；admin: 应用壳内静态边框（window 不滚） -->
  <div
    class="z-10 border-b transition-all duration-200"
    :class="isAdmin
      ? 'border-divider admin-header'
      : ['sticky top-0 border-transparent', isScrolled ? '!border-slate-500/10 header-glass' : 'bg-transparent']"
  >
    <div class="flex h-14 items-center px-4" :class="isAdmin ? 'w-full' : 'mx-auto max-w-[1280px]'">
      <!-- 后台：侧栏开关（桌面常驻；公开页不传 showMenu 故不显示） -->
      <button
        v-if="showMenu"
        class="mr-2 flex h-9 w-9 items-center justify-center rounded-lg text-slate-300 hover:bg-surface"
        :aria-label="t('nav.menu')"
        @click="emit('toggle-sidebar')"
      >
        ☰
      </button>

      <RouterLink :to="homeTo" class="flex cursor-pointer items-center gap-3">
        <img :src="logoSrc" class="size-8 rounded" :alt="displayTitle" />
        <h3 class="m-0 text-lg font-semibold text-content">{{ displayTitle }}</h3>
      </RouterLink>

      <div class="ml-auto flex items-center gap-1">
        <!-- 主题切换 -->
        <div class="relative">
          <button
            class="inline-flex h-9 w-9 items-center justify-center rounded-lg text-base hover:bg-surface"
            :title="t('theme.auto')"
            @click.stop="themeMenu = !themeMenu"
          >
            <component :is="themeIconComponent" :size="16" aria-hidden="true" />
          </button>
          <div
            v-if="themeMenu"
            class="absolute right-0 z-50 mt-1 rounded-xl border border-divider bg-surface p-2 shadow-xl"
            :style="{ width: 'min(20rem, calc(100vw - 2rem))' }"
            role="menu"
            @click.stop
          >
            <div class="flex items-center gap-1.5 px-1 pb-1 pt-0.5 text-[10px] font-semibold tracking-[0.14em] text-muted">
              <Sun :size="11" />
              <span>{{ t('theme.modeTitle') }}</span>
            </div>
            <div class="grid grid-cols-3 gap-1.5">
              <button
                v-for="opt in themeOptions"
                :key="opt.id"
                type="button"
                role="menuitemradio"
                class="theme-mode-pill"
                :class="{ 'is-active': theme === opt.id }"
                :aria-checked="theme === opt.id"
                :aria-label="opt.label"
                :title="opt.label"
                @click.stop="pickTheme(opt.id)"
              >
                <component :is="opt.icon" :size="14" aria-hidden="true" />
              </button>
            </div>

            <div class="mx-1.5 my-2 border-t border-divider"></div>

            <div class="flex items-center gap-1.5 px-1 pb-1 text-[10px] font-semibold tracking-[0.14em] text-muted">
              <Theme :size="11" />
              <span>{{ t('theme.palette.title') }}</span>
            </div>
            <div class="grid grid-cols-6 gap-1.5">
              <button
                type="button"
                role="menuitemradio"
                class="theme-preset-pill"
                :class="{ 'is-active': palettePreference === null }"
                :aria-checked="palettePreference === null"
                :title="`${t('theme.palette.followSite')} · ${resolvedPaletteLabel}`"
                :aria-label="`${t('theme.palette.followSite')} · ${resolvedPaletteLabel}`"
                @click.stop="pickPalette(null)"
              >
                <Refresh :size="12" aria-hidden="true" />
                <span class="theme-dots" aria-hidden="true">
                  <span class="theme-dot" :style="{ backgroundColor: followPalette.light }"></span>
                  <span class="theme-dot" :style="{ backgroundColor: followPalette.dark }"></span>
                </span>
              </button>
              <button
                v-for="opt in paletteOptions"
                :key="opt.id"
                type="button"
                role="menuitemradio"
                class="theme-preset-pill"
                :class="{ 'is-active': palettePreference === opt.id }"
                :aria-checked="palettePreference === opt.id"
                :title="opt.label"
                :aria-label="opt.label"
                @click.stop="pickPalette(opt.id)"
              >
                <span class="theme-dots" aria-hidden="true">
                  <span class="theme-dot" :style="{ backgroundColor: opt.light }"></span>
                  <span class="theme-dot" :style="{ backgroundColor: opt.dark }"></span>
                </span>
              </button>
            </div>
          </div>
        </div>

        <!-- 语言切换 -->
        <button
          class="inline-flex h-9 w-9 items-center justify-center rounded-lg text-xs font-semibold hover:bg-surface"
          :title="t('common.language')"
          @click="switchLang"
        >
          {{ locale === 'zh-CN' ? '中' : 'EN' }}
        </button>

        <!-- 管理后台（公开页入口；后台自身关闭） -->
        <RouterLink
          v-if="showAdminLink"
          to="/admin"
          class="inline-flex h-9 w-9 items-center justify-center rounded-lg hover:bg-surface"
          :title="t('nav.admin')"
        >⚙</RouterLink>

        <!-- 退出（后台） -->
        <button
          v-if="showLogout"
          class="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-500/10 hover:text-rose-300"
          :title="t('nav.logout')"
          :aria-label="t('nav.logout')"
          @click="emit('logout')"
        >
          <Logout :size="16" />
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 公开页滚动后只做背景模糊，不再填充底色 */
.header-glass {
  background: transparent;
  backdrop-filter: blur(14px) saturate(150%);
  -webkit-backdrop-filter: blur(14px) saturate(150%);
}

/* 后台顶栏：对齐 Glassmorphism admin 的 58% 玻璃 + 18px 模糊 */
.admin-header {
  background: var(--admin-header-bg, var(--bg-primary));
  backdrop-filter: blur(18px) saturate(145%);
  -webkit-backdrop-filter: blur(18px) saturate(145%);
}

.theme-mode-pill,
.theme-preset-pill {
  display: flex;
  width: 100%;
  height: 1.75rem;
  align-items: center;
  justify-content: center;
  gap: 0.25rem;
  border-radius: 9999px;
  border: 1px solid var(--border-divider);
  background: var(--bg-secondary);
  color: var(--text-secondary);
  transition: background-color 160ms ease, color 160ms ease, border-color 160ms ease;
}

.theme-mode-pill:hover,
.theme-preset-pill:hover {
  background: var(--bg-surface);
  color: var(--text-primary);
}

.theme-mode-pill.is-active {
  border-color: transparent;
  background: var(--text-primary);
  color: var(--bg-primary);
}

.theme-preset-pill.is-active {
  border-color: var(--accent);
  background: var(--bg-surface);
  color: var(--text-primary);
}

.theme-dots {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
}

.theme-dot {
  width: 0.625rem;
  height: 0.625rem;
  border-radius: 9999px;
  border: 1px solid rgb(255 255 255 / 0.6);
}
</style>
