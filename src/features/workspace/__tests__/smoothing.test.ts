import { describe, it, expect } from 'vitest';
import { PointSmoother, smoothingAlpha } from '../smoothing';

describe('smoothing', () => {
  it('maps sensitivity to an EMA factor within 0.2–1', () => {
    expect(smoothingAlpha(0)).toBeCloseTo(0.2);
    expect(smoothingAlpha(1)).toBeCloseTo(1);
    expect(smoothingAlpha(5)).toBeCloseTo(1);
  });

  it('passes the first point through and damps jitter afterwards', () => {
    const s = new PointSmoother();
    expect(s.next({ x: 0.5, y: 0.5 }, 0.3)).toEqual({ x: 0.5, y: 0.5 });
    const p = s.next({ x: 0.6, y: 0.5 }, 0.3);
    expect(p.x).toBeCloseTo(0.53);
  });

  it('starts fresh after reset', () => {
    const s = new PointSmoother();
    s.next({ x: 0, y: 0 }, 0.3);
    s.reset();
    expect(s.next({ x: 1, y: 1 }, 0.3)).toEqual({ x: 1, y: 1 });
  });
});
