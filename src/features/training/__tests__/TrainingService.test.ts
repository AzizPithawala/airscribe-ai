import { describe, it, expect } from 'vitest';
import { hashToUnit, isHoldout, routesToCanary } from '../services/TrainingService';
import { CANARY_TRAFFIC_PERCENT, HOLDOUT_FRACTION } from '../../../constants';

describe('TrainingService helpers', () => {
  it('hashToUnit is deterministic and within [0, 1)', () => {
    expect(hashToUnit('abc')).toBe(hashToUnit('abc'));
    for (const s of ['', 'a', 'stroke-1', 'ü']) {
      const v = hashToUnit(s);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('holdout and canary splits are stable and close to their target fractions', () => {
    const ids = Array.from({ length: 5000 }, (_, i) => `stroke-${i}`);
    expect(ids.map(isHoldout)).toEqual(ids.map(isHoldout));
    const holdout = ids.filter(isHoldout).length / ids.length;
    const canary = ids.filter(routesToCanary).length / ids.length;
    expect(Math.abs(holdout - HOLDOUT_FRACTION)).toBeLessThan(0.03);
    expect(Math.abs(canary - CANARY_TRAFFIC_PERCENT)).toBeLessThan(0.03);
  });
});
