// 首页分组计费：按分组重算原币聚合、缺汇率不计入、访客显示币种换算与悬浮明细。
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

function agent(id: string, extra: Record<string, unknown> = {}): Agent {
  return { id, name: id, ...extra } as unknown as Agent;
}

function billingOf(partial: Record<string, unknown> = {}) {
  return {
    base_currency: 'CNY',
    base_currency_code: 'CNY',
    base_symbol: '¥',
    fx_updated_at: 0,
    total_value: 0,
    remaining_value: 0,
    monthly_cost: 0,
    by_currency: {},
    missing: [],
    ...partial,
  };
}

async function load(
  billing: Record<string, unknown> | null,
  agents: Agent[] = [],
  opts: { stored?: string } = {},
) {
  vi.resetModules();
  localStorage.clear();
  if (opts.stored) localStorage.setItem('diting.display_currency', opts.stored);
  const app = await import('./useApp');
  app.state.overview = (billing ? { billing: billingOf(billing) } : null) as never;
  app.state.agents = agents;
  const [{ computed }, mod, i18n] = await Promise.all([
    import('vue'),
    import('./useHomeBilling'),
    import('./useI18n'),
  ]);
  return { app, mod, i18n, computed };
}

describe('useHomeBilling', () => {
  it('无服务端 billing：汇总为 null，金额与明细均回退', async () => {
    const { mod, computed, app } = await load(null, [agent('a', { price: 10 })]);
    const b = mod.useHomeBilling(computed(() => app.state.agents));
    expect(b.scopedBilling.value).toBeNull();
    expect(b.billingMoney('total_value')).toBeNull();
    expect(b.billingTitle('total_value')).toBeUndefined();
  });

  it('分组内按币种聚合，按服务端汇率折算三项金额', async () => {
    const agents = [
      agent('a', { price: 100, currency: '$', remaining_value: 50, monthly_cost: 10 }),
      agent('b', { price: 200, currency: '¥', monthly_cost: 20 }),
      agent('c', { price: 0 }),
      agent('d', { price: -1 }),
    ];
    const { mod, computed, app } = await load({
      by_currency: {
        USD: { symbol: '$', rate: 7 },
        CNY: { symbol: '¥', rate: 1 },
      },
    }, agents);
    const b = mod.useHomeBilling(computed(() => app.state.agents));

    expect(b.scopedBilling.value?.total_value).toBe(900);
    expect(b.scopedBilling.value?.remaining_value).toBe(350);
    expect(b.scopedBilling.value?.monthly_cost).toBe(90);
    expect(b.billingMoney('total_value')).toBe('¥900.00');
    expect(b.billingMoney('monthly_cost')).toBe('¥90.00');
    // 汇率 1 的币种不显示 ×rate，非 1 的显示换算过程
    expect(b.billingTitle('monthly_cost')!.split('\n')).toEqual([
      '$10.00 ×7 → ¥70.00',
      '¥20.00',
    ]);
  });

  it('缺汇率的币种不计入总额，明细标注未折算并提示汇率时间', async () => {
    const fxAt = 1730000000000;
    const { mod, computed, app, i18n } = await load({
      fx_updated_at: fxAt,
      by_currency: {},
    }, [agent('a', { currency: 'JPY', price: 1000, monthly_cost: 100 })]);
    const b = mod.useHomeBilling(computed(() => app.state.agents));

    expect(b.scopedBilling.value?.monthly_cost).toBe(0);
    expect(b.scopedBilling.value?.missing).toEqual(['JPY']);
    expect(b.billingMoney('monthly_cost')).toBeNull();

    const lines = b.billingTitle('monthly_cost')!.split('\n');
    expect(lines[0]).toBe('JPY100.00（未折算）');
    expect(lines[1]).toBe(i18n.t('public.fxMissing', { n: 1 }));
    expect(lines[2]).toBe(i18n.t('public.fxBasis', { time: new Date(fxAt).toLocaleString() }));
  });

  it('访客显示币种：金额按 display_rates 换算，明细附换算依据', async () => {
    const { mod, computed, app, i18n } = await load({
      by_currency: {
        USD: { symbol: '$', rate: 7 },
        CNY: { symbol: '¥', rate: 1 },
      },
      display_rates: { USD: 0.14 },
    }, [agent('a', { price: 100, currency: '$', remaining_value: 50, monthly_cost: 10 })]);
    const { useDisplayCurrency } = await import('./useDisplayCurrency');
    useDisplayCurrency().setCode('USD');

    const b = mod.useHomeBilling(computed(() => app.state.agents));
    // 原币 $100 → 标准币 ¥700（×7）→ 显示币 $98.00（×0.14）
    expect(b.billingMoney('total_value')).toBe('$98.00');

    const lines = b.billingTitle('remaining_value')!.split('\n');
    expect(lines.at(-1)).toBe(i18n.t('public.fxDisplay', { sym: '$', base: '¥', rate: 0.14 }));
  });

  it('只统计传入 scopedAgents 范围内的节点', async () => {
    const agents = [
      agent('a', { group: 'g1', price: 100, currency: '¥' }),
      agent('b', { group: 'g2', price: 200, currency: '¥' }),
    ];
    const { mod, computed, app } = await load({
      by_currency: { CNY: { symbol: '¥', rate: 1 } },
    }, agents);
    const scoped = computed(() => app.state.agents.filter((x) => x.group === 'g1'));
    const b = mod.useHomeBilling(scoped);
    expect(b.scopedBilling.value?.total_value).toBe(100);
    expect(b.billingMoney('total_value')).toBe('¥100.00');
  });
});
