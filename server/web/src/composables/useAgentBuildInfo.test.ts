// 后台节点详情·构建信息：build_tag 回填/脏保护/保存，以及最新版本提示。
import { describe, expect, it, vi } from 'vitest';
import type { Agent } from '../services/types';

const apiMock = vi.hoisted(() => ({
  setAgentBuildTag: vi.fn(),
}));

vi.mock('../services/adminApi', () => ({ adminApi: apiMock }));

const adminMock = vi.hoisted(() => ({ loadAdmin: vi.fn() }));
vi.mock('./useAdmin', () => ({ loadAdmin: adminMock.loadAdmin }));

const publicMock = vi.hoisted(() => ({ version: vi.fn() }));
vi.mock('../services/publicApi', () => ({ publicApi: publicMock }));

function agent(extra: Record<string, unknown> = {}): Agent {
  return { id: 'a', name: 'A', ...extra } as unknown as Agent;
}

async function setup(initial: Agent = agent()) {
  vi.resetModules();
  vi.clearAllMocks();
  adminMock.loadAdmin.mockResolvedValue(undefined);
  const container: { agents: Agent[] } = { agents: [initial] };
  const [{ computed }, mod] = await Promise.all([import('vue'), import('./useAgentBuildInfo')]);
  const onMessage = vi.fn();
  const onError = vi.fn();
  const api = mod.useAgentBuildInfo(
    computed(() => 'a'),
    computed(() => container.agents.find((x) => x.id === 'a')),
    { onMessage, onError },
  );
  return { api, onMessage, onError, container, vue: await import('vue') };
}

describe('useAgentBuildInfo', () => {
  it('回填 build_tag；脏标志保护正在输入的标签', async () => {
    const { api, container, vue } = await setup(agent({ build_tag: 'official' }));
    expect(api.buildTag.value).toBe('official');

    api.buildTag.value = 'custom-x';
    api.buildTagDirty.value = true;
    container.agents = [agent({ build_tag: 'other' })];
    await vue.nextTick();
    expect(api.buildTag.value).toBe('custom-x');
  });

  it('保存：去除首尾空格、清脏标志、刷新并 2 秒后清空提示', async () => {
    const { api, onMessage } = await setup();
    vi.useFakeTimers();
    apiMock.setAgentBuildTag.mockResolvedValue({});
    api.buildTag.value = '  custom  ';
    api.buildTagDirty.value = true;
    await api.saveBuildTag();

    expect(apiMock.setAgentBuildTag).toHaveBeenCalledWith('a', 'custom');
    expect(adminMock.loadAdmin).toHaveBeenCalledTimes(1);
    expect(api.buildTagDirty.value).toBe(false);
    expect(api.buildTagBusy.value).toBe(false);
    expect(onMessage).toHaveBeenCalledWith('agent.buildTagSaved');
    vi.advanceTimersByTime(2000);
    expect(onMessage).toHaveBeenLastCalledWith('');
    vi.useRealTimers();
  });

  it('保存失败走错误回调并复位 busy', async () => {
    const { api, onError } = await setup();
    apiMock.setAgentBuildTag.mockRejectedValue(new Error('nope'));
    await api.saveBuildTag();
    expect(onError).toHaveBeenCalledWith('nope');
    expect(api.buildTagBusy.value).toBe(false);
  });

  it('loadLatest：优先 agent_latest，其次 data.agent_latest，失败清空', async () => {
    const { api } = await setup(agent({ version: 'v1.1.0' }));
    publicMock.version.mockResolvedValue({ agent_latest: 'agent-go-v1.1.6' });
    api.loadLatest();
    await Promise.resolve();
    await Promise.resolve();
    expect(api.agentLatest.value).toBe('agent-go-v1.1.6');
    expect(api.versionOutdated.value).toBe(true);

    publicMock.version.mockResolvedValue({ data: { agent_latest: 'v1.1.0' } });
    api.loadLatest();
    await Promise.resolve();
    await Promise.resolve();
    expect(api.agentLatest.value).toBe('v1.1.0');
    expect(api.versionOutdated.value).toBe(false);

    publicMock.version.mockRejectedValue(new Error('offline'));
    api.loadLatest();
    await Promise.resolve();
    await Promise.resolve();
    expect(api.agentLatest.value).toBe('');
    expect(api.versionOutdated.value).toBe(false);
  });
});
