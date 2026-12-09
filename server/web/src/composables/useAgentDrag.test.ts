// 首页拖拽排序：拖拽态维护、over 高亮、落位写回 reorderAgents 的边界处理。
import { describe, expect, it, vi } from 'vitest';
import type { Agent } from '../services/types';

const apiMock = vi.hoisted(() => ({
  overview: vi.fn(),
  agents: vi.fn(),
  meta: vi.fn(),
  sparklines: vi.fn(),
  visitor: vi.fn(),
  saveOrder: vi.fn(),
}));

vi.mock('../services/publicApi', () => ({ publicApi: apiMock }));

function agent(id: string): Agent {
  return { id, name: id } as Agent;
}

function dragEvent() {
  const dataTransfer = { effectAllowed: '', setData: vi.fn() };
  const e = { preventDefault: vi.fn(), dataTransfer } as unknown as DragEvent;
  return { e, dataTransfer };
}

async function load(agents: Agent[]) {
  vi.resetModules();
  localStorage.clear();
  apiMock.saveOrder.mockResolvedValue({ ok: true });
  const [app, mod] = await Promise.all([import('./useApp'), import('./useAgentDrag')]);
  app.state.agents = agents;
  return { app, drag: mod.useAgentDrag() };
}

describe('useAgentDrag', () => {
  it('onDragStart 记录拖拽源并写入 dataTransfer，setData 抛错被吞', async () => {
    const { drag } = await load([agent('a')]);
    const { e, dataTransfer } = dragEvent();
    drag.onDragStart(agent('a'), e);
    expect(drag.dragId.value).toBe('a');
    expect(dataTransfer.effectAllowed).toBe('move');
    expect(dataTransfer.setData).toHaveBeenCalledWith('text/plain', 'a');

    const broken = dragEvent();
    broken.dataTransfer.setData.mockImplementation(() => { throw new Error('blocked'); });
    expect(() => drag.onDragStart(agent('a'), broken.e)).not.toThrow();
    expect(drag.dragId.value).toBe('a');
  });

  it('onDragEnd 清空拖拽态', async () => {
    const { drag } = await load([agent('a')]);
    drag.dragId.value = 'a';
    drag.dragOverId.value = 'b';
    drag.onDragEnd();
    expect(drag.dragId.value).toBeNull();
    expect(drag.dragOverId.value).toBeNull();
  });

  it('onDragOver 阻止默认行为，自身与无拖拽源不高亮', async () => {
    const { drag } = await load([agent('a'), agent('b')]);
    const { e } = dragEvent();

    drag.onDragOver(agent('a'), e);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(drag.dragOverId.value).toBeNull();

    drag.dragId.value = 'a';
    drag.onDragOver(agent('a'), e);
    expect(drag.dragOverId.value).toBeNull();

    drag.onDragOver(agent('b'), e);
    expect(drag.dragOverId.value).toBe('b');
  });

  it('onDrop 落位后写回顺序并清空拖拽态', async () => {
    const { drag, app } = await load([agent('a'), agent('b'), agent('c')]);
    drag.dragId.value = 'a';
    drag.dragOverId.value = 'c';
    drag.onDrop(agent('c'), dragEvent().e);

    expect(JSON.parse(localStorage.getItem('diting-order') || '[]')).toEqual(['b', 'c', 'a']);
    expect(apiMock.saveOrder).toHaveBeenCalledWith(['b', 'c', 'a']);
    // localOrder 是模块级普通变量（非响应式），visibleAgents 的即时刷新依赖后续响应式更新；
    // 这里只断言写回链路，与拆分前行为一致。
    expect(app.state.agents.map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(drag.dragId.value).toBeNull();
    expect(drag.dragOverId.value).toBeNull();
  });

  it('onDrop 无拖拽源 / 拖到自身时不写回', async () => {
    const { drag } = await load([agent('a'), agent('b')]);

    drag.onDrop(agent('a'), dragEvent().e);
    expect(apiMock.saveOrder).not.toHaveBeenCalled();

    drag.dragId.value = 'a';
    drag.onDrop(agent('a'), dragEvent().e);
    expect(apiMock.saveOrder).not.toHaveBeenCalled();
  });

  it('onDrop 源或目标不在可见列表时忽略', async () => {
    const { drag } = await load([agent('a'), agent('b')]);

    drag.dragId.value = 'ghost';
    drag.onDrop(agent('a'), dragEvent().e);
    expect(apiMock.saveOrder).not.toHaveBeenCalled();

    drag.dragId.value = 'a';
    drag.onDrop(agent('ghost'), dragEvent().e);
    expect(apiMock.saveOrder).not.toHaveBeenCalled();
  });
});
