// Copies the MediaPipe Hands runtime from node_modules into public/ so it is served
// from our own origin (no CDN request, no third-party script without integrity checks).
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', '@mediapipe', 'hands');
const dest = join(root, 'public', 'mediapipe', 'hands');

if (!existsSync(src)) {
  console.error('copy-mediapipe: @mediapipe/hands is not installed — run `npm install` first.');
  process.exit(1);
}

mkdirSync(dest, { recursive: true });
const files = [
  'hands.js',
  'hands.binarypb',
  'hands_solution_packed_assets.data',
  'hands_solution_packed_assets_loader.js',
  'hands_solution_simd_wasm_bin.js',
  'hands_solution_simd_wasm_bin.wasm',
  'hands_solution_simd_wasm_bin.data',
  'hands_solution_wasm_bin.js',
  'hands_solution_wasm_bin.wasm',
  'hand_landmark_full.tflite',
  'hand_landmark_lite.tflite',
];
for (const f of files) cpSync(join(src, f), join(dest, f));
console.log(`copy-mediapipe: copied ${files.length} files to public/mediapipe/hands`);

// onnxruntime-web WASM runtime, self-hosted for the same reason
const ortSrc = join(root, 'node_modules', 'onnxruntime-web', 'dist');
const ortDest = join(root, 'public', 'ort');
mkdirSync(ortDest, { recursive: true });
const ortFiles = [
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
  'ort-wasm-simd-threaded.jsep.mjs',
  'ort-wasm-simd-threaded.jsep.wasm',
];
for (const f of ortFiles) cpSync(join(ortSrc, f), join(ortDest, f));
console.log(`copy-mediapipe: copied ${ortFiles.length} files to public/ort`);
