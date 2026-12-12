import { describe, it, expect } from 'vitest';
import { GestureStateMachine, type GestureEvent } from '../GestureStateMachine';
import type { GestureType } from '../../../types';

const FRAME_MS = 33;

/** Feed `frames` identical frames starting at t0; returns all events and the end time. */
function feed(m: GestureStateMachine, g: GestureType, frames: number, t0: number) {
  const events: GestureEvent[] = [];
  let t = t0;
  for (let i = 0; i < frames; i++) {
    events.push(...m.update(g, t));
    t += FRAME_MS;
  }
  return { events, t };
}

const fires = (e: GestureEvent[], g: GestureType) =>
  e.filter((x) => x.type === 'fire' && x.gesture === g).length;

describe('GestureStateMachine', () => {
  it('fires undo exactly once while the gesture is held for 2 seconds', () => {
    const m = new GestureStateMachine();
    const { events } = feed(m, 'undo', 60, 1000); // ~2 s at 30 fps
    expect(fires(events, 'undo')).toBe(1);
  });

  it('ignores a single-frame flicker', () => {
    const m = new GestureStateMachine();
    const { events } = feed(m, 'undo', 1, 0);
    expect(events).toEqual([]);
  });

  it('fires clear only after the 400 ms hold', () => {
    const m = new GestureStateMachine();
    const { events } = feed(m, 'clear', 20, 0); // ~660 ms
    expect(fires(events, 'clear')).toBe(1);
  });

  it('does not fire clear when released at ~200 ms', () => {
    const m = new GestureStateMachine();
    const held = feed(m, 'clear', 6, 0); // ~200 ms
    const released = feed(m, 'none', 10, held.t);
    expect([...held.events, ...released.events].filter((e) => e.type === 'fire')).toEqual([]);
  });

  it('survives brief tracking glitches inside a draw gesture (hysteresis)', () => {
    const m = new GestureStateMachine();
    const a = feed(m, 'draw', 5, 0);
    const glitch = feed(m, 'none', 2, a.t);
    const b = feed(m, 'draw', 5, glitch.t);
    const all = [...a.events, ...glitch.events, ...b.events];
    expect(all.filter((e) => e.type === 'start')).toHaveLength(1);
    expect(all.filter((e) => e.type === 'end')).toHaveLength(0);
  });

  it('ends draw after the exit frames and applies a cooldown to re-fires', () => {
    const m = new GestureStateMachine();
    const a = feed(m, 'undo', 5, 0);
    const gap = feed(m, 'none', 5, a.t);
    const b = feed(m, 'undo', 5, gap.t); // well inside the 800 ms cooldown
    expect(fires([...a.events, ...gap.events, ...b.events], 'undo')).toBe(1);
  });

  it('does not pause when the hand briefly closes after a stroke', () => {
    const m = new GestureStateMachine();
    const { events } = feed(m, 'pause', 15, 1000); // ~0.5 s of fist
    expect(fires(events, 'pause')).toBe(0);
  });

  it('pauses once after the fist is held for 1 second', () => {
    const m = new GestureStateMachine();
    const { events } = feed(m, 'pause', 60, 1000); // ~2 s
    expect(fires(events, 'pause')).toBe(1);
  });
});
