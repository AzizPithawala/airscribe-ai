import { HIGH_CONFIDENCE_THRESHOLD, MIN_CONFIDENCE } from '../constants';

export type ConfidenceLevel = 'high' | 'medium' | 'low';

/** §3.3: ≥ 0.92 high (green), 0.85–0.92 medium (amber), < 0.85 low (needs correction). */
export function confidenceLevel(confidence: number): ConfidenceLevel {
  if (confidence >= HIGH_CONFIDENCE_THRESHOLD) return 'high';
  if (confidence >= MIN_CONFIDENCE) return 'medium';
  return 'low';
}
