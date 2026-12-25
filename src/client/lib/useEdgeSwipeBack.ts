import { useCallback, useLayoutEffect, useRef, type TouchEvent } from 'react';
import { prefersReducedMotion } from './motion';

export interface EdgeSwipeBackOptions {
  /** Whether swipe-back is currently active (e.g. when inside a pushed sub-page). */
  enabled: boolean;
  /** Called when the user completes a right-swipe gesture to return to the previous page. */
  onBack: () => void;
  /**
   * Maximum distance (px) from the container's left edge where the gesture can begin
   * when `allowSurfaceSwipe` is false. Default 40px (iOS interactive pop edge).
   */
  edgeWidthPx?: number;
  /**
   * When true, also allows starting a rightward back swipe anywhere on the surface
   * (excluding form controls, `[data-no-swipe="true"]`, `[data-swipe-row="true"]`,
   * and horizontally scrollable ancestors with `scrollLeft > 0`). Default false.
   */
  allowSurfaceSwipe?: boolean;
  /** Minimum rightward drag distance (px) to commit pop-back. Default 76px. */
  thresholdPx?: number;
  /** Minimum rightward flick velocity (px/ms) to commit pop-back after 28px. Default 0.42. */
  velocityThreshold?: number;
}

const IOS_SWIPE_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';

function hasScrollableHorizontalLeftAncestor(
  target: HTMLElement | null,
  stopAt: HTMLElement | null
): boolean {
  let node: HTMLElement | null = target;
  while (node && node !== stopAt) {
    if (node.scrollWidth > node.clientWidth + 2 && node.scrollLeft > 1) {
      return true;
    }
    node = node.parentElement;
  }
  return false;
}

function isFocusedTextControl(target: HTMLElement | null): boolean {
  if (!target || typeof document === 'undefined') return false;
  const active = document.activeElement;
  if (!active || !active.matches('input, textarea, select')) return false;
  return (
    target === active || target.closest('input, textarea, select') === active
  );
}

/**
 * Native 120Hz iOS-style left-edge (and optional full-surface) interactive swipe-back hook.
 * - Tracks finger rightward 1:1 via rAF-coalesced `translate3d` (zero React re-renders).
 * - Automatically ignores multi-touch, vertical scrolls, focused inputs, `[data-no-swipe]`,
 *   and `[data-swipe-row]` controls.
 * - Commits smoothly with GPU WAAPI slide-out (never leaking `fill: 'forwards'`) and
 *   resets inline styles pre-paint once `enabled` flips false.
 */
