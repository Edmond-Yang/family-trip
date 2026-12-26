import type { Transition } from 'motion/react';

/**
 * Apple-calibrated spring & easing tokens used consistently across the app.
 */
export const APPLE_EASE = [0.32, 0.72, 0, 1] as const;

export const STAGE_EASE = APPLE_EASE;

export const APPLE_SPRING: Transition = {
  type: 'spring',
  stiffness: 420,
  damping: 34,
  mass: 0.8,
};

export const APPLE_GENTLE_SPRING: Transition = {
  type: 'spring',
  stiffness: 310,
  damping: 30,
  mass: 0.9,
};

export const APPLE_SHEET_SPRING: Transition = {
  type: 'spring',
  stiffness: 380,
  damping: 36,
  mass: 0.85,
};

export const RAIL_SPRING: Transition = {
  type: 'spring',
  stiffness: 460,
  damping: 36,
  mass: 0.75,
};

export const TAP_SPRING = { scale: 0.97 } as const;

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

let globalDragCleanupBound = false;

export function clearBrowserTextSelection(): void {
  if (typeof window === 'undefined') return;
  try {
    const sel = window.getSelection?.();
    if (sel && sel.rangeCount > 0) {
      const active = document.activeElement;
      if (
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement
      ) {
        return;
      }
      sel.removeAllRanges();
    }
  } catch {
    // Ignore selection API errors
  }
}

export function endHorizontalMouseDrag(): void {
  if (typeof document === 'undefined') return;
  delete document.documentElement.dataset.draggingX;
}

export function beginHorizontalMouseDrag(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  clearBrowserTextSelection();
  document.documentElement.dataset.draggingX = 'true';
  if (!globalDragCleanupBound) {
    globalDragCleanupBound = true;
    const cleanup = () => endHorizontalMouseDrag();
    window.addEventListener('pointerup', cleanup, true);
    window.addEventListener('pointercancel', cleanup, true);
    window.addEventListener('blur', cleanup);
  }
}
