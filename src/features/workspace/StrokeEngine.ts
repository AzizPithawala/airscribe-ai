/**
 * AirScribe AI — Stroke Engine
 * §4.4: Canvas Architecture (Critical Path)
 * §8.2: StrokeEngine Module — maintains the stroke buffer, computes velocity/pressure,
 *        detects stroke start/end events.
 *
 * "State: mutable Float32Array buffers (not React state)."
 * "Events emitted: strokeStart, strokePoint, strokeComplete, strokeCancel."
 *
 * Gesture classification lives in gestureRules.ts + GestureStateMachine.ts; this engine only
 * receives "pen is down at (x, y)" and "pen lifted / hand lost" signals.
 *
 * The buffer grows by doubling (the previous fixed ring buffer wrapped after 512 points and
 * returned long strokes with their points in the wrong order).
 */

import { v4 as uuid } from 'uuid';
import {
  STROKE_BUFFER_SIZE,
  MAX_STROKE_POINTS,
  MIN_STROKE_POINTS,
  OCCLUSION_BUFFER_MS,
  STROKE_END_MS,
} from '../../constants';
import type { CompletedStroke } from '../../types';

export type StrokeEventType = 'strokeStart' | 'strokePoint' | 'strokeComplete' | 'strokeCancel';

export interface StrokeEvent {
  readonly type: StrokeEventType;
  readonly strokeId?: string;
  readonly point?: { x: number; y: number };
  readonly completedStroke?: CompletedStroke;
}

type StrokeEventListener = (event: StrokeEvent) => void;

export class StrokeEngine {
  /** §4.4: Interleaved [x0,y0,x1,y1,...] for cache efficiency */
  private points = new Float32Array(STROKE_BUFFER_SIZE * 2);
  private timestamps = new Uint32Array(STROKE_BUFFER_SIZE);
  private pressure = new Float32Array(STROKE_BUFFER_SIZE);
  private capacity = STROKE_BUFFER_SIZE;
  private pointCount = 0;

  private currentStrokeId: string | null = null;
  private strokeStartTime = 0;
  private isDrawing = false;

  private prevX = 0;
  private prevY = 0;
  private prevTimestamp = 0;

  /** Timer that completes the stroke after a pen-up or occlusion (§5.5) */
  private endTimerId: ReturnType<typeof setTimeout> | null = null;

  private readonly listeners = new Map<StrokeEventType, StrokeEventListener[]>();

  /** Subscribe to stroke events */
  on(type: StrokeEventType, listener: StrokeEventListener): () => void {
    const existing = this.listeners.get(type) ?? [];
    this.listeners.set(type, [...existing, listener]);
    return () => {
      const current = this.listeners.get(type) ?? [];
      this.listeners.set(type, current.filter((l) => l !== listener));
    };
  }

  private emit(event: StrokeEvent): void {
    for (const handler of this.listeners.get(event.type) ?? []) {
      handler(event);
    }
  }

  /** Pen is down at normalised position (x, y). Called once per frame while drawing. */
  addPoint(x: number, y: number): void {
    this.clearEndTimer();

    if (this.isDrawing && this.pointCount >= MAX_STROKE_POINTS) {
      // Hard cap reached: close this stroke and continue in a new one
      this.completeStroke();
    }
    if (!this.isDrawing) this.startStroke();

    // performance.now() is monotonic; Date.now() can jump with clock changes
    const now = performance.now();
    this.ensureCapacity(this.pointCount + 1);

    const i = this.pointCount;
    this.points[i * 2] = x;
    this.points[i * 2 + 1] = y;
    this.timestamps[i] = Math.round(now - this.strokeStartTime);

    // §4.4: Pressure proxy from velocity (higher velocity = lower pressure)
    const dt = now - this.prevTimestamp;
    if (this.prevTimestamp > 0 && dt > 0) {
      const velocity = Math.hypot(x - this.prevX, y - this.prevY) / dt;
      this.pressure[i] = Math.max(0, Math.min(1, 1 - velocity * 5));
    } else {
      this.pressure[i] = 0.5;
    }

    this.prevX = x;
    this.prevY = y;
    this.prevTimestamp = now;
    this.pointCount++;

    this.emit({ type: 'strokePoint', strokeId: this.currentStrokeId ?? undefined, point: { x, y } });
  }

