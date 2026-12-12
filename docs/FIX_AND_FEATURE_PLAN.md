# AirScribe AI — Fix Plan & Feature Roadmap

_Written 2026-12-08, based on the full code review of `airscribe-ai/`._

## Guiding principles

1. **Make it work before making it clever.** Nothing downstream matters until a real hand can draw a stroke and get an honest prediction.
2. **Every fix lands with a test.** Gesture rules, preprocessing and the stroke engine are pure logic and are cheap to test, so test them all.
3. **Be honest in the UI.** If the model is a demo, say "Demo". If a setting does nothing, hide it until it does.
4. **Privacy claims must be literally true.** Self-host everything the app loads at runtime.
5. **Edge-triggered actions.** A held gesture fires one action, never one per frame.

## Milestone overview

| # | Milestone | Goal | Est. effort | Blocks |
|---|-----------|------|-------------|--------|
| M0 | Foundation | Repo builds, lints, tests and runs in CI | 1 day | everything |
| M1 | Drawing works | A real hand can draw, gestures fire once, ink lines up with the finger | 4–5 days | M2–M6 |
| M2 | Correct preprocessing | Worker output is a clean, centred, deterministic 64×64 glyph | 2 days | M3 |
| M3 | Real recognition | A trained ONNX model, multi-stroke characters, words | 5–8 days | M5 |
| M4 | UI/state correctness | Predictable state machine, keyboard and modal behaviour, mobile | 3 days | — |
| M5 | Data & personalisation | Feedback captured and actually improves results | 4 days | — |
| M6 | Real calibration & settings | Every visible setting changes behaviour | 2–3 days | — |
| M7 | Privacy & security | Self-hosted assets, CSP, data controls | 1–2 days | — |
| M8 | Test & perf hardening | Replay tests, e2e with fake camera, perf budgets | 3 days | release |
| M9 | New features | See the feature roadmap below | ongoing | — |

Total to a solid v1 (M0–M8): roughly **5–7 weeks for one developer**. M4 and M7 can run in parallel with M2–M3.

---

## M0 — Foundation (do first)

| Task | Fixes | Done when |
|------|-------|-----------|
| `git init`, first commit, `.gitignore` already fine | not under version control | history exists |
| Fix test import (`'../../../types'`, `import type`), remove unused imports | build failure | `npm run build` passes |
| Add `vitest.config.ts` (jsdom), `"test"` and `"test:watch"` scripts, `"typecheck": "tsc -b --noEmit"` | no test runner wiring | `npm test` runs |
| Fix all 7 lint errors and 3 warnings (unused `_mode`/`_baselineAccuracy` → config `argsIgnorePattern: '^_'`, CorrectionDrawer set-state-in-effect, missing/extra deps, stale eslint-disable) | lint failures | `npm run lint` is clean |
| GitHub Actions: typecheck → lint → test → build on every PR | no CI | green check required to merge |
| Replace README with real one: what it is, how to run, architecture diagram, known limitations | stock Vite README | README describes the app |
| Remove unused deps (`@mediapipe/hands` npm package if CDN stays, or the CDN if self-hosted — see M1) | dead dependencies | `npm ls` has no unused packages |

---

## M1 — Make drawing work (critical path)

### 1.1 Migrate hand tracking to `@mediapipe/tasks-vision`
The legacy `@mediapipe/hands` package is deprecated. Move to `HandLandmarker` in `VIDEO` mode:
- **Self-host** the WASM files and the `.task` model under `public/mediapipe/` (also fixes the privacy claim and the missing-SRI CDN script).
- Gives **handedness** and **world landmarks** (metric 3D), which the new gesture rules need.
- Run detection with `requestVideoFrameCallback` where it exists (one detection per real video frame), falling back to rAF.

### 1.2 Rewrite the gesture classifier (scale- and rotation-invariant)
Current rules compare raw `y` values against absolute thresholds, so they fail for normal hands (verified: pointing hand scores 0.29 vs the required 0.7, open palm is never detected).

