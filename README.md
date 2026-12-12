# AirScribe AI

Write in the air with your index finger; AirScribe tracks your hand through the webcam,
turns the strokes into characters and words, and lets you correct them. Everything runs
**on-device** — the camera feed, hand tracking, model and fonts are all served from this app.

## Quick start

```bash
npm install
npm run dev        # copies MediaPipe + ONNX runtime assets into public/, then starts Vite
```

Other scripts: `npm run build`, `npm run lint`, `npm run typecheck`, `npm test`.

## Recognition model

No trained model ships with the repo. Without `public/models/base-cnn-v1.onnx` the app runs in
**Demo mode** (dev only, deterministic fake predictions, flagged in the UI); production builds
report an error instead. See [public/models/README.md](public/models/README.md) for the model
input/output contract and `labels.json`.

## Gestures

| Gesture | Action |
| --- | --- |
| ☝️ Index finger | Draw |
| ✋ Open palm (hold 400 ms) | Clear |
| ✌️ Peace sign | Undo |
| ✊ Fist | Pause |

Keyboard: `Space` pause, `Enter` commit word, `Ctrl/Cmd+Z` undo, `Esc` close dialog / stop camera, `?` help.

## Layout

- `src/features/workspace` — camera, gestures, stroke capture, character/word pipeline
- `src/workers` — stroke preprocessing (pure functions, unit-tested) in a Web Worker
- `src/features/recognition` — ONNX Runtime Web inference
- `src/features/training` — correction feedback; fine-tuning hook (`ModelTrainer`) not yet implemented
- `src/features/calibration`, `src/features/settings` — wizard and preferences
- `docs/FIX_AND_FEATURE_PLAN.md` — roadmap for new features
