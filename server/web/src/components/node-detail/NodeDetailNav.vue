<script setup lang="ts">
// 节点切换栏：返回首页 / 收藏 / 上一个 / 下拉 / 下一个。
import { computed } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { Star, ArrowLeft, ArrowRight } from '../icons';
import { t } from '../../composables/useI18n';
import { isFavoriteNode, toggleFavoriteNode } from '../../composables/useApp';
import type { Agent } from '../../services/types';

const props = defineProps<{
  nodes: Agent[];
  currentId: string;
  prev: Agent | null;
  next: Agent | null;
}>();

const router = useRouter();
const favorite = computed(() => isFavoriteNode(props.currentId));

function goNode(id: string) {
  if (id && id !== props.currentId) router.push(`/node/${id}`);
}
</script>

<template>
  <div class="mb-4 flex flex-wrap items-center gap-2">
    <!-- 与收藏按钮、右侧切换器统一用 glass（毛玻璃卡）：此前「返回首页」用 inner-panel
         （卡片内部次级区块的浅半透配方），与同排的 glass 元素完全不是一套视觉语言
         （实测：背景 rgba(255,255,255,0.06) vs rgba(10,14,22,0.8)、有无阴影、字号 14 vs 16）。 -->
    <RouterLink
      to="/"
      class="glass flex h-8 items-center gap-1.5 px-3 text-sm text-secondary transition-colors hover:text-content"
    ><ArrowLeft :size="16" />{{ t('node.backHome') }}</RouterLink>
    <button
      class="glass flex h-8 w-8 items-center justify-center"
      :title="favorite ? t('node.unfavorite') : t('node.favorite')"
      @click="toggleFavoriteNode(currentId)"
    >
      <!-- 实心/空心必须用 theme 切换，不能用 :fill ——
           createIcon 里 fill 是「主色」而非「填充色」：它替换 $c0（描边），
           而 Star 的填充用的是 $c1（outline 主题下恒为 none）。
           原写法 :fill="favorite ? 'currentColor' : 'none'" 导致：
             未收藏 → primary='none' → 描边与填充全 none → 图标彻底消失（实测 stroke/fill 均为 none）；
             已收藏 → 描边有色但 $c1 仍是 none → 只有空心描边、永远不实心。
           theme='filled' 时 $c0/$c1 同为主色，才是真正的实心星。 -->
      <Star
        :size="16"
        :theme="favorite ? 'filled' : 'outline'"
        :class="favorite ? 'text-accent' : 'text-muted'"
      />
    </button>
    <!-- 方向指示统一使用 icon-park 绘制图标（与「返回首页」一致），不用 ← / → 文字字符 -->
    <div class="glass ml-auto flex items-center gap-1 rounded-lg p-1">
      <button
        class="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:text-content disabled:opacity-30"
        :disabled="!prev"
        :title="t('node.prevNode')"
        @click="prev && goNode(prev.id)"
      >
        <ArrowLeft :size="16" />
      </button>
      <select
        :value="currentId"
        class="max-w-40 cursor-pointer rounded-md border-none bg-transparent px-1 py-0.5 text-sm text-content outline-none"
        :title="t('node.switchNode')"
        @change="goNode(($event.target as HTMLSelectElement).value)"
      >
        <option v-for="n in nodes" :key="n.id" :value="n.id" style="color: var(--text-primary); background: var(--bg-primary)">{{ n.name }}</option>
      </select>
      <button
        class="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:text-content disabled:opacity-30"
        :disabled="!next"
        :title="t('node.nextNode')"
        @click="next && goNode(next.id)"
      >
        <ArrowRight :size="16" />
      </button>
    </div>
  </div>
</template>