New approach in `gestureRules.ts` (still pure functions):
- **Normalise by palm size**: `palm = dist(wrist, middleMCP)`. All thresholds become ratios of `palm`.
- **Finger extended** = the finger is straight (angle at PIP > ~160°) **and** `dist(wrist, tip) > dist(wrist, pip) * 1.15`. Works at any hand rotation.
- **Thumb extended** = `dist(thumbTip, indexMCP) / palm > threshold` (thumbs point sideways, not up).
- **Palm facing camera** = real 3D cross product of wrist→indexMCP and wrist→pinkyMCP, **sign-corrected by handedness**, normalised, then compare its z component.
- **Recommended primary pen gesture: pinch** (thumb tip to index tip distance / palm < 0.25 = pen down). Pinch is far more reliable than the "index only" pose and gives a clean pen-up/pen-down signal. Keep "index only" as an option in settings.
- Each detector returns a continuous score 0–1, not just a boolean, so the state machine below can use hysteresis.

### 1.3 Gesture state machine (debounce + edge triggering)
New module `GestureStateMachine.ts`:
- **Enter** a gesture after N consecutive frames (e.g. 3) with score ≥ `enter` threshold; **exit** after M frames below a lower `exit` threshold (hysteresis stops flicker).
- Emit `gestureStart` **once** on enter and `gestureEnd` on exit. Actions (undo, clear, confirm) run on `gestureStart` only. This fixes "holding ✌️ deletes 30 words".
- **Hold gestures** (clear): emit `holdProgress` (0–1, drawn as a ring around the palm) and fire only if held continuously for 400 ms; releasing cancels.
- **Cooldown** per action (e.g. 800 ms) after it fires.

### 1.4 Fingertip smoothing
Add a **One Euro filter** on the pen point (cheap, standard for hand tracking). Its `minCutoff` and `beta` come from the sensitivity setting and calibration (M6).

### 1.5 StrokeEngine fixes
- Replace the circular buffer with a growable `Float32Array` (double on overflow, with a hard cap such as 4096 points and an automatic stroke split beyond it). This fixes the scrambled-order bug on long strokes.
- Move gesture classification **out** of `StrokeEngine`: the engine only receives `penDown(point, t)` / `penUp()` from the state machine.
- Store raw timestamps (`performance.now()`), not `Date.now()`.
- Keep a copy of every completed stroke's points; never transfer the only copy to the worker (send a `slice()`), so the stroke can be saved for feedback.

### 1.6 Canvas fixes
- Size the canvas with a **`ResizeObserver`** on its container, set up when the canvas actually mounts (callback ref), not once in an empty-deps effect.
- **Map landmark → screen through the `object-fit: cover` crop**: compute the scale and offset from video size vs container size. Ink then sits exactly under the fingertip.
- Keep the stroke model as the source of truth and **redraw from it** after resize, undo and clear. Committed strokes go to an offscreen layer, the live stroke on top.
- Remove dead `drawStroke` / `compositeToOffscreen` or wire them into this redraw path.

### 1.7 Webcam lifecycle fixes
- Use a **generation token / `cancelled` flag** checked after every `await` in the loop, so `stopCamera()` really stops it and a second `requestCamera()` can't start a parallel loop.
- On any failure after `getUserMedia`, **stop the tracks** (camera light goes off).
- Check `window.isSecureContext && navigator.mediaDevices` first and show a clear message.
- Pause detection when the tab is hidden (`visibilitychange`); handle `devicechange` and a track `ended` event (camera unplugged).
- Select the needed store actions individually (no bare `useSessionStore()`).

**M1 done when:** with a recorded landmark fixture of a real pointing/pinching hand, a stroke starts and ends; ✌️ held for 2 s removes exactly one word; open palm held 400 ms clears, released at 200 ms does not; ink sits under the fingertip at any window size.

---

## M2 — Correct preprocessing (worker)

