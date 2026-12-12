/**
 * AirScribe AI — Gesture State Machine
 * Turns the per-frame output of the rule-based classifier into discrete, debounced events.
 *
 * - A gesture must be seen for N consecutive frames to START and missing for M frames to END
 *   (hysteresis — stops flicker between frames).
 * - Discrete actions (undo, pause, …) FIRE once on start, then respect a cooldown.
 *   Holding a gesture never repeats the action (previously: once per frame, ~30×/s).
 * - 'clear' (PALM_CLEAR_HOLD_MS) and 'pause' (FIST_PAUSE_HOLD_MS) must be held; releasing early cancels. §5.3
 */

import type { GestureType } from '../../types';
import {
  GESTURE_ENTER_FRAMES,
  GESTURE_EXIT_FRAMES,
  DRAW_EXIT_FRAMES,
  GESTURE_COOLDOWN_MS,
  PALM_CLEAR_HOLD_MS,
  FIST_PAUSE_HOLD_MS,
} from '../../constants';

export type GestureEvent =
  | { readonly type: 'start'; readonly gesture: GestureType }
  | { readonly type: 'end'; readonly gesture: GestureType }
  | { readonly type: 'fire'; readonly gesture: GestureType }
  | { readonly type: 'holdProgress'; readonly gesture: GestureType; readonly progress: number };

/** Gestures that only change state (no one-shot action). */
const STATEFUL_ONLY: ReadonlySet<GestureType> = new Set<GestureType>(['draw', 'none']);

/** Gestures that fire only after being held (releasing early cancels). */
const HOLD_MS: Partial<Record<GestureType, number>> = {
  clear: PALM_CLEAR_HOLD_MS,
  pause: FIST_PAUSE_HOLD_MS,
};

function exitFrames(g: GestureType): number {
  return g === 'draw' ? DRAW_EXIT_FRAMES : GESTURE_EXIT_FRAMES;
}

export class GestureStateMachine {
  private active: GestureType = 'none';
  private candidate: GestureType = 'none';
  private candidateFrames = 0;
  private candidateSince = 0;
  private missFrames = 0;
  private activeSince = 0;
  private holdFired = false;
  private readonly lastFired = new Map<GestureType, number>();

  /** The gesture currently held (after debounce). */
  getActive(): GestureType {
    return this.active;
  }

  reset(): void {
    this.active = 'none';
    this.candidate = 'none';
    this.candidateFrames = 0;
    this.missFrames = 0;
    this.holdFired = false;
  }

  /** Feed the raw classification of one frame; returns the events it produced. */
  update(raw: GestureType, now: number): GestureEvent[] {
    const events: GestureEvent[] = [];

    if (this.active !== 'none') {
      if (raw === this.active) {
        this.missFrames = 0;
        this.tickHold(now, events);
        return events;
      }
      this.missFrames++;
      if (this.missFrames < exitFrames(this.active)) return events;

      events.push({ type: 'end', gesture: this.active });
      this.active = 'none';
      this.missFrames = 0;
      this.candidate = 'none';
      this.candidateFrames = 0;
    }

    // No active gesture: debounce a candidate
    if (raw === 'none') {
      this.candidate = 'none';
      this.candidateFrames = 0;
      return events;
    }
    if (raw === this.candidate) {
      this.candidateFrames++;
    } else {
      this.candidate = raw;
      this.candidateFrames = 1;
      this.candidateSince = now;
    }

    if (this.candidateFrames >= GESTURE_ENTER_FRAMES) {
      this.active = raw;
      this.activeSince = this.candidateSince; // hold time counts from first matching frame
      this.holdFired = false;
      this.missFrames = 0;
      events.push({ type: 'start', gesture: raw });

      if (!STATEFUL_ONLY.has(raw) && HOLD_MS[raw] === undefined) {
        this.maybeFire(raw, now, events);
      }
    }
    return events;
  }

  private maybeFire(gesture: GestureType, now: number, events: GestureEvent[]): void {
    const last = this.lastFired.get(gesture);
    if (last !== undefined && now - last < GESTURE_COOLDOWN_MS) return;
    this.lastFired.set(gesture, now);
    events.push({ type: 'fire', gesture });
  }

  private tickHold(now: number, events: GestureEvent[]): void {
    const holdMs = HOLD_MS[this.active];
    if (holdMs === undefined) return;
    const progress = Math.min((now - this.activeSince) / holdMs, 1);
    events.push({ type: 'holdProgress', gesture: this.active, progress });
    if (progress >= 1 && !this.holdFired) {
      this.holdFired = true;
      this.maybeFire(this.active, now, events);
    }
  }
}
