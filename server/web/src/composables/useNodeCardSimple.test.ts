// 简约节点卡派生数据：指标回退、磁盘/流量口径、探针柱状与标签解析。
import { describe, expect, it, vi } from 'vitest';
import { computed } from 'vue';
import type { Agent } from '../services/types';
import { formatBytes } from '../utils/format';

vi.mock('./useApp', () => ({
  providerAlias: (_id: string, merchant?: string) => merchant || '',
}));

vi.mock('./useI18n', () => {
  const dict: Record<string, string> = {
    'public.free': '免费',
    'card.cycle.month': '月',
    'card.cycle.quarter': '季',
    'card.cycle.halfYear': '半年',
    'card.cycle.year': '年',
    'card.cycle.months': '{n}个月',
    'card.cycle.years': '{n}年',
    'card.cycle.days': '{n}天',
  };
  return {
    useI18n: () => ({
      t: (key: string, vars?: Record<string, string | number>) => {
        let text = dict[key] ?? key;
        if (vars) {
          for (const [k, v] of Object.entries(vars)) text = text.replace(`{${k}}`, String(v));
        }
        return text;
      },
    }),
  };
});

import { useNodeCardSimple } from './useNodeCardSimple';

function agent(extra: Record<string, unknown> = {}): Agent {
  return { id: 'a', name: 'A', ...extra } as unknown as Agent;
}

function setup(extra: Record<string, unknown> = {}) {
  return useNodeCardSimple(computed(() => agent(extra)));
}

describe('useNodeCardSimple 基础指标', () => {
  it('CPU 回退顺序、Windows 判定与商家别名', () => {
    expect(setup({ cpu_percent: 42 }).cpu.value).toBe(42);
    expect(setup({ cpu: 7, cpu_percent: 42 }).cpu.value).toBe(7);
    expect(setup({}).cpu.value).toBe(0);
    expect(setup({ os: 'Windows 11' }).isWindows.value).toBe(true);
    expect(setup({ os: 'linux' }).isWindows.value).toBe(false);
    expect(setup({ merchant: 'AWS' }).merchantName.value).toBe('AWS');
  });

  it('价格胶囊：未填/0 不显示、-1 免费、>0 按 billing_cycle 显示周期', () => {
    expect(setup({ price: undefined }).priceLabel.value).toBe('');
    expect(setup({ price: 0 }).priceLabel.value).toBe('');
    expect(setup({ price: -1 }).priceLabel.value).toBe('免费');
    expect(setup({ price: 25 }).priceLabel.value).toBe('¥25/月');
    expect(setup({ price: 25, currency: '$' }).priceLabel.value).toBe('$25/月');
    expect(setup({ price: 25, billing_cycle: 90 }).priceLabel.value).toBe('¥25/季');
    expect(setup({ price: 25, billing_cycle: 180 }).priceLabel.value).toBe('¥25/半年');
    expect(setup({ price: 100, billing_cycle: 365, currency: '$' }).priceLabel.value).toBe('$100/年');
    expect(setup({ price: 100, billing_cycle: 1095, currency: '¥' }).priceLabel.value).toBe('¥100/3年');
    expect(setup({ price: 100, billing_cycle: 60, currency: '$' }).priceLabel.value).toBe('$100/2个月');
    expect(setup({ price: 100, billing_cycle: -1, billing_status: 'one_off', currency: '$' }).priceLabel.value).toBe('$100');
    expect(setup({ price: 100, billing_cycle: 0, currency: '$' }).priceLabel.value).toBe('$100');
  });

  it('内存用量双口径：已上报显示 已用 / 总量，否则空串', () => {
    expect(setup({ mem_used: 1024, mem_total: 2048 }).memUsed.value)
      .toBe(`${formatBytes(1024)} / ${formatBytes(2048)}`);
    expect(setup({ mem_used: 1024 }).memUsed.value).toBe('');
  });

  it('磁盘：disks 汇总优先，其次 disk_used/disk_total，最后空串', () => {
    const disks = [{ used: 100, total: 200 }, { used: 300, total: 200 }];
    expect(setup({ disks }).diskUsed.value).toBe(`${formatBytes(400)} / ${formatBytes(400)}`);
    expect(setup({ disks }).diskPct.value).toBe(100);
    expect(setup({ disks: [{ used: 1, total: 0 }] }).diskUsed.value).toBe('');
    expect(setup({ disks: [{ used: 1, total: 0 }] }).diskPct.value).toBe(0);
    expect(setup({ disk_used: 50, disk_total: 200, disk_pct: 25 }).diskUsed.value)
      .toBe(`${formatBytes(50)} / ${formatBytes(200)}`);
    expect(setup({ disk_pct: 33 }).diskPct.value).toBe(33);
    expect(setup({}).diskPct.value).toBe(0);
  });

  it('流量：无配额为 0%，有配额按比例并封顶 100%', () => {
    expect(setup({ net_rx_month: 100 }).trafficPct.value).toBe(0);
    const half = setup({ net_rx_month: 50 * 1024 ** 3, net_tx_month: 50 * 1024 ** 3, monthly_quota_gb: 100 });
    expect(half.trafficPct.value).toBeCloseTo(100);
    expect(half.trafficUsed.value.limit).toBe(100 * 1073741824);
    const over = setup({ net_rx_month: 300 * 1024 ** 3, monthly_quota_gb: 100 });
    expect(over.trafficPct.value).toBe(100);
  });

  it('进度条状态与配色分级', () => {
    const api = setup();
    expect(api.barStatus(95)).toBe('error');
    expect(api.barStatus(80)).toBe('warning');
    expect(api.barStatus(60)).toBe('info');
    expect(api.barStatus(59)).toBe('success');
    expect(api.barBg('error')).toBe('var(--danger)');
    expect(api.barBg('warning')).toBe('var(--warning)');
    expect(api.barBg('info')).toBe('var(--accent)');
    expect(api.barBg('other')).toBe('var(--success)');
  });

  it('运行时长、到期天数与速率/累计流量', () => {
    expect(setup({}).uptimeDays.value).toBe(0);
    expect(setup({ uptime: 90000 }).uptimeDays.value).toBe(1);
    expect(setup({}).expireDays.value).toBeNull();
    expect(setup({ expire_at: 'not-a-date' }).expireDays.value).toBeNull();
    expect(setup({ expire_at: '2099-01-01' }).expireDays.value).toBeGreaterThan(0);
    expect(setup({ net_tx_rate: 1024, net_rx_rate: 2048 }).netOut.value).toBeTruthy();
    expect(setup({ net_tx_month: 1024 }).totalUp.value).toBe(formatBytes(1024));
  });
});

