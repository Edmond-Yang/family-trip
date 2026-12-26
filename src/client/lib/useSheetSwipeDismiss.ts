import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type TouchEvent,
} from 'react';
import { isDesktopLayoutViewport } from './env-detect';
import { prefersReducedMotion } from './motion';

export type SheetDetent = 'medium' | 'large';

export interface ThreeTierSheetHeightOptions {
  /** Viewport height in px (e.g. `window.innerHeight`). */
  vh: number;
  /** Exact required sheet height in px (chrome + active content). */
  neededPx: number;
  /** Compact tier ratio (Tier 1). Default 0.49. */
  compactRatio?: number;
  /** Medium tier ratio (Tier 2). Default 0.63. */
  mediumRatio?: number;
  /** Large tier ratio (Tier 3). Default 0.86. */
  largeRatio?: number;
  /** Minimum compact height floor in px. Default 350. */
  minCompactPx?: number;
}

/**
 * Clean 3-tier auto-switching mobile sheet height resolver (Compact / Medium / Large).
 * Snaps to the tightest comfortable tier while capping any leftover empty space so sheets
 * never leave awkward dead voids between tiers.
 */
export function resolveThreeTierSheetHeight({
  vh,
  neededPx,
  compactRatio = 0.49,
  mediumRatio = 0.63,
  largeRatio = 0.86,
  minCompactPx = 350,
}: ThreeTierSheetHeightOptions): number {
  const safeVh = Number.isFinite(vh) && vh > 320 ? vh : 844;
  const largePx = Math.max(minCompactPx + 120, Math.round(safeVh * largeRatio));
  const mediumPx = Math.min(
    largePx,
    Math.max(minCompactPx + 60, Math.round(safeVh * mediumRatio))
  );
  const compactPx = Math.min(
    mediumPx,
    Math.max(minCompactPx, Math.round(safeVh * compactRatio))
  );
  const raw = Math.max(minCompactPx, Math.round(neededPx));

  if (raw <= compactPx) {
    return compactPx - raw <= 42 ? compactPx : raw;
  }
  if (raw <= mediumPx) {
    return mediumPx - raw <= 44 ? mediumPx : raw;
  }
  if (raw >= largePx - 56) {
    return largePx;
  }
  return Math.min(largePx, raw);
}

export interface SheetDetentConfig {
  /** Initial detent when opened on mobile (< 640px). Default 'medium'. */
  initial?: SheetDetent;
  /** Fraction of viewport height for the medium detent. Default 0.58. */
  mediumRatio?: number;
  /** Fraction of viewport height for the large detent. Default 0.88. */
  largeRatio?: number;
  /** Minimum pixel height for medium detent on compact phones. Default 380. */
  minMediumPx?: number;
  /**
   * Optional content-fitted preferred height (px) for the active section on mobile (< 640px).
   * Clamped cleanly into `[minMediumPx, largePx]`; when updated while resting at `'medium'`,
   * the sheet smoothly glides via WAAPI to hug the active section with zero dead void.
   */
  preferredHeightPx?: number;
  /**
   * When true (default), swiping down from `.large()` directly translates and dismisses
   * the sheet in one continuous motion instead of stepping down to `.medium()` first.
   * Users can still expand `.medium()` -> `.large()` by swiping up, or toggle detents
   * via the grabber button.
   */
  directDismissFromLarge?: boolean;
  /** Called whenever the active detent changes. */
  onDetentChange?: (detent: SheetDetent) => void;
}

export interface SheetSwipeDismissOptions {
  onClose: () => void;
  /** Minimum downward distance (px) to trigger dismiss. Default 88. */
  dismissDistance?: number;
  /** Minimum downward flick velocity (px/ms) to trigger dismiss. Default 0.42. */
  dismissVelocity?: number;
  /**
   * Optional guard called when a swipe-down gesture crosses the dismiss threshold.
   * Return `false` to prevent dismissal, smoothly snap the sheet back, and let the
   * caller present a confirmation dialog. While guarded, downward pulls apply tactile
   * damped rubber-band resistance (`dy * 0.32`) instead of feeling frozen.
   */
  onBeforeDismiss?: () => boolean;
  /**
   * Optional explicit flag indicating whether dismiss is currently guarded (e.g. `isDirty`).
   * Defaults to `Boolean(onBeforeDismiss)` so passing `onBeforeDismiss: isDirty ? fn : undefined`
   * automatically switches between 1:1 follow and damped rubber-band resistance.
   */
  guarded?: boolean;
  /**
   * Called immediately when the slide-out animation begins (both swipe-dismiss and
   * programmatic `dismiss()`), allowing callers to reveal UI such as `.apple-tabbar`
   * concurrently without waiting for the 280ms exit to finish.
   */
  onDismissStart?: () => void;
  /**
   * Opt-in iOS native dual-detent presentation (`.medium()` <-> `.large()`) on mobile (< 640px).
   * Attach the returned `detentRef` to the sheet surface element and spread `grabberButtonProps`
   * onto the mobile grabber toggle button. Desktop (>= 640px) automatically ignores detents.
   */
  detents?: SheetDetentConfig;
}

