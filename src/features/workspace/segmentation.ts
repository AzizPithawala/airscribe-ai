/**
 * AirScribe AI — Character segmentation (pure helpers)
 * A character may be made of several strokes (A, t, x, 4 …). Strokes belong to the same
 * character until either a pause (CHAR_PAUSE_MS, handled by the caller's timer) or a new
 * stroke that starts clearly to the right of everything drawn so far.
 */

import { CHAR_GAP_RATIO } from '../../constants';

export interface Bounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** Smallest glyph width (normalised) used when judging "to the right of", so dots/lines count. */
const MIN_GLYPH_WIDTH = 0.05;

/** Bounds of interleaved [x0,y0,x1,y1,…] points; null for an empty array. */
export function strokeBounds(points: Float32Array): Bounds | null {
  if (points.length < 2) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i + 1 < points.length; i += 2) {
    const x = points[i]!;
    const y = points[i + 1]!;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, maxX, minY, maxY };
}

export function mergeBounds(a: Bounds | null, b: Bounds): Bounds {
  if (!a) return b;
  return {
    minX: Math.min(a.minX, b.minX),
    maxX: Math.max(a.maxX, b.maxX),
    minY: Math.min(a.minY, b.minY),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

/**
 * True when a new stroke starts far enough right of the buffered glyph that it must be the
 * next character. Overlapping or nearby strokes (the crossbar of a "t") stay in the same one.
 */
export function startsNewCharacter(buffered: Bounds | null, next: Bounds): boolean {
  if (!buffered) return false;
  const width = Math.max(buffered.maxX - buffered.minX, MIN_GLYPH_WIDTH);
  return next.minX > buffered.maxX + CHAR_GAP_RATIO * width;
}
