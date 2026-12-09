// 后台节点详情·趋势：范围切换、数据映射与错误文案。
import { describe, expect, it, vi } from 'vitest';

const apiMock = vi.hoisted(() => ({
  metrics: vi.fn(),
}));

vi.mock('../services/adminApi', () => ({ adminApi: apiMock }));

async function setup() {
  vi.resetModules();
  vi.clearAllMocks();
  const [{ computed }, mod] = await Promise.all([import('vue'), import('./useAgentTrends')]);
  const api = mod.useAgentTrends(computed(() => 'a'));
  return { api };
}

describe('useAgentTrends', () => {
  it('loadMetrics：默认 6h，把 metrics 行映射到 cpu/mem/net', async () => {
    const { api } = await setup();
    apiMock.metrics.mockResolvedValue([
      { ts: 1, cpu: 10, mem_pct: 20, net_rx_rate: 1024, net_tx_rate: 1024 },
    ]);
    await api.loadMetrics();
    expect(apiMock.metrics).toHaveBeenCalledWith('a', '6h');
    expect(api.cpuTrend.value).toEqual([{ t: 1, v: 10 }]);
    expect(api.memTrend.value).toEqual([{ t: 1, v: 20 }]);
    expect(api.netTrend.value).toEqual([{ t: 1, v: 2 / 1024 }]);
    expect(api.chartError.value).toBe('');
  });

  it('changeRange：切换范围后按新范围请求', async () => {
    const { api } = await setup();
    apiMock.metrics.mockResolvedValue([]);
    await api.changeRange('30d');
    expect(api.chartRange.value).toBe('30d');
    expect(apiMock.metrics).toHaveBeenCalledWith('a', '30d');
  });

  it('loadMetrics 失败写入错误文案并清空旧错误', async () => {
    const { api } = await setup();
    api.chartError.value = 'old';
    apiMock.metrics.mockRejectedValue(new Error('down'));
    await api.loadMetrics();
    expect(api.chartError.value).toContain('agent.trendFailed');
    expect(api.cpuTrend.value).toEqual([]);
  });
});
