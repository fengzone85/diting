// 首页分组计费（2026-12-09 从 HomeView.vue 拆出，逻辑原样搬移）。
// state.overview.billing 是服务端对**全部节点**按汇率折算的结果；分组后金额口径变了，
// 但**汇率本身与节点无关**，故复用服务端的 by_currency[code].rate，只重算分组内的原币聚合。
import { computed } from 'vue';
import type { ComputedRef } from 'vue';
import { useApp } from './useApp';
import { useDisplayCurrency } from './useDisplayCurrency';
import { useI18n } from './useI18n';
import { CURRENCY_OPTIONS } from '../utils/billing';
import type { Agent } from '../services/types';

export type BillingField = 'total_value' | 'remaining_value' | 'monthly_cost';

// 存量数据的 currency 存的是**符号**（'$' / '¥'），而服务端 by_currency 的键是 **ISO 码**
// （'USD' / 'CNY'）。直接拿符号去查 by_currency 会查不到 → rate 为 null → 误判「未折算」。
// 这里按 CURRENCY_OPTIONS 反查；符号本身已是 ISO 码时原样返回。
// 与 server/src/billing.js 的 LEGACY_SYMBOLS 同口径：只收无歧义符号（'$'→USD、'¥'→CNY），
// 歧义符号（如只写 '¥' 想表示 JPY）请显式写 ISO。
const SYMBOL_TO_ISO = new Map<string, string>(CURRENCY_OPTIONS.map((c) => [c.symbol, c.code]));
function toIsoCode(currency: string): string {
  return SYMBOL_TO_ISO.get(currency) || currency;
}
function agentAmount(a: Agent, field: BillingField): number {
  if (field === 'total_value') return typeof a.price === 'number' && a.price > 0 ? a.price : 0;
  if (field === 'remaining_value') return a.remaining_value && a.remaining_value > 0 ? a.remaining_value : 0;
  return a.monthly_cost && a.monthly_cost > 0 ? a.monthly_cost : 0;
}

export function useHomeBilling(scopedAgents: ComputedRef<Agent[]>) {
  const { state } = useApp();
  const { t } = useI18n();
  // 访客侧显示币种（纯展示偏好，localStorage 记住；计算仍以标准货币为准）
  const {
    activeCode: displayActiveCode,
    symbol: displaySymbol,
    amount: toDisplayAmount,
  } = useDisplayCurrency();

  const scopedBilling = computed(() => {
    const b = state.overview?.billing;
    if (!b) return null;
    // 分组内按币种聚合原币金额
    const originals = new Map<string, number>();
    for (const a of scopedAgents.value) {
      const code = toIsoCode(a.currency || '¥');
      for (const field of ['total_value', 'remaining_value', 'monthly_cost'] as BillingField[]) {
        const v = agentAmount(a, field);
        if (!(v > 0)) continue;
        const key = `${field}|${code}`;
        originals.set(key, (originals.get(key) || 0) + v);
      }
    }
    const sumOf = (field: BillingField): number => {
      let total = 0;
      for (const [key, amount] of originals) {
        const [f, code] = key.split('|');
        if (f !== field) continue;
        const rate = b.by_currency[code]?.rate;
        // 缺汇率的币种不计入总额（与服务端一致）
        if (rate == null) continue;
        total += amount * rate;
      }
      return total;
    };
    const byCurrency = new Map<string, { symbol: string; rate: number | null; original: Record<BillingField, number> }>();
    for (const [key, amount] of originals) {
      const [f, code] = key.split('|') as [BillingField, string];
      const srv = b.by_currency[code];
      const entry = byCurrency.get(code) || {
        symbol: srv?.symbol || code,
        rate: srv?.rate ?? null,
        original: { total_value: 0, remaining_value: 0, monthly_cost: 0 },
      };
      entry.original[f] = amount;
      byCurrency.set(code, entry);
    }
    const missing = [...byCurrency.entries()].filter(([, x]) => x.rate == null).map(([code]) => code);
    return {
      base_symbol: b.base_symbol,
      base_currency: b.base_currency,
      base_currency_code: b.base_currency_code,
      fx_updated_at: b.fx_updated_at,
      // 访客「显示币种」换算率与节点无关，直接沿用服务端
      display_rates: b.display_rates,
      total_value: sumOf('total_value'),
      remaining_value: sumOf('remaining_value'),
      monthly_cost: sumOf('monthly_cost'),
      by_currency: Object.fromEntries(byCurrency),
      missing,
    };
  });

  function billingMoney(field: BillingField): string | null {
    const b = scopedBilling.value;
    if (!b || !(b[field] > 0)) return null;
    return `${displaySymbol.value || b.base_symbol || b.base_currency}${toDisplayAmount(b[field]).toFixed(2)}`;
  }
  // 悬浮明细：原币金额 [×汇率 → 标准货币]，附未折算币种与汇率时间
  function billingTitle(field: BillingField): string | undefined {
    const b = scopedBilling.value;
    if (!b) return undefined;
    const baseSym = b.base_symbol || b.base_currency;
    const rows = Object.entries(b.by_currency)
      .filter(([, x]) => (x.original[field] || 0) > 0)
      .map(([code, x]) => {
        const sym = x.symbol || code;
        const orig = `${sym}${x.original[field].toFixed(2)}`;
        if (x.rate == null) return `${orig}（未折算）`;
        const converted = x.original[field] * x.rate;
        return x.rate === 1 ? orig : `${orig} ×${x.rate} → ${baseSym}${converted.toFixed(2)}`;
      });
    if (b.missing.length) rows.push(t('public.fxMissing', { n: b.missing.length }));
    if (b.fx_updated_at) rows.push(t('public.fxBasis', { time: new Date(b.fx_updated_at).toLocaleString() }));
    // 访客切换了显示币种时，说明换算依据（避免误以为是后台改了标准货币）
    const disp = displayActiveCode.value;
    if (disp && disp !== b.base_currency_code) {
      rows.push(t('public.fxDisplay', {
        sym: displaySymbol.value,
        base: b.base_symbol || b.base_currency,
        rate: b.display_rates?.[disp] ?? '?',
      }));
    }
    return rows.length ? rows.join('\n') : undefined;
  }

  return { scopedBilling, billingMoney, billingTitle };
}
