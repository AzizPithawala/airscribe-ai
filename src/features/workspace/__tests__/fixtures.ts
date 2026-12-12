import type { LandmarkPoint } from '../../../types';

const P = (x: number, y: number, z = 0): LandmarkPoint => ({ x, y, z });

/**
 * Synthetic upright hand. `ext` = [thumb, index, middle, ring, pinky] extended flags.
 * Geometry is proportioned like a real hand: palm ≈ 0.22 of frame height, so a pointing
 * finger is NOT "0.15 of the whole frame" above its joint (the old rules assumed that).
 * `scale` shrinks/grows the hand, `rot` rotates it (radians) to prove invariance.
 */
export function makeHand(
  ext: [boolean, boolean, boolean, boolean, boolean],
  scale = 1,
  rot = 0
): LandmarkPoint[] {
  const lm: LandmarkPoint[] = new Array(21).fill(0).map(() => P(0, 0));
  const wx = 0.5;
  const wy = 0.8;
  const u = 0.22 * scale; // palm size
  const set = (i: number, dx: number, dy: number) => {
    const rx = dx * Math.cos(rot) - dy * Math.sin(rot);
    const ry = dx * Math.sin(rot) + dy * Math.cos(rot);
    lm[i] = P(wx + rx * u, wy + ry * u);
  };

  set(0, 0, 0);
  // Thumb (points sideways when extended, tucks over the palm otherwise)
  set(1, -0.35, -0.2);
  set(2, -0.6, -0.4);
  if (ext[0]) {
    set(3, -0.95, -0.6);
    set(4, -1.25, -0.75);
  } else {
    set(3, -0.45, -0.7);
    set(4, -0.2, -0.75);
  }

  const xs = [-0.35, 0, 0.3, 0.55];
  for (let f = 0; f < 4; f++) {
    const base = 5 + f * 4;
    const x = xs[f]!;
    const mcpY = f === 1 ? -1 : -0.95; // middle is the longest → palm size anchor
    set(base, x, mcpY);
    if (ext[f + 1]) {
      set(base + 1, x, mcpY - 0.45);
      set(base + 2, x, mcpY - 0.75);
      set(base + 3, x, mcpY - 1.0);
    } else {
      set(base + 1, x, mcpY - 0.35);
      set(base + 2, x, mcpY - 0.1);
      set(base + 3, x, mcpY + 0.15);
    }
  }
  return lm;
}

export const POINTING = (s = 1, r = 0) => makeHand([false, true, false, false, false], s, r);
export const PEACE = (s = 1, r = 0) => makeHand([false, true, true, false, false], s, r);
export const OPEN_PALM = (s = 1, r = 0) => makeHand([true, true, true, true, true], s, r);
export const FIST = (s = 1, r = 0) => makeHand([false, false, false, false, false], s, r);
