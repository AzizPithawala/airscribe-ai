import { describe, it, expect } from 'vitest';
import { mergeBounds, startsNewCharacter, strokeBounds } from '../segmentation';

const pts = (...xy: number[]) => new Float32Array(xy);

describe('segmentation', () => {
  it('computes stroke bounds', () => {
    // Float32 storage: compare with tolerance
    const b = strokeBounds(pts(0.2, 0.3, 0.5, 0.1))!;
    expect(b.minX).toBeCloseTo(0.2, 5);
    expect(b.maxX).toBeCloseTo(0.5, 5);
    expect(b.minY).toBeCloseTo(0.1, 5);
    expect(b.maxY).toBeCloseTo(0.3, 5);
    expect(strokeBounds(new Float32Array(0))).toBeNull();
  });

  it('keeps the crossbar of a "t" in the same character', () => {
    const stem = strokeBounds(pts(0.5, 0.2, 0.5, 0.6))!;
    const bar = strokeBounds(pts(0.45, 0.35, 0.56, 0.35))!;
    expect(startsNewCharacter(stem, bar)).toBe(false);
  });

  it('starts a new character for a stroke clearly to the right', () => {
    const first = strokeBounds(pts(0.2, 0.2, 0.3, 0.6))!;
    const next = strokeBounds(pts(0.45, 0.2, 0.55, 0.6))!;
    expect(startsNewCharacter(first, next)).toBe(true);
  });

  it('never splits when nothing is buffered, and merges bounds', () => {
    const b = strokeBounds(pts(0.1, 0.1, 0.2, 0.2))!;
    expect(startsNewCharacter(null, b)).toBe(false);
    const merged = mergeBounds(b, { minX: 0.5, maxX: 0.6, minY: 0, maxY: 0.9 });
    expect(merged.minX).toBeCloseTo(0.1, 5);
    expect(merged).toMatchObject({ maxX: 0.6, minY: 0, maxY: 0.9 });
  });
});
