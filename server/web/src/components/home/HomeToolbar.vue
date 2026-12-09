<script setup lang="ts">
// 首页工具栏（2026-12-09 从 HomeView.vue 拆出）：搜索 / 布局 / 模板 / 列数 / 显示币种 / 离线后置。
// listCols 与 offlineLast 是 HomeView 持有的组件本地状态，这里只通过 props + emit 使用，
// 不调用 useHomeFilters（否则会产生两套 ref 与重复 watch）。
import { ref, watch, nextTick } from 'vue';
import { useApp } from '../../composables/useApp';
import { useI18n } from '../../composables/useI18n';
import { useDisplayCurrency } from '../../composables/useDisplayCurrency';
import {
  GridFour, ListTwo, LayoutOne, LayoutFour, ApplicationMenu, GridTwo, Search,
} from '../icons';

interface Props {
  nodeCount: number;
  listCols: 1 | 2;
  offlineLast: boolean;
}

defineProps<Props>();

const emit = defineEmits<{
  (e: 'update:listCols', n: 1 | 2): void;
  (e: 'toggleOfflineLast'): void;
}>();

const { state, setLayout, setTemplate, setSearch } = useApp();
const { t } = useI18n();
const {
  options: displayOptions,
  activeCode: displayActiveCode,
  setCode: setDisplayCode,
} = useDisplayCurrency();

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
</script>

<template>
  <div class="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
    <div class="flex items-center gap-2">
      <!-- 搜索：图标按钮（点击展开/收起输入框，Esc 收起） -->
      <button
        class="flex h-7 w-7 items-center justify-center rounded-lg border"
        :class="searchOpen || searchInput ? 'border-sky-500 bg-sky-500/20 text-content' : 'border-[var(--border-control)] text-slate-400 hover:border-slate-500'"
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
      <span class="whitespace-nowrap text-xs text-slate-500">{{ t('public.nodeCount', { n: nodeCount }) }}</span>
    </div>
    <div class="flex flex-wrap items-center gap-1">
      <!-- 布局：网格 / 列表 / 紧凑（图标控制，hover 显示名称） -->
      <button
        v-for="o in LAYOUT_OPTS"
        :key="o.key"
        class="flex h-7 w-7 items-center justify-center rounded-lg border"
        :class="state.layout === o.key ? 'border-sky-500 bg-sky-500/20 text-content' : 'border-[var(--border-control)] text-slate-400 hover:border-slate-500'"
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
        :class="state.template === o.key ? 'border-sky-500 bg-sky-500/20 text-content' : 'border-[var(--border-control)] text-slate-400 hover:border-slate-500'"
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
          :class="listCols === o.key ? 'border-sky-500 bg-sky-500/20 text-content' : 'border-[var(--border-control)] text-slate-400 hover:border-slate-500'"
          :title="t(o.label)"
          @click="emit('update:listCols', o.key)"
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
        :class="offlineLast ? 'border-sky-500 bg-sky-500/20 text-content' : 'border-[var(--border-control)] text-slate-400 hover:border-slate-500'"
        :title="t('public.offlineLast')"
        @click="emit('toggleOfflineLast')"
      >↓</button>
    </div>
  </div>
</template>
