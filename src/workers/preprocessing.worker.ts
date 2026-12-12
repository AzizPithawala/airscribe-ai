/**
 * AirScribe AI — Preprocessing Worker
 * §5.4: "All stages 1–8 run in the preprocessing Web Worker.
 * The main thread receives only the final Float32Array(4096) ready for ONNX inference.
 * Comlink is used for typed Worker communication."
 *
 * The pipeline itself lives in ./preprocessing.ts (pure, unit-tested).
 */

import * as Comlink from 'comlink';
import { preprocessCharacter } from './preprocessing';

const api = {
  /** Preprocess one character made of one or more strokes (interleaved x,y floats each). */
  preprocessCharacter(strokes: Float32Array[]): Float32Array {
    return preprocessCharacter(strokes);
  },
};

export type PreprocessingAPI = typeof api;

Comlink.expose(api);
