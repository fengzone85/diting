<script setup lang="ts">
import { computed } from 'vue';
import AppHeader from '../components/AppHeader.vue';
import NodeCard from '../components/NodeCard.vue';
import NodeCardSimple from '../components/NodeCardSimple.vue';
import NodeRow from '../components/NodeRow.vue';
import Loading from '../components/ui/Loading.vue';
import EmptyState from '../components/ui/EmptyState.vue';
import ErrorMessage from '../components/ui/ErrorMessage.vue';
import HomeOverviewCards from '../components/home/HomeOverviewCards.vue';
import HomeToolbar from '../components/home/HomeToolbar.vue';
import { useApp, customTag } from '../composables/useApp';
import { useI18n } from '../composables/useI18n';
import { useHomeFilters } from '../composables/useHomeFilters';
import { useHomeBilling } from '../composables/useHomeBilling';
import { useHomeOverview } from '../composables/useHomeOverview';
import { useAgentDrag } from '../composables/useAgentDrag';

const { state } = useApp();
const { t } = useI18n();

// 调用顺序固定：filters → scopedAgents → billing → overview（总览卡的金额口径由 billing 注入）。
// useHomeFilters 内的 selectedGroup/offlineLast/listCols 是组件本地 ref，只能在此单次调用。
const {
  selectedGroup, setGroup, scopedAgents, quickFilters, activeQuick, onQuickClick,
  groupTabs, groupFilteredAgents, offlineLast, toggleOfflineLast, listCols, setListCols,
  cardSizeClass, cardMaxWidth,
} = useHomeFilters();
const { billingMoney, billingTitle } = useHomeBilling(scopedAgents);
const { overviewCards } = useHomeOverview(scopedAgents, { billingMoney, billingTitle });
const { dragId, dragOverId, onDragStart, onDragEnd, onDragOver, onDrop } = useAgentDrag();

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

      <HomeOverviewCards :items="overviewCards.items" :transition-key="selectedGroup" />

      <HomeToolbar
        :node-count="groupFilteredAgents.length"
        :list-cols="listCols"
        :offline-last="offlineLast"
        @update:list-cols="setListCols"
        @toggle-offline-last="toggleOfflineLast"
      />

      <!-- 分组 Tabs + 快捷统计：对齐 Glassmorphism 首页工具栏——同一行，
           左侧分组分段控件，右侧紧凑的内联统计（label + count）。 -->
      <div class="mb-3 flex flex-wrap items-center gap-2">
        <div
          v-if="groupTabs.length > 1"
          class="range-seg"
          role="tablist"
          :aria-label="t('public.groups')"
        >
          <button
            v-for="g in groupTabs"
            :key="g.key"
            type="button"
            role="tab"
            :aria-selected="selectedGroup === g.key"
            :class="{ 'is-active': selectedGroup === g.key }"
            @click="setGroup(g.key)"
          >
            <span class="truncate">{{ g.label }}</span>
            <span class="ml-1 tabular-nums opacity-70">{{ g.count }}</span>
          </button>
        </div>
        <div class="range-seg" role="group" :aria-label="t('public.quickStats')">
          <button
            v-for="q in quickFilters"
            :key="q.key"
            type="button"
            :class="{ 'is-active': activeQuick === q.key }"
            :title="q.title"
            @click="onQuickClick(q)"
          >
            <span>{{ q.label }}</span>
            <span class="ml-1 font-semibold tabular-nums" :style="{ color: 'var(--text-primary)' }">{{ q.value ?? q.count }}</span>
          </button>
        </div>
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
