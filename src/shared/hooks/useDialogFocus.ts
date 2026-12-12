/**
 * AirScribe AI — Dialog focus management (WCAG 2.4.3 / 2.1.2)
 * Moves focus into the dialog when it opens, keeps Tab inside it, and restores focus to the
 * previously focused element when it closes.
 */

import { useEffect, type RefObject } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function useDialogFocus(containerRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Focus the first control, or the container itself (it has tabIndex -1)
    (container.querySelector<HTMLElement>(FOCUSABLE) ?? container).focus();

    const trap = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const items = [...container.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) {
        e.preventDefault();
        return;
      }
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    container.addEventListener('keydown', trap);

    return () => {
      container.removeEventListener('keydown', trap);
      previous?.focus();
    };
  }, [containerRef]);
}
