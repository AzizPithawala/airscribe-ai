/**
 * AirScribe AI — Recognition Service
 * §8.2: RecognitionService Module
 * "Manages ONNX session lifecycle. Exposes async predict(tensor, mode).
 *  Implements retry with exponential backoff (3 attempts, base 100ms).
 *  Never throws — always returns a typed result."
 *
 * §6.2: ONNX Runtime Web — execution provider order WebGPU → WASM.
 * Model + labels are fetched from /models (see public/models/README.md), validated, and cached
 * in the Cache API under a versioned key. Nothing is cached unless it is a plausible model.
 *
 * If no model file is shipped, development builds fall back to a deterministic *demo* classifier
 * (clearly flagged via isDemo()); production builds report an error instead of pretending.
 */

import type { Prediction, InferenceMode, Result } from '../../../types';
import { Ok, Err } from '../../../types';
import {
  MAX_RETRY_ATTEMPTS,
  RETRY_BASE_DELAY_MS,
  TENSOR_SIZE,
  CNN_INPUT_SIZE,
  DEFAULT_MODEL_ID,
} from '../../../constants';

/** §4.2: Dependency Inversion — depend on interface, not concrete */
export interface IRecognitionService {
  initialize(): Promise<Result<void, string>>;
  predict(tensor: Float32Array, mode: InferenceMode, modelId?: string): Promise<Prediction>;
  getExecutionProvider(): string | null;
  isReady(): boolean;
  isDemo(): boolean;
  dispose(): void;
}

const BASE = import.meta.env.BASE_URL;
const MODEL_URL = `${BASE}models/${DEFAULT_MODEL_ID}.onnx`;
const LABELS_URL = `${BASE}models/labels.json`;
const CACHE_NAME = 'airscribe-models';
/** Anything smaller than this is not a real network (guards against empty / HTML responses). */
const MIN_MODEL_BYTES = 1024;

type ModelPrediction = Pick<Prediction, 'text' | 'confidence' | 'alternatives'> & {
  text: string;
};

interface OrtSession {
  inputNames: readonly string[];
  outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: Float32Array | ArrayLike<number> }>>;
  release(): Promise<void>;
}

/** Fallback labels, used only by the demo classifier. Real models ship their own labels.json. */
const DEMO_LABELS: readonly string[] = [
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'.split(''),
];

export function softmax(values: ArrayLike<number>): Float32Array {
  const out = new Float32Array(values.length);
  let max = -Infinity;
  for (let i = 0; i < values.length; i++) max = Math.max(max, values[i]!);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    out[i] = Math.exp(values[i]! - max);
    sum += out[i]!;
  }
  for (let i = 0; i < out.length; i++) out[i] = out[i]! / sum;
  return out;
}

/** True when the vector already looks like a probability distribution. */
function isProbabilities(values: ArrayLike<number>): boolean {
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (v < 0 || v > 1) return false;
    sum += v;
  }
  return Math.abs(sum - 1) < 1e-2;
}

/** Top-k decode of a probability vector against a label list. */
export function decodeOutput(
  probabilities: ArrayLike<number>,
  labels: readonly string[]
): ModelPrediction {
  const indexed = Array.from(probabilities, (prob, idx) => ({ prob, idx }));
  indexed.sort((a, b) => b.prob - a.prob);
  const top = indexed[0];
  if (!top) throw new Error('Empty model output');

  return {
    text: labels[top.idx] ?? '?',
    confidence: top.prob,
    alternatives: indexed.slice(1, 4).map((i) => ({ text: labels[i.idx] ?? '?', confidence: i.prob })),
  };
}

export class RecognitionService implements IRecognitionService {
  private session: OrtSession | null = null;
  private labels: readonly string[] = DEMO_LABELS;
  private ready = false;
  private demo = false;
  private provider: string | null = null;
  private initPromise: Promise<Result<void, string>> | null = null;

  /** Idempotent: concurrent / repeated calls (React StrictMode) share one initialisation. */
  initialize(): Promise<Result<void, string>> {
    this.initPromise ??= this.doInitialize().then((result) => {
      if (!result.ok) this.initPromise = null; // allow a retry after failure
      return result;
    });
    return this.initPromise;
  }

  private async doInitialize(): Promise<Result<void, string>> {
    try {
      const model = await this.loadModelAndLabels();

      if (!model) {
        if (import.meta.env.DEV) {
          this.demo = true;
          this.provider = 'mock';
          this.ready = true;
          return Ok(undefined);
        }
        return Err('Recognition model not found');
      }

      const ort = await import('onnxruntime-web');
      ort.env.wasm.wasmPaths = `${BASE}ort/`;
      ort.env.wasm.numThreads = 1; // no cross-origin isolation headers → single thread

      // §6.2: try providers in priority order, record the one that actually loaded
      let lastError = 'No execution provider available';
      for (const provider of ['webgpu', 'wasm'] as const) {
        try {
          this.session = (await ort.InferenceSession.create(new Uint8Array(model.buffer), {
            executionProviders: [provider],
            graphOptimizationLevel: 'all',
          })) as unknown as OrtSession;
          this.provider = provider;
          break;
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
        }
      }
      if (!this.session) return Err(`Could not start model: ${lastError}`);

      this.labels = model.labels;
      this.ready = true;
      return Ok(undefined);
    } catch (err) {
      return Err(err instanceof Error ? err.message : 'Failed to initialize ONNX Runtime');
    }
  }

