// 首页总览卡：各方案键的数值/副行/配色/明细，以及计费注入与空数据回退。
import { describe, expect, it, vi } from 'vitest';
import type { Agent, PublicMeta } from '../services/types';
import type { BillingField } from './useHomeBilling';

const apiMock = vi.hoisted(() => ({
  overview: vi.fn(),
  agents: vi.fn(),
  meta: vi.fn(),
  sparklines: vi.fn(),
  visitor: vi.fn(),
  saveOrder: vi.fn(),
}));

vi.mock('../services/publicApi', () => ({ publicApi: apiMock }));

interface BillingDeps {
  billingMoney: (field: BillingField) => string | null;
  billingTitle: (field: BillingField) => string | undefined;
}

const noBilling: BillingDeps = { billingMoney: () => null, billingTitle: () => undefined };

function agent(id: string, extra: Record<string, unknown> = {}): Agent {
  return { id, name: id, ...extra } as unknown as Agent;
}

const GB = 1024 ** 3;

async function build(scheme: string, agents: Agent[], deps: BillingDeps = noBilling) {
  vi.resetModules();
  localStorage.clear();
  const [app, { computed }, mod] = await Promise.all([
    import('./useApp'),
    import('vue'),
    import('./useHomeOverview'),
  ]);
  app.state.meta = { card_scheme: scheme } as unknown as PublicMeta;
  app.state.agents = agents;
  const { overviewCards } = mod.useHomeOverview(computed(() => app.state.agents), deps);
  return overviewCards.value.items;
}

