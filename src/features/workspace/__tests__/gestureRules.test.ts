import { describe, it, expect } from 'vitest';
import { classifyGesture } from '../gestureRules';
import { FIST, OPEN_PALM, PEACE, POINTING } from './fixtures';

describe('classifyGesture', () => {
  it('returns none for empty landmarks', () => {
    expect(classifyGesture([]).type).toBe('none');
  });

  it('detects the draw gesture on a realistically proportioned hand', () => {
    const g = classifyGesture(POINTING());
    expect(g.type).toBe('draw');
    expect(g.confidence).toBeGreaterThanOrEqual(0.7);
  });

  it('is invariant to hand size', () => {
    expect(classifyGesture(POINTING(0.4)).type).toBe('draw');
    expect(classifyGesture(POINTING(1.5)).type).toBe('draw');
    expect(classifyGesture(OPEN_PALM(0.4)).type).toBe('clear');
  });

  it('is invariant to hand rotation', () => {
    expect(classifyGesture(POINTING(1, 0.6)).type).toBe('draw');
    expect(classifyGesture(POINTING(1, -0.6)).type).toBe('draw');
  });

  it('detects undo (two fingers), clear (open palm) and pause (fist)', () => {
    expect(classifyGesture(PEACE()).type).toBe('undo');
    expect(classifyGesture(OPEN_PALM()).type).toBe('clear');
    expect(classifyGesture(FIST()).type).toBe('pause');
  });
});
