// 后台节点详情·命令与令牌：预览刷新、令牌重置（含确认与错误）、复制提示。
import { describe, expect, it, vi } from 'vitest';

const apiMock = vi.hoisted(() => ({
  getCommands: vi.fn(),
  resetToken: vi.fn(),
}));

vi.mock('../services/adminApi', () => ({ adminApi: apiMock }));

async function setup() {
  vi.resetModules();
  vi.clearAllMocks();
  const [{ computed }, mod] = await Promise.all([import('vue'), import('./useAgentCommands')]);
  const onMessage = vi.fn();
  const onError = vi.fn();
  const api = mod.useAgentCommands(computed(() => 'a'), { onMessage, onError });
  return { api, onMessage, onError };
}

describe('useAgentCommands', () => {
  it('fetchCommands：无预览目标时传 undefined，并写入安装/修改命令', async () => {
    const { api } = await setup();
    apiMock.getCommands.mockResolvedValue({ install: { native_cmd: 'x' }, modify: { linux_cmd: 'y' } });
    await api.fetchCommands();
    expect(apiMock.getCommands).toHaveBeenCalledWith('a', undefined);
    expect(api.commands.value.install).toEqual({ native_cmd: 'x' });
    expect(api.commands.value.modify).toEqual({ linux_cmd: 'y' });
  });

  it('fetchCommands：预览目标非空时透传', async () => {
    const { api } = await setup();
    api.commandProbeTargets.value = 'CM:1.1.1.1';
    apiMock.getCommands.mockResolvedValue({ install: {}, modify: {} });
    await api.fetchCommands();
    expect(apiMock.getCommands).toHaveBeenCalledWith('a', 'CM:1.1.1.1');
  });

  it('fetchCommands 失败走错误回调', async () => {
    const { api, onError } = await setup();
    apiMock.getCommands.mockRejectedValue(new Error('boom'));
    await api.fetchCommands();
    expect(onError).toHaveBeenCalledWith('boom');
  });

  it('resetToken：取消确认时不发请求', async () => {
    const { api } = await setup();
    vi.stubGlobal('confirm', vi.fn(() => false));
    await api.resetToken();
    expect(apiMock.resetToken).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('resetToken：成功只替换安装命令，保留修改命令', async () => {
    const { api, onMessage } = await setup();
    vi.stubGlobal('confirm', vi.fn(() => true));
    api.commands.value = { install: { native_cmd: 'old' }, modify: { linux_cmd: 'keep' } };
    apiMock.resetToken.mockResolvedValue({ token: 'tk', install: { native_cmd: 'new' } });
    await api.resetToken();
    expect(api.newToken.value).toBe('tk');
    expect(api.commands.value.install).toEqual({ native_cmd: 'new' });
    expect(api.commands.value.modify).toEqual({ linux_cmd: 'keep' });
    expect(onMessage).toHaveBeenCalledWith('agent.tokenReset');
    vi.unstubAllGlobals();
  });

  it('resetToken 失败走错误回调', async () => {
    const { api, onError } = await setup();
    vi.stubGlobal('confirm', vi.fn(() => true));
    apiMock.resetToken.mockRejectedValue(new Error('denied'));
    await api.resetToken();
    expect(onError).toHaveBeenCalledWith('denied');
    vi.unstubAllGlobals();
  });

  it('copy：写入剪贴板并提示，2 秒后清空提示', async () => {
    const { api, onMessage } = await setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    vi.useFakeTimers();
    api.copy('hello');
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith('hello');
    expect(onMessage).toHaveBeenCalledWith('common.copied');
    vi.advanceTimersByTime(2000);
    expect(onMessage).toHaveBeenLastCalledWith('');
    vi.useRealTimers();
  });
});
