import { describe, it, expect, vi, afterEach } from 'vitest';
import { StrokeEngine } from '../StrokeEngine';
import type { CompletedStroke } from '../../../types';
import { MAX_STROKE_POINTS, STROKE_END_MS } from '../../../constants';

afterEach(() => vi.useRealTimers());

function collect(engine: StrokeEngine) {
  const completed: CompletedStroke[] = [];
  let cancelled = 0;
  engine.on('strokeComplete', (e) => e.completedStroke && completed.push(e.completedStroke));
  engine.on('strokeCancel', () => cancelled++);
  return { completed, cancelled: () => cancelled };
}

describe('StrokeEngine', () => {
  it('keeps points in order for strokes longer than the initial buffer', () => {
    const engine = new StrokeEngine();
    const { completed } = collect(engine);
    for (let i = 0; i < 1500; i++) engine.addPoint(i / 2000, 0.5);
    engine.completeStroke();

    expect(completed).toHaveLength(1);
    const pts = completed[0]!.points;
    expect(pts.length).toBe(1500 * 2);
    for (let i = 1; i < 1500; i++) {
      expect(pts[i * 2]!).toBeGreaterThan(pts[(i - 1) * 2]!);
    }
  });

  it('splits a stroke at the hard point cap instead of growing forever', () => {
    const engine = new StrokeEngine();
    const { completed } = collect(engine);
    for (let i = 0; i < MAX_STROKE_POINTS + 20; i++) engine.addPoint(0.1, 0.1);
    expect(completed).toHaveLength(1);
    expect(completed[0]!.points.length).toBe(MAX_STROKE_POINTS * 2);
  });

  it('cancels (and reports) strokes shorter than the minimum', () => {
    const engine = new StrokeEngine();
    const { completed, cancelled } = collect(engine);
    for (let i = 0; i < 4; i++) engine.addPoint(0.2, 0.2);
    expect(engine.completeStroke()).toBeNull();
    expect(completed).toHaveLength(0);
    expect(cancelled()).toBe(1);
    expect(engine.getIsDrawing()).toBe(false);
  });

  it('completes the stroke after a pen-up delay, unless drawing resumes', () => {
    vi.useFakeTimers();
    const engine = new StrokeEngine();
    const { completed } = collect(engine);
    for (let i = 0; i < 12; i++) engine.addPoint(i / 20, 0.3);

    engine.penUp();
    vi.advanceTimersByTime(STROKE_END_MS - 50);
    engine.addPoint(0.7, 0.3); // resumes — same stroke
    vi.advanceTimersByTime(STROKE_END_MS * 2);
    expect(completed).toHaveLength(0);

    engine.penUp();
    vi.advanceTimersByTime(STROKE_END_MS + 1);
    expect(completed).toHaveLength(1);
    expect(completed[0]!.points.length).toBe(13 * 2);
  });

  it('hands out copies, so the caller can transfer them without corrupting the engine', () => {
    const engine = new StrokeEngine();
    const { completed } = collect(engine);
    for (let i = 0; i < 12; i++) engine.addPoint(i / 20, 0.3);
    engine.completeStroke();
    for (let i = 0; i < 12; i++) engine.addPoint(0.9, 0.9);
    engine.completeStroke();
    expect(completed[0]!.points[0]).toBe(0);
    expect(completed[1]!.points[0]).toBeCloseTo(0.9);
  });
});
