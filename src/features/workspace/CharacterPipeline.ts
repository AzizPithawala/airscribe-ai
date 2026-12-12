/**
 * AirScribe AI — Character pipeline
 * completed strokes → character segmentation → preprocessing → recognition → word assembly.
 *
 * Plain class (no React) so the segmentation / queueing logic is unit-testable; the
 * `useInference` hook only wires it to the worker, the recogniser and the stores.
 *
 * Strokes accumulate into one character until CHAR_PAUSE_MS passes or a stroke starts clearly to
 * the right of the glyph. Characters accumulate into a word until WORD_PAUSE_MS passes, the user
 * dispatches commitWord, or the model reads a space.
 */

import { HIGH_CONFIDENCE_THRESHOLD, CHAR_PAUSE_MS, WORD_PAUSE_MS } from '../../constants';
import type { CharacterSample, CompletedStroke, Prediction, UIState } from '../../types';
import { useSessionStore } from '../../store/sessionStore';
import { useModelStore } from '../../store/modelStore';
import { mergeBounds, startsNewCharacter, strokeBounds, type Bounds } from './segmentation';

/** Time the result flash stays before the UI returns to idle. */
const RESULT_DISPLAY_MS = 900;

export interface PipelineDeps {
  /** Preprocess the strokes of one character into a 4096-float tensor ([] if unusable). */
  preprocess(strokes: Float32Array[]): Promise<Float32Array>;
  predict(tensor: Float32Array): Promise<Prediction>;
  isReady(): boolean;
  /** Called after a word is committed (the page is "turned"), e.g. to clear the ink. */
  onWordCommitted?: () => void;
}

export class CharacterPipeline {
  private buffered: CompletedStroke[] = [];
  private bounds: Bounds | null = null;
  private pending: CharacterSample[] = [];
  private charTimer: ReturnType<typeof setTimeout> | null = null;
  private wordTimer: ReturnType<typeof setTimeout> | null = null;
  /** Serialises recognition so characters always reach the word in writing order. */
  private queue: Promise<void> = Promise.resolve();
  private disposed = false;

  private deps: PipelineDeps;

  constructor(deps: PipelineDeps) {
    this.deps = deps;
  }

  /** Swap callbacks (the worker is recreated across StrictMode remounts). */
  setDeps(deps: PipelineDeps): void {
    this.deps = deps;
  }

  /** Feed a completed stroke into the segmenter. */
  processStroke(stroke: CompletedStroke): void {
    const b = strokeBounds(stroke.points);
    if (!b) return;

    if (startsNewCharacter(this.bounds, b)) this.flushCharacter();

    this.buffered.push(stroke);
    this.bounds = mergeBounds(this.bounds, b);

    this.clearWordTimer();
    this.clearCharTimer();
    this.charTimer = setTimeout(() => this.flushCharacter(), CHAR_PAUSE_MS);
  }

  /** Commit what has been written so far as a word (word pause, Space key, space gesture). */
  commitWord(): void {
    this.flushCharacter(); // recognise a character that is still waiting for its pause
    this.clearWordTimer();
    this.queue = this.queue.then(() => this.commitPending());
  }

  /** Remove the last not-yet-committed character. Returns false when there was none. */
  undoPending(): boolean {
    if (this.buffered.length > 0) {
      this.buffered = [];
      this.bounds = null;
      this.clearCharTimer();
      return true;
    }
    if (this.pending.length > 0) {
      this.pending = this.pending.slice(0, -1);
      this.publishPending();
      return true;
    }
    return false;
  }

  /** Drop everything not yet committed. */
  reset(): void {
    this.clearCharTimer();
    this.clearWordTimer();
    this.buffered = [];
    this.bounds = null;
    this.pending = [];
    this.publishPending();
  }

  /** Re-enable after dispose() (React StrictMode runs effect cleanup then setup again). */
  activate(): void {
    this.disposed = false;
  }