describe('useNodeCardSimple 探针', () => {
  it('无探针：20 根空柱', () => {
    const api = setup();
    expect(api.latencyBars.value).toHaveLength(20);
    expect(api.latencyBars.value[0]).toEqual({ key: 'empty-0', className: 'bg-muted-foreground/10', tooltip: '' });
    expect(api.lossBars.value[0].className).toBe('bg-muted-foreground/10');
    expect(api.avgLatency.value).toBe('—');
    expect(api.avgLoss.value).toBe('—');
  });

  it('延迟：成功值按阈值分级，失败显示 timeout', () => {
    expect(setup({ probes: { CM: { ms: 60, ok: true } } }).latencyBars.value[0].className).toBe('bg-signal-1');
    expect(setup({ probes: { CM: { ms: 101, ok: true } } }).latencyBars.value[0].className)
      .toBe('bg-signal-3 ping-signal-pattern-2');
    expect(setup({ probes: { CM: { ms: 250, ok: true } } }).latencyBars.value[0].className)
      .toBe('bg-signal-5 ping-signal-pattern-4');
    const timeout = setup({ probes: { CM: { ms: 0, ok: false } } }).latencyBars.value[0];
    expect(timeout.className).toBe('bg-signal-5');
    expect(timeout.tooltip).toBe('CM: timeout');
  });

  it('丢包：无采样中性、失败 timeout、正常按阈值分级', () => {
    expect(setup({ probes: { CM: { ok: null } } }).lossBars.value[0].className).toBe('bg-muted-foreground/20');
    expect(setup({ probes: { CM: { ok: false, loss: 100 } } }).lossBars.value[0].className)
      .toBe('bg-signal-5 ping-signal-pattern-4');
    expect(setup({ probes: { CM: { ok: true, loss: 5 } } }).lossBars.value[0].className)
      .toBe('bg-signal-3 ping-signal-pattern-2');
    expect(setup({ probes: { CM: { ok: true, loss: 10 } } }).lossBars.value[0].tooltip).toBe('CM: 10.0%');
  });

  it('字符串探针与非法 JSON 解析', () => {
    expect(setup({ probes: JSON.stringify({ CM: { ms: 10, ok: true } }) }).avgLatency.value).toBe('10ms');
    expect(setup({ probes: '{bad json' }).latencyBars.value[0].key).toBe('empty-0');
  });

  it('平均延迟与平均丢包率', () => {
    const api = setup({ probes: { A: { ms: 10, ok: true }, B: { ms: 20, ok: true } } });
    expect(api.avgLatency.value).toBe('15ms');
    const loss = setup({ probes: { A: { ok: true, loss: 0 }, B: { ok: false, loss: 100 }, C: { ok: null, loss: 5 } } });
    expect(loss.avgLoss.value).toBe('50.0%');
  });
});

describe('useNodeCardSimple 标签', () => {
  it('支持字符串、name/text 对象，非法 JSON 忽略', () => {
    expect(setup({ tags: ['a', { name: 'n' }, { text: 't' }, 1] }).tags.value).toEqual(['a', 'n', 't']);
    expect(setup({ tags: '["x"]' }).tags.value).toEqual(['x']);
    expect(setup({ tags: '{bad' }).tags.value).toEqual([]);
    expect(setup({}).tags.value).toEqual([]);
  });
});
