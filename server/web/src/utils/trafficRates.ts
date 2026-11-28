export interface NetworkRateSample {
  net_rx_rate?: number | null;
  net_tx_rate?: number | null;
}

function validRate(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** A combined network sample is known only when both directions are known. */
export function combinedNetworkRate(sample: NetworkRateSample): number | null {
  return validRate(sample.net_rx_rate) && validRate(sample.net_tx_rate)
    ? sample.net_rx_rate + sample.net_tx_rate
    : null;
}

export interface AggregatedNetworkRates {
  rx: number | null;
  tx: number | null;
  rxMissing: number;
  txMissing: number;
  incomplete: boolean;
}

/**
 * Sum measured rates only. A direction with no measured nodes remains unknown
 * (null), while a genuinely measured zero remains zero.
 */
export function aggregateNetworkRates(samples: NetworkRateSample[]): AggregatedNetworkRates {
  let rx = 0;
  let tx = 0;
  let rxMeasured = 0;
  let txMeasured = 0;

  for (const sample of samples) {
    if (validRate(sample.net_rx_rate)) {
      rx += sample.net_rx_rate;
      rxMeasured++;
    }
    if (validRate(sample.net_tx_rate)) {
      tx += sample.net_tx_rate;
      txMeasured++;
    }
  }

  const rxMissing = samples.length - rxMeasured;
  const txMissing = samples.length - txMeasured;
  return {
    rx: rxMeasured > 0 ? rx : null,
    tx: txMeasured > 0 ? tx : null,
    rxMissing,
    txMissing,
    incomplete: rxMissing > 0 || txMissing > 0,
  };
}
