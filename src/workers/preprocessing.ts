/**
 * AirScribe AI — Preprocessing pipeline (pure functions)
 * §4.2: All preprocessing transforms are pure functions with no side effects.
 * §5.4: 8-stage pipeline. Kept free of Worker/Comlink imports so it is unit-testable;
 * `preprocessing.worker.ts` only exposes it over Comlink.
 *
 * Stages: 1 outlier rejection · 2 RDP downsampling · 3 Catmull-Rom smoothing ·
 * 4 coordinate normalisation (aspect-preserving, centred) · 5-8 scale, pad, render, normalise.
 */

import {
  OUTLIER_STD_DEVS,
  OUTLIER_WINDOW,
  RDP_EPSILON,
  MAX_POINTS_PER_STROKE,
  CATMULL_ROM_TENSION,
  CATMULL_ROM_STEPS,
  CNN_INPUT_SIZE,
  CNN_INPUT_PADDING,
  MIN_STROKE_POINTS,
  TENSOR_SIZE,
} from '../constants';

export interface Point {
  x: number;
  y: number;
}

/** Max times RDP epsilon is doubled before falling back to uniform resampling. */
const MAX_RDP_PASSES = 8;

/** Minimum bounding-box extent (normalised units) below which a glyph is a dot. */
const DOT_EXTENT = 1e-4;

// ─── Stage 1: Outlier Rejection ─────────────────────────────────────────────
/**
 * §5.4: Points whose step velocity is > N standard deviations above the
 * *rolling* mean velocity (window of the last OUTLIER_WINDOW kept steps) are discarded.
 */
export function rejectOutliers(points: readonly Point[]): Point[] {
  if (points.length < 3) return [...points];

  const result: Point[] = [points[0]!];
  const recent: number[] = [];

  for (let i = 1; i < points.length; i++) {
    const prev = result[result.length - 1]!;
    const curr = points[i]!;
    const v = Math.hypot(curr.x - prev.x, curr.y - prev.y);

    if (recent.length >= 5) {
      const mean = recent.reduce((a, b) => a + b, 0) / recent.length;
      const std = Math.sqrt(
        recent.reduce((s, x) => s + (x - mean) ** 2, 0) / recent.length
      );
      if (v > mean + OUTLIER_STD_DEVS * std && v > mean * 2) {
        continue; // outlier — discard
      }
    }

    result.push(curr);
    recent.push(v);
    if (recent.length > OUTLIER_WINDOW) recent.shift();
  }

  return result;
}

// ─── Stage 2: RDP Downsampling ──────────────────────────────────────────────
function perpendicularDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const norm = Math.hypot(dx, dy);
  if (norm === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / norm;
}

