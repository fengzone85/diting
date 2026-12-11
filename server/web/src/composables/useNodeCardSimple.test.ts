// 简约节点卡派生数据：指标回退、磁盘/流量口径、价格周期、剩余价值、探针分行与派生标签。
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
    'card.cycle.months': '{n} 个月',
    'card.cycle.years': '{n} 年',
    'card.cycle.days': '{n} 天',
    'card.traffic': '流量',
    'card.timeout': '超时',
    'card.isp.cu': '联通',
    'card.isp.ct': '电信',
    'card.isp.cm': '移动',
    'card.isp.gg': '国际',
    'card.tagRotate': '{n} 号',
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
    expect(setup({ price: 25 }).priceLabel.value).toBe('¥25 / 月');
    expect(setup({ price: 25, currency: '$' }).priceLabel.value).toBe('$25 / 月');
    expect(setup({ price: 52, billing_cycle: 365, currency: '$' }).priceLabel.value).toBe('$52 / 年');
    expect(setup({ price: 100, billing_cycle: 1095, currency: '$' }).priceLabel.value).toBe('$100 / 3 年');
    expect(setup({ price: 25, billing_cycle: 730 }).priceLabel.value).toBe('¥25 / 2 年');
    expect(setup({ price: 25, billing_cycle: 60 }).priceLabel.value).toBe('¥25 / 2 个月');
    expect(setup({ price: 25, billing_cycle: 90 }).priceLabel.value).toBe('¥25 / 季');
    expect(setup({ price: 25, billing_cycle: 180 }).priceLabel.value).toBe('¥25 / 半年');
    expect(setup({ price: 25, billing_cycle: 45 }).priceLabel.value).toBe('¥25 / 45 天');
    expect(setup({ price: 25, billing_cycle: 0 }).priceLabel.value).toBe('¥25');
    expect(setup({ price: 25, billing_status: 'one_off', billing_cycle: 30 }).priceLabel.value).toBe('¥25');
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

  it('运行时长、到期天数、剩余价值与速率/累计流量', () => {
    expect(setup({}).uptimeDays.value).toBe(0);
    expect(setup({ uptime: 90000 }).uptimeDays.value).toBe(1);
    expect(setup({}).expireDays.value).toBeNull();
    expect(setup({ expire_at: 'not-a-date' }).expireDays.value).toBeNull();
    expect(setup({ expire_at: '2099-01-01' }).expireDays.value).toBeGreaterThan(0);
    expect(setup({ remaining_days: 12, remaining_value: 48.3, currency: '$' }).remainingDays.value).toBe(12);
    expect(setup({ remaining_days: 12, remaining_value: 48.3, currency: '$' }).remainingValueLabel.value).toBe('$48.3');
    expect(setup({ remaining_days: 12, remaining_value: 48, currency: '¥' }).remainingValueLabel.value).toBe('¥48');
    expect(setup({ remaining_value: 0 }).remainingValueLabel.value).toBe('');
    expect(setup({ remaining_value: null }).remainingValueLabel.value).toBe('');
    expect(setup({ net_tx_rate: 1024, net_rx_rate: 2048 }).netOut.value).toBeTruthy();
    expect(setup({ net_tx_month: 1024 }).totalUp.value).toBe(formatBytes(1024));
  });
});

describe('useNodeCardSimple 探针', () => {
  it('无探针：空行', () => {
    expect(setup().probeRows.value).toEqual([]);
    expect(setup({ probes: '{bad json' }).probeRows.value).toEqual([]);
  });

  it('按运营商排序并映射中文标签', () => {
    const api = setup({
      probes: {
        CM: { ms: 60, ok: true, loss: 0 },
        CT: { ms: 101, ok: true, loss: 5 },
        CU: { ms: 250, ok: true, loss: 10 },
        GG: { ms: 20, ok: true, loss: 0 },
      },
    });
    expect(api.probeRows.value.map((r) => r.label)).toEqual(['联通', '电信', '移动', '国际']);
    expect(api.probeRows.value[0].latency).toBe('250 ms');
    expect(api.probeRows.value[0].latencyClass).toBe('bg-signal-5 ping-signal-pattern-4');
    expect(api.probeRows.value[0].loss).toBe('10.0%');
    expect(api.probeRows.value[1].latencyClass).toBe('bg-signal-3 ping-signal-pattern-2');
    expect(api.probeRows.value[2].latencyClass).toBe('bg-signal-1');
    expect(api.probeRows.value[3].lossClass).toBe('bg-signal-1');
  });

  it('中文探针键、超时与无采样三态', () => {
    const timeout = setup({ probes: { '移动': { ms: 0, ok: false } } }).probeRows.value[0];
    expect(timeout.label).toBe('移动');
    expect(timeout.latency).toBe('超时');
    expect(timeout.loss).toBe('100.0%');
    expect(timeout.latencyClass).toBe('bg-signal-5');

    const noSample = setup({ probes: { CT: { ok: null, loss: 5 } } }).probeRows.value[0];
    expect(noSample.latency).toBe('—');
    expect(noSample.loss).toBe('—');
    expect(noSample.lossClass).toBe('bg-muted-foreground/20');
  });

  it('字符串探针解析', () => {
    const api = setup({ probes: JSON.stringify({ CM: { ms: 10, ok: true, loss: 0 } }) });
    expect(api.probeRows.value[0].latency).toBe('10 ms');
    expect(api.probeRows.value[0].loss).toBe('0.0%');
  });
});

describe('useNodeCardSimple 派生标签', () => {
  it('重置日与月配额', () => {
    expect(setup({ month_rotate: 13, monthly_quota_gb: 500 }).derivedTags.value).toEqual(['13 号', '500 GB']);
    expect(setup({ month_rotate: 0 }).derivedTags.value).toEqual([]);
    expect(setup({ month_rotate: 32 }).derivedTags.value).toEqual([]);
    expect(setup({}).derivedTags.value).toEqual([]);
  });
});
