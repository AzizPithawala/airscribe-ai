/**
 * AirScribe AI — useCalibration Hook
 * Manages the calibration wizard state machine.
 * §3.2: CalibrationWizard — 3-step modal. Strokes are captured from the live pipeline (see
 * CalibrationWizard, which routes completed strokes into recordCalibrationStroke); the measured
 * writing speed sets the pen-smoothing sensitivity.
 */

import { useState, useCallback } from 'react';
import { useSettingsStore } from '../../../store/settingsStore';
import { CALIBRATION_CHARS, CALIBRATION_MIN_STROKES, DEFAULT_SENSITIVITY } from '../../../constants';
import type { CompletedStroke } from '../../../types';

export type CalibrationStep = 'camera' | 'characters' | 'test-word' | 'complete';

const CALIBRATED_KEY = 'airscribe-calibrated';
const SKIPPED_KEY = 'airscribe-calibration-skipped';

/** Average writing speed (normalised units/s) at which sensitivity is 0.5. */
const SPEED_FOR_HALF_SENSITIVITY = 1;

/** First launch: calibrate unless the user already did or skipped it. */
export function shouldShowCalibration(): boolean {
  return localStorage.getItem(CALIBRATED_KEY) !== 'true' && localStorage.getItem(SKIPPED_KEY) !== 'true';
}

/** Forget previous calibration so the wizard shows again (Settings → Recalibrate). */
export function clearCalibrationFlags(): void {
  localStorage.removeItem(CALIBRATED_KEY);
  localStorage.removeItem(SKIPPED_KEY);
}

/** Writing speed of a stroke in normalised units per second; null if it was too short to measure. */
export function strokeSpeed(stroke: CompletedStroke): number | null {
  const { points, timestamps } = stroke;
  const n = timestamps.length;
  if (n < 2) return null;
  let length = 0;
  for (let i = 1; i < n; i++) {
    length += Math.hypot(points[i * 2]! - points[(i - 1) * 2]!, points[i * 2 + 1]! - points[(i - 1) * 2 + 1]!);
  }
  const seconds = (timestamps[n - 1]! - timestamps[0]!) / 1000;
  return seconds > 0 ? length / seconds : null;
}

/** Faster writers get less smoothing lag: sensitivity falls as speed falls. Clamped to 0.1–1. */
export function sensitivityFromSpeed(avgSpeed: number): number {
  return Math.max(0.1, Math.min(1, avgSpeed / (2 * SPEED_FOR_HALF_SENSITIVITY)));
}

interface CalibrationState {
  step: CalibrationStep;
  /** Current character index during Step 2 */
  charIndex: number;
  /** Strokes captured on the current step (reset when the step or character changes) */
  stepStrokes: number;
  /** Speeds of every captured stroke, for the sensitivity calculation */
  speeds: number[];
  calculatedSensitivity: number;
}

const INITIAL: CalibrationState = {
  step: 'camera',
  charIndex: 0,
  stepStrokes: 0,
  speeds: [],
  calculatedSensitivity: DEFAULT_SENSITIVITY,
};

export function useCalibration() {
  const [state, setState] = useState<CalibrationState>(INITIAL);
  const setSensitivity = useSettingsStore((s) => s.setSensitivity);

  const nextStep = useCallback(() => {
    setState((prev) => {
      if (prev.step === 'camera') return { ...prev, step: 'characters', stepStrokes: 0 };
      if (prev.step === 'characters') {
        if (prev.charIndex < CALIBRATION_CHARS.length - 1) {
          return { ...prev, charIndex: prev.charIndex + 1, stepStrokes: 0 };
        }
        return { ...prev, step: 'test-word', charIndex: 0, stepStrokes: 0 };
      }
      return prev;
    });
  }, []);

  const prevStep = useCallback(() => {
    setState((prev) => {
      if (prev.step === 'characters' && prev.charIndex > 0) {
        return { ...prev, charIndex: prev.charIndex - 1, stepStrokes: 0 };
      }
      if (prev.step === 'characters') return { ...prev, step: 'camera', stepStrokes: 0 };
      if (prev.step === 'test-word') {
        return { ...prev, step: 'characters', charIndex: CALIBRATION_CHARS.length - 1, stepStrokes: 0 };
      }
      return prev;
    });
  }, []);

  /** Record a captured calibration stroke (writing speed in normalised units/s). */
  const recordCalibrationStroke = useCallback((speed: number) => {
    setState((prev) => {
      const speeds = [...prev.speeds, speed];
      const avg = speeds.reduce((a, b) => a + b, 0) / speeds.length;
      return {
        ...prev,
        stepStrokes: prev.stepStrokes + 1,
        speeds,
        calculatedSensitivity: sensitivityFromSpeed(avg),
      };
    });
  }, []);

  /** Persist the measured sensitivity and finish. */
  const applyCalibration = useCallback(() => {
    setState((prev) => {
      // Without any measured strokes keep the user's existing sensitivity
      if (prev.speeds.length > 0) setSensitivity(prev.calculatedSensitivity);
      return { ...prev, step: 'complete' };
    });
    localStorage.setItem(CALIBRATED_KEY, 'true');
  }, [setSensitivity]);

  const skipCalibration = useCallback(() => {
    localStorage.setItem(SKIPPED_KEY, 'true');
    setState((prev) => ({ ...prev, step: 'complete' }));
  }, []);

  const currentChar = CALIBRATION_CHARS[state.charIndex] ?? 'A';
  const isTestWordReady = state.stepStrokes >= CALIBRATION_MIN_STROKES;
  const progress =
    state.step === 'camera'
      ? 0
      : state.step === 'characters'
        ? ((state.charIndex + 1) / CALIBRATION_CHARS.length) * 60 + 10
        : state.step === 'test-word'
          ? 80
          : 100;

  return {
    ...state,
    currentChar,
    isTestWordReady,
    progress,
    totalChars: CALIBRATION_CHARS.length,
    nextStep,
    prevStep,
    recordCalibrationStroke,
    applyCalibration,
    skipCalibration,
  };
}
