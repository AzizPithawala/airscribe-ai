import { describe, it, expect } from 'vitest';
import { sensitivityFromSpeed, strokeSpeed } from '../hooks/useCalibration';
import type { CompletedStroke } from '../../../types';

describe('calibration helpers', () => {
  it('measures stroke speed in normalised units per second', () => {
    const stroke: CompletedStroke = {
      strokeId: 's',
      points: new Float32Array([0, 0, 0.5, 0, 1, 0]), // length 1.0
      timestamps: new Uint32Array([0, 500, 1000]), // 1 second
      pressure: new Float32Array(3),
    };
    expect(strokeSpeed(stroke)).toBeCloseTo(1);
  });

  it('returns null for strokes that cannot be measured', () => {
    expect(
      strokeSpeed({ strokeId: 's', points: new Float32Array(2), timestamps: new Uint32Array(1), pressure: new Float32Array(1) })
    ).toBeNull();
  });

  it('maps speed to sensitivity, clamped to 0.1–1', () => {
    expect(sensitivityFromSpeed(0)).toBe(0.1);
    expect(sensitivityFromSpeed(1)).toBeCloseTo(0.5);
    expect(sensitivityFromSpeed(10)).toBe(1);
  });
});
