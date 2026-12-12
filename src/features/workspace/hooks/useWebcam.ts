/**
 * AirScribe AI — useWebcam Hook
 * §5.1: MediaPipe Hands Configuration
 * §4.5: "MediaPipe Hands results are processed and immediately discarded"
 * §11.2: "Lazy load MediaPipe: defer loading until camera permission granted"
 *
 * MediaPipe Hands is self-hosted (public/mediapipe/hands, copied from node_modules by
 * scripts/copy-mediapipe.mjs) so no third-party request is made and the on-device
 * privacy claim is literally true. The library attaches `window.Hands` via a <script> tag.
 *
 * Lifecycle safety: every start/stop bumps `generationRef`; every `await` re-checks it, so a
 * stopCamera() (or a second requestCamera()) can never leave a stale detection loop running
 * or a camera stream open.
 */

import { useEffect, useRef, useCallback, useState } from 'react';
import { useSessionStore } from '../../../store/sessionStore';
import {
  MAX_NUM_HANDS,
  MODEL_COMPLEXITY,
  MIN_DETECTION_CONFIDENCE,
  MIN_TRACKING_CONFIDENCE,
} from '../../../constants';
import type { LandmarkPoint } from '../../../types';

const MEDIAPIPE_BASE = `${import.meta.env.BASE_URL}mediapipe/hands`;

interface UseWebcamOptions {
  /** The <video> element ref (shared with useCanvas, which needs the video size). */
  videoRef: React.RefObject<HTMLVideoElement | null>;
  onHandResults: (landmarks: LandmarkPoint[]) => void;
  onNoHand: () => void;
}

interface UseWebcamReturn {
  isLoading: boolean;
  isModelReady: boolean;
  cameraActive: boolean;
  error: string | null;
  requestCamera: () => Promise<void>;
  stopCamera: () => void;
}

interface MediaPipeHands {
  setOptions(opts: {
    maxNumHands: number;
    modelComplexity: number;
    minDetectionConfidence: number;
    minTrackingConfidence: number;
    selfieMode: boolean;
  }): void;
  onResults(callback: (results: { multiHandLandmarks?: LandmarkPoint[][] }) => void): void;
  send(opts: { image: HTMLVideoElement }): Promise<void>;
  close(): void;
}

declare global {
  interface Window {
    Hands: new (config: { locateFile: (file: string) => string }) => MediaPipeHands;
  }
}

/** Inject a <script> tag; resolves when loaded, idempotent for the same src. */
function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded === 'true') {
        resolve();
      } else {
        existing.addEventListener('load', () => resolve());
        existing.addEventListener('error', () => reject(new Error('Script load error')));
      }
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.onload = () => {
      script.dataset.loaded = 'true';
      resolve();
    };
    script.onerror = () => reject(new Error(`Failed to load: ${src}`));
    document.head.appendChild(script);
  });
}

/** Wait (up to `timeoutMs`) for the <video> to be mounted — it only renders once loading starts. */
async function waitForElement<T>(get: () => T | null, timeoutMs: number): Promise<T | null> {
  const deadline = performance.now() + timeoutMs;
  let el = get();
  while (!el && performance.now() < deadline) {
    await new Promise((r) => requestAnimationFrame(r));
    el = get();
  }
  return el;
}

