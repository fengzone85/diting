// 首页分组 / 快捷统计 / 筛选 / 布局偏好：本地存储、作用域、计数与回落逻辑。
import { describe, expect, it, vi } from 'vitest';
import type { Agent, PublicMeta } from '../services/types';
import type { QuickStat } from './useHomeFilters';

const apiMock = vi.hoisted(() => ({
  overview: vi.fn(),
  agents: vi.fn(),
  meta: vi.fn(),
  sparklines: vi.fn(),
  visitor: vi.fn(),
  saveOrder: vi.fn(),
}));

vi.mock('../services/publicApi', () => ({ publicApi: apiMock }));

function agent(id: string, extra: Record<string, unknown> = {}): Agent {
  return { id, name: id, ...extra } as unknown as Agent;
}

function stat(key: string, filterable?: boolean): QuickStat {
  return { key, label: key, count: 0, filterable };
}

async function load(opts: {
  agents?: Agent[];
  meta?: Partial<PublicMeta>;
  stored?: Record<string, string>;
} = {}) {
  vi.resetModules();
  localStorage.clear();
  for (const [k, v] of Object.entries(opts.stored || {})) localStorage.setItem(k, v);
  const [app, { nextTick }, mod] = await Promise.all([
    import('./useApp'),
    import('vue'),
    import('./useHomeFilters'),
  ]);
  app.state.agents = opts.agents || [];
  app.state.meta = { ...(opts.meta || {}) } as unknown as PublicMeta;
  return { app, filters: mod.useHomeFilters(), nextTick };
}

describe('useHomeFilters', () => {
  it('分组默认 all，切换写本地存储，scopedAgents 跟随分组', async () => {
    const agents = [
      agent('a', { group: 'g1' }),
      agent('b', { grp: 'g2' }),
      agent('c'),
    ];
    const { filters } = await load({ agents });
    expect(filters.selectedGroup.value).toBe('all');
    expect(filters.scopedAgents.value.map((x) => x.id)).toEqual(['a', 'b', 'c']);

    filters.setGroup('g1');
    expect(filters.selectedGroup.value).toBe('g1');
    expect(localStorage.getItem('diting-group')).toBe('g1');
    expect(filters.scopedAgents.value.map((x) => x.id)).toEqual(['a']);

    filters.setGroup('默认分组');
    expect(filters.scopedAgents.value.map((x) => x.id)).toEqual(['c']);

    const restored = await load({ agents, stored: { 'diting-group': 'g2' } });
    expect(restored.filters.selectedGroup.value).toBe('g2');
    expect(restored.filters.groupFilteredAgents.value.map((x) => x.id)).toEqual(['b']);
  });

  it('卡片尺寸档位映射到网格列数与单卡最大宽度', async () => {
    const { app, filters } = await load();
    const cases: Array<[string, string, string]> = [
      ['mini', 'grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6', '340px'],
      ['compact', 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5', '380px'],
      ['comfortable', 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4', '420px'],
      ['large', 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3', '520px'],
    ];
    for (const [size, cls, width] of cases) {
      app.state.meta = { card_size: size } as unknown as PublicMeta;
      expect(filters.cardSizeClass.value[cls]).toBe(true);
      expect(filters.cardMaxWidth.value).toBe(width);
    }
    // 未知档位：列数不匹配任何档位，最大宽度回退 comfortable
    app.state.meta = { card_size: 'weird' } as unknown as PublicMeta;
    expect(filters.cardSizeClass.value['grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4']).toBe(false);
    expect(filters.cardMaxWidth.value).toBe('420px');
    app.state.meta = null;
    expect(filters.cardMaxWidth.value).toBe('420px');
  });

  it('快捷统计：收藏/总数/离线/高负载/临期', async () => {
    const { app, filters } = await load({
      agents: [
        agent('a', {
          online: true, cpu_percent: 90,
          expire_at: new Date(Date.now() + 10 * 864e5).toISOString(),
        }),
        agent('b', { online: false }),
        agent('c'),
      ],
    });
    app.toggleFavoriteNode('a');
    const counts = Object.fromEntries(filters.quickFilters.value.map((q) => [q.key, q.count]));
    expect(counts).toEqual({ fav: 1, total: 3, offline: 2, highload: 1, expiring: 1 });
  });

  it('快捷筛选：再次点击取消，不可筛选项忽略，各分支结果正确', async () => {
    const { filters } = await load({
      agents: [
        agent('a', { online: true, cpu_percent: 90 }),
        agent('b', { online: false }),
        agent('c'),
      ],
    });
    filters.onQuickClick(stat('total', false));
    expect(filters.activeQuick.value).toBeNull();

    filters.onQuickClick(stat('offline'));
    expect(filters.activeQuick.value).toBe('offline');
    expect(filters.filteredAgents.value.map((x) => x.id)).toEqual(['b', 'c']);
    filters.onQuickClick(stat('offline'));
    expect(filters.activeQuick.value).toBeNull();
    expect(filters.filteredAgents.value.map((x) => x.id)).toEqual(['a', 'b', 'c']);

    filters.activeQuick.value = 'fav';
    expect(filters.filteredAgents.value).toEqual([]);
    filters.activeQuick.value = 'highload';
    expect(filters.filteredAgents.value.map((x) => x.id)).toEqual(['a']);
    filters.activeQuick.value = 'expiring';
    expect(filters.filteredAgents.value).toEqual([]);
    filters.activeQuick.value = 'other';
    expect(filters.filteredAgents.value.map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });

  it('分组 Tabs：按搜索后可见数统计，组名排序', async () => {
    const { app, filters } = await load({
      agents: [
        agent('a', { group: 'g2' }),
        agent('b', { group: 'g1' }),
        agent('c', { group: 'g1' }),
      ],
    });
    expect(filters.groupTabs.value).toEqual([
      { key: 'all', label: 'public.allGroups', count: 3 },
      { key: 'g1', label: 'g1', count: 2 },
      { key: 'g2', label: 'g2', count: 1 },
    ]);

    app.setSearch('a');
    // groupedAgents 由 visibleAgents 派生：搜索后 g1 无可见节点，Tabs 不再列出该组
    expect(filters.groupTabs.value).toEqual([
      { key: 'all', label: 'public.allGroups', count: 1 },
      { key: 'g2', label: 'g2', count: 1 },
    ]);
  });

  it('当前分组在筛选后不存在时回落「全部」', async () => {
    const agents = [agent('a', { group: 'g1' })];
    const { app, filters, nextTick } = await load({ agents });
    filters.setGroup('g1');
    expect(filters.selectedGroup.value).toBe('g1');

    app.state.agents = [];
    await nextTick();
    expect(filters.selectedGroup.value).toBe('all');
  });

  it('离线后置与列表列数：默认值、存储恢复与写回', async () => {
    const { filters } = await load({
      agents: [agent('b', { online: false }), agent('a', { online: true })],
      stored: { 'diting-offline-last': '1', 'diting-list-cols': '2' },
    });
    expect(filters.offlineLast.value).toBe(true);
    expect(filters.listCols.value).toBe(2);
    expect(filters.groupFilteredAgents.value.map((x) => x.id)).toEqual(['a', 'b']);

    filters.toggleOfflineLast();
    expect(filters.offlineLast.value).toBe(false);
    expect(localStorage.getItem('diting-offline-last')).toBe('0');
    expect(filters.groupFilteredAgents.value.map((x) => x.id)).toEqual(['b', 'a']);

    filters.setListCols(1);
    expect(filters.listCols.value).toBe(1);
    expect(localStorage.getItem('diting-list-cols')).toBe('1');
  });
});
