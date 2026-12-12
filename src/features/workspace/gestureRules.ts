/**
 * AirScribe AI — Gesture Rules (Rule-Based Classifier)
 * §5.3: "Gestures are classified using a rule-based classifier on normalised landmark positions,
 * not a learned model. This ensures deterministic, debuggable behaviour.
 * Rules are defined in gestureRules.ts as pure functions."
 *
 * All functions in this file are PURE — no side effects (§4.2).
 *
 * Every rule is scale- and rotation-invariant: distances are compared as ratios of the
 * wrist→PIP / wrist→tip distance or divided by palm size, never raw screen coordinates.
 */

import type { LandmarkPoint, GestureResult, GestureType } from '../../types';
import { LANDMARK } from '../../types';
import {
  DRAW_GESTURE_THRESHOLD,
  DRAW_EXTENSION_SPAN,
  FINGER_EXTENSION_RATIO,
  FINGER_CURL_RATIO,
  THUMB_EXTENSION_RATIO,
  PALM_NORMAL_Z_THRESHOLD,
} from '../../constants';

const ZERO: LandmarkPoint = { x: 0, y: 0, z: 0 };

function lm(landmarks: readonly LandmarkPoint[], index: number): LandmarkPoint {
  return landmarks[index] ?? ZERO;
}