  /**
   * Deliberate pen-up while the hand is still tracked. The stroke completes after
   * STROKE_END_MS unless drawing resumes first (so brief tracking glitches don't split strokes).
   */
  penUp(): void {
    this.scheduleEnd(STROKE_END_MS);
  }

  /** Hand lost mid-stroke: hold the buffer for OCCLUSION_BUFFER_MS before completing. §5.5 */
  handLost(): void {
    this.scheduleEnd(OCCLUSION_BUFFER_MS);
  }

  /** Complete the current stroke now. Returns it, or null if there was none / it was too short. */
  completeStroke(): CompletedStroke | null {
    this.clearEndTimer();
    if (!this.isDrawing || !this.currentStrokeId) return null;

    const strokeId = this.currentStrokeId;

    // §5.5: Discard strokes < 10 points — minimum viable stroke threshold
    if (this.pointCount < MIN_STROKE_POINTS) {
      this.resetBuffer();
      this.emit({ type: 'strokeCancel', strokeId });
      return null;
    }

    const n = this.pointCount;
    const completed: CompletedStroke = {
      strokeId,
      points: this.points.slice(0, n * 2),
      timestamps: this.timestamps.slice(0, n),
      pressure: this.pressure.slice(0, n),
    };

    this.resetBuffer();
    this.emit({ type: 'strokeComplete', strokeId, completedStroke: completed });
    return completed;
  }

  /** Abort the current stroke without emitting a completed stroke. */
  cancelStroke(): void {
    this.clearEndTimer();
    if (!this.isDrawing) return;
    const strokeId = this.currentStrokeId ?? undefined;
    this.resetBuffer();
    this.emit({ type: 'strokeCancel', strokeId });
  }

  getIsDrawing(): boolean {
    return this.isDrawing;
  }

  /** Destroy and cleanup */
  destroy(): void {
    this.clearEndTimer();
    this.listeners.clear();
    this.resetBuffer();
  }

  // ─── internals ────────────────────────────────────────────────────────────

  private startStroke(): void {
    this.currentStrokeId = uuid();
    this.strokeStartTime = performance.now();
    this.isDrawing = true;
    this.pointCount = 0;
    this.prevTimestamp = 0;
    this.emit({ type: 'strokeStart', strokeId: this.currentStrokeId });
  }

  private scheduleEnd(delayMs: number): void {
    if (!this.isDrawing) return;
    // A shorter pending timer wins; never extend an already-running one
    if (this.endTimerId) return;
    this.endTimerId = setTimeout(() => {
      this.endTimerId = null;
      this.completeStroke();
    }, delayMs);
  }

  private clearEndTimer(): void {
    if (this.endTimerId) {
      clearTimeout(this.endTimerId);
      this.endTimerId = null;
    }
  }

  private ensureCapacity(needed: number): void {
    if (needed <= this.capacity) return;
    let next = this.capacity;
    while (next < needed) next *= 2;

    const points = new Float32Array(next * 2);
    points.set(this.points);
    const timestamps = new Uint32Array(next);
    timestamps.set(this.timestamps);
    const pressure = new Float32Array(next);
    pressure.set(this.pressure);

    this.points = points;
    this.timestamps = timestamps;
    this.pressure = pressure;
    this.capacity = next;
  }

  private resetBuffer(): void {
    this.isDrawing = false;
    this.currentStrokeId = null;
    this.pointCount = 0;
    this.prevX = 0;
    this.prevY = 0;
    this.prevTimestamp = 0;
  }
}
