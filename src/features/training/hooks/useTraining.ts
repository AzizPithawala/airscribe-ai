/**
 * AirScribe AI — useTraining Hook
 * §6.5: Self-Learning Pipeline wired to the UI. Periodically checks whether a training run is
 * possible (consent given, enough unused feedback, a trainer installed) and runs it in the
 * background, reflecting progress in modelStore.isTraining (never in the interaction state).
 */

import { useCallback, useEffect, useRef } from 'react';
import { useModelStore } from '../../../store/modelStore';
import { useSessionStore } from '../../../store/sessionStore';
import { useSettingsStore } from '../../../store/settingsStore';
import { trainingService } from '../services/TrainingService';
import { LOCAL_USER_ID } from '../feedback';

const TRAINING_CHECK_INTERVAL_MS = 5 * 60 * 1000; // Check every 5 minutes

export function useTraining() {
  const consentGiven = useSettingsStore((s) => s.consentGiven);
  const isTrainingRef = useRef(false);

  /** Run training if conditions are met. Reads current store state, so it has no changing deps. */
  const runTrainingIfReady = useCallback(async () => {
    if (isTrainingRef.current) return;
    if (!(await trainingService.canTrain(LOCAL_USER_ID))) return;

    const model = useModelStore.getState();
    const session = useSessionStore.getState();

    isTrainingRef.current = true;
    model.setTraining(true);
    try {
      const result = await trainingService.checkAndTrain(LOCAL_USER_ID, model.activeModelId);
      if (!result.ok || !result.value) return;

      const training = result.value;
      if (training.promoted === 'rejected') {
        session.showToast('Training rejected — regression detected. Keeping current model.', 'info');
      } else {
        model.setLastTrainedAt(new Date().toISOString());
        session.showToast(
          `New model candidate ready (accuracy ${(training.validationAccuracy * 100).toFixed(1)}%)`,
          'success'
        );
      }
    } finally {
      isTrainingRef.current = false;
      useModelStore.getState().setTraining(false);
    }
  }, []);

  // §6.5: Periodic training check — only with consent
  useEffect(() => {
    if (!consentGiven) return;
    const interval = setInterval(() => void runTrainingIfReady(), TRAINING_CHECK_INTERVAL_MS);
    void runTrainingIfReady();
    return () => clearInterval(interval);
  }, [consentGiven, runTrainingIfReady]);

  return { runTrainingIfReady };
}