const DISMISS_DURATION_MS = 280;
const DESKTOP_DISMISS_DURATION_MS = 200;
const SNAPBACK_DURATION_MS = 320;
const DETENT_SETTLE_DURATION_MS = 300;
const RUBBER_BAND_DAMPING = 0.32;
const TOP_STRETCH_MAX_PX = 18;
const IOS_SHEET_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
const IOS_SNAPBACK_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

export const SHEET_DETENT_SETTLED_EVENT = 'kairos:sheet-detent-settled';

function readLiveTranslateY(el: HTMLElement | null): number {
  if (!el || typeof window === 'undefined') return 0;
  const transform = window.getComputedStyle(el).transform;
  if (!transform || transform === 'none') return 0;
  try {
    const matrix = new DOMMatrix(transform);
    return Number.isFinite(matrix.m42) ? Math.max(0, matrix.m42) : 0;
  } catch {
    return 0;
  }
}

function readLiveOpacity(el: HTMLElement | null): number {
  if (!el || typeof window === 'undefined') return 1;
  const raw = Number.parseFloat(window.getComputedStyle(el).opacity);
  if (!Number.isFinite(raw)) return 1;
  return Math.max(0, Math.min(1, raw));
}

function isDesktopViewport(): boolean {
  return isDesktopLayoutViewport();
}

function computeTopStretch(overPullPx: number): number {
  if (overPullPx <= 0) return 0;
  return (overPullPx * TOP_STRETCH_MAX_PX) / (overPullPx + 90);
}

/**
 * Native 120Hz-ready Apple iOS sheet swipe-down, slide-down dismiss, and optional
 * dual-detent (`.medium()` <-> `.large()`) presentation controller.
 * - Finger drag from top grabber/header (`handleTouchProps`) tracks 1:1 via
 *   rAF-coalesced DOM updates (zero React re-renders during drag).
 * - When `detents` is provided on mobile (< 640px), a single continuous vertical axis
 *   seamlessly bridges `.large()` height <-> `.medium()` height <-> translateY dismiss,
 *   including rubber-band top stretch, grabber tap toggle, and mid-animation catch.
 * - When `onBeforeDismiss` guards a dirty/unsaved sheet, dragging past `.medium()`
 *   applies smooth damped rubber-band resistance (`dy * 0.32`), snaps back on release,
 *   and lets the caller's callback open a confirmation dialog.
 * - Releasing past threshold (or calling `dismiss()` from X / backdrop click)
 *   notifies `onDismissStart` immediately and animates out smoothly via GPU WAAPI.
 */
