/**
 * AirScribe AI — Training Service
 * §6.5: Self-Learning Pipeline
 *
 * Collects user corrections (always, consent permitting) and — when a `ModelTrainer` is
 * installed — fine-tunes a candidate model, validates it on a held-out split and records it in
 * the model registry. No trainer ships yet (browser fine-tuning needs a training-capable
 * runtime), so `checkAndTrain` is a no-op rather than pretending to improve the model; the
 * collection, splitting, validation and registry logic is real and tested.
 *
 * §8.2: Never throws — always returns a typed result.
 */

import { db } from '../../../shared/db';
import { recognitionService } from '../../recognition/services/RecognitionService';
import {
  TRAIN_SAMPLE_THRESHOLD,
  TRAIN_COOLDOWN_HOURS,
  REGRESSION_THRESHOLD,
  CANARY_TRAFFIC_PERCENT,
  HOLDOUT_FRACTION,
  MIN_HOLDOUT_SAMPLES,
  VALIDATION_SET_SIZE,
} from '../../../constants';
import type { FeedbackEntry, Result } from '../../../types';
import { Ok, Err } from '../../../types';

export interface TrainingResult {
  readonly modelId: string;
  readonly sampleCount: number;
  readonly validationAccuracy: number;
  readonly regressionDelta: number;
  readonly promoted: 'candidate' | 'rejected';
}

/** A fine-tuned model that can classify a preprocessed tensor. */
export interface CandidateModel {
  readonly modelId: string;
  predict(tensor: Float32Array): Promise<string | null>;
}

/** Pluggable fine-tuning backend (e.g. ONNX Runtime Web training). */
export interface ModelTrainer {
  fineTune(samples: readonly FeedbackEntry[], baseModelId: string): Promise<CandidateModel>;
}

export interface ITrainingService {
  checkAndTrain(userId: string, currentModelId: string): Promise<Result<TrainingResult | null, string>>;
  canTrain(userId: string): Promise<boolean>;
}

/** FNV-1a hash of a string mapped to [0, 1). Deterministic, so splits are reproducible. */
export function hashToUnit(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 0x1_0000_0000;
}

/** §6.4: a stable ~HOLDOUT_FRACTION of samples is never trained on, only validated against. */
export function isHoldout(strokeId: string): boolean {
  return hashToUnit(`holdout:${strokeId}`) < HOLDOUT_FRACTION;
}

/** §6.4: a stable ~CANARY_TRAFFIC_PERCENT of strokes is routed to a canary model. */
export function routesToCanary(strokeId: string): boolean {
  return hashToUnit(`canary:${strokeId}`) < CANARY_TRAFFIC_PERCENT;
}

async function unconsumedFeedback(userId: string): Promise<FeedbackEntry[]> {
  return db.feedback
    .where('userId')
    .equals(userId)
    .filter((f) => !f.consumed)
    .toArray();
}

export class TrainingService implements ITrainingService {
  private trainer: ModelTrainer | null = null;

  /** Install (or remove) the fine-tuning backend. */
  setTrainer(trainer: ModelTrainer | null): void {
    this.trainer = trainer;
  }

  /** Enough unused feedback and a trainer to use it. */
  async canTrain(userId: string): Promise<boolean> {
    if (!this.trainer) return false;
    try {
      return (await unconsumedFeedback(userId)).length >= TRAIN_SAMPLE_THRESHOLD;
    } catch {
      return false;
    }
  }

  /** Run a training pass if conditions are met. Returns null when nothing was done. */
  async checkAndTrain(
    userId: string,
    currentModelId: string
  ): Promise<Result<TrainingResult | null, string>> {
    try {
      const trainer = this.trainer;
      if (!trainer) return Ok(null);

      const samples = await unconsumedFeedback(userId);
      if (samples.length < TRAIN_SAMPLE_THRESHOLD) return Ok(null);

      // §6.5: cooldown since the most recent training run of *any* model
      const latest = await db.models.orderBy('trainedAt').last();
      if (latest && Date.now() - new Date(latest.trainedAt).getTime() < TRAIN_COOLDOWN_HOURS * 3_600_000) {
        return Ok(null);
      }

      // §6.4: deterministic train / held-out split
      const holdout = samples.filter((s) => isHoldout(s.strokeId)).slice(0, VALIDATION_SET_SIZE);
      const train = samples.filter((s) => !isHoldout(s.strokeId));
      if (holdout.length < MIN_HOLDOUT_SAMPLES || train.length === 0) return Ok(null);

      const candidate = await trainer.fineTune(train, currentModelId);

      // Baseline and candidate are measured on the SAME held-out samples
      const baseline = await this.accuracy(holdout, async (t) => (await recognitionService.predict(t, 'char')).text);
      const validationAccuracy = await this.accuracy(holdout, (t) => candidate.predict(t));
      const regressionDelta = validationAccuracy - baseline;
      const promoted = regressionDelta < REGRESSION_THRESHOLD ? 'rejected' : 'candidate';

      if (promoted !== 'rejected') {
        await db.models.add({
          modelId: candidate.modelId,
          parentModelId: currentModelId,
          status: 'candidate',
          trainedAt: new Date().toISOString(),
          validationAccuracy,
          regressionDelta,
          artifactUrl: '', // on-device — no remote artifact
        });
      }

      // The training samples are used up either way; held-out ones stay available for next time
      const trainedIds = train.flatMap((s) => (s.id === undefined ? [] : [s.id]));
      await db.feedback.where('id').anyOf(trainedIds).modify({ consumed: true });

      return Ok({
        modelId: candidate.modelId,
        sampleCount: train.length,
        validationAccuracy,
        regressionDelta,
        promoted,
      });
    } catch (err) {
      return Err(err instanceof Error ? err.message : 'Training failed');
    }
  }

  private async accuracy(
    samples: readonly FeedbackEntry[],
    predict: (tensor: Float32Array) => Promise<string | null>
  ): Promise<number> {
    let correct = 0;
    let total = 0;
    for (const sample of samples) {
      try {
        if ((await predict(sample.stroke)) === sample.corrected) correct++;
        total++;
      } catch {
        // a failed prediction counts as wrong
        total++;
      }
    }
    return total > 0 ? correct / total : 0;
  }

  /**
   * §6.5: Store a user correction as training feedback (a preprocessed tensor + the right label).
   * Returns false if it could not be stored.
   */
  async recordFeedback(params: {
    userId: string;
    strokeId: string;
    stroke: Float32Array;
    predicted: string;
    corrected: string;
    modelId: string;
    sessionId: string;
  }): Promise<boolean> {
    try {
      await db.feedback.add({ ...params, createdAt: new Date().toISOString(), consumed: false });
      return true;
    } catch (err) {
      console.warn('AirScribe: could not store feedback', err);
      return false;
    }
  }
}

/** Singleton instance */
export const trainingService = new TrainingService();
