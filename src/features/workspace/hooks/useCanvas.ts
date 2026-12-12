/**
 * AirScribe AI — useCanvas Hook
 * §4.4: "Canvas must be imperatively controlled via a ref to escape the React render cycle entirely."
 * §4.5: Canvas is redrawn from the stroke model (the source of truth), so resize / clear never
 * lose ink.
 *
 * Strokes are stored in normalised *video* coordinates (what MediaPipe returns) and mapped to
 * the canvas at draw time through the same `object-fit: cover` crop the <video> uses — that is
 * what keeps the ink under the fingertip at any window size.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

interface Pt {
  x: number;
  y: number;
}

interface UseCanvasReturn {
  /** Pass as the canvas `ref` (callback ref: works even when the canvas mounts later). */
  attachCanvas: (el: HTMLCanvasElement | null) => void;
  beginStroke: () => void;
  addPoint: (x: number, y: number) => void;
  endStroke: () => void;
  /** Drop the in-progress stroke (e.g. it was too short to keep). */
  cancelStroke: () => void;
  clearCanvas: () => void;
}

const INK = '#6366F1';
const GHOST = 'rgba(99, 102, 241, 0.15)';

/** Map normalised video coords to canvas CSS pixels, replicating `object-fit: cover`. */
export function mapCover(
  p: Pt,
  box: { w: number; h: number },
  video: { w: number; h: number }
): Pt {
  if (!video.w || !video.h) return { x: p.x * box.w, y: p.y * box.h };
  const scale = Math.max(box.w / video.w, box.h / video.h);
  const dw = video.w * scale;
  const dh = video.h * scale;
  return {
    x: (box.w - dw) / 2 + p.x * dw,
    y: (box.h - dh) / 2 + p.y * dh,
  };
}

export function useCanvas(
  videoRef: React.RefObject<HTMLVideoElement | null>
): UseCanvasReturn {
  // The element lives in a ref (it is a mutable DOM node); the counter re-runs the sizing effect
  // whenever a (new) canvas is attached, e.g. after the permission overlay is replaced.
  const canvasElRef = useRef<HTMLCanvasElement | null>(null);
  const [attachCount, setAttachCount] = useState(0);
  const strokesRef = useRef<Pt[][]>([]);
  const currentRef = useRef<Pt[] | null>(null);
  const boxRef = useRef({ w: 0, h: 0 });

  const toCanvas = useCallback(
    (p: Pt): Pt => {
      const v = videoRef.current;
      return mapCover(p, boxRef.current, {
        w: v?.videoWidth ?? 0,
        h: v?.videoHeight ?? 0,
      });
    },
    [videoRef]
  );

  const drawPolyline = useCallback(
    (ctx: CanvasRenderingContext2D, pts: readonly Pt[]) => {
      if (pts.length < 2) return;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const [style, width] of [
        [GHOST, 8],
        [INK, 3],
      ] as const) {
        ctx.strokeStyle = style;
        ctx.lineWidth = width;
        ctx.beginPath();
        pts.forEach((p, i) => {
          const c = toCanvas(p);
          if (i === 0) ctx.moveTo(c.x, c.y);
          else ctx.lineTo(c.x, c.y);
        });
        ctx.stroke();
      }
    },
    [toCanvas]
  );

  const redraw = useCallback(() => {
    const ctx = canvasElRef.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, boxRef.current.w, boxRef.current.h);
    for (const s of strokesRef.current) drawPolyline(ctx, s);
    if (currentRef.current) drawPolyline(ctx, currentRef.current);
  }, [drawPolyline]);

  // Size the canvas to its parent and keep it sized (ResizeObserver, not a one-off effect)
  useEffect(() => {
    const canvas = canvasElRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = parent.clientWidth;
      const h = parent.clientHeight;
      boxRef.current = { w, h };
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      // setTransform (not scale): assigning width/height reset the context, and scale() would compound
      canvas.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0);
      redraw();
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(parent);

    // The video's intrinsic size is unknown until metadata loads; the crop depends on it
    const video = videoRef.current;
    video?.addEventListener('loadedmetadata', resize);
    return () => {
      observer.disconnect();
      video?.removeEventListener('loadedmetadata', resize);
    };
  }, [attachCount, redraw, videoRef]);

  const beginStroke = useCallback(() => {
    currentRef.current = [];
  }, []);

  const addPoint = useCallback(
    (x: number, y: number) => {
      const cur = currentRef.current ?? (currentRef.current = []);
      const prev = cur[cur.length - 1];
      cur.push({ x, y });
      const ctx = canvasElRef.current?.getContext('2d');
      if (ctx && prev) drawPolyline(ctx, [prev, { x, y }]); // incremental: only the new segment
    },
    [drawPolyline]
  );

  const endStroke = useCallback(() => {
    if (currentRef.current && currentRef.current.length > 0) {
      strokesRef.current.push(currentRef.current);
    }
    currentRef.current = null;
  }, []);

  const cancelStroke = useCallback(() => {
    currentRef.current = null;
    redraw();
  }, [redraw]);

  const clearCanvas = useCallback(() => {
    strokesRef.current = [];
    currentRef.current = null;
    redraw();
  }, [redraw]);

  const attachCanvas = useCallback((el: HTMLCanvasElement | null) => {
    canvasElRef.current = el;
    if (el) setAttachCount((n) => n + 1);
  }, []);

  return {
    attachCanvas,
    beginStroke,
    addPoint,
    endStroke,
    cancelStroke,
    clearCanvas,
  };
}
