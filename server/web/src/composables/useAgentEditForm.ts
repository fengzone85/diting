// 后台节点详情·编辑表单（2026-12-09 从 AgentDetailView.vue 拆出，行为原样搬移）。
// 关键不变量：formDirty 为 true 时不再用轮询回来的数据覆盖表单；回填期间屏蔽深度 watch 置脏。
import { ref, watch, type ComputedRef } from 'vue';
import { adminApi } from '../services/adminApi';
import { loadAdmin } from './useAdmin';
import { t } from './useI18n';
import type { Agent, HardwareProfile } from '../services/types';
import { normalizeMonthRotate, toAgentForm } from '../utils/agentAdmin';

export interface AgentEditFormOptions {
  /** 读取硬件档案子组件的当前值（保存时随表单一起提交） */
  getHardware: () => HardwareProfile | undefined;
  /** 回填/清空时重置硬件档案子组件 */
  onHardwareReset: (hw?: HardwareProfile) => void;
  /** 回填时同步「命令预览探针目标」输入 */
  onProbeTargets: (v: string) => void;
  onMessage: (v: string) => void;
  onError: (v: string) => void;
  /** 保存成功并刷新 loadAdmin 后执行（用于刷新命令预览） */
  onSaved?: () => Promise<void> | void;
}

export function useAgentEditForm(
  agentId: ComputedRef<string>,
  agent: ComputedRef<Agent | undefined>,
  opts: AgentEditFormOptions,
) {
  const form = ref<Partial<Agent>>({});
  // 到期时间「长期」：勾选即清空到期日（对齐参考面板，长期 = 不设过期时间）
  const longTerm = ref(false);
  const saving = ref(false);

  // 用户是否已修改过表单（脏标志）。为 true 时不再用轮询回来的数据覆盖表单，
  // 避免 10s 自动刷新把正在编辑的输入清空（双保险，第一道是页面 onMounted 的 setAutoRefreshPaused）。
  const formDirty = ref(false);

  // 回填中标志：resetForm 自身会改写 form，需屏蔽它触发的 watch，否则刚回填就被判为「已编辑」
  let backfilling = false;

  function resetForm(src?: Agent) {
    backfilling = true;
    try {
      if (!src) {
        form.value = {};
        opts.onHardwareReset(undefined);
      } else {
        form.value = toAgentForm(src);
        opts.onHardwareReset(src.hardware);
        opts.onProbeTargets(src.probe_targets || '');
        longTerm.value = !(src.expire_at || '');
      }
      formDirty.value = false; // 回填后视为「未编辑」
    } finally {
      backfilling = false;
    }
  }

  function setMonthRotate(v: string | number | boolean | undefined) {
    form.value.month_rotate = normalizeMonthRotate(v);
  }

  function onHardwareChange() {
    if (backfilling) return;
    formDirty.value = true;
  }

  // agent 变化（含 10s 轮询替换 state.agents 产生的新对象引用）时回填表单。
  // 若用户已编辑过则跳过，保护未保存的输入。
  watch(agent, (a) => {
    if (formDirty.value) return;
    resetForm(a);
  }, { immediate: true });

  // 深度监听表单：任何用户输入都置脏（无需在每个 v-model 上挂事件，避免遗漏）
  watch(form, () => {
    if (backfilling) return;
    formDirty.value = true;
  }, { deep: true });

  async function save() {
    saving.value = true;
    opts.onMessage('');
    opts.onError('');
    try {
      await adminApi.updateAgent(agentId.value, {
        ...form.value,
        // 长期 = 无到期日；否则用表单里的日期
        expire_at: longTerm.value ? '' : (form.value.expire_at || ''),
        // 硬件档案随主表单一起保存（未填写/手填为空的字段会被服务端省略）
        hardware: opts.getHardware() || {},
      });
      opts.onMessage(t('agent.saved'));
      await loadAdmin();
      await opts.onSaved?.();
    } catch (e) {
      opts.onError((e as Error).message || t('agent.saveFailed'));
    } finally {
      saving.value = false;
    }
  }

  async function renew() {
    opts.onError('');
    opts.onMessage('');
    try {
      const res = await adminApi.renewAgent(agentId.value);
      form.value.expire_at = res.expire_at;
      await loadAdmin();
      opts.onMessage(t('agent.renewed', { date: res.expire_at }));
    } catch (e) {
      opts.onError((e as Error).message || t('agent.renewFailed'));
    }
  }

  return { form, longTerm, formDirty, saving, resetForm, setMonthRotate, onHardwareChange, save, renew };
}