  /**
   * §8.2: Run inference with retry and exponential backoff (3 attempts, base 100 ms).
   * Never throws.
   */
  async predict(
    tensor: Float32Array,
    mode: InferenceMode,
    modelId: string = DEFAULT_MODEL_ID
  ): Promise<Prediction> {
    const startTime = performance.now();
    const fail = (error: string): Prediction => ({
      text: null,
      confidence: 0,
      alternatives: [],
      modelId,
      latencyMs: Math.round(performance.now() - startTime),
      error,
    });

    if (tensor.length !== TENSOR_SIZE) return fail('INVALID_STROKE');
    if (!this.ready) return fail('MODEL_UNAVAILABLE');

    for (let attempt = 0; attempt < MAX_RETRY_ATTEMPTS; attempt++) {
      try {
        const result = await this.runInference(tensor, mode);
        return {
          ...result,
          modelId,
          latencyMs: Math.round(performance.now() - startTime),
        };
      } catch {
        if (attempt < MAX_RETRY_ATTEMPTS - 1) {
          await new Promise((resolve) => setTimeout(resolve, RETRY_BASE_DELAY_MS * 2 ** attempt));
        }
      }
    }
    return fail('INFERENCE_FAILED');
  }

  /** §6.1: Input 1×1×64×64 float32, output class scores. `_mode` reserved for the word model. */
  private async runInference(tensor: Float32Array, _mode: InferenceMode): Promise<ModelPrediction> {
    if (this.demo) return this.demoInference(tensor);
    if (!this.session) throw new Error('ONNX session not initialized');

    const ort = await import('onnxruntime-web');
    const inputName = this.session.inputNames[0];
    const outputName = this.session.outputNames[0];
    if (!inputName || !outputName) throw new Error('Model has no input/output');

    const input = new ort.Tensor('float32', tensor, [1, 1, CNN_INPUT_SIZE, CNN_INPUT_SIZE]);
    const results = await this.session.run({ [inputName]: input });
    const output = results[outputName]?.data;
    if (!output) throw new Error('No output from model');

    const probs = isProbabilities(output) ? output : softmax(output);
    return decodeOutput(probs, this.labels);
  }

  /**
   * Deterministic stand-in used ONLY in development when no model file is present.
   * Maps coarse ink statistics to a letter; confidence is fixed, never random.
   */
  private demoInference(tensor: Float32Array): ModelPrediction {
    let ink = 0;
    let top = 0;
    let left = 0;
    for (let y = 0; y < CNN_INPUT_SIZE; y++) {
      for (let x = 0; x < CNN_INPUT_SIZE; x++) {
        const v = tensor[y * CNN_INPUT_SIZE + x] ?? 0;
        if (v <= 0.1) continue;
        ink += v;
        if (y < CNN_INPUT_SIZE / 2) top += v;
        if (x < CNN_INPUT_SIZE / 2) left += v;
      }
    }
    const density = ink / TENSOR_SIZE;
    const verticalBias = ink ? top / ink : 0.5;
    const horizontalBias = ink ? left / ink : 0.5;
    const idx = Math.floor(density * 400 + verticalBias * 13 + horizontalBias * 7) % 26;

    return {
      text: DEMO_LABELS[idx] ?? 'A',
      confidence: 0.8,
      alternatives: [1, 2, 3].map((n) => ({
        text: DEMO_LABELS[(idx + n) % 26] ?? 'A',
        confidence: 0.2 / n,
      })),
    };
  }

  /** Fetch model + labels (Cache API first). Returns null when no valid model is shipped. */
  private async loadModelAndLabels(): Promise<{ buffer: ArrayBuffer; labels: readonly string[] } | null> {
    const cache = typeof caches === 'undefined' ? null : await caches.open(CACHE_NAME).catch(() => null);

    const cachedModel = await cache?.match(MODEL_URL).catch(() => undefined);
    const cachedLabels = await cache?.match(LABELS_URL).catch(() => undefined);
    if (cachedModel && cachedLabels) {
      const buffer = await cachedModel.arrayBuffer();
      const labels = await this.parseLabels(cachedLabels);
      if (buffer.byteLength >= MIN_MODEL_BYTES && labels) return { buffer, labels };
    }

    const [modelRes, labelsRes] = await Promise.all([
      fetch(MODEL_URL).catch(() => null),
      fetch(LABELS_URL).catch(() => null),
    ]);
    if (!modelRes?.ok || !labelsRes?.ok) return null;
    // A dev server answers unknown paths with index.html (status 200) — don't mistake it for a model
    if (modelRes.headers.get('content-type')?.includes('text/html')) return null;

    const buffer = await modelRes.arrayBuffer();
    if (buffer.byteLength < MIN_MODEL_BYTES) return null;
    const labels = await this.parseLabels(labelsRes.clone());
    if (!labels) return null;

    await cache?.put(MODEL_URL, new Response(buffer)).catch(() => undefined);
    await cache?.put(LABELS_URL, labelsRes).catch(() => undefined);
    return { buffer, labels };
  }

  private async parseLabels(res: Response): Promise<readonly string[] | null> {
    try {
      const data: unknown = await res.json();
      return Array.isArray(data) && data.every((l) => typeof l === 'string') && data.length > 0
        ? (data as string[])
        : null;
    } catch {
      return null;
    }
  }

  getExecutionProvider(): string | null {
    return this.provider;
  }

  isReady(): boolean {
    return this.ready;
  }

  /** True when running the development-only stand-in instead of a real model. */
  isDemo(): boolean {
    return this.demo;
  }

  dispose(): void {
    void this.session?.release().catch(() => undefined);
    this.session = null;
    this.ready = false;
    this.demo = false;
    this.provider = null;
    this.initPromise = null;
  }
}

/** Singleton instance (application lifetime) */
export const recognitionService = new RecognitionService();
