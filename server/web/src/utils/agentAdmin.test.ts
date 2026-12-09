// 后台节点详情纯函数：表单映射、month_rotate 归一化、趋势点转换、时间格式化。
import { describe, expect, it } from 'vitest';
import type { Agent } from '../services/types';
import { formatTimestamp, metricRowsToTrends, normalizeMonthRotate, toAgentForm } from './agentAdmin';

function agent(extra: Record<string, unknown> = {}): Agent {
  return { id: 'a', name: 'A', ...extra } as unknown as Agent;
}

describe('toAgentForm', () => {
  it('完整字段按原口径映射', () => {
    const src = agent({
      name: 'n1', merchant: 'm', note: 'note', expire_at: '2026-01-01', monthly_quota_gb: 100,
      month_rotate: 5, price: 12, billing_cycle: 90, currency: '$', auto_renewal: true,
      group: 'g1', country: 'CN', probe_targets: 'CM:1.1.1.1', hidden: 1,
    });
    expect(toAgentForm(src)).toEqual({
      name: 'n1', merchant: 'm', note: 'note', expire_at: '2026-01-01', monthly_quota_gb: 100,
      month_rotate: 5, price: 12, billing_cycle: 90, currency: '$', auto_renewal: true,
      group: 'g1', country: 'CN', probe_targets: 'CM:1.1.1.1', hidden: true,
    });
  });

  it('缺省值兜底：周期 30、货币 ¥、组回落 grp、其余空值', () => {
    const form = toAgentForm(agent({ grp: 'legacy', month_rotate: undefined }));
    expect(form.billing_cycle).toBe(30);
    expect(form.currency).toBe('¥');
    expect(form.group).toBe('legacy');
    expect(form.country).toBe('');
    expect(form.probe_targets).toBe('');
    expect(form.month_rotate).toBeNull();
    expect(form.auto_renewal).toBe(false);
    expect(form.hidden).toBe(false);
  });
});

describe('normalizeMonthRotate', () => {
  it('空值转 null，其余转数字', () => {
    expect(normalizeMonthRotate('')).toBeNull();
    expect(normalizeMonthRotate(undefined)).toBeNull();
    expect(normalizeMonthRotate(null)).toBeNull();
    expect(normalizeMonthRotate(0)).toBe(0);
    expect(normalizeMonthRotate('15')).toBe(15);
    expect(normalizeMonthRotate(true)).toBe(1);
    expect(normalizeMonthRotate(false)).toBe(0);
  });
});

describe('metricRowsToTrends', () => {
  it('cpu/mem 缺省补 0；net 仅双向齐全时换算 MB，否则 null', () => {
    const trends = metricRowsToTrends([
      { ts: 1, cpu: 10, mem_pct: 20, net_rx_rate: 1024, net_tx_rate: 2048 },
      { ts: 2 },
      { ts: 3, net_rx_rate: 1024 },
    ]);
    expect(trends.cpu).toEqual([{ t: 1, v: 10 }, { t: 2, v: 0 }, { t: 3, v: 0 }]);
    expect(trends.mem).toEqual([{ t: 1, v: 20 }, { t: 2, v: 0 }, { t: 3, v: 0 }]);
    expect(trends.net).toEqual([
      { t: 1, v: 3072 / 1024 / 1024 },
      { t: 2, v: null },
      { t: 3, v: null },
    ]);
  });
});

describe('formatTimestamp', () => {
  it('falsy 显示 -，有效时间本地化', () => {
    expect(formatTimestamp()).toBe('-');
    expect(formatTimestamp(0)).toBe('-');
    const ts = 1730000000000;
    expect(formatTimestamp(ts)).toBe(new Date(ts).toLocaleString());
  });
});
