/**
 * AirScribe AI — CorrectionDrawer Component
 * §3.2: "Slides up from bottom when a word is tapped.
 * Shows: original prediction, confidence score, text input for correction,
 * and a 'Submit correction' button that feeds the self-learning pipeline.
 * Dismissable with Escape key."
 */

import { memo, useState, useCallback, useEffect, useRef } from 'react';
import { useSessionStore } from '../../../store/sessionStore';
import { useModelStore } from '../../../store/modelStore';
import { useModalEscape } from '../../../shared/hooks/useModalEscape';
import { confidenceLevel } from '../../../shared/confidence';
import { recordCorrection } from '../../training/feedback';
import type { RecognisedWord } from '../../../types';

/** Time for the slide-in transition before the input takes focus. */
const FOCUS_DELAY_MS = 100;

function CorrectionDrawerInner() {
  const correctionDrawerOpen = useSessionStore((s) => s.correctionDrawerOpen);
  const selectedWordId = useSessionStore((s) => s.selectedWordId);
  const words = useSessionStore((s) => s.words);
  const closeCorrectionDrawer = useSessionStore((s) => s.closeCorrectionDrawer);

  useModalEscape(correctionDrawerOpen, closeCorrectionDrawer);

  const selectedWord = words.find((w) => w.id === selectedWordId);
  if (!selectedWord) return null;

  // Keyed by word id: the input state is re-initialised per word without an effect
  return (
    <DrawerForm
      key={selectedWord.id}
      word={selectedWord}
      open={correctionDrawerOpen}
      onClose={closeCorrectionDrawer}
    />
  );
}

interface DrawerFormProps {
  readonly word: RecognisedWord;
  readonly open: boolean;
  readonly onClose: () => void;
}

function DrawerForm({ word, open, onClose }: DrawerFormProps) {
  const correctWord = useSessionStore((s) => s.correctWord);
  const showToast = useSessionStore((s) => s.showToast);
  const markIncorrect = useModelStore((s) => s.markIncorrect);

  const current = word.corrected ?? word.text;
  const [inputValue, setInputValue] = useState(current);
  const inputRef = useRef<HTMLInputElement>(null);

  // Focus the input once the drawer has slid in
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => inputRef.current?.focus(), FOCUS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [open]);

  const trimmed = inputValue.trim();

  const handleSubmit = useCallback(async () => {
    if (!trimmed) return;
    correctWord(word.id, trimmed);
    onClose();

    if (trimmed === current) return;
    const outcome = await recordCorrection(word, trimmed);
    markIncorrect(outcome.changed);
    showToast(
      outcome.usedForLearning ? 'Correction saved — thanks, this helps your model' : 'Correction saved',
      'success'
    );
  }, [trimmed, current, word, correctWord, onClose, markIncorrect, showToast]);

  return (
    <div
      className={`correction-drawer ${open ? 'correction-drawer--open' : ''}`}
      role="dialog"
      aria-label="Correct word"
      aria-modal="true"
      id="correction-drawer"
    >
      <div className="correction-drawer__handle" aria-hidden="true" />

      <h3 className="correction-drawer__title">Correct Recognition</h3>

      <div className="correction-drawer__prediction">
        <span style={{ font: 'var(--text-body)', color: 'var(--color-text-secondary)' }}>Predicted:</span>
        <span style={{ font: 'var(--text-h3)', color: 'var(--color-text-primary)' }}>{word.text}</span>
        <span
          className={`confidence-pill confidence-pill--${confidenceLevel(word.confidence)}`}
          style={{ marginLeft: 'var(--space-2)' }}
        >
          {(word.confidence * 100).toFixed(0)}%
        </span>
      </div>

      <label
        htmlFor="correction-input"
        style={{
          display: 'block',
          font: 'var(--text-body)',
          color: 'var(--color-text-secondary)',
          marginBottom: 'var(--space-2)',
        }}
      >
        What should it be?
      </label>

      <input
        ref={inputRef}
        id="correction-input"
        type="text"
        className="correction-drawer__input"
        value={inputValue}
        onChange={(e) => setInputValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void handleSubmit();
        }}
        placeholder="Type the correct text…"
      />

      <div
        style={{
          display: 'flex',
          gap: 'var(--space-3)',
          marginTop: 'var(--space-4)',
          justifyContent: 'flex-end',
        }}
      >
        <button className="btn btn--secondary" onClick={onClose} id="correction-cancel-btn">
          Cancel
        </button>
        <button
          className="btn btn--primary"
          onClick={() => void handleSubmit()}
          disabled={!trimmed}
          id="correction-submit-btn"
        >
          Submit Correction
        </button>
      </div>
    </div>
  );
}

export const CorrectionDrawer = memo(CorrectionDrawerInner);
