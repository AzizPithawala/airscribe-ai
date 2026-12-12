/**
 * AirScribe AI — Feedback capture (§6.5)
 * Turns a user's word correction into per-character training samples.
 * Consent-gated: nothing is stored unless the user enabled personalised learning.
 */

import { db } from '../../shared/db';
import { useSettingsStore } from '../../store/settingsStore';
import { useModelStore } from '../../store/modelStore';
import { useSessionStore } from '../../store/sessionStore';
import type { RecognisedWord } from '../../types';
import { trainingService } from './services/TrainingService';

/** §9.1: Local anonymous user */
export const LOCAL_USER_ID = 'local-user';

export interface CorrectionOutcome {
  /** Characters whose prediction the user changed. */
  readonly changed: number;
  /** Whether the correction could be mapped onto per-character samples. */
  readonly usedForLearning: boolean;
}

/**
 * Compare a corrected word with the model's per-character predictions and store every changed
 * character as feedback. Only possible when the character count is unchanged — otherwise we
 * cannot tell which stroke group became which letter.
 */
export async function recordCorrection(word: RecognisedWord, corrected: string): Promise<CorrectionOutcome> {
  const samples = word.samples ?? [];
  const sameLength = samples.length > 0 && corrected.length === samples.length;
  const changed = sameLength
    ? samples.filter((s, i) => corrected[i] !== s.predicted).length
    : Math.max(samples.length, 1); // unknown mapping: count the word as wrong once

  if (!sameLength || !useSettingsStore.getState().consentGiven) {
    return { changed, usedForLearning: false };
  }

  const { activeModelId, setPendingFeedbackCount } = useModelStore.getState();
  const { sessionId } = useSessionStore.getState();

  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i]!;
    const label = corrected[i]!;
    if (label === sample.predicted) continue;
    await trainingService.recordFeedback({
      userId: LOCAL_USER_ID,
      strokeId: sample.strokeId,
      stroke: sample.tensor,
      predicted: sample.predicted,
      corrected: label,
      modelId: activeModelId,
      sessionId,
    });
  }

  try {
    setPendingFeedbackCount(await db.feedback.where('userId').equals(LOCAL_USER_ID).filter((f) => !f.consumed).count());
  } catch {
    /* non-critical */
  }
  return { changed, usedForLearning: true };
}