  dispose(): void {
    this.disposed = true;
    this.clearCharTimer();
    this.clearWordTimer();
  }

  // ─── internals ────────────────────────────────────────────────────────────

  private flushCharacter(): void {
    this.clearCharTimer();
    const strokes = this.buffered;
    this.buffered = [];
    this.bounds = null;
    if (strokes.length === 0) return;
    this.queue = this.queue.then(() => this.recogniseCharacter(strokes));
  }

  private async recogniseCharacter(strokes: CompletedStroke[]): Promise<void> {
    if (this.disposed) return;
    const session = useSessionStore.getState();
    const model = useModelStore.getState();

    if (!this.deps.isReady()) {
      session.showToast('Recognition model not ready', 'error');
      return;
    }

    try {
      session.setUIState('word-complete'); // §3.3: inference spinner

      // Copies: the engine's arrays stay intact while the worker takes ownership of these
      const tensor = await this.deps.preprocess(strokes.map((s) => s.points.slice()));
      if (this.disposed) return;

      if (!tensor || tensor.length === 0) {
        this.settle(['word-complete']);
        return;
      }

      const prediction = await this.deps.predict(tensor);
      if (this.disposed) return;

      if (prediction.error || !prediction.text) {
        session.setUIState('error');
        session.showToast(`Recognition failed: ${prediction.error ?? 'no result'}`, 'error');
        setTimeout(() => this.settle(['error']), 1500);
        return;
      }

      // A recognised space is a word boundary, not a character
      if (prediction.text === ' ') {
        this.commitPending();
        this.settle(['word-complete']);
        return;
      }

      // Counted as correct until the user corrects the word (see CorrectionDrawer)
      model.incrementPredictions(true);

      // §3.3: amber covers medium and low confidence; green only above the high threshold
      const level: UIState =
        prediction.confidence >= HIGH_CONFIDENCE_THRESHOLD ? 'high-confidence' : 'low-confidence';
      session.setLastRecognition({ text: prediction.text, confidence: prediction.confidence });
      session.setUIState(level);
      if (level === 'low-confidence' && typeof navigator.vibrate === 'function') navigator.vibrate(50);

      this.pending = [
        ...this.pending,
        {
          strokeId: strokes[0]!.strokeId,
          tensor,
          predicted: prediction.text,
          confidence: prediction.confidence,
        },
      ];
      this.publishPending();

      // A longer pause commits the word
      this.clearWordTimer();
      this.wordTimer = setTimeout(() => this.commitWord(), WORD_PAUSE_MS);

      setTimeout(() => this.settle(['high-confidence', 'low-confidence']), RESULT_DISPLAY_MS);
    } catch (err) {
      session.setUIState('error');
      session.showToast(err instanceof Error ? err.message : 'Processing failed', 'error');
      setTimeout(() => this.settle(['error']), 2000);
    }
  }

  private commitPending(): void {
    const chars = this.pending;
    if (chars.length === 0) return;
    this.pending = [];

    const session = useSessionStore.getState();
    session.setPendingWord('');
    session.addWord({
      text: chars.map((c) => c.predicted).join(''),
      confidence: Math.min(...chars.map((c) => c.confidence)),
      timestamp: Date.now(),
      strokeId: chars[0]!.strokeId,
      samples: chars,
    });
    this.deps.onWordCommitted?.();
  }

  private publishPending(): void {
    useSessionStore.getState().setPendingWord(this.pending.map((c) => c.predicted).join(''));
  }

  /** Return to idle only if the UI still shows the state this timer was set for. */
  private settle(expected: UIState[]): void {
    const { uiState, setUIState } = useSessionStore.getState();
    if (expected.includes(uiState)) setUIState('idle');
  }

  private clearCharTimer(): void {
    if (this.charTimer) clearTimeout(this.charTimer);
    this.charTimer = null;
  }

  private clearWordTimer(): void {
    if (this.wordTimer) clearTimeout(this.wordTimer);
    this.wordTimer = null;
  }
}
