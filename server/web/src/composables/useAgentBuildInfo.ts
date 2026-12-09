// 后台节点详情·构建信息与版本提示（2026-12-09 从 AgentDetailView.vue 拆出，行为原样搬移）。
// build_tag 由管理员手动标注（'custom' 或自由标签）：服务端不自动判定「是否官方构建」。
import { computed, ref, watch, type ComputedRef } from 'vue';
import { adminApi } from '../services/adminApi';
import { loadAdmin } from './useAdmin';
import { t } from './useI18n';
import { apiErrorMessage } from '../utils/apiError';
import { isOlderVersion } from '../utils/version';
import { publicApi } from '../services/publicApi';
import type { Agent } from '../services/types';

export interface AgentBuildInfoOptions {
  onMessage: (v: string) => void;
  onError: (v: string) => void;
}

export function useAgentBuildInfo(
  agentId: ComputedRef<string>,
  agent: ComputedRef<Agent | undefined>,
  opts: AgentBuildInfoOptions,
) {
  const buildTag = ref('');
  const buildTagDirty = ref(false);
  const buildTagBusy = ref(false);

  // S5.3-4：受控端最新 Release tag，用于「有新版本」提示（服务端 6h 缓存，失败静默）
  const agentLatest = ref('');
  // 只有**确实低于**线上最新发布版才提示「有新版本」（详见 utils/version.ts 的说明）。
  const versionOutdated = computed(() => isOlderVersion(agent.value?.version || '', agentLatest.value));

  watch(agent, (a) => {
    // 10s 轮询会替换 state.agents 的对象引用；用户正在输入时不覆盖（脏标志保护）。
    if (buildTagDirty.value) return;
    buildTag.value = a?.build_tag || '';
  }, { immediate: true });

  async function saveBuildTag() {
    buildTagBusy.value = true;
    try {
      await adminApi.setAgentBuildTag(agentId.value, buildTag.value.trim());
      buildTagDirty.value = false;
      await loadAdmin();
      opts.onMessage(t('agent.buildTagSaved'));
      setTimeout(() => opts.onMessage(''), 2000);
    } catch (e) {
      opts.onError(apiErrorMessage(e, 'agent.buildTagSaveFailed'));
    } finally {
      buildTagBusy.value = false;
    }
  }

  function loadLatest() {
    publicApi.version()
      .then((info) => { agentLatest.value = info.agent_latest || info.data?.agent_latest || ''; })
      .catch(() => { agentLatest.value = ''; });
  }

  return { buildTag, buildTagDirty, buildTagBusy, saveBuildTag, agentLatest, versionOutdated, loadLatest };
}