| Task | Fixes |
|------|-------|
| Replace the RDP `while` loop with **uniform arc-length resampling** to a fixed N points (e.g. 64), or grow epsilon geometrically with an iteration cap | infinite loop (verified hang) |
| Use the **standard (centripetal) Catmull-Rom** formula; tension must not scale the polynomial terms | segments ending at the midpoint |
| Rasterise with **`OffscreenCanvas` 2D in the worker**: real anti-aliased line of configurable width, then read pixels / 255 | fake "anti-aliased" 3×3 stamp |
| **Centre by bounding box, keep aspect ratio**, fit the long side to 56 px inside the 4 px padding, centre the short side | glyph stuck at the left edge (verified columns 3–5) |
| Rejection uses a rolling window (spec says rolling mean), or drop it in favour of the One Euro filter | global mean instead of rolling |
| Accept **multiple strokes** per call (`preprocessCharacter(strokes[])`) | multi-stroke letters |
| **Match training preprocessing exactly** (same line width, blur, padding, polarity as the dataset the model is trained on) | train/serve skew |
| Golden-image tests: known inputs → snapshot tensors | no tests |

---

## M3 — Real recognition

### 3.1 Character model
- Train a small CNN (about 6 conv layers, under 2 MB after int8 quantisation) on **EMNIST ByClass (62 classes)** plus air-writing-style augmentation: jitter, thickness changes, rotation ±15°, elastic distortion, rendered with the **same rasteriser** as M2.
- Export ONNX; ship a **`labels.json`** next to the model (removes the hard-coded `CHARSET` mismatch: today it has 71 entries while the comment says 52).
- Read the input/output names from `session.inputNames` / `outputNames`; don't assume `input`.
- Keep the training scripts in `ml/` (Python) with a reproducible README and an evaluation report.

### 3.2 Runtime
- Run ORT **inside the worker** (preprocess and infer in one hop, so the main thread stays free).
- Execution providers: `webgpu` → `wasm` (SIMD and threads where cross-origin isolated). Report the provider that **actually** loaded.
- Cache the model by **version + hash**; validate size/hash before caching; **never cache an empty buffer**; delete stale versions.
- Fallback mock only in dev, behind a flag, and the badge says **"Demo"** in red.
- Apply softmax if the model outputs logits; pass the active `modelId` from the store instead of the hard-coded `'base-cnn-v1'`.

### 3.3 Character and word segmentation
- **Character boundary**: pen-up longer than ~500 ms, **or** the next stroke starts to the right of the current character's bounding box. Strokes that overlap the current box join the same character (fixes A, t, x, 4).
- **Word boundary**: a longer pause (~1.2 s), a "space" gesture (flat hand swipe right), or the Space key.
- Characters build the current word; the word is committed to the timeline on a word boundary.

### 3.4 Language layer
- **SymSpell** spelling correction with a frequency word list (the constants already exist).
- Combine per-character top-k alternatives with the dictionary (small beam search) to pick the best word; show 3 suggestions.
- Later: CRNN/CTC or a trajectory model for whole-word recognition (see feature ideas).

---

## M4 — UI & state correctness

| Task | Fixes |
|------|-------|
| Replace free-form `setUIState` calls with a **single reducer/state machine** (`idle → handDetected → drawing → recognising → result → idle`, plus `error`, `paused`). Timers live in the machine and are cancelled on transitions. | random `setTimeout(idle)` overwriting newer states |
| Move "training" out of `uiState` into `modelStore.trainingStatus` | training clobbering drawing state |
| **Command bus** (`clear`, `undo`, `confirm`, `pause`) used by gestures, keyboard and buttons alike | Clear button not clearing the canvas; duplicated logic |
| **Undo stack of strokes and characters**, not just words; add redo | undo granularity |
| **Modal/Escape stack**: the topmost open layer handles Escape; Escape never stops the camera while a dialog is open | Escape doing three things at once |
| Keyboard shortcuts ignore events when focus is on a button, link, select or `contenteditable`; Space only toggles pause when the workspace has focus | global Space breaking buttons |
| Pause really pauses: stop stroke capture until un-paused, with an explicit resume gesture/key | pause that does nothing |
| Mobile output-panel button shown by a media query; remove the inline `display:none` | panel unreachable on mobile |
| Every word clickable to edit (not only < 0.85); overlay and drawer show `corrected ?? text`; thresholds come from constants | partial correction UX |
| Dialogs: focus trap, return focus on close, labels pointing at real IDs, one `aria-live` on the toast | accessibility gaps |
| Theme toggle cycles light → dark → system with a correct icon | toggle skips "system" |

