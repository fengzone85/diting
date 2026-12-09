// 后台节点详情·编辑表单：回填、脏标志保护、保存/续费与错误分支。
import { describe, expect, it, vi } from 'vitest';
import type { Agent, HardwareProfile } from '../services/types';

const apiMock = vi.hoisted(() => ({
  updateAgent: vi.fn(),
  renewAgent: vi.fn(),
}));

vi.mock('../services/adminApi', () => ({ adminApi: apiMock }));

const adminMock = vi.hoisted(() => ({ loadAdmin: vi.fn() }));
vi.mock('./useAdmin', () => ({ loadAdmin: adminMock.loadAdmin }));

function agent(extra: Record<string, unknown> = {}): Agent {
  return { id: 'a', name: 'A', ...extra } as unknown as Agent;
}

async function setup(initial: Agent | undefined = agent()) {
  vi.resetModules();
  vi.clearAllMocks();
  apiMock.updateAgent.mockResolvedValue({});
  apiMock.renewAgent.mockResolvedValue({ expire_at: '2026-12-31' });
  adminMock.loadAdmin.mockResolvedValue(undefined);
  const container: { agents: Agent[] } = { agents: initial ? [initial] : [] };
  const [{ computed }, mod] = await Promise.all([import('vue'), import('./useAgentEditForm')]);
  const opts = {
    getHardware: vi.fn(() => ({}) as HardwareProfile),
    onHardwareReset: vi.fn(),
    onProbeTargets: vi.fn(),
    onMessage: vi.fn(),
    onError: vi.fn(),
    onSaved: vi.fn(),
  };
  const api = mod.useAgentEditForm(
    computed(() => 'a'),
    computed(() => container.agents.find((x) => x.id === 'a')),
    opts,
  );
  return { api, opts, container, vue: await import('vue') };
}

describe('useAgentEditForm', () => {
  it('初始回填表单、同步探针预览与硬件档案，脏标志为 false', async () => {
    const src = agent({
      name: 'N', expire_at: '2026-01-01', probe_targets: 'CM:1.1.1.1',
      hardware: { cpu_vendor: { src: 'custom', value: 'x' } },
    });
    const { api, opts } = await setup(src);
    expect(api.form.value.name).toBe('N');
    expect(api.form.value.expire_at).toBe('2026-01-01');
    expect(api.longTerm.value).toBe(false);
    expect(api.formDirty.value).toBe(false);
    expect(opts.onProbeTargets).toHaveBeenCalledWith('CM:1.1.1.1');
    expect(opts.onHardwareReset).toHaveBeenCalledWith(src.hardware);
  });

  it('无到期日视为长期；空探针目标同步为空串', async () => {
    const { api, opts } = await setup(agent({ expire_at: '', probe_targets: undefined }));
    expect(api.longTerm.value).toBe(true);
    expect(opts.onProbeTargets).toHaveBeenCalledWith('');
  });

  it('编辑后轮询替换 agent 不覆盖表单', async () => {
    const { api, container, vue } = await setup(agent({ name: 'A' }));
    api.form.value.name = 'edited';
    await vue.nextTick();
    expect(api.formDirty.value).toBe(true);

    container.agents = [agent({ name: 'B' })];
    await vue.nextTick();
    expect(api.form.value.name).toBe('edited');
  });

  it('回填期间硬件变更不置脏，回填结束后置脏', async () => {
    const { api, opts } = await setup(agent({ name: 'A' }));
    opts.onHardwareReset.mockImplementation(() => { api.onHardwareChange(); });
    api.resetForm(agent({ name: 'B' }));
    expect(api.form.value.name).toBe('B');
    expect(api.formDirty.value).toBe(false);

    api.onHardwareChange();
    expect(api.formDirty.value).toBe(true);
  });

  it('resetForm 清空时同步清空硬件档案', async () => {
    const { api, opts } = await setup(agent({ name: 'A' }));
    opts.onHardwareReset.mockClear();
    api.resetForm(undefined);
    expect(api.form.value).toEqual({});
    expect(opts.onHardwareReset).toHaveBeenCalledWith(undefined);
  });

  it('setMonthRotate 归一化空值与数字', async () => {
    const { api } = await setup();
    api.setMonthRotate('');
    expect(api.form.value.month_rotate).toBeNull();
    api.setMonthRotate('15');
    expect(api.form.value.month_rotate).toBe(15);
  });

  it('保存：长期勾选提交空到期日，硬件随表单提交并刷新命令', async () => {
    const { api, opts } = await setup(agent({ expire_at: '2026-01-01' }));
    api.longTerm.value = true;
    await api.save();

    expect(apiMock.updateAgent).toHaveBeenCalledWith('a', expect.objectContaining({
      expire_at: '',
      hardware: {},
    }));
    expect(adminMock.loadAdmin).toHaveBeenCalledTimes(1);
    expect(opts.onSaved).toHaveBeenCalledTimes(1);
    expect(opts.onMessage).toHaveBeenCalledWith('agent.saved');
    expect(api.saving.value).toBe(false);
  });

  it('保存：非长期时保留表单日期', async () => {
    const { api } = await setup(agent({ expire_at: '2026-01-01' }));
    api.longTerm.value = false;
    api.form.value.expire_at = '2026-05-05';
    await api.save();
    expect(apiMock.updateAgent).toHaveBeenCalledWith('a', expect.objectContaining({ expire_at: '2026-05-05' }));
  });

  it('保存失败：优先原始错误信息，无信息时用兜底文案', async () => {
    const { api, opts } = await setup();
    apiMock.updateAgent.mockRejectedValueOnce(new Error('boom'));
    await api.save();
    expect(opts.onError).toHaveBeenCalledWith('boom');
    expect(api.saving.value).toBe(false);

    apiMock.updateAgent.mockRejectedValueOnce({});
    await api.save();
    expect(opts.onError).toHaveBeenLastCalledWith('agent.saveFailed');
  });

  it('续费：成功写回到期日，失败走错误回调', async () => {
    const { api, opts } = await setup();
    await api.renew();
    expect(api.form.value.expire_at).toBe('2026-12-31');
    expect(opts.onMessage).toHaveBeenCalledWith('agent.renewed');

    apiMock.renewAgent.mockRejectedValueOnce(new Error('no'));
    await api.renew();
    expect(opts.onError).toHaveBeenCalledWith('no');
  });
});
