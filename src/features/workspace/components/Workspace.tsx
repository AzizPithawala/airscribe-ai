/**
 * AirScribe AI — Workspace Component (Zone A)
 * §3.1: "Zone A — dark workspace (webcam + canvas)"
 * §3.5: "Workspace zone uses dark workspace tokens at ALL times regardless of theme"
 * §4.4: Canvas Architecture (Critical Path) — imperative canvas via ref
 *
 * Per frame: landmarks → classifyGesture → GestureStateMachine (debounced, edge-triggered events)
 * → StrokeEngine / command bus. Gestures, keyboard shortcuts and buttons all run the same
 * commands (see shared/commands.ts).
 */

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useSessionStore } from '../../../store/sessionStore';
import { useModelStore } from '../../../store/modelStore';
import { useSettingsStore } from '../../../store/settingsStore';
import { GestureStatusBadge } from './GestureStatusBadge';
import { IdleOverlay } from './IdleOverlay';
import { PermissionOverlay } from './PermissionOverlay';
import { InferenceOverlay } from '../../recognition/components/InferenceOverlay';
import { useWebcam } from '../hooks/useWebcam';
import { useCanvas } from '../hooks/useCanvas';
import { useInference } from '../hooks/useInference';
import { StrokeEngine } from '../StrokeEngine';
import { GestureStateMachine, type GestureEvent } from '../GestureStateMachine';
import { PointSmoother, smoothingAlpha } from '../smoothing';
import { classifyGesture } from '../gestureRules';
import { LANDMARK } from '../../../types';
import type { GestureType, LandmarkPoint, UIState } from '../../../types';
import { dispatchCommand, getStrokeSink, registerCommand, type Command } from '../../../shared/commands';
import { hasOpenModal, isInputBlocked } from '../../../shared/hooks/useModalEscape';

/** How long transient states (undo / clear / confirm) stay before returning to idle. */
const FLASH_MS = 600;

/** Gestures that map directly onto a command when they fire. */
const GESTURE_COMMANDS: Partial<Record<GestureType, Command>> = {
  clear: 'clear',
  undo: 'undo',
  confirm: 'confirm',
  pause: 'togglePause',
  space: 'commitWord',
};

/** Keys pressed while one of these is focused belong to that control, not the workspace. */
function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.closest('input, textarea, select, button, a[href], [role="button"], [role="switch"]') !== null
  );
}

/** Show a transient UI state, then return to idle only if nothing else replaced it meanwhile. */
function flashState(state: UIState): void {
  useSessionStore.getState().setUIState(state);
  setTimeout(() => {
    const { uiState, setUIState } = useSessionStore.getState();
    if (uiState === state) setUIState('idle');
  }, FLASH_MS);
}

/** Add ?debug to the URL to log the raw/active gesture to the browser console (about 3×/s). */
const DEBUG_GESTURES = new URLSearchParams(window.location.search).has('debug');
let lastDebugLog = 0;
function debugLog(raw: string, active: string, paused: boolean, now: number): void {
  if (now - lastDebugLog < 300) return;
  lastDebugLog = now;
  console.debug(`[airscribe] raw=${raw} active=${active} paused=${paused}`);
}