export function useSheetSwipeDismiss({
  onClose,
  dismissDistance = 88,
  dismissVelocity = 0.42,
  onBeforeDismiss,
  guarded,
  onDismissStart,
  detents,
}: SheetSwipeDismissOptions) {
  const detentsEnabled = Boolean(detents);
  const initialDetent: SheetDetent = detents?.initial ?? 'medium';
  const mediumRatio = detents?.mediumRatio ?? 0.58;
  const largeRatio = detents?.largeRatio ?? 0.88;
  const minMediumPx = detents?.minMediumPx ?? 380;
  const preferredHeightPx = detents?.preferredHeightPx;
  const directDismissFromLarge = detents?.directDismissFromLarge ?? true;

  const sheetRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const detentRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const sheetAnimRef = useRef<Animation | null>(null);
  const backdropAnimRef = useRef<Animation | null>(null);
  const detentAnimRef = useRef<Animation | null>(null);
  const dismissingRef = useRef(false);
  const suppressGrabberClickUntilRef = useRef(0);

  const [detent, setDetentState] = useState<SheetDetent>(initialDetent);
  const detentStateRef = useRef<SheetDetent>(initialDetent);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onBeforeDismissRef = useRef(onBeforeDismiss);
  onBeforeDismissRef.current = onBeforeDismiss;
  const onDismissStartRef = useRef(onDismissStart);
  onDismissStartRef.current = onDismissStart;
  const onDetentChangeRef = useRef(detents?.onDetentChange);
  onDetentChangeRef.current = detents?.onDetentChange;
  const guardedRef = useRef<boolean | undefined>(guarded);
  guardedRef.current = guarded;

  const isCurrentlyGuarded = () =>
    guardedRef.current !== undefined
      ? guardedRef.current
      : Boolean(onBeforeDismissRef.current);

  const computeDetentBounds = useCallback(() => {
    const vh =
      typeof window !== 'undefined'
        ? (window.visualViewport?.height && window.visualViewport.height > 320
            ? Math.max(window.innerHeight, window.visualViewport.height)
            : window.innerHeight)
        : 844;
    const largePx = Math.max(320, Math.round(vh * largeRatio));
    const hasPreferred =
      typeof preferredHeightPx === 'number' &&
      Number.isFinite(preferredHeightPx) &&
      preferredHeightPx > 0;
    const rawMediumPx = hasPreferred
      ? Math.max(minMediumPx, Math.min(largePx, Math.round(preferredHeightPx)))
      : Math.max(minMediumPx, Math.round(vh * mediumRatio));
    const mediumPx = largePx - rawMediumPx < 20 ? largePx : rawMediumPx;
    return { mediumPx, largePx, span: Math.max(0, largePx - mediumPx) };
  }, [largeRatio, mediumRatio, minMediumPx, preferredHeightPx]);

  const cancelDetentAnim = useCallback(() => {
    if (detentAnimRef.current) {
      detentAnimRef.current.cancel();
      detentAnimRef.current = null;
    }
    detentRef.current?.removeAttribute('data-sheet-animating');
  }, []);

  const cancelPending = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (sheetAnimRef.current) {
      sheetAnimRef.current.cancel();
      sheetAnimRef.current = null;
    }
    if (backdropAnimRef.current) {
      backdropAnimRef.current.cancel();
      backdropAnimRef.current = null;
    }
    cancelDetentAnim();
  }, [cancelDetentAnim]);

  useEffect(() => {
    return () => cancelPending();
  }, [cancelPending]);

  const notifyDetentChanged = useCallback((next: SheetDetent) => {
    if (detentStateRef.current !== next) {
      detentStateRef.current = next;
      setDetentState(next);
      onDetentChangeRef.current?.(next);
    }
  }, []);

  const animateSnapBack = useCallback(
    (fromY: number, fromBackdropOpacity: number) => {
      cancelPending();
      const sheet = sheetRef.current;
      const backdrop = backdropRef.current;
      const snapDuration = prefersReducedMotion() ? 1 : SNAPBACK_DURATION_MS;

      if (sheet) {
        sheet.style.transform = '';
        if (fromY > 0.5 && typeof sheet.animate === 'function') {
          sheetAnimRef.current = sheet.animate(
            [
              { transform: `translate3d(0, ${fromY}px, 0)` },
              { transform: 'translate3d(0, 0px, 0)' },
            ],
            { duration: snapDuration, easing: IOS_SNAPBACK_EASE }
          );
          sheetAnimRef.current.onfinish = () => {
            sheetAnimRef.current = null;
          };
        }
      }
      if (backdrop) {
        backdrop.style.opacity = '';
        if (fromBackdropOpacity < 0.995 && typeof backdrop.animate === 'function') {
          backdropAnimRef.current = backdrop.animate(
            [{ opacity: fromBackdropOpacity }, { opacity: 1 }],
            { duration: snapDuration, easing: 'ease-out' }
          );
          backdropAnimRef.current.onfinish = () => {
            backdropAnimRef.current = null;
          };
        }
      }
    },
    [cancelPending]
  );

  const settleDetent = useCallback(
    (
      targetDetent: SheetDetent,
      fromH?: number,
      fromY?: number,
      fromBackdropOpacity?: number,
      animate = true
    ) => {
      cancelPending();
      notifyDetentChanged(targetDetent);

      const detentEl = detentRef.current;
      const sheet = sheetRef.current;
      const backdrop = backdropRef.current;

      if (!detentsEnabled || isDesktopViewport()) {
        if (detentEl) {
          detentEl.style.height = '';
          detentEl.style.transition = '';
          detentEl.removeAttribute('data-sheet-dragging');
          detentEl.removeAttribute('data-sheet-animating');
          detentEl.removeAttribute('data-sheet-detent');
        }
        const liveY = fromY ?? readLiveTranslateY(sheet);
        const liveOpacity = fromBackdropOpacity ?? readLiveOpacity(backdrop);
        if (liveY > 0.5 || liveOpacity < 0.995) {
          animateSnapBack(liveY, liveOpacity);
        }
        return;
      }

      const { mediumPx, largePx } = computeDetentBounds();
      const targetH = targetDetent === 'large' ? largePx : mediumPx;
      const startH =
        fromH ?? (detentEl ? detentEl.getBoundingClientRect().height : targetH);
      const startY = fromY ?? readLiveTranslateY(sheet);
      const startOpacity = fromBackdropOpacity ?? readLiveOpacity(backdrop);
      const reduced = prefersReducedMotion();
      const heightDuration =
        !animate || reduced ? 1 : DETENT_SETTLE_DURATION_MS;
      const snapDuration = !animate || reduced ? 1 : SNAPBACK_DURATION_MS;

      if (detentEl) {
        detentEl.removeAttribute('data-sheet-dragging');
        detentEl.setAttribute('data-sheet-detent', targetDetent);
        detentEl.style.transition = '';
        detentEl.style.height = `${targetH}px`;

        const heightDelta = Math.abs(startH - targetH);
        if (
          animate &&
          !reduced &&
          heightDelta > 0.5 &&
          typeof detentEl.animate === 'function'
        ) {
          detentEl.setAttribute('data-sheet-animating', 'true');
          const anim = detentEl.animate(
            [{ height: `${startH}px` }, { height: `${targetH}px` }],
            { duration: heightDuration, easing: IOS_SHEET_EASE }
          );
          detentAnimRef.current = anim;
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new Event(SHEET_DETENT_SETTLED_EVENT));
          }
          anim.onfinish = () => {
            if (detentAnimRef.current === anim) {
              detentAnimRef.current = null;
            }
            detentEl.removeAttribute('data-sheet-animating');
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new Event(SHEET_DETENT_SETTLED_EVENT));
            }
          };
          anim.oncancel = () => {
            detentEl.removeAttribute('data-sheet-animating');
          };
        } else {
          detentEl.removeAttribute('data-sheet-animating');
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new Event(SHEET_DETENT_SETTLED_EVENT));
          }
        }
      }

      if (sheet) {
        sheet.style.transform = '';
        if (animate && startY > 0.5 && typeof sheet.animate === 'function') {
          sheetAnimRef.current = sheet.animate(
            [
              { transform: `translate3d(0, ${startY}px, 0)` },
              { transform: 'translate3d(0, 0px, 0)' },
            ],
            { duration: snapDuration, easing: IOS_SNAPBACK_EASE }
          );
          sheetAnimRef.current.onfinish = () => {
            sheetAnimRef.current = null;
          };
        }
      }

      if (backdrop) {
        backdrop.style.opacity = '';
        if (
          animate &&
          startOpacity < 0.995 &&
          typeof backdrop.animate === 'function'
        ) {
          backdropAnimRef.current = backdrop.animate(
            [{ opacity: startOpacity }, { opacity: 1 }],
            { duration: snapDuration, easing: 'ease-out' }
          );
          backdropAnimRef.current.onfinish = () => {
            backdropAnimRef.current = null;
          };
        }
      }
    },
    [
      animateSnapBack,
      cancelPending,
      computeDetentBounds,
      detentsEnabled,
      notifyDetentChanged,
    ]
  );

  const dragRef = useRef({
    active: false,
    detentMode: false,
    isGrabber: false,
    locked: 'none' as 'none' | 'vertical' | 'horizontal',
    damped: false,
    startX: 0,
    startY: 0,
    startYOffset: 0,
    startDetent: 'medium' as SheetDetent,
    mediumPx: 480,
    largePx: 740,
    span: 260,
    baseHeight: 480,
    directLargeDismiss: false,
    startV: 0,
    lastRawV: 0,
    lastHeight: 480,
    pendingHeight: 480,
    lastY: 0,
    lastRawY: 0,
    pendingY: 0,
    prevSampleRaw: 0,
    prevSampleTime: 0,
    currSampleRaw: 0,
    currSampleTime: 0,
  });

  const hasSyncedDetentHeightRef = useRef(false);

  // Frame-1 synchronous height application + smooth WAAPI glide when preferredHeightPx changes
  useLayoutEffect(() => {
    if (!detentsEnabled) return;

    const applyHeight = (animate: boolean) => {
      const detentEl = detentRef.current;
      if (!detentEl || dismissingRef.current || dragRef.current.active) return;

      if (isDesktopViewport()) {
        cancelDetentAnim();
        detentEl.style.height = '';
        detentEl.style.transition = '';
        detentEl.removeAttribute('data-sheet-dragging');
        detentEl.removeAttribute('data-sheet-animating');
        detentEl.removeAttribute('data-sheet-detent');
        hasSyncedDetentHeightRef.current = false;
        return;
      }

      const { mediumPx, largePx } = computeDetentBounds();
      const targetH = detentStateRef.current === 'large' ? largePx : mediumPx;
      const startH = detentEl.getBoundingClientRect().height;
      const reduced = prefersReducedMotion();

      cancelDetentAnim();
      detentEl.style.transition = '';
      detentEl.style.height = `${targetH}px`;
      detentEl.setAttribute('data-sheet-detent', detentStateRef.current);

      const heightDelta = Math.abs(startH - targetH);
      if (
        animate &&
        !reduced &&
        startH > 0 &&
        heightDelta >= 4 &&
        typeof detentEl.animate === 'function'
      ) {
        detentEl.setAttribute('data-sheet-animating', 'true');
        const anim = detentEl.animate(
          [{ height: `${startH}px` }, { height: `${targetH}px` }],
          { duration: 260, easing: IOS_SHEET_EASE }
        );
        detentAnimRef.current = anim;
        anim.onfinish = () => {
          if (detentAnimRef.current === anim) {
            detentAnimRef.current = null;
          }
          detentEl.removeAttribute('data-sheet-animating');
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new Event(SHEET_DETENT_SETTLED_EVENT));
          }
        };
        anim.oncancel = () => {
          detentEl.removeAttribute('data-sheet-animating');
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new Event(SHEET_DETENT_SETTLED_EVENT));
          }
        };
      } else {
        detentEl.removeAttribute('data-sheet-animating');
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event(SHEET_DETENT_SETTLED_EVENT));
        }
      }
    };

    applyHeight(hasSyncedDetentHeightRef.current);

    if (typeof window === 'undefined') return;
    let readyRaf: number | null = null;
    if (!hasSyncedDetentHeightRef.current) {
      readyRaf = window.requestAnimationFrame(() => {
        readyRaf = null;
        hasSyncedDetentHeightRef.current = true;
      });
    }
    const onResize = () => applyHeight(false);
    const mql =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(min-width: 640px)')
        : null;
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    if (mql) {
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', onResize);
      } else {
        mql.addListener(onResize);
      }
    }
    return () => {
      if (readyRaf !== null) {
        window.cancelAnimationFrame(readyRaf);
      }
      window.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
      if (mql) {
        if (typeof mql.removeEventListener === 'function') {
          mql.removeEventListener('change', onResize);
        } else {
          mql.removeListener(onResize);
        }
      }
    };
  }, [cancelDetentAnim, computeDetentBounds, detentsEnabled]);

  const setDetent = useCallback(
    (next: SheetDetent) => {
      if (!detentsEnabled || dismissingRef.current) return;
      if (dragRef.current.active) return;
      if (isDesktopViewport()) {
        notifyDetentChanged(next);
        return;
      }
      const detentEl = detentRef.current;
      const liveH = detentEl
        ? detentEl.getBoundingClientRect().height
        : undefined;
      const liveY = readLiveTranslateY(sheetRef.current);
      const liveOpacity = readLiveOpacity(backdropRef.current);
      if (
        detentStateRef.current === next &&
        liveY <= 0.5 &&
        detentAnimRef.current === null
      ) {
        return;
      }
      settleDetent(next, liveH, liveY, liveOpacity, true);
    },
    [detentsEnabled, notifyDetentChanged, settleDetent]
  );

  const toggleDetent = useCallback(() => {
    const { span } = computeDetentBounds();
    if (span < 44) return;
    setDetent(detentStateRef.current === 'large' ? 'medium' : 'large');
  }, [computeDetentBounds, setDetent]);

  const animateSlideOut = useCallback(
    (startY: number, startBackdropOpacity: number, velocity = 0) => {
      if (dismissingRef.current) return;
      dismissingRef.current = true;
      cancelPending();
      detentRef.current?.removeAttribute('data-sheet-dragging');
      detentRef.current?.removeAttribute('data-sheet-animating');
      onDismissStartRef.current?.();

      const sheet = sheetRef.current;
      const backdrop = backdropRef.current;
      const reducedMotion = prefersReducedMotion();
      const useDesktopFade = startY < 1 && isDesktopViewport();

      const sheetHeight = sheet ? sheet.getBoundingClientRect().height : 0;
      const viewportHeight =
        typeof window !== 'undefined'
          ? Math.max(window.innerHeight, window.visualViewport?.height ?? 0)
          : 844;
      const exitY = Math.max(sheetHeight + 32, viewportHeight, 760);

      const remaining = Math.max(80, exitY - startY);
      const remainingRatio = Math.max(0.35, Math.min(1, remaining / exitY));
      const velocityBoost = velocity > 0.8 ? 0.78 : velocity > 0.45 ? 0.88 : 1;

      const duration = reducedMotion
        ? 1
        : useDesktopFade
          ? DESKTOP_DISMISS_DURATION_MS
          : Math.round(
              Math.max(
                160,
                Math.min(
                  DISMISS_DURATION_MS,
                  DISMISS_DURATION_MS * remainingRatio * velocityBoost
                )
              )
            );

      if (sheet) {
        sheet.style.pointerEvents = 'none';
        if (useDesktopFade) {
          sheet.style.opacity = '0';
          sheet.style.transform = 'translate3d(0, 10px, 0) scale(0.96)';
          if (typeof sheet.animate === 'function') {
            sheetAnimRef.current = sheet.animate(
              [
                { transform: 'translate3d(0, 0px, 0) scale(1)', opacity: 1 },
                {
                  transform: 'translate3d(0, 10px, 0) scale(0.96)',
                  opacity: 0,
                },
              ],
              { duration, easing: IOS_SHEET_EASE, fill: 'forwards' }
            );
            sheetAnimRef.current.onfinish = () => {
              sheetAnimRef.current = null;
              onCloseRef.current();
            };
          } else {
            window.setTimeout(() => onCloseRef.current(), duration);
          }
        } else {
          sheet.style.transform = `translate3d(0, ${exitY}px, 0)`;
          if (typeof sheet.animate === 'function') {
            sheetAnimRef.current = sheet.animate(
              [
                { transform: `translate3d(0, ${startY}px, 0)` },
                { transform: `translate3d(0, ${exitY}px, 0)` },
              ],
              { duration, easing: IOS_SHEET_EASE, fill: 'forwards' }
            );
            sheetAnimRef.current.onfinish = () => {
              sheetAnimRef.current = null;
              onCloseRef.current();
            };
          } else {
            window.setTimeout(() => onCloseRef.current(), duration);
          }
        }
      } else {
        onCloseRef.current();
      }

      if (backdrop) {
        backdrop.style.pointerEvents = 'none';
        backdrop.style.opacity = '0';
        if (typeof backdrop.animate === 'function') {
          backdropAnimRef.current = backdrop.animate(
            [{ opacity: startBackdropOpacity }, { opacity: 0 }],
            { duration, easing: 'ease-out', fill: 'forwards' }
          );
          backdropAnimRef.current.onfinish = () => {
            backdropAnimRef.current = null;
          };
        }
      }
    },
    [cancelPending]
  );

  const dismiss = useCallback(() => {
    const liveY = readLiveTranslateY(sheetRef.current);
    const liveOpacity = readLiveOpacity(backdropRef.current);
    animateSlideOut(liveY, liveOpacity, 0);
  }, [animateSlideOut]);

  function flushDragVisual() {
    rafRef.current = null;
    const d = dragRef.current;
    const offset = d.pendingY;
    const sheet = sheetRef.current;
    const backdrop = backdropRef.current;
    const detentEl = detentRef.current;

    if (d.detentMode && detentEl) {
      detentEl.style.transition = '';
      detentEl.style.height = `${d.pendingHeight.toFixed(1)}px`;
    }
    if (sheet) {
      sheet.style.transform =
        offset > 0.1 ? `translate3d(0, ${offset.toFixed(1)}px, 0)` : '';
    }
    if (backdrop) {
      if (offset > 0.1) {
        const progress = Math.min(1, offset / 460);
        backdrop.style.opacity = String(Math.max(0.12, 1 - progress * 0.85));
      } else {
        backdrop.style.opacity = '';
      }
    }
  }

  function scheduleDragVisual(offset: number, heightPx?: number) {
    dragRef.current.pendingY = offset;
    if (heightPx !== undefined) {
      dragRef.current.pendingHeight = heightPx;
    }
    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(flushDragVisual);
    }
  }

  function onTouchStart(e: TouchEvent) {
    if (dismissingRef.current || e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    const isGrabber = Boolean(target?.closest('[data-sheet-grabber="true"]'));
    if (!isGrabber && target?.closest('button, a, input, select')) {
      return;
    }

    // Read live geometry BEFORE cancelling any active WAAPI animations so catching a
    // snapping/resizing sheet continues seamlessly from its exact current frame.
    const sheet = sheetRef.current;
    const backdrop = backdropRef.current;
    const detentEl = detentRef.current;
    const detentMode =
      detentsEnabled && !isDesktopViewport() && detentEl !== null;

    const liveY = readLiveTranslateY(sheet);
    const liveOpacity = readLiveOpacity(backdrop);
    const { mediumPx, largePx, span } = computeDetentBounds();
    const fallbackH = detentStateRef.current === 'large' ? largePx : mediumPx;
    const liveHeight =
      detentMode && detentEl
        ? detentEl.getBoundingClientRect().height || fallbackH
        : fallbackH;

    cancelPending();

    if (detentMode && detentEl) {
      detentEl.style.transition = '';
      detentEl.style.height = `${liveHeight}px`;
    }
    if (liveY > 0.5) {
      if (sheet) {
        sheet.style.transform = `translate3d(0, ${liveY}px, 0)`;
      }
      if (backdrop) {
        backdrop.style.opacity = String(liveOpacity);
      }
    }

    const damped = isCurrentlyGuarded();
    const initialRawY = damped ? liveY / RUBBER_BAND_DAMPING : liveY;
    const directLargeDismiss =
      detentMode &&
      directDismissFromLarge &&
      detentStateRef.current === 'large';
    const baseHeight = Math.max(mediumPx, Math.min(largePx, liveHeight));
    const startV = detentMode
      ? directLargeDismiss
        ? liveY > 0.5
          ? initialRawY
          : liveHeight > largePx
            ? -(liveHeight - largePx)
            : 0
        : liveY > 0.5
          ? span + initialRawY
          : liveHeight > largePx
            ? -(liveHeight - largePx)
            : Math.max(0, Math.min(span, largePx - liveHeight))
      : initialRawY;

    const t = e.touches[0]!;
    const now = performance.now();
    dragRef.current = {
      active: true,
      detentMode,
      isGrabber,
      locked: 'none',
      damped,
      startX: t.clientX,
      startY: t.clientY,
      startYOffset: liveY,
      startDetent: detentStateRef.current,
      mediumPx,
      largePx,
      span,
      baseHeight,
      directLargeDismiss,
      startV,
      lastRawV: startV,
      lastHeight: liveHeight,
      pendingHeight: liveHeight,
      lastY: liveY,
      lastRawY: initialRawY,
      pendingY: liveY,
      prevSampleRaw: startV,
      prevSampleTime: now,
      currSampleRaw: startV,
      currSampleTime: now,
    };
  }

  function onTouchMove(e: TouchEvent) {
    const d = dragRef.current;
    if (dismissingRef.current || !d.active || e.touches.length !== 1) return;
    const t = e.touches[0]!;
    const dx = t.clientX - d.startX;
    const dy = t.clientY - d.startY;

    if (d.locked === 'none') {
      if (Math.abs(dx) < 5 && Math.abs(dy) < 5) return;
      if (Math.abs(dx) > Math.abs(dy)) {
        d.locked = 'horizontal';
        d.active = false;
        if (d.detentMode) {
          const targetH =
            d.startDetent === 'large' ? d.largePx : d.mediumPx;
          if (d.lastY > 0.5 || Math.abs(d.lastHeight - targetH) > 1) {
            const currentOpacity = Math.max(
              0.12,
              1 - Math.min(1, d.lastY / 460) * 0.85
            );
            settleDetent(d.startDetent, d.lastHeight, d.lastY, currentOpacity);
          }
        } else if (d.lastY > 0.5) {
          const currentOpacity = Math.max(
            0.12,
            1 - Math.min(1, d.lastY / 460) * 0.85
          );
          animateSnapBack(d.lastY, currentOpacity);
        }
        return;
      }
      if (!d.detentMode && dy <= 0 && d.startYOffset <= 0.5) {
        d.active = false;
        return;
      }
      d.locked = 'vertical';
      if (d.isGrabber) {
        suppressGrabberClickUntilRef.current = performance.now() + 450;
      }
      if (d.detentMode) {
        detentRef.current?.setAttribute('data-sheet-dragging', 'true');
      }
    }

    if (d.locked === 'vertical') {
      const now = performance.now();

      if (d.detentMode) {
        const rawV = d.startV + dy;
        let nextHeight: number;
        let nextY: number;
        let nextRawY: number;

        if (d.directLargeDismiss) {
          if (rawV < 0) {
            const upDist = -rawV;
            const roomToLarge = Math.max(0, d.largePx - d.baseHeight);
            nextHeight =
              upDist <= roomToLarge
                ? d.baseHeight + upDist
                : d.largePx + computeTopStretch(upDist - roomToLarge);
            nextY = 0;
            nextRawY = 0;
          } else {
            nextHeight = d.baseHeight;
            nextY = d.damped ? rawV * RUBBER_BAND_DAMPING : rawV;
            nextRawY = rawV;
          }
        } else if (rawV < 0) {
          nextHeight = d.largePx + computeTopStretch(-rawV);
          nextY = 0;
          nextRawY = 0;
        } else if (rawV <= d.span) {
          nextHeight = d.largePx - rawV;
          nextY = 0;
          nextRawY = 0;
        } else {
          const rawBelow = rawV - d.span;
          nextHeight = d.mediumPx;
          nextY = d.damped ? rawBelow * RUBBER_BAND_DAMPING : rawBelow;
          nextRawY = rawBelow;
        }

        if (now - d.currSampleTime >= 8) {
          d.prevSampleRaw = d.currSampleRaw;
          d.prevSampleTime = d.currSampleTime;
          d.currSampleRaw = rawV;
          d.currSampleTime = now;
        }

        d.lastRawV = rawV;
        d.lastHeight = nextHeight;
        d.lastY = nextY;
        d.lastRawY = nextRawY;
        scheduleDragVisual(nextY, nextHeight);
        return;
      }

      const visualOffset = d.damped
        ? Math.max(0, d.startYOffset + dy * RUBBER_BAND_DAMPING)
        : Math.max(0, d.startYOffset + dy);
      const rawOffset = d.damped
        ? Math.max(0, d.startYOffset / RUBBER_BAND_DAMPING + dy)
        : visualOffset;

      if (now - d.currSampleTime >= 8) {
        d.prevSampleRaw = d.currSampleRaw;
        d.prevSampleTime = d.currSampleTime;
        d.currSampleRaw = rawOffset;
        d.currSampleTime = now;
      }
      d.lastY = visualOffset;
      d.lastRawY = rawOffset;
      scheduleDragVisual(visualOffset);
    }
  }

  function finishTouch(cancelled: boolean) {
    const d = dragRef.current;
    if (dismissingRef.current || !d.active) return;
    d.active = false;

    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    const currentY = d.lastY;
    const currentOpacity = Math.max(
      0.12,
      1 - Math.min(1, currentY / 460) * 0.85
    );

    if (d.detentMode) {
      detentRef.current?.removeAttribute('data-sheet-dragging');

      if (d.locked === 'vertical' && d.isGrabber) {
        suppressGrabberClickUntilRef.current = performance.now() + 400;
      }

      if (cancelled || d.locked !== 'vertical') {
        const targetH =
          d.startDetent === 'large' ? d.largePx : d.mediumPx;
        if (currentY > 0.5 || Math.abs(d.lastHeight - targetH) > 1) {
          settleDetent(d.startDetent, d.lastHeight, currentY, currentOpacity);
        }
        return;
      }

      const dt = Math.max(1, d.currSampleTime - d.prevSampleTime);
      const velocity = (d.currSampleRaw - d.prevSampleRaw) / dt;
      const rawV = d.lastRawV;
      const rawBelow = Math.max(0, rawV - d.span);
      const hasDistinctDetents = d.span >= 44;

      if (d.startDetent === 'medium' || !hasDistinctDetents) {
        const expandDist = Math.min(64, Math.max(36, d.span * 0.28));
        const movedUp = d.span - rawV;
        if (
          hasDistinctDetents &&
          (movedUp >= expandDist || (movedUp >= 18 && velocity <= -0.35))
        ) {
          settleDetent('large', d.lastHeight, currentY, currentOpacity);
          return;
        }

        const effectiveDistance = d.damped
          ? Math.min(dismissDistance, 68)
          : dismissDistance;
        const effectiveVelocity = d.damped
          ? Math.min(dismissVelocity, 0.38)
          : dismissVelocity;
        const shouldDismiss =
          rawBelow >= effectiveDistance ||
          (rawBelow >= 24 && velocity >= effectiveVelocity);

        if (shouldDismiss) {
          if (onBeforeDismissRef.current) {
            const allowed = onBeforeDismissRef.current();
            if (!allowed) {
              settleDetent(
                hasDistinctDetents ? 'medium' : d.startDetent,
                d.lastHeight,
                currentY,
                currentOpacity
              );
              return;
            }
          }
          animateSlideOut(currentY, currentOpacity, velocity);
          return;
        }

        settleDetent(
          hasDistinctDetents ? 'medium' : d.startDetent,
          d.lastHeight,
          currentY,
          currentOpacity
        );
        return;
      }

      // Started at 'large' with direct-dismiss enabled: single downward swipe closes directly.
      if (d.directLargeDismiss) {
        const effectiveDistance = d.damped
          ? Math.min(dismissDistance, 68)
          : dismissDistance;
        const effectiveVelocity = d.damped
          ? Math.min(dismissVelocity, 0.38)
          : dismissVelocity;
        const shouldDismiss =
          d.lastRawY >= effectiveDistance ||
          (d.lastRawY >= 24 && velocity >= effectiveVelocity);

        if (shouldDismiss) {
          if (onBeforeDismissRef.current) {
            const allowed = onBeforeDismissRef.current();
            if (!allowed) {
              settleDetent('large', d.lastHeight, currentY, currentOpacity);
              return;
            }
          }
          animateSlideOut(currentY, currentOpacity, velocity);
          return;
        }

        settleDetent('large', d.lastHeight, currentY, currentOpacity);
        return;
      }

      // Legacy two-stage mode when directDismissFromLarge is explicitly false:
      // 1. Deep continuous drag past medium or very fast downward flick dismisses directly.
      const deepDismissThreshold = d.damped ? 56 : 72;
      const fastFlickFromLarge =
        velocity >= 1.05 && rawV >= Math.max(100, d.span * 0.45);
      if (rawBelow >= deepDismissThreshold || fastFlickFromLarge) {
        if (onBeforeDismissRef.current) {
          const allowed = onBeforeDismissRef.current();
          if (!allowed) {
            settleDetent('large', d.lastHeight, currentY, currentOpacity);
            return;
          }
        }
        animateSlideOut(currentY, currentOpacity, velocity);
        return;
      }

      // 2. Moderate downward pull or flick steps cleanly down to 'medium'.
      const shrinkDist = Math.min(72, Math.max(40, d.span * 0.28));
      if (rawV >= shrinkDist || (rawV >= 18 && velocity >= 0.38)) {
        settleDetent('medium', d.lastHeight, currentY, currentOpacity);
        return;
      }

      // 3. Otherwise bounce back to 'large'.
      settleDetent('large', d.lastHeight, currentY, currentOpacity);
      return;
    }

    if (cancelled || d.locked !== 'vertical') {
      if (currentY > 0.5) {
        animateSnapBack(currentY, currentOpacity);
      }
      return;
    }

    if (currentY <= 0.5 && d.lastRawY <= 0) {
      if (sheetRef.current) sheetRef.current.style.transform = '';
      if (backdropRef.current) backdropRef.current.style.opacity = '';
      return;
    }

    const dt = Math.max(1, d.currSampleTime - d.prevSampleTime);
    const velocity = (d.currSampleRaw - d.prevSampleRaw) / dt;
    const effectiveDistance = d.damped
      ? Math.min(dismissDistance, 68)
      : dismissDistance;
    const effectiveVelocity = d.damped
      ? Math.min(dismissVelocity, 0.38)
      : dismissVelocity;

    const shouldDismiss =
      d.lastRawY >= effectiveDistance ||
      (d.lastRawY >= 24 && velocity >= effectiveVelocity);

    if (shouldDismiss) {
      if (onBeforeDismissRef.current) {
        const allowed = onBeforeDismissRef.current();
        if (!allowed) {
          animateSnapBack(currentY, currentOpacity);
          return;
        }
      }
      animateSlideOut(currentY, currentOpacity, velocity);
    } else {
      animateSnapBack(currentY, currentOpacity);
    }
  }

  function onTouchEnd() {
    finishTouch(false);
  }

  function onTouchCancel() {
    finishTouch(true);
  }

  const handleGrabberClick = useCallback(
    (e: MouseEvent) => {
      if (!detentsEnabled) return;
      e.stopPropagation();
      if (performance.now() < suppressGrabberClickUntilRef.current) return;
      toggleDetent();
    },
    [detentsEnabled, toggleDetent]
  );

  return {
    sheetRef,
    backdropRef,
    detentRef,
    detent,
    setDetent,
    toggleDetent,
    dismiss,
    handleTouchProps: {
      'data-sheet-handle': 'true' as const,
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel,
    },
    grabberButtonProps: {
      'data-sheet-grabber': 'true' as const,
      'aria-expanded': detentsEnabled ? detent === 'large' : undefined,
      'aria-label': detentsEnabled
        ? detent === 'large'
          ? '切換為半屏視窗'
          : '展開較大視窗'
        : undefined,
      onClick: handleGrabberClick,
    },
  };
}
