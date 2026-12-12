/**
 * AirScribe AI — Modal / Escape stack
 * Escape closes only the topmost open layer (settings, correction drawer, calibration, …) and
 * never also stops the camera. Previously every component had its own window keydown handler,
 * so a single Escape press closed the drawer, opened the calibration warning and stopped the
 * camera all at once.
 */

import { useEffect, useId, useRef } from 'react';

interface Layer {
  id: string;
  /** Whether the layer should suspend writing input while it is open. */
  blocksInput: boolean;
}

const stack: Layer[] = [];

/** True while any layer is open (the Workspace then leaves Escape alone). */
export function hasOpenModal(): boolean {
  return stack.length > 0;
}

/** True while an open layer wants writing input suspended (calibration does not). */
export function isInputBlocked(): boolean {
  return stack.some((l) => l.blocksInput);
}

/**
 * Register an open layer for as long as `active` is true. `onEscape` runs only when this layer
 * is the topmost one.
 */
export function useModalEscape(
  active: boolean,
  onEscape: () => void,
  options: { blocksInput?: boolean } = {}
): void {
  const id = useId();
  const callbackRef = useRef(onEscape);
  const blocksInput = options.blocksInput ?? true;

  useEffect(() => {
    callbackRef.current = onEscape;
  }, [onEscape]);

  useEffect(() => {
    if (!active) return;
    stack.push({ id, blocksInput });

    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && stack[stack.length - 1]?.id === id) {
        e.preventDefault();
        callbackRef.current();
      }
    };
    window.addEventListener('keydown', handler);

    return () => {
      window.removeEventListener('keydown', handler);
      const index = stack.findIndex((l) => l.id === id);
      if (index !== -1) stack.splice(index, 1);
    };
  }, [active, id, blocksInput]);
}
