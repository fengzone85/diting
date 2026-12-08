import { describe, it, expect } from 'vitest';
import { alignOnTimestamps, bridgeShortGaps, ewmaSmooth } from './latencyAlign';

describe('alignOnTimestamps（P1-10 多序列时间轴对齐）', () => {
  it('两序列时间点不一致时按并集对齐、缺失填 null，不再索引左移', () => {
    const a = { name: 'A', data: [{ t: 1, v: 10 }, { t: 3, v: 30 }] };
    const b = { name: 'B', data: [{ t: 2, v: 20 }, { t: 3, v: 33 }] };
    const out = alignOnTimestamps([a, b]);
    expect(out.labels).toEqual([1, 2, 3]);
    // 修前 A 按索引对齐到 t=1,2 → v=30 错挂到 t=2；现在值与时间戳一一对应
    expect(out.values[0]).toEqual([10, null, 30]);
    expect(out.values[1]).toEqual([null, 20, 33]);
  });

  it('首序列缺点时其余序列不左移', () => {
    const a = { name: 'A', data: [{ t: 5, v: 1 }] };
    const b = { name: 'B', data: [{ t: 4, v: 40 }, { t: 5, v: 50 }] };
    const out = alignOnTimestamps([a, b]);
    expect(out.labels).toEqual([4, 5]);
    expect(out.values[0]).toEqual([null, 1]);
    expect(out.values[1]).toEqual([40, 50]);
  });

  it('空序列与 null 值不破坏对齐', () => {
    const a = { name: 'A', data: [{ t: 2, v: null }, { t: 1, v: 7 }] };
    const b = { name: 'B', data: [] };
    const out = alignOnTimestamps([a, b]);
    expect(out.labels).toEqual([1, 2]);
    expect(out.values[0]).toEqual([7, null]);
    expect(out.values[1]).toEqual([null, null]);
  });
});

describe('bridgeShortGaps（显示层短缺口桥接）', () => {
  it('连续 1 个缺失点按两侧线性插值连接', () => {
    expect(bridgeShortGaps([10, null, 30])).toEqual([10, 20, 30]);
  });

  it('连续 2 个缺失点同样桥接', () => {
    expect(bridgeShortGaps([10, null, null, 40])).toEqual([10, 20, 30, 40]);
  });

  it('连续 3 个缺失点视为真实中断，保持 null', () => {
    expect(bridgeShortGaps([10, null, null, null, 50])).toEqual([10, null, null, null, 50]);
  });

  it('首尾缺口没有双侧参考值，不桥接', () => {
    expect(bridgeShortGaps([null, 10, null])).toEqual([null, 10, null]);
  });

  it('不修改原数组，空序列返回空数组', () => {
    const src = [10, null, 30];
    bridgeShortGaps(src);
    expect(src).toEqual([10, null, 30]);
    expect(bridgeShortGaps([])).toEqual([]);
  });
});

describe('ewmaSmooth（显示层平滑）', () => {
  it('按 alpha 平滑，首点保持原值', () => {
    expect(ewmaSmooth([10, 20, 30], 0.5)).toEqual([10, 15, 22.5]);
  });

  it('缺失点保持 null 并重置平滑状态，不跨缺口补线', () => {
    expect(ewmaSmooth([10, null, 30, 30], 0.5)).toEqual([10, null, 30, 30]);
  });

  it('空序列返回空数组', () => {
    expect(ewmaSmooth([], 0.3)).toEqual([]);
  });
});
