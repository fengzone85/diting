// 首页总览卡纯函数：平均值、悬浮明细截断、字节/速率格式化、多币种分桶。
import { describe, expect, it } from 'vitest';
import type { Agent } from '../services/types';
import {
  avgOf, daysLeft, fmtBytes, fmtRateCompact, fmtTraffic,
  joinCurrencyParts, sumByCurrency, tipList, tipNames, tipTop,
} from './homeFormat';
import { t } from '../composables/useI18n';

function agent(name: string, extra: Record<string, unknown> = {}): Agent {
  return { id: name, name, ...extra } as unknown as Agent;
}

describe('avgOf', () => {
  it('空列表与全无有效值返回 null', () => {
    expect(avgOf([], (a) => a.cpu)).toBeNull();
    expect(avgOf([agent('a'), agent('b', { cpu: undefined })], (a) => a.cpu)).toBeNull();
  });

  it('只统计有限数值，NaN/Infinity 不计入', () => {
    const list = [
      agent('a', { cpu: 10 }),
      agent('b', { cpu: 30 }),
      agent('c', { cpu: Number.NaN }),
      agent('d', { cpu: Number.POSITIVE_INFINITY }),
    ];
    expect(avgOf(list, (a) => a.cpu)).toBe(20);
  });
});

describe('tipList / tipTop / tipNames', () => {
  it('空列表返回 undefined', () => {
    expect(tipList([])).toBeUndefined();
    expect(tipNames([])).toBeUndefined();
    expect(tipTop([], () => null)).toBeUndefined();
  });

  it('不超过 8 条时逐行拼接', () => {
    expect(tipList(['a', 'b'])).toBe('a\nb');
  });

  it('超过 8 条时截断并追加「等 N 台」', () => {
    const rows = Array.from({ length: 9 }, (_, i) => `row${i}`);
    const lines = tipList(rows)!.split('\n');
    expect(lines).toHaveLength(9);
    expect(lines.slice(0, 8)).toEqual(rows.slice(0, 8));
    expect(lines[8]).toBe(t('public.tipMore', { n: 1 }));
  });

  it('tipTop 按数值降序，跳过 null，格式为「名称  值」', () => {
    const list = [
      agent('a', { cpu_percent: 50 }),
      agent('b', { cpu_percent: 90 }),
      agent('c', { cpu_percent: undefined }),
    ];
    const pick = (a: Agent) => (a.cpu_percent != null ? `${a.cpu_percent}%` : null);
    expect(tipTop(list, pick)).toBe('b  90%\na  50%');
  });

  it('tipNames 超过 8 台同样截断', () => {
    const list = Array.from({ length: 10 }, (_, i) => agent(`n${i}`));
    const lines = tipNames(list)!.split('\n');
    expect(lines).toHaveLength(9);
    expect(lines[8]).toBe(t('public.tipMore', { n: 2 }));
  });
});

describe('daysLeft', () => {
  it('无值或非法日期返回 null', () => {
    expect(daysLeft()).toBeNull();
    expect(daysLeft(null)).toBeNull();
    expect(daysLeft('')).toBeNull();
    expect(daysLeft('not-a-date')).toBeNull();
  });

  it('未来向上取整，已过期返回负数', () => {
    expect(daysLeft(Date.now() + 9.5 * 864e5)).toBe(10);
    expect(daysLeft(Date.now() - 2.5 * 864e5)).toBe(-2);
  });
});

describe('格式化', () => {
  it('fmtBytes：0 显示 -，1 位小数', () => {
    expect(fmtBytes(0)).toBe('-');
    expect(fmtBytes(512)).toBe('512.0 B');
    expect(fmtBytes(1536)).toBe('1.5 KB');
    expect(fmtBytes(1024 ** 2)).toBe('1.0 MB');
    expect(fmtBytes(1024 ** 4 * 2.5)).toBe('2.5 TB');
  });

  it('fmtTraffic：非正数归 0 B，2 位小数', () => {
    expect(fmtTraffic(0)).toBe('0 B');
    expect(fmtTraffic(-1)).toBe('0 B');
    expect(fmtTraffic(1024)).toBe('1.00 KB');
    expect(fmtTraffic(1024 ** 2 * 4.12)).toBe('4.12 MB');
  });

  it('fmtRateCompact：无空格单位缩写', () => {
    expect(fmtRateCompact(0)).toBe('0B');
    expect(fmtRateCompact(-1)).toBe('0B');
    expect(fmtRateCompact(1024)).toBe('1.0K');
    expect(fmtRateCompact(1024 ** 2 * 1.2)).toBe('1.2M');
  });
});

describe('多币种汇总', () => {
  it('按币种分桶、跳过非正数、按金额降序并保留 2 位小数', () => {
    const list = [
      agent('a', { price: 100, currency: '$' }),
      agent('b', { price: 50, currency: '$' }),
      agent('c', { price: 200, currency: '¥' }),
      agent('d', { price: 0, currency: '€' }),
      agent('e', { price: -5 }),
      agent('f', { price: Number.NaN }),
    ];
    expect(sumByCurrency(list, (a) => a.price)).toEqual(['¥200.00', '$150.00']);
  });

  it('缺省 currency 归入 ¥', () => {
    const list = [agent('a', { price: 10 }), agent('b', { price: 5, currency: '¥' })];
    expect(sumByCurrency(list, (a) => a.price)).toEqual(['¥15.00']);
  });

  it('joinCurrencyParts：0/1/2 种全列，多于 2 种截断', () => {
    expect(joinCurrencyParts([])).toBe('');
    expect(joinCurrencyParts(['a'])).toBe('a');
    expect(joinCurrencyParts(['a', 'b'])).toBe('a + b');
    expect(joinCurrencyParts(['a', 'b', 'c'])).toBe('a + b …');
  });
});
