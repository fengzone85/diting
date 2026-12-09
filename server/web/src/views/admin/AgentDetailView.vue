<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { adminApi } from '../../services/adminApi';
import { useAdmin, loadAdmin, setAutoRefreshPaused } from '../../composables/useAdmin';
import { t } from '../../composables/useI18n';
import { BILLING_CYCLES, CURRENCIES } from '../../utils/billing';
import { useAgentEditForm } from '../../composables/useAgentEditForm';
import { useAgentCommands } from '../../composables/useAgentCommands';
import { useAgentTrends } from '../../composables/useAgentTrends';
import { useAgentBuildInfo } from '../../composables/useAgentBuildInfo';
import type { Agent, HardwareOptions } from '../../services/types';
import HardwareProfileFields from '../../components/admin/HardwareProfileFields.vue';
import PageShell from '../../components/admin/PageShell.vue';
import AgentBasicInfoCard from '../../components/admin/agent-detail/AgentBasicInfoCard.vue';
import AgentBillingCard from '../../components/admin/agent-detail/AgentBillingCard.vue';
import AgentProbeCard from '../../components/admin/agent-detail/AgentProbeCard.vue';
import AgentCommandsCard from '../../components/admin/agent-detail/AgentCommandsCard.vue';
import AgentTrendCard from '../../components/admin/agent-detail/AgentTrendCard.vue';
import AgentStatusCard from '../../components/admin/agent-detail/AgentStatusCard.vue';
import AgentBuildInfoCard from '../../components/admin/agent-detail/AgentBuildInfoCard.vue';
import AgentAiCard from '../../components/admin/agent-detail/AgentAiCard.vue';

const route = useRoute();
const router = useRouter();
const { state } = useAdmin();

const agentId = computed(() => String(route.params.id));
const agent = computed<Agent | undefined>(() =>
  state.agents.find((a) => a.id === agentId.value)
);

const loading = ref(false);
const message = ref('');
const error = ref('');

// 硬件档案编辑器状态由子组件自持：resetForm 调 reset()，保存时调 value()。
const hwFields = ref<InstanceType<typeof HardwareProfileFields> | null>(null);
const hwOptions = ref<HardwareOptions | null>(null);

// 计费周期与货币选项与「服务器列表账单卡片」共用一份常量
const billingCycles = BILLING_CYCLES;
const currencies = CURRENCIES;

// 调用顺序固定：commands → edit（回填时同步命令预览探针目标）→ trends → build。
const commands = useAgentCommands(agentId, {
  onMessage: (v) => { message.value = v; },
  onError: (v) => { error.value = v; },
});

const edit = useAgentEditForm(agentId, agent, {
  getHardware: () => hwFields.value?.value(),
  onHardwareReset: (hw) => { hwFields.value?.reset(hw); },
  onProbeTargets: (v) => { commands.commandProbeTargets.value = v; },
  onMessage: (v) => { message.value = v; },
  onError: (v) => { error.value = v; },
  onSaved: () => commands.fetchCommands(),
});

const trends = useAgentTrends(agentId);

const build = useAgentBuildInfo(agentId, agent, {
  onMessage: (v) => { message.value = v; },
  onError: (v) => { error.value = v; },
});

const { form, longTerm, saving, resetForm, setMonthRotate, onHardwareChange, renew } = edit;
const {
  commands: cmds, commandProbeTargets, newToken, showToken,
  fetchCommands, resetToken, copy,
} = commands;
const { chartRange, cpuTrend, memTrend, netTrend, chartError, loadMetrics, changeRange } = trends;
const { buildTag, buildTagDirty, buildTagBusy, agentLatest, versionOutdated, saveBuildTag } = build;

// 计费卡通过补丁回传整对象，避免子组件直接改 prop
function patchForm(key: keyof Agent, value: unknown) {
  form.value = { ...form.value, [key]: value };
}
function setLongTerm(v: boolean) { longTerm.value = v; }
function setProbeTargets(v: string) { commandProbeTargets.value = v; }
function setFormProbeTargets(v: string) { patchForm('probe_targets', v); }
function toggleShowToken() { showToken.value = !showToken.value; }
function setBuildTag(v: string) { buildTag.value = v; buildTagDirty.value = true; }

