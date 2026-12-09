<script setup lang="ts">
// 后台节点详情·单节点 AI 分析入口卡（2026-12-09 从 AgentDetailView.vue 拆出）。
import { ref } from 'vue';
import { t } from '../../../composables/useI18n';
import AiNodeAnalysisDialog from '../../ai/AiNodeAnalysisDialog.vue';

interface Props {
  agentId: string;
  agentName?: string;
}

defineProps<Props>();

const showNodeDialog = ref(false);
</script>

<template>
  <div class="glass p-6">
    <div class="flex items-center justify-between">
      <h2 class="text-lg font-semibold">{{ t('ai.analyzeNode') }}</h2>
      <button
        class="rounded-lg bg-sky-600 px-3 py-1 text-sm font-medium text-white hover:bg-sky-500"
        @click="showNodeDialog = true"
      >{{ t('ai.analyzeNode') }}</button>
    </div>
    <p class="mt-2 text-xs text-muted">{{ t('ai.analyzeNodeHint') }}</p>

    <AiNodeAnalysisDialog
      v-if="showNodeDialog"
      :agent-id="agentId"
      :agent-name="agentName"
      @close="showNodeDialog = false"
    />
  </div>
</template>