---

## M5 — Data & personalisation (make it honest and useful)

- **Persist**: save strokes, sessions and words to Dexie; call `purgeOldData()` on start-up.
- **Feedback capture**: the correction drawer calls `recordFeedback` with the raw strokes **and** the preprocessed tensor and the label.
- **Personalisation that actually works in a browser — recommended approach:** use the CNN's penultimate layer as an **embedding** and keep a per-user **prototype / k-NN store** of corrected samples. At prediction time, blend model probabilities with nearest-prototype similarity. Cheap, instant, reversible, and no on-device back-propagation needed.
- Optional later: ONNX Runtime Web **training** for last-layer fine-tuning.
- **Validation done properly**: a fixed held-out split of the user's feedback; baseline = current model **on the same split**; a new version is promoted only if it is not worse by more than 1%.
- **Canary = a real traffic split**: hash(strokeId) < 10% goes to the candidate, metrics are compared after N samples, then auto-promote or roll back. No coin flips.
- Mark feedback as consumed; store the cooldown timestamp; check once at start-up and after every N corrections, not every time accuracy changes.
- Accuracy metric counts a prediction as wrong only when the user corrects it.

---

## M6 — Real calibration & settings

- Calibration **captures real strokes** for the 5 reference characters and the test word using the live pipeline (workspace input is suspended while the wizard is open).
- Measures hand size, jitter (noise while holding still), drawing speed and typical pause length. These set the One Euro filter parameters, the segmentation timeouts and the gesture thresholds.
- Adds a "show your open palm / pinch" step to tune gesture thresholds per user.
- Settings wiring:
  - **Sensitivity** → filter smoothing and min stroke length.
  - **Hand preference** → track only that hand (handedness), and optionally use the other hand for commands.
  - **Writing style** → remove until there are style-specific models.
  - **Language** → show only languages with a model; RTL layout support when added.
- Recalibrate opens the wizard in place; no `window.location.reload()`.

---

## M7 — Privacy & security

- Self-host MediaPipe assets (M1), the ONNX model, and the **fonts** (`@fontsource/inter`, `@fontsource/jetbrains-mono`): no third-party requests at all.
- Content-Security-Policy (`default-src 'self'; worker-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval'`).
- Cross-origin isolation headers (COOP/COEP) to enable multithreaded WASM.
- Clear consent screen explaining exactly what is stored; **"Export my data"** and **"Delete all my data"** buttons in Settings.
- Keep `predictAPI` behind a feature flag or delete it until there is a backend (it contradicts "nothing leaves the browser").

---

## M8 — Testing & performance hardening

- **Unit tests**: gesture rules (fixtures from real recordings), state machine, One Euro filter, stroke engine, preprocessing (golden tensors), stores, segmentation.
- **Landmark replay tests**: add a dev-only "record session" button that saves landmark streams to JSON. Replay them in Vitest through the whole pipeline. This is the most valuable test in the project.
- **E2E with Playwright** using Chrome's fake camera (`--use-file-for-fake-video-capture=hand.y4m`): enable camera → write "hi" → text appears.
- **Perf budgets** in CI or a dev overlay: ≥ 28 FPS tracking, < 150 ms stroke-end → prediction, no memory growth over 10 minutes (the constants already exist; measure them).
- Low-end mode: lite model, 640×480 capture, detect every other frame.

