import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { CharacterPipeline, type PipelineDeps } from '../CharacterPipeline';
import { useSessionStore } from '../../../store/sessionStore';
import { useModelStore } from '../../../store/modelStore';
import { CHAR_PAUSE_MS, TENSOR_SIZE, WORD_PAUSE_MS } from '../../../constants';
import type { CompletedStroke, Prediction } from '../../../types';

function stroke(id: string, x0: number, x1: number): CompletedStroke {
  const n = 12;
  const points = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    points[i * 2] = x0 + ((x1 - x0) * i) / (n - 1);
    points[i * 2 + 1] = 0.3 + i * 0.02;
  }
  return { strokeId: id, points, timestamps: new Uint32Array(n), pressure: new Float32Array(n) };
}

function makeDeps(letters: string[], overrides: Partial<PipelineDeps> = {}) {
  let call = 0;
  const preprocess: Mock<PipelineDeps['preprocess']> = vi.fn(async () => new Float32Array(TENSOR_SIZE).fill(0.5));
  const deps: PipelineDeps = {
    preprocess,
    predict: async (): Promise<Prediction> => ({
      text: letters[call++] ?? '?',
      confidence: 0.95,
      alternatives: [],
      modelId: 'test',
      latencyMs: 1,
    }),
    isReady: () => true,
    ...overrides,
  };
  return { deps, preprocess };
}

/** Let queued promise callbacks run while fake timers are active. */
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  useSessionStore.getState().resetSession();
  useModelStore.setState({ sessionPredictions: 0, sessionCorrect: 0, sessionAccuracy: 0 });
});
afterEach(() => vi.useRealTimers());

describe('CharacterPipeline', () => {
  it('keeps overlapping strokes in one character (e.g. a "t")', async () => {
    const { deps, preprocess } = makeDeps(['t']);
    const p = new CharacterPipeline(deps);
    p.processStroke(stroke('a', 0.5, 0.5));
    p.processStroke(stroke('b', 0.45, 0.56));

    await vi.advanceTimersByTimeAsync(CHAR_PAUSE_MS + 10);
    expect(preprocess).toHaveBeenCalledTimes(1);
    expect(preprocess.mock.calls[0]![0]).toHaveLength(2); // both strokes in one call
    expect(useSessionStore.getState().pendingWord).toBe('t');
  });

  it('splits a stroke far to the right into a new character, in writing order', async () => {
    const { deps, preprocess } = makeDeps(['h', 'i']);
    const p = new CharacterPipeline(deps);
    p.processStroke(stroke('a', 0.2, 0.3));
    p.processStroke(stroke('b', 0.6, 0.7)); // clearly to the right → flushes the first
    await flush();
    await vi.advanceTimersByTimeAsync(CHAR_PAUSE_MS + 10);

    expect(preprocess).toHaveBeenCalledTimes(2);
    expect(useSessionStore.getState().pendingWord).toBe('hi');
  });

  it('commits the pending characters as one word after the word pause', async () => {
    const onWordCommitted = vi.fn();
    const p = new CharacterPipeline(makeDeps(['o', 'k'], { onWordCommitted }).deps);
    p.processStroke(stroke('a', 0.2, 0.3));
    p.processStroke(stroke('b', 0.6, 0.7));
    await vi.advanceTimersByTimeAsync(CHAR_PAUSE_MS + WORD_PAUSE_MS + 100);

    const { words, pendingWord } = useSessionStore.getState();
    expect(words).toHaveLength(1);
    expect(words[0]!.text).toBe('ok');
    expect(words[0]!.samples).toHaveLength(2);
    expect(pendingWord).toBe('');
    expect(onWordCommitted).toHaveBeenCalledTimes(1);
  });

  it('undoes the last pending character before touching committed words', async () => {
    const p = new CharacterPipeline(makeDeps(['a', 'b']).deps);
    p.processStroke(stroke('a', 0.2, 0.3));
    p.processStroke(stroke('b', 0.6, 0.7));
    await vi.advanceTimersByTimeAsync(CHAR_PAUSE_MS + 10);
    expect(useSessionStore.getState().pendingWord).toBe('ab');

    expect(p.undoPending()).toBe(true);
    expect(useSessionStore.getState().pendingWord).toBe('a');
    expect(p.undoPending()).toBe(true);
    expect(p.undoPending()).toBe(false);
  });

  it('reset drops everything that is not committed yet', async () => {
    const p = new CharacterPipeline(makeDeps(['a']).deps);
    p.processStroke(stroke('a', 0.2, 0.3));
    p.reset();
    await vi.advanceTimersByTimeAsync(CHAR_PAUSE_MS + WORD_PAUSE_MS + 100);
    expect(useSessionStore.getState().words).toHaveLength(0);
  });
});
