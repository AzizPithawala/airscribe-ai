/**
 * AirScribe AI — Predict API Client
 * §7.1: Base Configuration · §7.2: POST /predict, POST /predict/batch · §7.3: Error Codes
 *
 * NOT USED YET. Phase 1–2 (Beta) runs all inference on-device via ONNX (§11.3), and nothing in
 * the app imports this module — so no stroke data ever leaves the browser. It is kept for the
 * later server-inference phase; before wiring it in, make the privacy copy in the UI reflect it.
 */

import { z } from 'zod';
import type { Prediction, InferenceMode } from '../../../types';
import { API_BASE_URL, PREDICT_TIMEOUT_MS } from '../../../constants';

// ─── Zod Schemas (§4.2: All API responses validated with Zod) ────────────

const PredictionResponseSchema = z.object({
  text: z.string(),
  confidence: z.number().min(0).max(1),
  alternatives: z.array(z.object({ text: z.string(), confidence: z.number().min(0).max(1) })),
  latencyMs: z.number().int(),
  // Model ids are registry names like "base-cnn-v1" or "cnn-v1733000000000", not UUIDs
  modelId: z.string().min(1),
});

const ErrorResponseSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});

function failure(error: string, modelId?: string): Prediction {
  return { text: null, confidence: 0, alternatives: [], modelId: modelId ?? 'unknown', latencyMs: 0, error };
}

/** POST with a timeout. Always clears the timer, even when fetch throws. */
async function postJson(path: string, body: unknown, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(`${API_BASE_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }, // Authorization added when auth exists
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

/** Parse a JSON body, or null if it is not JSON (e.g. an HTML error page from a proxy). */
async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function errorCode(err: unknown): string {
  return err instanceof Error && err.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_ERROR';
}

/** §7.2: POST /predict — runs inference on a preprocessed stroke. */
export async function predictAPI(
  stroke: Float32Array,
  mode: InferenceMode,
  modelId?: string
): Promise<Prediction> {
  try {
    const response = await postJson(
      '/predict',
      { stroke: Array.from(stroke), mode, ...(modelId ? { modelId } : {}) },
      PREDICT_TIMEOUT_MS
    );
    const data = await readJson(response);

    if (!response.ok) {
      const parsed = ErrorResponseSchema.safeParse(data);
      return failure(parsed.success ? parsed.data.error.code : `HTTP_${response.status}`, modelId);
    }

    const parsed = PredictionResponseSchema.safeParse(data);
    if (!parsed.success) return failure('INVALID_RESPONSE', modelId);

    return { ...parsed.data, modelId: modelId ?? parsed.data.modelId };
  } catch (err) {
    return failure(errorCode(err), modelId);
  }
}

/** §7.2: POST /predict/batch — maximum 20 strokes per batch. */
export async function predictBatchAPI(
  strokes: Float32Array[],
  mode: InferenceMode,
  modelId?: string
): Promise<Prediction[]> {
  const failAll = (error: string) => strokes.map(() => failure(error, modelId));

  if (strokes.length > 20) return failAll('BATCH_TOO_LARGE');

  try {
    const response = await postJson(
      '/predict/batch',
      { strokes: strokes.map((s) => Array.from(s)), mode, ...(modelId ? { modelId } : {}) },
      PREDICT_TIMEOUT_MS
    );
    if (!response.ok) return failAll('INFERENCE_FAILED');

    const parsed = z.array(PredictionResponseSchema).safeParse(await readJson(response));
    if (!parsed.success || parsed.data.length !== strokes.length) return failAll('INVALID_RESPONSE');

    return parsed.data.map((p) => ({ ...p, modelId: modelId ?? p.modelId }));
  } catch (err) {
    return failAll(errorCode(err));
  }
}