### Cleanup (alongside M1–M8)
Delete or wire up dead code: `LANDMARK_CONFIDENCE_FALLBACK` (implement the DIP fallback or delete it), the unused Dexie tables, `canaryModelId`, `shouldShowCalibration`, `resetCalibration`, and the unused `GestureType` values. Merge the duplicate `FeedbackEntry` / `FeedbackRecord` types. Move the mid-file import in `db.ts` to the top. Replace inline styles with CSS classes.

---

## Feature roadmap (after or alongside v1)

### Tier 1 — high value, builds on v1
1. **Debug overlay** (dev + power users): hand skeleton, live gesture scores, FPS, latency, current state. Speeds up every other task.
2. **Fingertip cursor & pen-state indicator**: always show where the pen is, hollow when up and filled when down, with a hold-progress ring for clear.
3. **Suggestion bar selected by gesture**: 3 word suggestions; point and dwell (or 1/2/3 fingers) to pick.
4. **Pressure-style ink**: line width from speed, smooth Bezier rendering, fade-out of committed ink, colour picker.
5. **Session history**: Dexie-backed list of past sessions with search, rename, and export.
6. **Export options**: copy, `.txt`, `.md`, PNG/SVG of the ink, Web Share API on mobile.
7. **PWA**: installable, fully offline (service worker caches the app, MediaPipe and the model).
8. **Camera picker, mirror toggle, and environment warnings** (low light, hand too close or too far, hand leaving the frame).

### Tier 2 — new modes
9. **Whiteboard mode**: free drawing with shape recognition (a $Q/$1 recogniser turns rough circles, arrows and boxes into clean shapes), multiple colours, PNG/SVG export.
10. **Math mode**: digits and operators → live evaluation, LaTeX output.
11. **Custom gesture macros**: record your own gesture ($Q recogniser) and map it to an action or a text snippet.
12. **Two-hand control**: the writing hand draws, the other hand issues commands (undo, space, confirm) with no mode switching.
13. **Learn-to-write / practice mode** for kids: ghost letter to trace, scoring on stroke order and shape, streaks.
14. **Accessibility mode**: dwell-to-click, bigger targets, text-to-speech read-back, and an air keyboard fallback for people who can't write letters.

### Tier 3 — bigger bets
15. **Whole-word recognition** with a trajectory model (Transformer/LSTM on point sequences with CTC, trained on IAM-OnDB + synthetic air-writing). It uses timing and direction, which a 64×64 raster throws away.
16. **Multi-language packs**: download per language (Arabic RTL, Devanagari, CJK), with the existing `LanguageConfig` interface.
17. **Presenter overlay**: transparent window or OBS browser source / virtual camera, so you can annotate a screen-share in the air.
18. **Live collaboration**: share a board over WebRTC, others see the ink in real time.
19. **Signature capture** with export.
20. **Personal stats dashboard**: accuracy over time, words per minute, most-corrected characters with targeted practice.

---

## Suggested order of work (first 3 weeks)

| Week | Work |
|------|------|
| 1 | M0 complete; M1.1 tasks-vision migration; M1.2 new gesture rules with recorded fixtures; M1.3 state machine; debug overlay (feature 1) |
| 2 | M1.4–1.7 (filter, stroke engine, canvas, webcam lifecycle); M2 preprocessing with golden tests |
| 3 | M3.1 train and export the first real model; M3.2 runtime in worker; M3.3 segmentation; start M4 state machine |

Then M4 → M5 → M6 → M7 → M8, with Tier 1 features slotted in as each milestone frees them up.

## Open decisions
- **Pen gesture**: pinch (recommended) vs index-only pose vs both.
- **Recognition target for v1**: characters + dictionary (recommended) vs whole-word model first.
- **Personalisation**: prototype/k-NN (recommended) vs on-device fine-tuning.
- **Backend**: stay fully on-device for v1 (recommended) or keep the server `/predict` path.
