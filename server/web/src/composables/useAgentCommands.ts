// 后台节点详情·安装/修改命令与令牌（2026-12-09 从 AgentDetailView.vue 拆出，行为原样搬移）。
import { ref, type ComputedRef } from 'vue';
import { adminApi } from '../services/adminApi';
import { t } from './useI18n';
import { apiErrorMessage } from '../utils/apiError';
import type { InstallCommands, ModifyCommands } from '../services/types';

export interface AgentCommandsOptions {
  onMessage: (v: string) => void;
  onError: (v: string) => void;
}

export function useAgentCommands(agentId: ComputedRef<string>, opts: AgentCommandsOptions) {
  const commands = ref<{ install?: InstallCommands; modify?: ModifyCommands }>({});
  const commandProbeTargets = ref('');
  const newToken = ref('');
  const showToken = ref(false);

  async function fetchCommands() {
    try {
      const res = await adminApi.getCommands(agentId.value, commandProbeTargets.value || undefined);
      commands.value = { install: res.install, modify: res.modify };
    } catch (e) {
      opts.onError(apiErrorMessage(e, 'agent.loadCmdsFailed'));
    }
  }

  async function resetToken() {
    if (!confirm(t('agent.resetConfirm'))) return;
    opts.onError('');
    opts.onMessage('');
    try {
      const res = await adminApi.resetToken(agentId.value);
      newToken.value = res.token;
      commands.value = { ...commands.value, install: res.install };
      opts.onMessage(t('agent.tokenReset'));
    } catch (e) {
      opts.onError(apiErrorMessage(e, 'agent.resetFailed'));
    }
  }

  function copy(text: string) {
    navigator.clipboard.writeText(text).then(() => {
      opts.onMessage(t('common.copied'));
      setTimeout(() => opts.onMessage(''), 2000);
    });
  }

  return { commands, commandProbeTargets, newToken, showToken, fetchCommands, resetToken, copy };
}
