import { describe, expect, it } from 'vitest';
import { sparklinePaths } from './sparkline';

describe('sparklinePaths', () => {
  it('keeps gaps instead of connecting samples across missing values', () => {
    const paths = sparklinePaths([1, null, 3, undefined, 5]);
    expect(paths).toHaveLength(3);
    expect(paths[0]).toMatch(/^M0\.0,/);
    expect(paths[1]).toMatch(/^M30\.0,/);
    expect(paths[2]).toMatch(/^M60\.0,/);
  });

  it('preserves x positions after a gap', () => {
    const paths = sparklinePaths([1, 2, null, 4, 5, null], 60, 32, 0, 5);
    expect(paths[1]).toMatch(/^M36\.0,/);
    expect(paths[1]).toContain('L48.0,');
  });

  it('returns no paths when every sample is missing', () => {
    expect(sparklinePaths([null, undefined])).toEqual([]);
  });

  it('treats zero as a valid sample', () => {
    const paths = sparklinePaths([0, null, 0]);
    expect(paths).toHaveLength(2);
    expect(paths[0]).toMatch(/^M0\.0,/);
    expect(paths[1]).toMatch(/^M60\.0,/);
  });
});
