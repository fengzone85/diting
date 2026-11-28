export type SparklineValue = number | null | undefined;

function isFiniteNumber(value: SparklineValue): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Build one SVG path per contiguous run of valid samples.
 * Missing values keep their original x position and break the path instead of
 * being filtered out and connecting the samples on either side.
 */
export function sparklinePaths(
  values: SparklineValue[],
  width = 60,
  height = 32,
  fixedMin?: number,
  fixedMax?: number,
): string[] {
  const valid = values.filter(isFiniteNumber);
  if (valid.length === 0) return [];

  const max = fixedMax ?? Math.max(...valid, 1e-9);
  const min = fixedMin ?? Math.min(...valid, 0);
  const range = max - min || 1;
  const paths: string[] = [];
  let path = '';

  values.forEach((value, index) => {
    if (!isFiniteNumber(value)) {
      if (path) paths.push(path);
      path = '';
      return;
    }
    const x = index / (values.length - 1 || 1) * width;
    const y = height - (value - min) / range * (height - 2) - 1;
    path += `${path ? ' L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
  });
  if (path) paths.push(path);
  return paths;
}
