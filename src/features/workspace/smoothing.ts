/**
 * AirScribe AI — Pen-point smoothing
 * Exponential moving average on the fingertip position. Hand-tracking landmarks jitter by a
 * pixel or two even when the hand is still; the user's sensitivity setting controls how much
 * of that is filtered (low sensitivity = heavier smoothing, high = more responsive).
 */

export interface Point2 {
  x: number;
  y: number;
}

/** EMA factor for a sensitivity in 0–1: 0.2 (very smooth) … 1.0 (raw). */
export function smoothingAlpha(sensitivity: number): number {
  const s = Math.min(Math.max(sensitivity, 0), 1);
  return 0.2 + 0.8 * s;
}

export class PointSmoother {
  private prev: Point2 | null = null;

  /** Smooth the next point of the current stroke. */
  next(p: Point2, alpha: number): Point2 {
    if (!this.prev) {
      this.prev = { ...p };
      return p;
    }
    this.prev = {
      x: this.prev.x + alpha * (p.x - this.prev.x),
      y: this.prev.y + alpha * (p.y - this.prev.y),
    };
    return { ...this.prev };
  }

  /** Call when the pen lifts so the next stroke does not start with a smeared first point. */
  reset(): void {
    this.prev = null;
  }
}