export function Workspace() {
  const uiState = useSessionStore((s) => s.uiState);
  const badgeState = useSessionStore((s) => s.badgeState);
  const cameraReady = useSessionStore((s) => s.cameraReady);
  const cameraError = useSessionStore((s) => s.cameraError);

  const loadingProgress = useModelStore((s) => s.loadingProgress);
  const modelReady = useModelStore((s) => s.modelReady);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const strokeEngine = useMemo(() => new StrokeEngine(), []);
  const gestureMachine = useMemo(() => new GestureStateMachine(), []);
  const smoother = useMemo(() => new PointSmoother(), []);

  const { attachCanvas, beginStroke, addPoint, endStroke, cancelStroke, clearCanvas } = useCanvas(videoRef);

  // §8.2: stroke → segmentation → preprocessing worker → ONNX → word timeline
  const pipeline = useInference({ onWordCommitted: clearCanvas });

  // ─── per-frame handling ─────────────────────────────────────────────────

  const runGestureEvents = useCallback(
    (events: GestureEvent[]) => {
      const session = useSessionStore.getState();
      for (const event of events) {
        if (event.type === 'start' && event.gesture !== 'draw') session.setLastGesture(event.gesture);

        if (event.type === 'start' && event.gesture === 'draw') {
          session.setLastGesture('draw');
          session.setUIState('drawing');
        } else if (event.type === 'end' && event.gesture === 'draw') {
          smoother.reset();
          strokeEngine.penUp();
          if (useSessionStore.getState().uiState === 'drawing') session.setUIState('idle');
        } else if (event.type === 'fire') {
          const command = GESTURE_COMMANDS[event.gesture];
          if (command) dispatchCommand(command);
        }
      }
    },
    [smoother, strokeEngine]
  );

  const handleHandResults = useCallback(
    (landmarks: LandmarkPoint[]) => {
      const session = useSessionStore.getState();
      if (!session.cameraReady || isInputBlocked()) return;

      const indexTip = landmarks[LANDMARK.INDEX_TIP];
      if (!indexTip) return;

      const now = performance.now();
      const raw = classifyGesture(landmarks).type;
      if (DEBUG_GESTURES) debugLog(raw, gestureMachine.getActive(), session.paused, now);
      const events = gestureMachine.update(raw, now);
      runGestureEvents(events);

      const drawing = gestureMachine.getActive() === 'draw' && !session.paused;
      if (drawing) {
        const { sensitivity } = useSettingsStore.getState();
        const p = smoother.next({ x: indexTip.x, y: indexTip.y }, smoothingAlpha(sensitivity));
        strokeEngine.addPoint(p.x, p.y);
      }

      const badge = session.paused ? 'paused' : drawing ? 'drawing' : 'tracking';
      if (session.badgeState !== badge) session.setBadgeState(badge);
    },
    [gestureMachine, runGestureEvents, smoother, strokeEngine]
  );

  const handleNoHand = useCallback(() => {
    const session = useSessionStore.getState();
    if (!session.cameraReady) return;

    // Let the state machine see the missing hand so held gestures end cleanly
    runGestureEvents(gestureMachine.update('none', performance.now()));
    if (strokeEngine.getIsDrawing()) strokeEngine.handLost(); // §5.5: 800 ms occlusion buffer

    const badge = session.paused ? 'paused' : 'idle';
    if (session.badgeState !== badge) session.setBadgeState(badge);
  }, [gestureMachine, runGestureEvents, strokeEngine]);

  const { isLoading, isModelReady, cameraActive, error, requestCamera, stopCamera } = useWebcam({
    videoRef,
    onHandResults: handleHandResults,
    onNoHand: handleNoHand,
  });

  const handleStopCamera = useCallback(() => {
    strokeEngine.cancelStroke();
    gestureMachine.reset();
    smoother.reset();
    pipeline.reset();
    stopCamera();
  }, [strokeEngine, gestureMachine, smoother, pipeline, stopCamera]);

  // ─── stroke engine → canvas + recognition ───────────────────────────────

  useEffect(() => {
    const unsubs = [
      strokeEngine.on('strokeStart', () => beginStroke()),
      strokeEngine.on('strokePoint', (e) => e.point && addPoint(e.point.x, e.point.y)),
      strokeEngine.on('strokeComplete', (e) => {
        endStroke();
        if (!e.completedStroke) return;
        // Calibration captures strokes itself; otherwise they are recognised as text
        const sink = getStrokeSink();
        if (sink) sink(e.completedStroke);
        else pipeline.processStroke(e.completedStroke);
      }),
      strokeEngine.on('strokeCancel', () => cancelStroke()),
    ];
    return () => unsubs.forEach((u) => u());
  }, [strokeEngine, beginStroke, addPoint, endStroke, cancelStroke, pipeline]);

  // ─── commands (gesture, keyboard and button all end up here) ─────────────

  useEffect(() => {
    const unsubs = [
      registerCommand('clear', () => {
        strokeEngine.cancelStroke();
        smoother.reset();
        clearCanvas();
        pipeline.reset();
        const session = useSessionStore.getState();
        session.clearWords();
        session.showToast('Canvas cleared', 'info');
        flashState('clear');
      }),

      registerCommand('undo', () => {
        const session = useSessionStore.getState();
        // Undo the character being written first, then whole words
        if (!pipeline.undoPending()) session.removeLastWord();
        session.showToast('Last entry removed', 'info');
        flashState('undo');
      }),

      registerCommand('confirm', () => {
        const session = useSessionStore.getState();
        const text = session.exportText();
        if (!text) {
          session.showToast('Nothing to export', 'info');
          return;
        }
        navigator.clipboard
          .writeText(text)
          .then(() => session.showToast('Text copied to clipboard!', 'success'))
          .catch(() => session.showToast('Could not copy — clipboard unavailable', 'error'));
        flashState('confirm');
      }),

      registerCommand('togglePause', () => {
        const session = useSessionStore.getState();
        const paused = !session.paused;
        if (paused) strokeEngine.completeStroke();
        smoother.reset();
        session.setPaused(paused);
        session.setBadgeState(paused ? 'paused' : 'tracking');
        session.showToast(paused ? 'Paused — hold a fist for 1 s or press Space to resume' : 'Resumed', 'info');
      }),

      registerCommand('commitWord', () => pipeline.commitWord()),
    ];
    return () => unsubs.forEach((u) => u());
  }, [strokeEngine, smoother, clearCanvas, pipeline]);

  // §3.4: Keyboard shortcuts — every gesture has a keyboard equivalent
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;

      if (e.key === 'Escape') {
        // An open dialog owns Escape; only stop the camera when nothing else is open
        if (!hasOpenModal() && cameraActive) handleStopCamera();
        return;
      }
      if (isInteractiveTarget(e.target)) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        dispatchCommand('undo');
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      switch (e.key) {
        case '?':
          useSessionStore
            .getState()
            .showToast('Gestures: ☝️ Index up = Draw · ✌️ Two fingers = Undo · 🖐 Open palm = Clear · ✊ Fist = Pause', 'info');
          break;
        case ' ':
          e.preventDefault();
          dispatchCommand('togglePause');
          break;
        case 'Enter':
          dispatchCommand('commitWord');
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [cameraActive, handleStopCamera]);

  // Cleanup on unmount
  useEffect(() => () => strokeEngine.destroy(), [strokeEngine]);

  // Show permission overlay if camera not active
  if (!cameraActive && !isLoading) {
    return <PermissionOverlay onRequestCamera={requestCamera} error={error ?? cameraError} />;
  }

  return (
    <div className="zone-workspace" id="workspace-zone">
      {/* Webcam video (§5.1: selfieMode mirror) */}
      <video
        ref={videoRef}
        className="webcam-video"
        autoPlay
        playsInline
        muted
        style={{ display: cameraReady ? 'block' : 'none' }}
        aria-hidden="true"
      />

      {/* Drawing canvas (§4.4: imperative via ref) */}
      <canvas ref={attachCanvas} className="drawing-canvas" aria-label="Air writing canvas" />

      {/* Status badge (§3.2: always visible, top-right) */}
      <GestureStatusBadge state={badgeState} />

      {/* ── Stop Camera button ─────────────────────────────── */}
      {cameraActive && (
        <button
          className="workspace-stop-btn"
          onClick={handleStopCamera}
          title="Stop camera (Esc)"
          aria-label="Stop camera"
          id="workspace-stop-camera-btn"
        >
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
            <rect x="2" y="2" width="10" height="10" rx="2" fill="currentColor" />
          </svg>
          Stop Camera
        </button>
      )}

      {/* Inference overlay (§3.3: word-complete, high-confidence, low-confidence) */}
      <InferenceOverlay />

      {/* Model loading progress bar */}
      {!modelReady && loadingProgress > 0 && loadingProgress < 100 && (
        <div className="model-loading-bar">
          <div className="model-loading-bar__fill" style={{ width: `${loadingProgress}%` }} />
        </div>
      )}

      {/* Camera / model initialising spinner */}
      {isLoading && (
        <div className="workspace-loading-overlay">
          <div className="training-indicator__spinner" style={{ width: 32, height: 32 }} />
          <p style={{ font: 'var(--text-body)', color: 'var(--ws-text)', opacity: 0.85 }}>Starting camera…</p>
        </div>
      )}

      {/* MediaPipe model loading — camera is up but WASM not ready yet */}
      {cameraReady && !isModelReady && !isLoading && (
        <div className="workspace-loading-overlay">
          <div className="training-indicator__spinner" style={{ width: 28, height: 28 }} />
          <p style={{ font: 'var(--text-body)', color: 'var(--ws-text)', opacity: 0.85 }}>
            Loading hand tracking model…
          </p>
        </div>
      )}

      {/* Idle overlay — only show once model is ready and no hand detected */}
      {cameraReady && isModelReady && uiState === 'idle' && badgeState === 'idle' && <IdleOverlay />}
    </div>
  );
}