describe('useHomeOverview', () => {
  it('official + 空数据：剩余价值置顶、在线 0/0 为危险色、速率未知', async () => {
    const items = await build('official', []);
    expect(items).toHaveLength(6);
    expect(items[0].label).toBe('public.remainingValue');
    expect(items[0].value).toBe('—');
    expect(items[0].sub).toBe('public.totalValue —');

    const onlineTotal = items[1];
    expect(onlineTotal.value).toBe('0 / 0');
    expect(onlineTotal.valueParts?.[0].cls).toBe('num-danger');
    expect(onlineTotal.tooltip).toBeUndefined();

    expect(items[2].value).toBe('-');
    expect(items[3].value).toBe('-');
    expect(items[4].value).toBe('↑ 0 B');
    // 无任何速率采样：两向都未知，且不标记「部分」
    expect(items[5].value).toBe('↑-');
    expect(items[5].sub).toBe('↓-');
  });

  it('ops：离线/高负载/负载均值/磁盘加权占用与配色', async () => {
    const items = await build('ops', [
      agent('a', {
        online: true, cpu_percent: 90, mem_pct: 70, load1: 1.5,
        disk_used: 100, disk_total: 200,
      }),
      agent('b', { online: false, cpu: 50, mem_pct: 60, disk_pct: 80 }),
    ]);
    // remaining + online_total + offline + warn + cpu + mem + load + disk
    expect(items).toHaveLength(8);
    expect(items[1].value).toBe('1 / 2');
    expect(items[1].valueParts?.[0].cls).toBe('num-warning');
    expect(items[1].tooltip).toBe('b');
    expect(items[2].value).toBe('1');
    expect(items[3].value).toBe('1');
    expect(items[4].value).toBe('70.0%');
    expect(items[5].value).toBe('65.0%');
    expect(items[6].value).toBe('1.50');
    expect(items[7].value).toBe('50.0%');
    expect(items[7].sub).toBe('100.0 B / 200.0 B');
  });

  it('全部在线为成功色；无磁盘上报时显示 -', async () => {
    const items = await build('ops', [agent('a', { online: true, cpu_percent: 10 })]);
    expect(items[1].value).toBe('1 / 1');
    expect(items[1].valueParts?.[0].cls).toBe('num-success');
    expect(items[1].tooltip).toBe('a');
    expect(items[7].value).toBe('-');
    expect(items[7].sub).toBeUndefined();
  });

  it('resource：单向速率缺失时标记「部分」', async () => {
    const items = await build('resource', [agent('a', { net_rx_rate: 1024 })]);
    const net = items.find((x) => x.label === 'public.netRate')!;
    expect(net.value).toBe('↑-');
    expect(net.sub).toContain('public.netRatePartial');
  });

  it('finance：费用/剩余价值/临期/配额满额危险色', async () => {
    const items = await build('finance', [
      agent('a', {
        price: 100, currency: '$', remaining_value: 50, monthly_cost: 10,
        expire_at: new Date(Date.now() + 10 * 864e5).toISOString(),
        monthly_quota_gb: 1, net_rx_month: 0.5 * GB, net_tx_month: 0.5 * GB,
      }),
    ]);
    expect(items).toHaveLength(5);
    expect(items[0].value).toBe('1');
    expect(items[1].value).toBe('$100.00');
    expect(items[1].tooltip).toBe('a  $100.00');
    expect(items[2].value).toBe('$50.00');
    expect(items[2].sub).toBe('public.totalValue $100.00');
    const expire = items.find((x) => x.label === 'public.expiring')!;
    expect(expire.tooltip).toContain('public.tipDays');
    const quota = items.find((x) => x.label === 'public.quota')!;
    expect(quota.value).toBe('100.0%');
    expect(quota.variant).toBe('danger');
    expect(quota.valueTone).toBe('danger');
    expect(quota.sub).toBe('1.0 GB / 1.0 GB');
  });

  it('finance：配额 75%–90% 为警告色，未配置配额显示已用量 / ∞', async () => {
    const warningItems = await build('finance', [
      agent('a', { monthly_quota_gb: 100, net_rx_month: 80 * GB }),
    ]);
    const warningQuota = warningItems.find((x) => x.label === 'public.quota')!;
    expect(warningQuota.value).toBe('80.0%');
    expect(warningQuota.variant).toBe('warning');
    expect(warningQuota.valueTone).toBe('warning');

    const plainItems = await build('finance', [agent('a')]);
    const plainQuota = plainItems.find((x) => x.label === 'public.quota')!;
    expect(plainQuota.value).toBe('0B');
    expect(plainQuota.sub).toBe('/ ∞');
    expect(plainQuota.variant).toBe('default');
  });

  it('traffic：本月上行/下行与总量', async () => {
    const items = await build('traffic', [
      agent('a', { net_rx_month: 1024, net_tx_month: 2048 }),
    ]);
    expect(items.find((x) => x.label === 'public.trafficTotal')!.value).toBe('3.0 KB');
    expect(items.find((x) => x.label === 'public.rxMonth')!.value).toBe('1.0 KB');
    expect(items.find((x) => x.label === 'public.txMonth')!.value).toBe('2.0 KB');
  });

  it('gpu 占位卡固定为 -', async () => {
    const items = await build('gpu', []);
    expect(items.find((x) => x.label === 'public.gpu')!.value).toBe('-');
  });

  it('asset：分组/国家/厂商为系统全局维度，空数据为 0', async () => {
    const items = await build('asset', [
      agent('a', { group: 'g1', country_code: 'CN', merchant: 'AWS' }),
      agent('b', { group: 'g2', country_code: 'US', merchant: 'Tencent' }),
      agent('c', { group: 'g2' }),
    ]);
    expect(items.find((x) => x.label === 'public.groups')!.value).toBe('2');
    expect(items.find((x) => x.label === 'public.countries')!.value).toBe('2');
    expect(items.find((x) => x.label === 'public.merchants')!.value).toBe('2');
    expect(items.find((x) => x.label === 'public.groups')!.tooltip).toBe('g1  1\ng2  2');

    const empty = await build('asset', []);
    expect(empty.find((x) => x.label === 'public.groups')!.value).toBe('0');
    expect(empty.find((x) => x.label === 'public.countries')!.tooltip).toBeUndefined();
    expect(empty.find((x) => x.label === 'public.merchants')!.tooltip).toBeUndefined();
  });

  it('计费注入优先于前端分币种回退', async () => {
    const deps: BillingDeps = {
      billingMoney: () => '¥9.99',
      billingTitle: () => '明细',
    };
    const items = await build('full', [agent('a', { price: 100, currency: '$' })], deps);
    expect(items.find((x) => x.label === 'public.monthlyCost')!.value).toBe('¥9.99');
    expect(items.find((x) => x.label === 'public.monthlyCost')!.tooltip).toBe('明细');
    expect(items.find((x) => x.label === 'public.remainingValue')!.value).toBe('¥9.99');
    expect(items.find((x) => x.label === 'public.remainingValue')!.tooltip).toBe('明细');
  });

  it('免费与未填写价格的回退口径', async () => {
    const freeItems = await build('finance', [agent('a', { price: -1 })]);
    expect(freeItems.find((x) => x.label === 'public.monthlyCost')!.value).toBe('public.free');
    expect(freeItems.find((x) => x.label === 'public.remainingValue')!.value).toBe('public.free');

    const blankItems = await build('finance', [agent('a', { price: 0 })]);
    expect(blankItems.find((x) => x.label === 'public.monthlyCost')!.value).toBe('—');
    expect(blankItems.find((x) => x.label === 'public.remainingValue')!.value).toBe('—');
  });
});
