/**
 * AirScribe AI — Model Store (Zustand)
 * §6.4: Model versioning & safety system
 * §8.2: modelStore manages ONNX session lifecycle and model version state
 */

import { create } from 'zustand';
import type { ModelStatus } from '../types';
import { DEFAULT_MODEL_ID } from '../constants';

/** Execution provider that actually loaded (§6.2); 'mock' = development-only demo classifier. */
export type ExecutionProvider = 'webgpu' | 'wasm' | 'mock';

interface ModelState {
  /** Currently active model ID */
  readonly activeModelId: string;
  /** Current model status */
  readonly modelStatus: ModelStatus;
  /** Whether the ONNX session is loaded and ready */
  readonly modelReady: boolean;
  /** Model loading progress (0–100) */
  readonly loadingProgress: number;
  /** Execution provider detected at startup (§6.2) */
  readonly executionProvider: ExecutionProvider | null;
  /** Pending feedback count for training trigger */
  readonly pendingFeedbackCount: number;
  /** Last training timestamp */
  readonly lastTrainedAt: string | null;
  /** Current session accuracy estimate */
  readonly sessionAccuracy: number;
  /** Total predictions in session */
  readonly sessionPredictions: number;
  /** Correct predictions (not corrected by user) */
  readonly sessionCorrect: number;
  /** Inference mode (§6.1) */
  readonly inferenceMode: 'char' | 'word';
  /** Error state */
  readonly modelError: string | null;
  /** True while a background training run is in progress (§3.3 training indicator) */
  readonly isTraining: boolean;

  // Actions
  setModelReady: (ready: boolean) => void;
  setLoadingProgress: (progress: number) => void;
  setExecutionProvider: (provider: ExecutionProvider) => void;
  setActiveModelId: (id: string) => void;
  setModelError: (error: string | null) => void;
  setTraining: (training: boolean) => void;
  setInferenceMode: (mode: 'char' | 'word') => void;
  incrementPredictions: (correct: boolean) => void;
  /** The user corrected `count` characters that were previously counted as correct. */
  markIncorrect: (count: number) => void;
  setPendingFeedbackCount: (count: number) => void;
  setLastTrainedAt: (timestamp: string) => void;
}

export const useModelStore = create<ModelState>((set) => ({
  activeModelId: DEFAULT_MODEL_ID,
  modelStatus: 'active',
  modelReady: false,
  loadingProgress: 0,
  executionProvider: null,
  pendingFeedbackCount: 0,
  lastTrainedAt: null,
  sessionAccuracy: 0,
  sessionPredictions: 0,
  sessionCorrect: 0,
  inferenceMode: 'char',
  modelError: null,
  isTraining: false,

  setModelReady: (modelReady) => set({ modelReady }),
  setLoadingProgress: (loadingProgress) => set({ loadingProgress }),
  setExecutionProvider: (executionProvider) => set({ executionProvider }),
  setActiveModelId: (activeModelId) => set({ activeModelId }),
  setModelError: (modelError) => set({ modelError }),
  setTraining: (isTraining) => set({ isTraining }),
  setInferenceMode: (inferenceMode) => set({ inferenceMode }),

  incrementPredictions: (correct) =>
    set((state) => {
      const sessionPredictions = state.sessionPredictions + 1;
      const sessionCorrect = state.sessionCorrect + (correct ? 1 : 0);
      return {
        sessionPredictions,
        sessionCorrect,
        sessionAccuracy: sessionPredictions > 0 ? sessionCorrect / sessionPredictions : 0,
      };
    }),

  markIncorrect: (count) =>
    set((state) => {
      const sessionCorrect = Math.max(0, state.sessionCorrect - count);
      return {
        sessionCorrect,
        sessionAccuracy: state.sessionPredictions > 0 ? sessionCorrect / state.sessionPredictions : 0,
      };
    }),

  setPendingFeedbackCount: (pendingFeedbackCount) => set({ pendingFeedbackCount }),
  setLastTrainedAt: (lastTrainedAt) => set({ lastTrainedAt }),
}));