export function useWebcam({ videoRef, onHandResults, onNoHand }: UseWebcamOptions): UseWebcamReturn {
  const handsRef = useRef<MediaPipeHands | null>(null);
  const rafIdRef = useRef<number>(0);
  const streamRef = useRef<MediaStream | null>(null);
  const generationRef = useRef(0);
  const modelReadyRef = useRef(false);

  // Latest callbacks, so the detection loop never captures stale closures
  const onHandResultsRef = useRef(onHandResults);
  const onNoHandRef = useRef(onNoHand);

  const [isLoading, setIsLoading] = useState(false);
  // isModelReady = MediaPipe WASM + weights downloaded and first inference ran
  const [isModelReady, setIsModelReady] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setCameraReady = useSessionStore((s) => s.setCameraReady);
  const setCameraError = useSessionStore((s) => s.setCameraError);
  const setUIState = useSessionStore((s) => s.setUIState);

  useEffect(() => {
    onHandResultsRef.current = onHandResults;
    onNoHandRef.current = onNoHand;
  }, [onHandResults, onNoHand]);

  /** Release camera, MediaPipe session and the detection loop. Does not touch React state. */
  const releaseResources = useCallback(() => {
    generationRef.current++; // invalidates any in-flight loop or startup
    if (rafIdRef.current) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = 0;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    try {
      handsRef.current?.close();
    } catch {
      /* ignore */
    }
    handsRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    modelReadyRef.current = false;
  }, [videoRef]);

  const stopCamera = useCallback(() => {
    releaseResources();
    setCameraActive(false);
    setIsModelReady(false);
    setIsLoading(false);
    setCameraReady(false);
    setUIState('no-camera');
  }, [releaseResources, setCameraReady, setUIState]);

  const startDetectionLoop = useCallback((hands: MediaPipeHands, generation: number) => {
    const detect = async () => {
      if (generation !== generationRef.current) return;
      const video = videoRef.current;
      if (video && video.readyState >= 2 && !video.paused && !document.hidden) {
        try {
          await hands.send({ image: video });
        } catch {
          // Skip frame on error — next frame retries
        }
      }
      // Re-check after the await: stopCamera() may have run while send() was pending
      if (generation !== generationRef.current) return;
      rafIdRef.current = requestAnimationFrame(detect);
    };
    rafIdRef.current = requestAnimationFrame(detect);
  }, [videoRef]);

  const requestCamera = useCallback(async () => {
    releaseResources(); // never run two sessions at once
    const generation = generationRef.current;
    const cancelled = () => generation !== generationRef.current;

    try {
      setIsLoading(true);
      setError(null);
      setIsModelReady(false);

      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        throw new Error('Camera access needs a secure (https or localhost) page');
      }

      // 1. Get camera permission
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      if (cancelled()) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;

      // Camera unplugged / revoked → shut everything down instead of freezing silently
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        if (!cancelled()) {
          setError('Camera disconnected');
          setCameraError('Camera disconnected');
          stopCamera();
        }
      });

      const video = await waitForElement(() => videoRef.current, 1000);
      if (cancelled()) return;
      if (!video) throw new Error('Video element is not available');
      video.srcObject = stream;
      await video.play();
      if (cancelled()) return;

      // 2. Lazy-load the self-hosted MediaPipe bundle
      await loadScript(`${MEDIAPIPE_BASE}/hands.js`);
      if (cancelled()) return;

      if (typeof window.Hands !== 'function') {
        throw new Error('MediaPipe Hands could not be loaded. Please reload the page and try again.');
      }

      // 3. Init MediaPipe Hands instance
      const hands = new window.Hands({
        locateFile: (file: string) => `${MEDIAPIPE_BASE}/${file}`,
      });
      hands.setOptions({
        maxNumHands: MAX_NUM_HANDS,
        modelComplexity: MODEL_COMPLEXITY,
        minDetectionConfidence: MIN_DETECTION_CONFIDENCE,
        minTrackingConfidence: MIN_TRACKING_CONFIDENCE,
        selfieMode: true,
      });

      // 4. Wire results — first callback proves WASM is ready
      hands.onResults((results) => {
        if (cancelled()) return;
        if (!modelReadyRef.current) {
          modelReadyRef.current = true;
          setIsModelReady(true);
        }
        const landmarks = results.multiHandLandmarks?.[0];
        if (landmarks) {
          onHandResultsRef.current([...landmarks]);
        } else {
          onNoHandRef.current();
        }
      });

      handsRef.current = hands;
      setCameraActive(true);
      setCameraReady(true);
      setCameraError(null);
      setUIState('idle');
      setIsLoading(false);

      // 5. Kick off the detection loop — first send triggers WASM download
      startDetectionLoop(hands, generation);
    } catch (err) {
      if (cancelled()) return;
      releaseResources(); // turn the camera light off if we got as far as getUserMedia
      const message = err instanceof Error ? err.message : 'Camera access denied';
      setError(message);
      setCameraError(message);
      setUIState('no-camera');
      setIsLoading(false);
      setCameraActive(false);
    }
  }, [releaseResources, stopCamera, startDetectionLoop, videoRef, setCameraReady, setCameraError, setUIState]);

  // Cleanup on unmount
  useEffect(() => releaseResources, [releaseResources]);

  return { isLoading, isModelReady, cameraActive, error, requestCamera, stopCamera };
}
