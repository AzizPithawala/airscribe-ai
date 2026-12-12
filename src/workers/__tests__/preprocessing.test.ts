import { describe, it, expect } from 'vitest';
import {
  catmullRomSmooth,
  downsample,
  normaliseStrokes,
  preprocessCharacter,
  rejectOutliers,
  type Point,
} from '../preprocessing';
import { CNN_INPUT_SIZE, MAX_POINTS_PER_STROKE, TENSOR_SIZE } from '../../constants';

function flat(points: Point[]): Float32Array {
  const a = new Float32Array(points.length * 2);
  points.forEach((p, i) => {
    a[i * 2] = p.x;
    a[i * 2 + 1] = p.y;
  });
  return a;
}

function columnsWithInk(t: Float32Array): number[] {
  const cols = new Set<number>();
  t.forEach((v, i) => {
    if (v > 0.5) cols.add(i % CNN_INPUT_SIZE);
  });
  return [...cols];
}

describe('downsample', () => {
  it('terminates on a 512-point zigzag and respects the point cap', () => {
    const zigzag = Array.from({ length: 512 }, (_, i) => ({ x: i / 512, y: (i % 2) * 0.05 }));
    const out = downsample(zigzag);
    expect(out.length).toBeLessThanOrEqual(MAX_POINTS_PER_STROKE);
    expect(out.length).toBeGreaterThanOrEqual(2);
  });
});

describe('catmullRomSmooth', () => {
  it('passes through every control point (segments start at p1 and meet at p2)', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
      { x: 0, y: 2 },
    ];
    const out = catmullRomSmooth(pts);
    // 10 samples per segment, so control point i is sample i*10
    expect(out[10]).toEqual({ x: 1, y: 0 });
    expect(out[20]).toEqual({ x: 1, y: 1 });
    // No discontinuity: the sample right before a control point is close to it
    const before = out[9]!;
    expect(Math.hypot(before.x - 1, before.y - 0)).toBeLessThan(0.3);
  });
});

describe('rejectOutliers', () => {
  it('drops a single wild jump but keeps ordinary points', () => {
    const pts: Point[] = Array.from({ length: 30 }, (_, i) => ({ x: i * 0.01, y: 0.5 }));
    pts[15] = { x: 0.9, y: 0.9 };
    const out = rejectOutliers(pts);
    expect(out.some((p) => p.x === 0.9)).toBe(false);
    expect(out.length).toBe(29);
  });
});

describe('normaliseStrokes', () => {
  it('centres a thin vertical line horizontally and keeps aspect ratio', () => {
    const line = Array.from({ length: 10 }, (_, i) => ({ x: 0.5, y: i / 18 }));
    const out = normaliseStrokes([line])!;
    expect(out[0]![0]!.x).toBeCloseTo(0.5, 5);
    expect(out[0]![0]!.y).toBeCloseTo(0, 5);
    expect(out[0]![9]!.y).toBeCloseTo(1, 5);
  });

  it('returns null for a zero-extent glyph', () => {
    expect(normaliseStrokes([[{ x: 0.3, y: 0.3 }, { x: 0.3, y: 0.3 }]])).toBeNull();
  });
});

describe('preprocessCharacter', () => {
  it('returns an empty array when every stroke is too short', () => {
    const short = flat(Array.from({ length: 5 }, (_, i) => ({ x: i * 0.1, y: 0 })));
    expect(preprocessCharacter([short]).length).toBe(0);
  });

  it('renders a vertical line centred in the 64x64 grid', () => {
    const line = flat(Array.from({ length: 20 }, (_, i) => ({ x: 0.5, y: 0.2 + i * 0.02 })));
    const tensor = preprocessCharacter([line]);
    expect(tensor.length).toBe(TENSOR_SIZE);
    const cols = columnsWithInk(tensor);
    const centre = (Math.min(...cols) + Math.max(...cols)) / 2;
    expect(centre).toBeGreaterThan(30);
    expect(centre).toBeLessThan(34);
    expect(Math.max(...tensor)).toBe(1);
    expect(Math.min(...tensor)).toBe(0);
  });

  it('combines multiple strokes into one tensor (e.g. a plus sign)', () => {
    const v = flat(Array.from({ length: 15 }, (_, i) => ({ x: 0.5, y: 0.3 + i * 0.02 })));
    const h = flat(Array.from({ length: 15 }, (_, i) => ({ x: 0.36 + i * 0.02, y: 0.44 })));
    const tensor = preprocessCharacter([v, h]);
    // Centre of the plus should have ink
    expect(tensor[32 * CNN_INPUT_SIZE + 32]!).toBeGreaterThan(0.5);
  });

  it('is deterministic', () => {
    const s = flat(Array.from({ length: 30 }, (_, i) => ({ x: 0.3 + 0.01 * i, y: 0.4 + 0.3 * Math.sin(i / 5) })));
    expect(preprocessCharacter([s])).toEqual(preprocessCharacter([s]));
  });
});
