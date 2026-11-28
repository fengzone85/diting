import { describe, expect, it } from 'vitest';
import { aggregateNetworkRates, combinedNetworkRate } from './trafficRates';

describe('combinedNetworkRate', () => {
  it('returns null if either direction is missing', () => {
    expect(combinedNetworkRate({ net_rx_rate: 10, net_tx_rate: null })).toBeNull();
    expect(combinedNetworkRate({ net_rx_rate: undefined, net_tx_rate: 10 })).toBeNull();
    expect(combinedNetworkRate({ net_rx_rate: 10, net_tx_rate: 5 })).toBe(15);
    expect(combinedNetworkRate({ net_rx_rate: 0, net_tx_rate: 0 })).toBe(0);
  });
});

describe('aggregateNetworkRates', () => {
  it('sums only measured values and reports partial availability', () => {
    expect(aggregateNetworkRates([
      { net_rx_rate: 10, net_tx_rate: 2 },
      { net_rx_rate: null, net_tx_rate: 3 },
      { net_tx_rate: 4 },
    ])).toEqual({ rx: 10, tx: 9, rxMissing: 2, txMissing: 0, incomplete: true });
  });

  it('keeps measured zero distinct from no measurements', () => {
    expect(aggregateNetworkRates([
      { net_rx_rate: 0, net_tx_rate: 0 },
      { net_rx_rate: null, net_tx_rate: undefined },
    ])).toEqual({ rx: 0, tx: 0, rxMissing: 1, txMissing: 1, incomplete: true });
  });

  it('returns null when a direction has no measured nodes', () => {
    expect(aggregateNetworkRates([{ net_rx_rate: null, net_tx_rate: 5 }]))
      .toEqual({ rx: null, tx: 5, rxMissing: 1, txMissing: 0, incomplete: true });
    expect(aggregateNetworkRates([]))
      .toEqual({ rx: null, tx: null, rxMissing: 0, txMissing: 0, incomplete: false });
  });

  it('does not treat non-finite values as measurements', () => {
    expect(aggregateNetworkRates([{ net_rx_rate: Number.NaN, net_tx_rate: Number.POSITIVE_INFINITY }]))
      .toEqual({ rx: null, tx: null, rxMissing: 1, txMissing: 1, incomplete: true });
  });
});
