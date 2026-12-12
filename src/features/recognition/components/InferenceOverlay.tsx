/**
 * AirScribe AI — InferenceOverlay Component
 * §3.3: word-complete state — "Stroke freezes, inference spinner 100ms, then result"
 * §3.3: high-confidence — "Word appears green, added to timeline"
 * §3.3: low-confidence — "Word appears amber, correction banner, vibration hint"
 */

import { memo } from 'react';
import { useSessionStore } from '../../../store/sessionStore';
import { confidenceLevel } from '../../../shared/confidence';

function InferenceOverlayInner() {
  const uiState = useSessionStore((s) => s.uiState);
  const lastRecognition = useSessionStore((s) => s.lastRecognition);

  // Show inference spinner during word-complete
  if (uiState === 'word-complete') {
    return (
      <div className="inference-spinner" id="inference-spinner">
        <div className="inference-spinner__ring" />
        <span className="inference-spinner__label">Recognising…</span>
      </div>
    );
  }

  // Result flash: the pipeline returns the UI to idle after RESULT_DISPLAY_MS
  if ((uiState === 'high-confidence' || uiState === 'low-confidence') && lastRecognition) {
    const level = confidenceLevel(lastRecognition.confidence) === 'high' ? 'high' : 'low';

    return (
      <div
        className={`inference-result inference-result--${level}`}
        id="inference-result"
        aria-live="assertive"
      >
        <span>{lastRecognition.text}</span>
        <span className="latency-badge" style={{ marginLeft: '8px' }}>
          {(lastRecognition.confidence * 100).toFixed(0)}%
        </span>
      </div>
    );
  }

  return null;
}

export const InferenceOverlay = memo(InferenceOverlayInner);