export function rdpSimplify(points: readonly Point[], epsilon: number): Point[] {
  if (points.length <= 2) return [...points];

  let maxDist = 0;
  let maxIdx = 0;
  const first = points[0]!;
  const last = points[points.length - 1]!;

  for (let i = 1; i < points.length - 1; i++) {
    const d = perpendicularDistance(points[i]!, first, last);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }

  if (maxDist > epsilon) {
    const left = rdpSimplify(points.slice(0, maxIdx + 1), epsilon);
    const right = rdpSimplify(points.slice(maxIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

/** Uniform arc-length resample to exactly `count` points. */
export function resampleUniform(points: readonly Point[], count: number): Point[] {
  if (points.length < 2 || count < 2) return [...points];

  const cumulative: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    cumulative.push(cumulative[i - 1]! + Math.hypot(b.x - a.x, b.y - a.y));
  }
  const total = cumulative[cumulative.length - 1]!;
  if (total === 0) return [points[0]!, points[points.length - 1]!];

  const out: Point[] = [];
  let seg = 1;
  for (let k = 0; k < count; k++) {
    const target = (k / (count - 1)) * total;
    while (seg < cumulative.length - 1 && cumulative[seg]! < target) seg++;
    const a = points[seg - 1]!;
    const b = points[seg]!;
    const span = cumulative[seg]! - cumulative[seg - 1]!;
    const t = span === 0 ? 0 : (target - cumulative[seg - 1]!) / span;
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return out;
}

/**
 * §5.4: Reduce to ≤ MAX_POINTS_PER_STROKE using RDP. Epsilon doubles each pass and
 * the number of passes is capped, then falls back to uniform resampling — this can
 * never loop forever (the previous implementation re-ran RDP with the same epsilon).
 */
export function downsample(points: readonly Point[]): Point[] {
  let result = rdpSimplify(points, RDP_EPSILON);
  let epsilon = RDP_EPSILON;
  for (let pass = 0; pass < MAX_RDP_PASSES && result.length > MAX_POINTS_PER_STROKE; pass++) {
    epsilon *= 2;
    result = rdpSimplify(result, epsilon);
  }
  if (result.length > MAX_POINTS_PER_STROKE) {
    result = resampleUniform(result, MAX_POINTS_PER_STROKE);
  }
  return result;
}

// ─── Stage 3: Catmull-Rom Smoothing ─────────────────────────────────────────
/**
 * §5.4: Cardinal spline through the sampled points. Tension scales the *tangents*
 * (tension 0.5 = standard Catmull-Rom); every segment starts at p1 and ends at p2.
 */
export function catmullRomSmooth(points: readonly Point[]): Point[] {
  if (points.length < 4) return [...points];

  const s = CATMULL_ROM_TENSION;
  const result: Point[] = [];

  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(i - 1, 0)]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[Math.min(i + 2, points.length - 1)]!;

    const m1x = s * (p2.x - p0.x);
    const m1y = s * (p2.y - p0.y);
    const m2x = s * (p3.x - p1.x);
    const m2y = s * (p3.y - p1.y);

    for (let k = 0; k < CATMULL_ROM_STEPS; k++) {
      const u = k / CATMULL_ROM_STEPS;
      const u2 = u * u;
      const u3 = u2 * u;
      const h00 = 2 * u3 - 3 * u2 + 1;
      const h10 = u3 - 2 * u2 + u;
      const h01 = -2 * u3 + 3 * u2;
      const h11 = u3 - u2;
      result.push({
        x: h00 * p1.x + h10 * m1x + h01 * p2.x + h11 * m2x,
        y: h00 * p1.y + h10 * m1y + h01 * p2.y + h11 * m2y,
      });
    }
  }

  result.push(points[points.length - 1]!);
  return result;
}

// ─── Stage 4: Coordinate Normalisation ──────────────────────────────────────
/**
 * §5.4: Scale the joint bounding box of all strokes into the unit square,
 * preserving aspect ratio, with the shorter side centred.
 * Returns null when the glyph has (almost) zero extent — treated as a dot (§5.5).
 */
export function normaliseStrokes(strokes: readonly (readonly Point[])[]): Point[][] | null {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const stroke of strokes) {
    for (const p of stroke) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!Number.isFinite(minX)) return null;

  const width = maxX - minX;
  const height = maxY - minY;
  const scale = Math.max(width, height);
  if (scale < DOT_EXTENT) return null;

  const offsetX = (1 - width / scale) / 2;
  const offsetY = (1 - height / scale) / 2;

  return strokes.map((stroke) =>
    stroke.map((p) => ({
      x: (p.x - minX) / scale + offsetX,
      y: (p.y - minY) / scale + offsetY,
    }))
  );
}

// ─── Stages 5–8: Render to CNN input ────────────────────────────────────────
/** Brush core radius in pixels (≈ 2px stroke) and soft edge width. */
const BRUSH_CORE = 0.9;
const BRUSH_SOFT = 1.0;

function splat(pixels: Float32Array, size: number, fx: number, fy: number): void {
  const reach = Math.ceil(BRUSH_CORE + BRUSH_SOFT);
  const x0 = Math.floor(fx) - reach;
  const y0 = Math.floor(fy) - reach;
  for (let py = y0; py <= y0 + 2 * reach + 1; py++) {
    if (py < 0 || py >= size) continue;
    for (let px = x0; px <= x0 + 2 * reach + 1; px++) {
      if (px < 0 || px >= size) continue;
      const d = Math.hypot(px + 0.5 - fx, py + 0.5 - fy);
      const v = Math.min(1, Math.max(0, 1 - (d - BRUSH_CORE) / BRUSH_SOFT));
      const idx = py * size + px;
      if (v > pixels[idx]!) pixels[idx] = v;
    }
  }
}

/** Anti-aliased polyline render of normalised strokes onto a 64×64 float grid in [0,1]. */
export function renderToTensor(strokes: readonly (readonly Point[])[] | null): Float32Array {
  const size = CNN_INPUT_SIZE;
  const usable = size - 2 * CNN_INPUT_PADDING;
  const pixels = new Float32Array(TENSOR_SIZE);

  if (!strokes) {
    // §5.5: zero-area bounding box → centred dot
    splat(pixels, size, size / 2, size / 2);
    return pixels;
  }

  for (const stroke of strokes) {
    const pts = stroke.map((p) => ({
      x: p.x * usable + CNN_INPUT_PADDING,
      y: p.y * usable + CNN_INPUT_PADDING,
    }));
    if (pts.length === 1) {
      splat(pixels, size, pts[0]!.x, pts[0]!.y);
      continue;
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 2));
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        splat(pixels, size, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
      }
    }
  }
  return pixels;
}

// ─── Public pipeline ────────────────────────────────────────────────────────
function toPoints(raw: Float32Array): Point[] {
  const points: Point[] = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    points.push({ x: raw[i]!, y: raw[i + 1]! });
  }
  return points;
}

/**
 * Full pipeline for one character made of one or more strokes (e.g. "A", "t", "x").
 * Returns Float32Array(TENSOR_SIZE), or an empty array if no stroke is long enough (§5.5).
 */
export function preprocessCharacter(rawStrokes: readonly Float32Array[]): Float32Array {
  const cleaned: Point[][] = [];

  for (const raw of rawStrokes) {
    const points = toPoints(raw);
    if (points.length < MIN_STROKE_POINTS) continue; // §5.5: discard strokes < 10 points
    const smoothed = catmullRomSmooth(downsample(rejectOutliers(points)));
    cleaned.push(smoothed);
  }

  if (cleaned.length === 0) return new Float32Array(0);
  return renderToTensor(normaliseStrokes(cleaned));
}