/** 2D distance in normalised image space. */
function dist(a: LandmarkPoint, b: LandmarkPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Palm size: wrist → middle-finger MCP. Used to normalise every other distance. */
function palmSize(landmarks: readonly LandmarkPoint[]): number {
  return Math.max(dist(lm(landmarks, LANDMARK.WRIST), lm(landmarks, LANDMARK.MIDDLE_MCP)), 1e-6);
}

/**
 * Extension ratio of a finger: (wrist→tip) / (wrist→PIP).
 * ≈1.3–1.5 for a straight finger, < 1 when the tip is folded back toward the palm.
 */
function extensionRatio(landmarks: readonly LandmarkPoint[], pipIdx: number, tipIdx: number): number {
  const wrist = lm(landmarks, LANDMARK.WRIST);
  const pipDist = Math.max(dist(wrist, lm(landmarks, pipIdx)), 1e-6);
  return dist(wrist, lm(landmarks, tipIdx)) / pipDist;
}

function isExtended(landmarks: readonly LandmarkPoint[], pipIdx: number, tipIdx: number): boolean {
  return extensionRatio(landmarks, pipIdx, tipIdx) >= FINGER_EXTENSION_RATIO;
}

function isCurled(landmarks: readonly LandmarkPoint[], pipIdx: number, tipIdx: number): boolean {
  return extensionRatio(landmarks, pipIdx, tipIdx) < FINGER_CURL_RATIO;
}

/** Thumbs point sideways, so extension is measured as distance to the index MCP. */
function isThumbExtended(landmarks: readonly LandmarkPoint[]): boolean {
  const d = dist(lm(landmarks, LANDMARK.THUMB_TIP), lm(landmarks, LANDMARK.INDEX_MCP));
  return d / palmSize(landmarks) >= THUMB_EXTENSION_RATIO;
}

/** Unit palm normal's z component (0 = hand edge-on, ±1 = palm or back facing the camera). */
function palmNormalZ(landmarks: readonly LandmarkPoint[]): number {
  const wrist = lm(landmarks, LANDMARK.WRIST);
  const a = lm(landmarks, LANDMARK.INDEX_MCP);
  const b = lm(landmarks, LANDMARK.PINKY_MCP);
  const v1 = { x: a.x - wrist.x, y: a.y - wrist.y, z: a.z - wrist.z };
  const v2 = { x: b.x - wrist.x, y: b.y - wrist.y, z: b.z - wrist.z };
  const cx = v1.y * v2.z - v1.z * v2.y;
  const cy = v1.z * v2.x - v1.x * v2.z;
  const cz = v1.x * v2.y - v1.y * v2.x;
  const len = Math.hypot(cx, cy, cz);
  return len === 0 ? 0 : cz / len;
}

function result(type: GestureType, confidence: number, now: number): GestureResult {
  return { type, confidence, timestamp: now };
}

const NONE = (now: number): GestureResult => result('none', 0, now);

/**
 * §5.3 Drawing Gesture: index finger extended, middle/ring/pinky curled.
 * Confidence = how far the index is extended (0 at ratio 1.0 → 1 at 1.0 + DRAW_EXTENSION_SPAN),
 * and must reach DRAW_GESTURE_THRESHOLD.
 */
export function detectDrawGesture(
  landmarks: readonly LandmarkPoint[],
  now: number = Date.now()
): GestureResult {
  const ratio = extensionRatio(landmarks, LANDMARK.INDEX_PIP, LANDMARK.INDEX_TIP);
  const confidence = Math.min(Math.max((ratio - 1) / DRAW_EXTENSION_SPAN, 0), 1);

  const othersCurled =
    isCurled(landmarks, LANDMARK.MIDDLE_PIP, LANDMARK.MIDDLE_TIP) &&
    isCurled(landmarks, LANDMARK.RING_PIP, LANDMARK.RING_TIP) &&
    isCurled(landmarks, LANDMARK.PINKY_PIP, LANDMARK.PINKY_TIP);

  return othersCurled && confidence >= DRAW_GESTURE_THRESHOLD
    ? result('draw', confidence, now)
    : NONE(now);
}

/**
 * §5.3 Palm Clear: all five fingers extended AND the palm (or back of hand) faces the camera.
 * The 400 ms hold is enforced by GestureStateMachine, not here.
 * Note: without handedness the palm and the back of the hand are indistinguishable.
 */
export function detectClearGesture(
  landmarks: readonly LandmarkPoint[],
  now: number = Date.now()
): GestureResult {
  const fingersExtended =
    isExtended(landmarks, LANDMARK.INDEX_PIP, LANDMARK.INDEX_TIP) &&
    isExtended(landmarks, LANDMARK.MIDDLE_PIP, LANDMARK.MIDDLE_TIP) &&
    isExtended(landmarks, LANDMARK.RING_PIP, LANDMARK.RING_TIP) &&
    isExtended(landmarks, LANDMARK.PINKY_PIP, LANDMARK.PINKY_TIP);

  const open =
    fingersExtended &&
    isThumbExtended(landmarks) &&
    Math.abs(palmNormalZ(landmarks)) >= PALM_NORMAL_Z_THRESHOLD;

  return open ? result('clear', 1, now) : NONE(now);
}

/** §3.4 Undo: index + middle extended, ring + pinky curled. */
export function detectUndoGesture(
  landmarks: readonly LandmarkPoint[],
  now: number = Date.now()
): GestureResult {
  const isUndo =
    isExtended(landmarks, LANDMARK.INDEX_PIP, LANDMARK.INDEX_TIP) &&
    isExtended(landmarks, LANDMARK.MIDDLE_PIP, LANDMARK.MIDDLE_TIP) &&
    isCurled(landmarks, LANDMARK.RING_PIP, LANDMARK.RING_TIP) &&
    isCurled(landmarks, LANDMARK.PINKY_PIP, LANDMARK.PINKY_TIP);

  return isUndo ? result('undo', 0.9, now) : NONE(now);
}

/** §3.4 Pause: closed fist — all four fingers curled and the thumb tucked in. */
export function detectPauseGesture(
  landmarks: readonly LandmarkPoint[],
  now: number = Date.now()
): GestureResult {
  const fist =
    isCurled(landmarks, LANDMARK.INDEX_PIP, LANDMARK.INDEX_TIP) &&
    isCurled(landmarks, LANDMARK.MIDDLE_PIP, LANDMARK.MIDDLE_TIP) &&
    isCurled(landmarks, LANDMARK.RING_PIP, LANDMARK.RING_TIP) &&
    isCurled(landmarks, LANDMARK.PINKY_PIP, LANDMARK.PINKY_TIP) &&
    !isThumbExtended(landmarks);

  return fist ? result('pause', 0.9, now) : NONE(now);
}

/**
 * §3.4 Classify hand landmarks into a gesture. The detectors are mutually exclusive by
 * construction (draw needs middle curled, undo needs it extended, clear needs ring extended,
 * pause needs index curled), so priority order only matters for borderline frames.
 */
export function classifyGesture(
  landmarks: readonly LandmarkPoint[],
  now: number = Date.now()
): GestureResult {
  if (landmarks.length < 21) return NONE(now);

  const draw = detectDrawGesture(landmarks, now);
  if (draw.type === 'draw') return draw;

  const undo = detectUndoGesture(landmarks, now);
  if (undo.type === 'undo') return undo;

  const clear = detectClearGesture(landmarks, now);
  if (clear.type === 'clear') return clear;

  const pause = detectPauseGesture(landmarks, now);
  if (pause.type === 'pause') return pause;

  return NONE(now);
}
