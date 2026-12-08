// P1-10：多序列时间轴对齐。
// 修前：各 series 独立分桶后用 ds[0] 的时间轴 + 索引取值，某序列缺点时后续值
// 整体左移，图与真实时间错位。这里按时间戳并集对齐、缺失填 null（配合
// connectNulls:false 保留断点），值与时间戳一一对应。
export interface AlignablePoint {
  t: number;
  v: number | null;
}

// 显示层 EWMA 平滑：只改变曲线观感，不修改原始数据/统计。
// 缺失点保持 null，并重置平滑状态，避免跨缺失时段“补线”。
export function ewmaSmooth(values: (number | null)[], alpha = 0.3): (number | null)[] {
  let prev: number | null = null;
  return values.map((v) => {
    if (v == null) {
      prev = null;
      return null;
    }
    prev = prev == null ? v : alpha * v + (1 - alpha) * prev;
    return prev;
  });
}

// 显示层短缺口桥接：连续缺失 ≤maxRun 个点、且两侧都有有效值时线性插值连接。
// 探测偶发失败（1–2 个采样点）不再把曲线打成虚线；更长的连续缺失视为真实中断，
// 保持 null 让曲线断开。只影响显示，tooltip 仍回读原始值，统计/历史不变。
export function bridgeShortGaps(values: (number | null)[], maxRun = 2): (number | null)[] {
  const out = values.slice();
  let i = 0;
  while (i < out.length) {
    if (out[i] != null) { i++; continue; }
    let j = i;
    while (j < out.length && out[j] == null) j++;
    const run = j - i;
    const left = i > 0 ? out[i - 1] : null;
    const right = j < out.length ? out[j] : null;
    if (run <= maxRun && left != null && right != null) {
      for (let k = i; k < j; k++) {
        out[k] = left + ((right - left) * (k - i + 1)) / (run + 1);
      }
    }
    i = j;
  }
  return out;
}

export function alignOnTimestamps<T extends { data: AlignablePoint[] }>(
  series: T[],
): { labels: number[]; values: (number | null)[][] } {
  const tsSet = new Set<number>();
  for (const s of series) for (const d of s.data) tsSet.add(d.t);
  const labels = [...tsSet].sort((a, b) => a - b);
  const values = series.map((s) => {
    const byTs = new Map<number, number | null>();
    for (const d of s.data) byTs.set(d.t, d.v);
    return labels.map((t) => (byTs.has(t) ? byTs.get(t)! : null));
  });
  return { labels, values };
}