export function useEdgeSwipeBack({
  enabled,
  onBack,
  edgeWidthPx = 40,
  allowSurfaceSwipe = false,
  thresholdPx = 76,
  velocityThreshold = 0.42,
}: EdgeSwipeBackOptions) {
  const swipeRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const resetFallbackRafRef = useRef<number | null>(null);
  const animRef = useRef<Animation | null>(null);
  const committingRef = useRef(false);

  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const dragRef = useRef({
    active: false,
    touchId: -1,
    axisLock: null as 'x' | 'y' | null,
    startX: 0,
    startY: 0,
    lastDx: 0,
    pendingDx: 0,
    prevX: 0,
    prevTime: 0,
    currX: 0,
    currTime: 0,
  });

  const cancelResetFallback = useCallback(() => {
    if (resetFallbackRafRef.current !== null) {
      window.cancelAnimationFrame(resetFallbackRafRef.current);
      resetFallbackRafRef.current = null;
    }
  }, []);

  const clearInlineStyles = useCallback(() => {
    const el = swipeRef.current;
    if (!el) return;
    el.style.transform = '';
    el.style.opacity = '';
    el.style.willChange = '';
  }, []);

  const cancelAnimAndReset = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    cancelResetFallback();
    if (animRef.current) {
      animRef.current.cancel();
      animRef.current = null;
    }
    committingRef.current = false;
    dragRef.current.active = false;
    dragRef.current.touchId = -1;
    dragRef.current.axisLock = null;
    clearInlineStyles();
  }, [cancelResetFallback, clearInlineStyles]);

  // Synchronously clear inline styles pre-paint when `enabled` turns false (or on unmount)
  useLayoutEffect(() => {
    if (!enabled) {
      cancelAnimAndReset();
    }
    return () => {
      cancelAnimAndReset();
    };
  }, [enabled, cancelAnimAndReset]);

  const flushVisual = useCallback(() => {
    rafRef.current = null;
    const el = swipeRef.current;
    if (!el || !dragRef.current.active) return;
    const dx = Math.max(0, dragRef.current.pendingDx);
    const width = Math.max(240, el.clientWidth || window.innerWidth || 390);
    const progress = Math.min(1, dx / width);
    el.style.transform =
      dx > 0.5 ? `translate3d(${dx.toFixed(1)}px, 0, 0)` : '';
    el.style.opacity =
      dx > 0.5 ? String(Math.max(0.55, 1 - progress * 0.35)) : '';
  }, []);

  const scheduleVisual = useCallback(
    (dx: number) => {
      dragRef.current.pendingDx = dx;
      if (rafRef.current === null) {
        rafRef.current = window.requestAnimationFrame(flushVisual);
      }
    },
    [flushVisual]
  );

  const snapBack = useCallback(
    (fromDx: number) => {
      const el = swipeRef.current;
      if (!el) return;
      cancelResetFallback();
      if (animRef.current) {
        animRef.current.cancel();
        animRef.current = null;
      }
      const width = Math.max(240, el.clientWidth || window.innerWidth || 390);
      const fromOpacity = Math.max(
        0.55,
        1 - Math.min(1, fromDx / width) * 0.35
      );
      clearInlineStyles();

      if (
        fromDx > 0.5 &&
        !prefersReducedMotion() &&
        typeof el.animate === 'function'
      ) {
        const anim = el.animate(
          [
            {
              transform: `translate3d(${fromDx.toFixed(1)}px, 0, 0)`,
              opacity: fromOpacity,
            },
            { transform: 'translate3d(0px, 0, 0)', opacity: 1 },
          ],
          { duration: 220, easing: IOS_SWIPE_EASE }
        );
        animRef.current = anim;
        anim.onfinish = () => {
          if (animRef.current === anim) animRef.current = null;
        };
      }
    },
    [cancelResetFallback, clearInlineStyles]
  );

  const commitBack = useCallback(
    (fromDx: number, velocityX: number) => {
      const el = swipeRef.current;
      if (committingRef.current) return;
      committingRef.current = true;
      cancelResetFallback();
      if (animRef.current) {
        animRef.current.cancel();
        animRef.current = null;
      }

      const reduced = prefersReducedMotion();
      if (!el || reduced || typeof el.animate !== 'function') {
        clearInlineStyles();
        committingRef.current = false;
        onBackRef.current();
        return;
      }

      const width = Math.max(260, el.clientWidth || window.innerWidth || 390);
      const remainingRatio = Math.max(
        0.25,
        Math.min(1, (width - fromDx) / width)
      );
      const speedFactor =
        velocityX > 0.85 ? 0.78 : velocityX > 0.45 ? 0.88 : 1;
      const duration = Math.round(
        Math.max(115, Math.min(190, 185 * remainingRatio * speedFactor))
      );
      const fromOpacity = Math.max(
        0.55,
        1 - Math.min(1, fromDx / width) * 0.35
      );

      // Hold final off-screen position via inline styles (never `fill: 'forwards'`),
      // so clearing styles on `enabled -> false` immediately restores persistent wrappers.
      el.style.transform = `translate3d(${width}px, 0, 0)`;
      el.style.opacity = '0';
      const anim = el.animate(
        [
          {
            transform: `translate3d(${fromDx.toFixed(1)}px, 0, 0)`,
            opacity: fromOpacity,
          },
          { transform: `translate3d(${width}px, 0, 0)`, opacity: 0 },
        ],
        { duration, easing: IOS_SWIPE_EASE }
      );
      animRef.current = anim;
      anim.onfinish = () => {
        if (animRef.current === anim) {
          animRef.current = null;
        }
        anim.cancel();
        committingRef.current = false;
        onBackRef.current();
        // Safety fallback if caller keeps `enabled === true` after onBack (e.g. stacked sub-view)
        resetFallbackRafRef.current = window.requestAnimationFrame(() => {
          resetFallbackRafRef.current = window.requestAnimationFrame(() => {
            resetFallbackRafRef.current = null;
            if (!dragRef.current.active && !committingRef.current) {
              clearInlineStyles();
            }
          });
        });
      };
    },
    [cancelResetFallback, clearInlineStyles]
  );

  const onTouchStart = useCallback(
    (e: TouchEvent<HTMLElement>) => {
      if (!enabledRef.current || committingRef.current) return;
      if (e.touches.length !== 1) {
        if (dragRef.current.active) {
          const prevDx = dragRef.current.lastDx;
          dragRef.current.active = false;
          dragRef.current.touchId = -1;
          dragRef.current.axisLock = null;
          snapBack(prevDx);
        }
        return;
      }

      // Unconditionally clear any stale gesture left behind when a child called stopPropagation()
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      dragRef.current.active = false;
      dragRef.current.touchId = -1;
      dragRef.current.axisLock = null;
      dragRef.current.lastDx = 0;
      dragRef.current.pendingDx = 0;

      const el = swipeRef.current;
      if (!el) return;
      const target = e.target as HTMLElement | null;

      // Always honor explicit no-swipe zones (e.g. Replay cards), swipe-action rows, sheet handles,
      // range sliders, and currently focused text controls — even on the left edge.
      if (
        target?.closest(
          '[data-no-swipe="true"], [data-swipe-row="true"], [data-sheet-handle="true"], input[type="range"]'
        ) ||
        isFocusedTextControl(target)
      ) {
        return;
      }

      const t = e.touches[0]!;
      const rect = el.getBoundingClientRect();
      const relX = t.clientX - rect.left;
      const isFromLeftEdge = relX >= -8 && relX <= edgeWidthPx;

      if (!isFromLeftEdge) {
        if (!allowSurfaceSwipe) return;
        if (target?.closest('input, textarea, select')) {
          return;
        }
        if (hasScrollableHorizontalLeftAncestor(target, el)) {
          return;
        }
      }

      cancelResetFallback();
      if (animRef.current) {
        animRef.current.cancel();
        animRef.current = null;
      }

      const now = performance.now();
      dragRef.current = {
        active: true,
        touchId: t.identifier,
        axisLock: null,
        startX: t.clientX,
        startY: t.clientY,
        lastDx: 0,
        pendingDx: 0,
        prevX: t.clientX,
        prevTime: now,
        currX: t.clientX,
        currTime: now,
      };
    },
    [allowSurfaceSwipe, cancelResetFallback, edgeWidthPx, snapBack]
  );

  const onTouchMove = useCallback(
    (e: TouchEvent<HTMLElement>) => {
      const d = dragRef.current;
      if (!d.active || !enabledRef.current || committingRef.current) return;
      if (e.touches.length !== 1) {
        const prevDx = d.lastDx;
        d.active = false;
        d.touchId = -1;
        d.axisLock = null;
        snapBack(prevDx);
        return;
      }
      const t = e.touches[0]!;
      if (d.touchId !== -1 && t.identifier !== d.touchId) return;

      const dx = t.clientX - d.startX;
      const dy = t.clientY - d.startY;

      if (d.axisLock === null) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        // Require intentional rightward gesture dominating vertical scroll
        if (dx <= 0 || Math.abs(dy) * 1.15 > dx) {
          d.axisLock = 'y';
          d.active = false;
          return;
        }
        d.axisLock = 'x';
        if (swipeRef.current) {
          swipeRef.current.style.willChange = 'transform, opacity';
        }
      }

      if (d.axisLock !== 'x') return;
      e.stopPropagation();

      const clampedDx = Math.max(0, dx);
      const now = performance.now();
      if (now - d.currTime >= 8) {
        d.prevX = d.currX;
        d.prevTime = d.currTime;
        d.currX = t.clientX;
        d.currTime = now;
      }
      d.lastDx = clampedDx;
      scheduleVisual(clampedDx);
    },
    [scheduleVisual, snapBack]
  );

  const finishTouch = useCallback(
    (cancelled: boolean) => {
      const d = dragRef.current;
      if (!d.active) return;
      d.active = false;
      d.touchId = -1;

      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }

      const wasHorizontal = d.axisLock === 'x';
      d.axisLock = null;

      if (!wasHorizontal) return;
      const dx = d.lastDx;
      if (cancelled) {
        snapBack(dx);
        return;
      }

      const dt = Math.max(1, d.currTime - d.prevTime);
      const velocityX = (d.currX - d.prevX) / dt;
      const shouldCommit =
        dx >= thresholdPx || (dx >= 28 && velocityX >= velocityThreshold);

      if (shouldCommit) {
        commitBack(dx, velocityX);
      } else {
        snapBack(dx);
      }
    },
    [commitBack, snapBack, thresholdPx, velocityThreshold]
  );

  const onTouchEnd = useCallback(
    (e: TouchEvent<HTMLElement>) => {
      if (dragRef.current.axisLock === 'x') e.stopPropagation();
      finishTouch(false);
    },
    [finishTouch]
  );
  const onTouchCancel = useCallback(
    (e: TouchEvent<HTMLElement>) => {
      if (dragRef.current.axisLock === 'x') e.stopPropagation();
      finishTouch(true);
    },
    [finishTouch]
  );

  return {
    swipeRef,
    swipeBackTouchProps: {
      'data-edge-swipe-back': enabled ? ('true' as const) : undefined,
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel,
    },
  };
}