async function remove() {
  if (!confirm(t('agent.deleteConfirm'))) return;
  try {
    await adminApi.deleteAgent(agentId.value);
    await loadAdmin();
    router.push('/admin/agents');
  } catch (e) {
    error.value = (e as Error).message || t('agent.deleteFailed');
  }
}

onMounted(async () => {
  // 本页是编辑表单：进入时暂停全局 10s 自动刷新（与 SettingsView/TemplateView 一致）。
  setAutoRefreshPaused(true);
  loading.value = true;
  try {
    await loadAdmin();
    await fetchCommands();
    await loadMetrics();
    // 候选清单失败不阻塞页面：下拉为空，管理员仍可手填
    try { hwOptions.value = await adminApi.hardwareOptions(); } catch { hwOptions.value = null; }
    build.loadLatest();
  } catch (e) {
    error.value = (e as Error).message || t('common.error');
  } finally {
    loading.value = false;
  }
  // v-if="loading" 的 v-else 分支在 loading=false 后的下一次渲染才挂载，
  // 此时 HardwareProfileFields 的 ref 才可用。首屏 watch(agent) 触发时组件还不存在，
  // 只回填了表单字段；这里补一次硬件档案回填。
  await nextTick();
  hwFields.value?.reset(agent.value?.hardware);
});

onUnmounted(() => {
  // 离开本页恢复自动刷新
  setAutoRefreshPaused(false);
});
</script>

<template>
  <PageShell :title="agent?.name || agentId">
    <template #actions>
      <span
        class="rounded-full px-2 py-0.5 text-xs"
        :class="agent?.online ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'"
      >
        {{ agent?.online ? t('common.online') : t('common.offline') }}
      </span>
      <button class="btn-ghost px-3 py-1.5 text-sm" @click="$router.push('/admin/agents')">← {{ t('agent.back') }}</button>
    </template>

    <div v-if="message" class="mb-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-200">
      {{ message }}
    </div>
    <div v-if="error" class="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-200">
      {{ error }}
    </div>

    <div v-if="loading" class="py-12 text-center text-secondary">{{ t('common.loading') }}</div>

    <div v-else class="grid grid-cols-1 gap-6 xl:grid-cols-3">
      <div class="xl:col-span-2 space-y-6">
        <AgentBasicInfoCard :form="form" :patch="patchForm" />

        <!-- 硬件档案（管理员手工录入；受控端不自动采集） -->
        <div class="glass p-6">
          <h2 class="mb-1 text-lg font-semibold">{{ t('hw.title') }}</h2>
          <p class="mb-4 text-xs leading-relaxed text-muted">{{ t('hw.hint') }}</p>
          <HardwareProfileFields ref="hwFields" :options="hwOptions" @change="onHardwareChange" />
          <p class="mt-3 text-[11px] leading-relaxed text-muted">{{ t('hw.disclaimer') }}</p>
        </div>

        <AgentBillingCard
          :form="form"
          :long-term="longTerm"
          :agent="agent"
          :billing-cycles="billingCycles"
          :currencies="currencies"
          :patch="patchForm"
          :set-month-rotate="setMonthRotate"
          @update:long-term="setLongTerm"
          @renew="renew"
        />

        <AgentProbeCard
          :form="form"
          :saving="saving"
          @update:probe-targets="setFormProbeTargets"
          @save="edit.save"
          @reset="resetForm(agent)"
          @remove="remove"
        />
      </div>

      <div class="space-y-6">
        <AgentCommandsCard
          :commands="cmds"
          :probe-targets="commandProbeTargets"
          :new-token="newToken"
          :show-token="showToken"
          @update:probe-targets="setProbeTargets"
          @toggle-visibility="toggleShowToken"
          @refresh="fetchCommands"
          @copy="copy"
          @reset-token="resetToken"
        />

        <AgentAiCard :agent-id="agentId" :agent-name="agent?.name" />

        <AgentTrendCard
          :range="chartRange"
          :cpu="cpuTrend"
          :mem="memTrend"
          :net="netTrend"
          :error="chartError"
          @change-range="changeRange"
        />

        <AgentStatusCard :agent="agent" :agent-latest="agentLatest" :version-outdated="versionOutdated" />

        <AgentBuildInfoCard
          :agent="agent"
          :build-tag="buildTag"
          :busy="buildTagBusy"
          @update:build-tag="setBuildTag"
          @save="saveBuildTag"
          @copy="copy"
        />
      </div>
    </div>
  </PageShell>
</template>
