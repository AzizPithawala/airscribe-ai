/**
 * AirScribe AI — Command bus
 * One path for every user action, whether it comes from a gesture, a keyboard shortcut or a
 * button (§3.4: "every gesture has a keyboard equivalent"). Previously each source had its own
 * copy of the logic, so e.g. the Clear button cleared words but not the canvas.
 *
 * The Workspace registers the handlers (it owns the canvas and the inference pipeline);
 * everything else just dispatches.
 */

import type { CompletedStroke } from '../types';

export type Command = 'clear' | 'undo' | 'confirm' | 'togglePause' | 'commitWord';

type Handler = () => void;

const handlers = new Map<Command, Handler>();

/** Register the handler for a command. Returns an unsubscribe function. */
export function registerCommand(command: Command, handler: Handler): () => void {
  handlers.set(command, handler);
  return () => {
    if (handlers.get(command) === handler) handlers.delete(command);
  };
}

/** Run a command. No-op when nothing is registered (e.g. before the workspace mounted). */
export function dispatchCommand(command: Command): void {
  handlers.get(command)?.();
}

// ─── Stroke sink ────────────────────────────────────────────────────────────
// While the calibration wizard is open it captures strokes itself instead of the strokes
// being recognised as text.

type StrokeSink = (stroke: CompletedStroke) => void;

let strokeSink: StrokeSink | null = null;

/** Route completed strokes to `sink` (pass null to restore normal recognition). */
export function setStrokeSink(sink: StrokeSink | null): void {
  strokeSink = sink;
}

export function getStrokeSink(): StrokeSink | null {
  return strokeSink;
}
