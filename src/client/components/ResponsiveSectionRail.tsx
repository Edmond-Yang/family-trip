import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type TouchEvent,
} from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { DESKTOP_LAYOUT_MEDIA_QUERY } from '../lib/env-detect';
import {
  APPLE_EASE,
  APPLE_SPRING,
  beginHorizontalMouseDrag,
  clearBrowserTextSelection,
  endHorizontalMouseDrag,
} from '../lib/motion';
import {
  findPageIndexForItem,
  getPackedPagesSignature,
  packBoundedPagesByHeight,
  type PackedPageSlice,
} from '../lib/bounded-page-pack';
import { SHEET_DETENT_SETTLED_EVENT } from '../lib/useSheetSwipeDismiss';

export interface RailSection {
  id: string;
  label: string;
  icon?: ReactNode;
  badge?: string | number;
  dot?: 'warn' | 'brand' | 'pos';
  content: ReactNode;
}

export interface ResponsiveSectionRailProps {
  sections: RailSection[];
  activeId: string;
  onChange: (nextId: string) => void;
  ariaLabel: string;
  layoutIdPrefix: string;
  enableStageSwipe?: boolean;
  disableStageSwipeIds?: string[];
  /** Optional trailing action right next to bottom mobile rail (or bottom of desktop left rail), e.g., primary Edit or Save button */
  railTrailingAction?: ReactNode;
  /** Optional className for stage wrapper */
  stageClassName?: string;
  /** Hide rail completely if only 1 section */
  hideSingleRail?: boolean;
  /**
   * Smoothly measure and transition the stage viewport height to match the active slide's
   * natural content height (eliminating empty voids inside natural `max-h` sheets).
   * Default `false` for full backwards compatibility with fixed-height sheets.
   */
  adaptiveHeight?: boolean;
  /**
   * Allow vertical scrolling inside fixed-height mobile panels (used by iOS dual-detent sheets
   * so `.medium()` panels stay safely scrollable on compact viewports or Large Font Mode).
   */
  scrollPanels?: boolean;
  /**
   * Optional callback reporting natural content height (px) of non-fill mobile sections
   * so parent sheets can smoothly size to the active section with zero dead void.
   */
  onActiveContentHeight?: (sectionId: string, heightPx: number) => void;
  /**
   * Section IDs whose mobile slide stretches to fill available sheet height (e.g. BoundedPageDeck
   * or scalable receipt viewer) rather than measuring intrinsic content height.
   */
  fillSectionIds?: string[];
}

const IOS_SETTLE_TRANSITION = 'transform 300ms cubic-bezier(0.32, 0.72, 0, 1)';
const ADAPTIVE_HEIGHT_TRANSITION =
  'height 260ms cubic-bezier(0.32, 0.72, 0, 1)';

function getDotColor(dot: RailSection['dot']): string {
  if (dot === 'warn') return 'var(--warn-fill, var(--warn))';
  if (dot === 'pos') return 'var(--pos-fill, var(--pos))';
  return 'var(--brand-fill, var(--brand))';
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mql = window.matchMedia(query);
    const update = () => setMatches(mql.matches);
    update();
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', update);
      return () => mql.removeEventListener('change', update);
    }
    mql.addListener(update);
    return () => mql.removeListener(update);
  }, [query]);

  return matches;
}

function useIsLargeFont(): boolean {
  const [isLarge, setIsLarge] = useState<boolean>(() => {
    if (typeof document === 'undefined') return false;
    return document.documentElement.dataset.fontScale === 'large';
  });

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const el = document.documentElement;
    const sync = () => setIsLarge(el.dataset.fontScale === 'large');
    sync();
    if (typeof MutationObserver === 'undefined') return;
    const mo = new MutationObserver(sync);
    mo.observe(el, { attributes: true, attributeFilter: ['data-font-scale'] });
    return () => mo.disconnect();
  }, []);

  return isLarge;
}

function isFocusedFormControl(target: HTMLElement | null): boolean {
  if (!target || typeof document === 'undefined') return false;
  const activeEl = document.activeElement;
  if (!activeEl || !activeEl.matches('input, textarea, select')) return false;
  return (
    target === activeEl ||
    target.closest('input, textarea, select') === activeEl
  );
}

/**
 * Responsive Apple Section Navigation Engine:
 * - Desktop/Tablet (>= 640px): Sleek left vertical rail (36px tabs + expanded hit area) +
 *   Right top-anchored stage with overlapping `popLayout` 160ms crossfade.
 * - Mobile (< 640px): Top-anchored 100%-width stage with purely imperative GPU 1:1 horizontal
 *   finger-tracking swipe + Bottom Floating Liquid Glass Thumb Rail with a synchronized 120Hz
 *   sliding indicator pill that glides in lockstep during stage drag, rail scrub, and tap settle.
 * - Optional `adaptiveHeight` measures the active slide synchronously in `useLayoutEffect` +
 *   `ResizeObserver` and transitions stage height cleanly (`260ms APPLE_EASE`) with zero jump.
 */
export function ResponsiveSectionRail({
  sections,
  activeId,
  onChange,
  ariaLabel,
  layoutIdPrefix,
  enableStageSwipe = true,
  disableStageSwipeIds,
  railTrailingAction,
  stageClassName = '',
  hideSingleRail = false,
  adaptiveHeight = false,
  scrollPanels = false,
  onActiveContentHeight,
  fillSectionIds,
}: ResponsiveSectionRailProps) {
  const isDesktop = useMediaQuery(DESKTOP_LAYOUT_MEDIA_QUERY);
  const reducedMotion = useReducedMotion();

  const activeIndex = Math.max(
    0,
    sections.findIndex((s) => s.id === activeId)
  );
  const activeSection = sections[activeIndex] ?? sections[0];
  const showRail = !(hideSingleRail && sections.length <= 1);

  // Track vertical transition direction for desktop stage
  const prevIndexRef = useRef(activeIndex);
  const directionRef = useRef<1 | -1>(1);
  if (activeIndex !== prevIndexRef.current) {
    directionRef.current = activeIndex > prevIndexRef.current ? 1 : -1;
    prevIndexRef.current = activeIndex;
  }

  // Desktop tab refs for roving focus & adaptive height
  const desktopTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const mobileTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const desktopAsideRef = useRef<HTMLElement | null>(null);
  const desktopViewportRef = useRef<HTMLDivElement | null>(null);
  const desktopMeasureRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  // Mobile GPU 1:1 stage swipe & synchronized Liquid Glass oval lens state (imperative DOM transforms, zero mid-drag overwrites)
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const mobileRailRef = useRef<HTMLDivElement | null>(null);
  const mobileRailTrackRef = useRef<HTMLDivElement | null>(null);
  const mobilePillRef = useRef<HTMLSpanElement | null>(null);
  const mobileOverlayRef = useRef<HTMLDivElement | null>(null);
  const slideMeasureRefs = useRef<Array<HTMLDivElement | null>>([]);

  const mobileInitializedRef = useRef(false);
  const adaptiveHeightReadyRef = useRef(false);
  const stageRafRef = useRef<number | null>(null);
  const scrubRafRef = useRef<number | null>(null);
  const onActiveContentHeightRef = useRef(onActiveContentHeight);
  onActiveContentHeightRef.current = onActiveContentHeight;
  const fillSectionSet = useMemo(
    () => new Set(fillSectionIds ?? []),
    [fillSectionIds]
  );
  const hasNaturalHeightReporter = Boolean(onActiveContentHeight);

  // Strictly 1D horizontal rAF spring physics for mobile Liquid Glass oval lens + synced clip-path overlay
  const mobileLensPhysRef = useRef({
    progress: activeIndex,
    vProgress: 0,
    targetProgress: activeIndex,
    scale: 1,
    vScale: 0,
    targetScale: 1,
    rafId: null as number | null,
    lastTime: 0,
  });

  const stageGestureRef = useRef({
    active: false,
    touchId: -1,
    axisLock: null as 'x' | 'y' | null,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastTime: 0,
    velocityX: 0,
    rawDx: 0,
    pendingDx: 0,
  });

  // Mobile bottom Liquid Glass thumb rail direct 120Hz continuous scrub state (touch + desktop mouse)
  const railScrubRef = useRef({
    active: false,
    moved: false,
    isMouse: false,
    startX: 0,
    pendingProgress: activeIndex,
    targetIndex: activeIndex,
    lastSwitchedId: activeId,
    suppressClickUntil: 0,
  });

  const stageSwipeAllowed =
    !isDesktop &&
    enableStageSwipe &&
    sections.length > 1 &&
    !(disableStageSwipeIds?.includes(activeSection?.id ?? activeId) ?? false);

  const settleTransition = reducedMotion ? 'none' : IOS_SETTLE_TRANSITION;
  const heightTransition = reducedMotion ? 'none' : ADAPTIVE_HEIGHT_TRANSITION;

  const stopMobileLensSpring = useCallback(() => {
    const phys = mobileLensPhysRef.current;
    if (phys.rafId !== null) {
      window.cancelAnimationFrame(phys.rafId);
      phys.rafId = null;
    }
  }, []);

  const renderMobileLens = useCallback(
    (progress: number, scale: number) => {
      const railTrack = mobileRailTrackRef.current;
      const pill = mobilePillRef.current;
      const overlay = mobileOverlayRef.current;
      const count = sections.length;
      if (!railTrack || !pill || count <= 0) return;

      const clampedP = Math.max(0, Math.min(count - 1, progress));
      const trackW = railTrack.clientWidth;

      if (trackW <= 0) {
        const slotPct = 100 / count;
        pill.style.width = `${slotPct}%`;
        pill.style.transform = `translate3d(${clampedP * 100}%, 0, 0) scale(${scale.toFixed(4)})`;
        if (overlay) {
          const leftPct = clampedP * slotPct;
          const rightPct = Math.max(0, 100 - leftPct - slotPct);
          const clip = `inset(0px ${rightPct.toFixed(3)}% 0px ${leftPct.toFixed(3)}% round 9999px)`;
          overlay.style.clipPath = clip;
          overlay.style.setProperty('-webkit-clip-path', clip);
        }
        return;
      }

      const slotW = trackW / count;
      const x = clampedP * slotW;
      pill.style.width = `${slotW.toFixed(2)}px`;
      pill.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0) scale(${scale.toFixed(4)})`;

      if (overlay) {
        const halfDelta = (slotW * (scale - 1)) / 2;
        const leftInset = Math.max(0, Math.min(trackW, x - halfDelta));
        const rightEdge = Math.max(0, Math.min(trackW, x + slotW + halfDelta));
        const rightInset = Math.max(0, trackW - rightEdge);
        const clip = `inset(0px ${rightInset.toFixed(2)}px 0px ${leftInset.toFixed(2)}px round 9999px)`;
        overlay.style.clipPath = clip;
        overlay.style.setProperty('-webkit-clip-path', clip);
      }
    },
    [sections.length]
  );

  const startMobileLensSpring = useCallback(() => {
    const phys = mobileLensPhysRef.current;
    if (phys.rafId !== null) return;
    phys.lastTime = performance.now();

    const step = (now: number) => {
      const dt = Math.min(0.032, Math.max(0.001, (now - phys.lastTime) / 1000));
      phys.lastTime = now;

      const substeps = dt > 0.012 ? 2 : 1;
      const subDt = dt / substeps;
      const scrubbing = railScrubRef.current.moved;

      for (let i = 0; i < substeps; i++) {
        if (!scrubbing) {
          const ap = (phys.targetProgress - phys.progress) * 440 - phys.vProgress * 36;
          phys.vProgress += ap * subDt;
          phys.progress += phys.vProgress * subDt;
        }
        const aScale = (phys.targetScale - phys.scale) * 420 - phys.vScale * 32;
        phys.vScale += aScale * subDt;
        phys.scale += phys.vScale * subDt;
      }

      const progressSettled =
        scrubbing ||
        (Math.abs(phys.targetProgress - phys.progress) < 0.0015 &&
          Math.abs(phys.vProgress) < 0.015);
      const scaleSettled =
        Math.abs(phys.targetScale - phys.scale) < 0.0008 &&
        Math.abs(phys.vScale) < 0.008;

      if (progressSettled && scaleSettled) {
        if (!scrubbing) {
          phys.progress = phys.targetProgress;
          phys.vProgress = 0;
        }
        phys.scale = phys.targetScale;
        phys.vScale = 0;
        renderMobileLens(phys.progress, phys.scale);
        phys.rafId = null;
        return;
      }

      renderMobileLens(phys.progress, phys.scale);
      phys.rafId = window.requestAnimationFrame(step);
    };

    phys.rafId = window.requestAnimationFrame(step);
  }, [renderMobileLens]);

  const applyMobilePosition = useCallback(
    (targetIdx: number, animate: boolean) => {
      const track = trackRef.current;
      const transition = animate ? settleTransition : 'none';
      const targetTrackTransform = `translate3d(${-targetIdx * 100}%, 0, 0)`;

      if (track) {
        if (!animate || track.style.transform !== targetTrackTransform) {
          track.style.transition = transition;
          track.style.transform = targetTrackTransform;
        }
      }

      const phys = mobileLensPhysRef.current;
      phys.targetProgress = targetIdx;
      phys.targetScale = 1;

      if (!animate || reducedMotion) {
        stopMobileLensSpring();
        phys.progress = targetIdx;
        phys.vProgress = 0;
        phys.scale = 1;
        phys.vScale = 0;
        renderMobileLens(targetIdx, 1);
      } else {
        startMobileLensSpring();
      }
    },
    [
      reducedMotion,
      renderMobileLens,
      settleTransition,
      startMobileLensSpring,
      stopMobileLensSpring,
    ]
  );

  const applyAdaptiveHeightForIndex = useCallback(
    (targetIdx: number, animate: boolean) => {
      if (!adaptiveHeight || isDesktop) return;
      const viewport = viewportRef.current;
      const measureEl = slideMeasureRefs.current[targetIdx];
      if (!viewport || !measureEl) return;
      const h = measureEl.offsetHeight;
      if (h <= 0) return;
      viewport.style.transition = animate ? heightTransition : 'none';
      viewport.style.height = `${h}px`;
    },
    [adaptiveHeight, heightTransition, isDesktop]
  );

  // Initialize and sync mobile track + synchronized Liquid Glass oval lens purely imperatively (zero JSX style overwrite!)
  useLayoutEffect(() => {
    if (isDesktop) {
      mobileInitializedRef.current = false;
      railScrubRef.current.active = false;
      railScrubRef.current.moved = false;
      railScrubRef.current.isMouse = false;
      stopMobileLensSpring();
      return;
    }
    if (stageGestureRef.current.axisLock === 'x' || railScrubRef.current.moved) {
      return;
    }
    if (!mobileInitializedRef.current) {
      applyMobilePosition(activeIndex, false);
      mobileInitializedRef.current = true;
    } else {
      applyMobilePosition(activeIndex, true);
    }
  }, [
    activeIndex,
    applyMobilePosition,
    isDesktop,
    sections.length,
    stopMobileLensSpring,
  ]);

  // Keep mobile Liquid Glass oval lens & clip-path pixel-locked across viewport/font resizes
  useLayoutEffect(() => {
    if (isDesktop || !showRail) return;
    const railTrack = mobileRailTrackRef.current;
    if (!railTrack) return;

    const resync = () => {
      const phys = mobileLensPhysRef.current;
      renderMobileLens(phys.progress, phys.scale);
    };
    resync();

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(resync);
    ro.observe(railTrack);
    return () => ro.disconnect();
  }, [isDesktop, renderMobileLens, sections.length, showRail]);

  // Adaptive stage height measurement (Mobile + Desktop) with frame-1 sync in useLayoutEffect + ResizeObserver
  useLayoutEffect(() => {
    if (!adaptiveHeight) {
      adaptiveHeightReadyRef.current = false;
      if (viewportRef.current) {
        viewportRef.current.style.height = '';
        viewportRef.current.style.transition = '';
      }
      if (desktopViewportRef.current) {
        desktopViewportRef.current.style.height = '';
        desktopViewportRef.current.style.transition = '';
      }
      return;
    }

    let readyRaf: number | null = null;
    const markReadySoon = () => {
      if (adaptiveHeightReadyRef.current) return;
      readyRaf = window.requestAnimationFrame(() => {
        adaptiveHeightReadyRef.current = true;
      });
    };

    if (isDesktop) {
      const viewport = desktopViewportRef.current;
      const activeSectionId = activeSection?.id;
      const measureEl = activeSectionId
        ? desktopMeasureRefs.current.get(activeSectionId) ?? null
        : null;
      if (!viewport || !measureEl) return;

      const syncDesktopHeight = (animate: boolean) => {
        const contentH = measureEl.offsetHeight;
        const asideH = desktopAsideRef.current
          ? desktopAsideRef.current.offsetHeight
          : 0;
        const targetH = Math.max(contentH, asideH);
        if (targetH <= 0) return;
        viewport.style.transition = animate ? heightTransition : 'none';
        viewport.style.height = `${targetH}px`;
      };

      syncDesktopHeight(adaptiveHeightReadyRef.current);
      markReadySoon();

      if (typeof ResizeObserver === 'undefined') {
        return () => {
          if (readyRaf !== null) window.cancelAnimationFrame(readyRaf);
        };
      }
      const ro = new ResizeObserver(() => {
        syncDesktopHeight(adaptiveHeightReadyRef.current);
      });
      ro.observe(measureEl);
      if (desktopAsideRef.current) ro.observe(desktopAsideRef.current);
      return () => {
        ro.disconnect();
        if (readyRaf !== null) window.cancelAnimationFrame(readyRaf);
      };
    }

    // Mobile adaptive height
    const viewport = viewportRef.current;
    const measureEl = slideMeasureRefs.current[activeIndex];
    if (!viewport || !measureEl) return;

    const syncMobileHeight = (animate: boolean) => {
      if (
        stageGestureRef.current.axisLock === 'x' ||
        railScrubRef.current.moved
      ) {
        return;
      }
      const h = measureEl.offsetHeight;
      if (h <= 0) return;
      viewport.style.transition = animate ? heightTransition : 'none';
      viewport.style.height = `${h}px`;
    };

    syncMobileHeight(adaptiveHeightReadyRef.current);
    markReadySoon();

    if (typeof ResizeObserver === 'undefined') {
      return () => {
        if (readyRaf !== null) window.cancelAnimationFrame(readyRaf);
      };
    }
    const ro = new ResizeObserver(() => {
      syncMobileHeight(adaptiveHeightReadyRef.current);
    });
    ro.observe(measureEl);
    return () => {
      ro.disconnect();
      if (readyRaf !== null) window.cancelAnimationFrame(readyRaf);
    };
  }, [
    activeIndex,
    activeSection?.id,
    adaptiveHeight,
    heightTransition,
    isDesktop,
    sections.length,
  ]);

  // Measure natural intrinsic content height for non-fill mobile slides (zero ResizeObserver feedback loop)
  useLayoutEffect(() => {
    if (isDesktop || adaptiveHeight || !hasNaturalHeightReporter) return;
    const sectionId = activeSection?.id;
    if (!sectionId || fillSectionSet.has(sectionId)) return;
    const measureEl = slideMeasureRefs.current[activeIndex];
    if (!measureEl) return;

    let lastReported = -1;
    const report = () => {
      if (
        stageGestureRef.current.axisLock === 'x' ||
        railScrubRef.current.moved
      ) {
        return;
      }
      const nextH = Math.ceil(measureEl.offsetHeight);
      if (nextH <= 0) return;
      if (lastReported < 0 || Math.abs(nextH - lastReported) >= 2) {
        lastReported = nextH;
        onActiveContentHeightRef.current?.(sectionId, nextH);
      }
    };

    report();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(report);
    ro.observe(measureEl);
    return () => ro.disconnect();
  }, [
    activeIndex,
    activeSection?.id,
    adaptiveHeight,
    fillSectionSet,
    hasNaturalHeightReporter,
    isDesktop,
  ]);

  // Reset adaptiveHeightReady when viewport breakpoint switches so initial breakpoint mount never animates from 0
  useEffect(() => {
    adaptiveHeightReadyRef.current = false;
  }, [isDesktop]);

  useEffect(() => {
    return () => {
      if (stageRafRef.current !== null) {
        window.cancelAnimationFrame(stageRafRef.current);
      }
      if (scrubRafRef.current !== null) {
        window.cancelAnimationFrame(scrubRafRef.current);
      }
      stopMobileLensSpring();
    };
  }, [stopMobileLensSpring]);

  const flushStageDrag = useCallback(() => {
    stageRafRef.current = null;
    const track = trackRef.current;
    const viewport = viewportRef.current;
    if (!track) return;

    const offset = stageGestureRef.current.pendingDx;
    const vw = viewport?.clientWidth || 360;
    const maxIdx = Math.max(0, sections.length - 1);

    track.style.transition = 'none';
    track.style.transform = `translate3d(calc(${-activeIndex * 100}% + ${offset}px), 0, 0)`;

    const rawProgress = activeIndex - offset / vw;
    const clampedProgress = Math.max(0, Math.min(maxIdx, rawProgress));
    stopMobileLensSpring();
    const phys = mobileLensPhysRef.current;
    phys.progress = clampedProgress;
    phys.targetProgress = clampedProgress;
    phys.vProgress = 0;
    phys.scale = 1;
    phys.targetScale = 1;
    phys.vScale = 0;
    renderMobileLens(clampedProgress, 1);

    if (adaptiveHeight && viewport) {
      const neighborIdx =
        offset < 0
          ? Math.min(maxIdx, activeIndex + 1)
          : Math.max(0, activeIndex - 1);
      const hA = slideMeasureRefs.current[activeIndex]?.offsetHeight || 0;
      const hB = slideMeasureRefs.current[neighborIdx]?.offsetHeight || hA;
      if (hA > 0 && hB > 0) {
        const frac = Math.min(1, Math.abs(offset) / vw);
        const interpH = Math.ceil(hA + (hB - hA) * frac);
        viewport.style.transition = 'none';
        viewport.style.height = `${interpH}px`;
      }
    }
  }, [
    activeIndex,
    adaptiveHeight,
    renderMobileLens,
    sections.length,
    stopMobileLensSpring,
  ]);

  const flushRailScrub = useCallback(() => {
    scrubRafRef.current = null;
    const track = trackRef.current;
    const viewport = viewportRef.current;
    const progress = railScrubRef.current.pendingProgress;

    const phys = mobileLensPhysRef.current;
    phys.progress = progress;
    phys.targetProgress = progress;
    phys.vProgress = 0;
    phys.targetScale = reducedMotion ? 1 : 1.04;
    renderMobileLens(progress, phys.scale);
    if (!reducedMotion && Math.abs(phys.targetScale - phys.scale) >= 0.0008) {
      startMobileLensSpring();
    }

    if (track) {
      track.style.transition = 'none';
      track.style.transform = `translate3d(${-progress * 100}%, 0, 0)`;
    }

    if (adaptiveHeight && viewport) {
      const lowIdx = Math.floor(progress);
      const highIdx = Math.min(sections.length - 1, Math.ceil(progress));
      const frac = progress - lowIdx;
      const hLow = slideMeasureRefs.current[lowIdx]?.offsetHeight || 0;
      const hHigh = slideMeasureRefs.current[highIdx]?.offsetHeight || hLow;
      if (hLow > 0 && hHigh > 0) {
        const interpH = Math.ceil(hLow + (hHigh - hLow) * frac);
        viewport.style.transition = 'none';
        viewport.style.height = `${interpH}px`;
      }
    }
  }, [
    adaptiveHeight,
    reducedMotion,
    renderMobileLens,
    sections.length,
    startMobileLensSpring,
  ]);

  useEffect(() => {
    if (stageSwipeAllowed) return;
    if (stageRafRef.current !== null) {
      window.cancelAnimationFrame(stageRafRef.current);
      stageRafRef.current = null;
    }
    const g = stageGestureRef.current;
    const wasDragging = g.axisLock === 'x';
    g.active = false;
    g.touchId = -1;
    g.axisLock = null;
    g.rawDx = 0;
    g.pendingDx = 0;
    g.velocityX = 0;
    if (wasDragging) {
      applyMobilePosition(activeIndex, true);
      applyAdaptiveHeightForIndex(activeIndex, true);
    }
  }, [
    stageSwipeAllowed,
    activeIndex,
    applyMobilePosition,
    applyAdaptiveHeightForIndex,
  ]);

  function handleStageTouchStart(e: TouchEvent<HTMLDivElement>) {
    // Preserve Finger 1's active drag if a stray 2nd finger brushes the screen
    if (e.touches.length > 1 && stageGestureRef.current.active) return;

    if (stageRafRef.current !== null) {
      window.cancelAnimationFrame(stageRafRef.current);
      stageRafRef.current = null;
    }
    stageGestureRef.current = {
      active: false,
      touchId: -1,
      axisLock: null,
      startX: 0,
      startY: 0,
      lastX: 0,
      lastTime: 0,
      velocityX: 0,
      rawDx: 0,
      pendingDx: 0,
    };

    if (!stageSwipeAllowed || e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-no-swipe="true"]')) return;
    if (isFocusedFormControl(target)) return;

    const t = e.touches[0]!;
    stageGestureRef.current = {
      active: true,
      touchId: t.identifier,
      axisLock: null,
      startX: t.clientX,
      startY: t.clientY,
      lastX: t.clientX,
      lastTime: performance.now(),
      velocityX: 0,
      rawDx: 0,
      pendingDx: 0,
    };
  }

  function handleStageTouchMove(e: TouchEvent<HTMLDivElement>) {
    const g = stageGestureRef.current;
    if (!stageSwipeAllowed || !g.active) return;
    const t =
      g.touchId !== -1
        ? Array.from(e.touches).find((item) => item.identifier === g.touchId)
        : e.touches.length === 1
          ? e.touches[0]
          : undefined;
    if (!t) return;
    const dx = t.clientX - g.startX;
    const dy = t.clientY - g.startY;

    if (!g.axisLock) {
      if (Math.abs(dx) < 5 && Math.abs(dy) < 5) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.15) {
        g.axisLock = 'y';
        g.active = false;
        return;
      }
      g.axisLock = 'x';
    }

    if (g.axisLock === 'x') {
      e.stopPropagation();
      const now = performance.now();
      const dt = now - g.lastTime;
      if (dt > 0) {
        const instV = (t.clientX - g.lastX) / dt;
        g.velocityX = g.velocityX * 0.35 + instV * 0.65;
        g.lastX = t.clientX;
        g.lastTime = now;
      }
      g.rawDx = dx;
      const vw = viewportRef.current?.clientWidth || 360;
      const atStart = activeIndex === 0 && dx > 0;
      const atEnd = activeIndex === sections.length - 1 && dx < 0;
      const resisted = atStart || atEnd ? dx * 0.26 : dx;
      const clamped = Math.max(-vw * 0.94, Math.min(vw * 0.94, resisted));
      g.pendingDx = clamped;
      if (stageRafRef.current === null) {
        stageRafRef.current = window.requestAnimationFrame(flushStageDrag);
      }
    }
  }

  function handleStageTouchEnd(e: TouchEvent<HTMLDivElement>) {
    const g = stageGestureRef.current;
    if (!g.active && g.axisLock !== 'x') return;
    if (
      e.type !== 'touchcancel' &&
      e.touches.length > 0 &&
      g.touchId !== -1 &&
      !Array.from(e.changedTouches).some((t) => t.identifier === g.touchId)
    ) {
      return;
    }

    if (stageRafRef.current !== null) {
      window.cancelAnimationFrame(stageRafRef.current);
      stageRafRef.current = null;
    }

    let targetIndex = activeIndex;
    if (g.axisLock === 'x') {
      e.stopPropagation();
      const vw = viewportRef.current?.clientWidth || 360;
      const dx = g.rawDx;
      const vx = g.velocityX;
      const distThreshold = Math.min(54, vw * 0.16);

      const shouldNext =
        (dx <= -distThreshold || (vx < -0.22 && dx < -12)) &&
        activeIndex < sections.length - 1;
      const shouldPrev =
        (dx >= distThreshold || (vx > 0.22 && dx > 12)) && activeIndex > 0;

      if (shouldNext) targetIndex = activeIndex + 1;
      else if (shouldPrev) targetIndex = activeIndex - 1;

      applyMobilePosition(targetIndex, true);
      applyAdaptiveHeightForIndex(targetIndex, true);
    }

    g.active = false;
    g.touchId = -1;
    g.axisLock = null;
    g.rawDx = 0;
    g.pendingDx = 0;
    g.velocityX = 0;

    if (targetIndex !== activeIndex) {
      const next = sections[targetIndex];
      if (next) onChange(next.id);
    }
  }

  // Mobile bottom Liquid Glass thumb rail direct 120Hz continuous scrub handlers
  function resolveProgressAtClientX(clientX: number): number | null {
    const railTrack = mobileRailTrackRef.current;
    if (!railTrack || sections.length <= 1) return null;
    const rect = railTrack.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const slotW = rect.width / sections.length;
    const rawProgress = (clientX - rect.left - slotW / 2) / slotW;
    return Math.max(0, Math.min(sections.length - 1, rawProgress));
  }

  function handleMobileRailTouchStart(e: TouchEvent<HTMLDivElement>) {
    if (e.touches.length !== 1 || sections.length <= 1) return;
    e.stopPropagation();
    const t = e.touches[0]!;
    railScrubRef.current = {
      active: true,
      moved: false,
      isMouse: false,
      startX: t.clientX,
      pendingProgress: activeIndex,
      targetIndex: activeIndex,
      lastSwitchedId: activeSection?.id ?? activeId,
      suppressClickUntil: 0,
    };
  }

  function handleMobileRailTouchMove(e: TouchEvent<HTMLDivElement>) {
    const s = railScrubRef.current;
    if (!s.active || s.isMouse || e.touches.length !== 1) return;
    e.stopPropagation();
    const t = e.touches[0]!;
    if (!s.moved && Math.abs(t.clientX - s.startX) < 6) return;
    if (!s.moved) {
      s.moved = true;
      if (mobilePillRef.current) {
        mobilePillRef.current.dataset.dragging = 'true';
      }
    }

    const progress = resolveProgressAtClientX(t.clientX);
    if (progress === null) return;
    s.pendingProgress = progress;
    if (scrubRafRef.current === null) {
      scrubRafRef.current = window.requestAnimationFrame(flushRailScrub);
    }

    const nearestIdx = Math.round(progress);
    s.targetIndex = nearestIdx;
    const hit = sections[nearestIdx];
    if (hit && hit.id !== s.lastSwitchedId) {
      s.lastSwitchedId = hit.id;
      onChange(hit.id);
    }
  }

  function handleMobileRailTouchEnd(e: TouchEvent<HTMLDivElement>) {
    const s = railScrubRef.current;
    if (!s.active || s.isMouse) return;
    e.stopPropagation();

    if (scrubRafRef.current !== null) {
      window.cancelAnimationFrame(scrubRafRef.current);
      scrubRafRef.current = null;
    }

    const wasMoved = s.moved;
    const finalIdx = s.targetIndex;
    s.active = false;
    s.moved = false;
    if (mobilePillRef.current) {
      mobilePillRef.current.dataset.dragging = 'false';
    }

    if (wasMoved) {
      s.suppressClickUntil = performance.now() + 280;
      applyMobilePosition(finalIdx, true);
      applyAdaptiveHeightForIndex(finalIdx, true);
      const targetSection = sections[finalIdx];
      if (targetSection && targetSection.id !== activeSection?.id) {
        onChange(targetSection.id);
      }
    }
  }

  function handleMobileRailPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType !== 'mouse' || e.button !== 0 || sections.length <= 1) {
      return;
    }
    railScrubRef.current = {
      active: true,
      moved: false,
      isMouse: true,
      startX: e.clientX,
      pendingProgress: activeIndex,
      targetIndex: activeIndex,
      lastSwitchedId: activeSection?.id ?? activeId,
      suppressClickUntil: 0,
    };
  }

  function handleMobileRailPointerMove(e: PointerEvent<HTMLDivElement>) {
    const s = railScrubRef.current;
    if (!s.active || !s.isMouse || e.pointerType !== 'mouse') return;
    if (!s.moved && Math.abs(e.clientX - s.startX) < 6) return;
    if (!s.moved) {
      s.moved = true;
      if (mobilePillRef.current) {
        mobilePillRef.current.dataset.dragging = 'true';
      }
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic events
      }
    }

    const progress = resolveProgressAtClientX(e.clientX);
    if (progress === null) return;
    s.pendingProgress = progress;
    if (scrubRafRef.current === null) {
      scrubRafRef.current = window.requestAnimationFrame(flushRailScrub);
    }

    const nearestIdx = Math.round(progress);
    s.targetIndex = nearestIdx;
    const hit = sections[nearestIdx];
    if (hit && hit.id !== s.lastSwitchedId) {
      s.lastSwitchedId = hit.id;
      onChange(hit.id);
    }
  }

  function handleMobileRailPointerUp(e: PointerEvent<HTMLDivElement>) {
    const s = railScrubRef.current;
    if (!s.active || !s.isMouse) return;

    if (scrubRafRef.current !== null) {
      window.cancelAnimationFrame(scrubRafRef.current);
      scrubRafRef.current = null;
    }

    const wasMoved = s.moved;
    const finalIdx = s.targetIndex;
    s.active = false;
    s.moved = false;
    s.isMouse = false;
    if (mobilePillRef.current) {
      mobilePillRef.current.dataset.dragging = 'false';
    }

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore release errors
    }

    if (wasMoved) {
      s.suppressClickUntil = performance.now() + 280;
      applyMobilePosition(finalIdx, true);
      applyAdaptiveHeightForIndex(finalIdx, true);
      const targetSection = sections[finalIdx];
      if (targetSection && targetSection.id !== activeSection?.id) {
        onChange(targetSection.id);
      }
    }
  }

  function handleTabKeyDown(
    e: KeyboardEvent<HTMLButtonElement>,
    idx: number,
    vertical: boolean
  ) {
    const prevKey = vertical ? 'ArrowUp' : 'ArrowLeft';
    const nextKey = vertical ? 'ArrowDown' : 'ArrowRight';
    let nextIdx: number | null = null;
    if (e.key === nextKey) {
      nextIdx = (idx + 1) % sections.length;
    } else if (e.key === prevKey) {
      nextIdx = (idx - 1 + sections.length) % sections.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = sections.length - 1;
    }
    if (nextIdx === null) return;
    e.preventDefault();
    const targetSection = sections[nextIdx];
    if (targetSection) {
      onChange(targetSection.id);
      const list = vertical ? desktopTabRefs.current : mobileTabRefs.current;
      list[nextIdx]?.focus();
    }
  }

  if (sections.length === 0) return null;

  // Desktop / Tablet (>= 640px): Sleek left vertical rail + overlapping popLayout crossfade stage
  if (isDesktop) {
    const dir = directionRef.current;
    const activeSectionId = activeSection?.id ?? '0';
    const panelId = `${layoutIdPrefix}-panel-${activeSectionId}`;
    const tabId = `${layoutIdPrefix}-tab-${activeSectionId}`;

    return (
      <div
        className={`flex ${adaptiveHeight ? 'max-h-full' : 'h-full'} min-h-0 w-full flex-row overflow-hidden`}
      >
        {showRail && (
          <aside
            ref={desktopAsideRef}
            className="flex w-[138px] shrink-0 flex-col justify-between border-r px-2.5 py-3"
            style={{ borderColor: 'var(--border)' }}
          >
            <div
              role="tablist"
              aria-orientation="vertical"
              aria-label={ariaLabel}
              className="flex flex-col gap-1"
            >
              {sections.map((section, idx) => {
                const isActive = section.id === activeSection?.id;
                const sTabId = `${layoutIdPrefix}-tab-${section.id}`;
                const sPanelId = `${layoutIdPrefix}-panel-${section.id}`;
                return (
                  <button
                    key={section.id}
                    ref={(el) => {
                      desktopTabRefs.current[idx] = el;
                    }}
                    id={sTabId}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-controls={sPanelId}
                    tabIndex={isActive ? 0 : -1}
                    onClick={() => onChange(section.id)}
                    onKeyDown={(e) => handleTabKeyDown(e, idx, true)}
                    className="relative flex h-9 w-full items-center gap-2 rounded-xl px-2.5 text-left text-xs font-semibold transition-colors motion-reduce:transition-none cursor-pointer select-none before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
                    style={{
                      color: isActive
                        ? 'var(--brand-text, var(--brand))'
                        : 'var(--muted)',
                    }}
                  >
                    {isActive && (
                      <motion.span
                        layoutId={`${layoutIdPrefix}-desktop-pill`}
                        transition={
                          reducedMotion ? { duration: 0.01 } : APPLE_SPRING
                        }
                        className="pointer-events-none absolute inset-0 rounded-xl"
                        style={{
                          background: 'var(--brand-soft)',
                          boxShadow:
                            'inset 0 0 0 1px var(--border, rgba(24,34,53,0.08))',
                        }}
                      />
                    )}
                    {section.icon && (
                      <span
                        className="relative z-10 flex h-4 w-4 shrink-0 items-center justify-center"
                        aria-hidden="true"
                      >
                        {section.icon}
                      </span>
                    )}
                    <span className="relative z-10 min-w-0 flex-1 truncate">
                      {section.label}
                    </span>
                    {section.badge !== undefined && section.badge !== '' ? (
                      <span
                        className="relative z-10 ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-bold leading-none tabular-nums"
                        style={{
                          background: isActive
                            ? 'var(--brand-fill, var(--brand))'
                            : 'var(--subtle)',
                          color: isActive ? '#ffffff' : 'var(--muted)',
                        }}
                      >
                        {section.badge}
                      </span>
                    ) : section.dot ? (
                      <span
                        className="relative z-10 ml-auto h-2 w-2 shrink-0 rounded-full"
                        style={{ background: getDotColor(section.dot) }}
                        aria-hidden="true"
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>

            {railTrailingAction && (
              <div
                className="mt-3 shrink-0 border-t pt-3"
                style={{ borderColor: 'var(--border)' }}
              >
                {railTrailingAction}
              </div>
            )}
          </aside>
        )}

        <div
          ref={desktopViewportRef}
          className={`relative flex ${adaptiveHeight ? 'max-h-full' : ''} min-h-0 min-w-0 flex-1 flex-col justify-start overflow-hidden ${stageClassName}`}
        >
          <AnimatePresence mode="popLayout" initial={false}>
            {activeSection && (
              <motion.div
                key={activeSection.id}
                id={panelId}
                role="tabpanel"
                aria-labelledby={tabId}
                initial={
                  reducedMotion
                    ? { opacity: 0 }
                    : { opacity: 0, y: dir * 8 }
                }
                animate={
                  reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }
                }
                exit={
                  reducedMotion
                    ? { opacity: 0 }
                    : { opacity: 0, y: dir * -8 }
                }
                transition={{
                  duration: reducedMotion ? 0.01 : 0.16,
                  ease: APPLE_EASE,
                }}
                className={`flex h-full min-h-0 w-full flex-col justify-start ${
                  adaptiveHeight
                    ? 'overflow-y-auto overscroll-contain'
                    : 'overflow-hidden'
                }`}
              >
                {adaptiveHeight ? (
                  <div
                    ref={(el) => {
                      if (el) {
                        desktopMeasureRefs.current.set(activeSectionId, el);
                      } else {
                        desktopMeasureRefs.current.delete(activeSectionId);
                      }
                    }}
                    data-adaptive-stage="true"
                    className="flex w-full min-w-0 shrink-0 flex-col justify-start"
                  >
                    {activeSection.content}
                  </div>
                ) : (
                  activeSection.content
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    );
  }

  // Mobile (< 640px): Top-anchored 100%-width single-focus stage + Synchronized Bottom Liquid Glass Rail
  return (
    <div
      className={`flex ${adaptiveHeight ? 'max-h-full flex-1' : 'flex-1'} min-h-0 w-full flex-col overflow-hidden`}
    >
      {/* Continuous GPU-accelerated stage track (imperative transform only — zero mid-drag overwrite) */}
      <div
        ref={viewportRef}
        data-section-rail-stage={stageSwipeAllowed ? 'horizontal' : undefined}
        className={`relative flex min-h-0 w-full ${adaptiveHeight ? 'shrink' : 'flex-1'} flex-col justify-start overflow-hidden overscroll-x-contain`}
        style={{ touchAction: stageSwipeAllowed ? 'pan-y' : 'auto' }}
        onTouchStart={handleStageTouchStart}
        onTouchMove={handleStageTouchMove}
        onTouchEnd={handleStageTouchEnd}
        onTouchCancel={handleStageTouchEnd}
      >
        <div
          ref={trackRef}
          className={`flex h-full min-h-0 w-full ${adaptiveHeight ? 'items-start' : 'items-stretch'} will-change-transform`}
        >
          {sections.map((section, idx) => {
            const isActive = idx === activeIndex;
            const sTabId = `${layoutIdPrefix}-mtab-${section.id}`;
            const sPanelId = `${layoutIdPrefix}-mpanel-${section.id}`;
            return (
              <div
                key={section.id}
                id={sPanelId}
                role="tabpanel"
                aria-labelledby={sTabId}
                aria-hidden={!isActive}
                inert={!isActive}
                className={`flex h-full min-h-0 w-full min-w-0 shrink-0 flex-col justify-start ${
                  adaptiveHeight || scrollPanels
                    ? 'overflow-y-auto overscroll-contain'
                    : 'overflow-hidden'
                } ${stageClassName}`}
              >
                {adaptiveHeight ? (
                  <div
                    ref={(el) => {
                      slideMeasureRefs.current[idx] = el;
                    }}
                    data-adaptive-stage="true"
                    className="flex w-full min-w-0 shrink-0 flex-col justify-start"
                  >
                    {section.content}
                  </div>
                ) : hasNaturalHeightReporter ? (
                  <div
                    ref={(el) => {
                      slideMeasureRefs.current[idx] = fillSectionSet.has(
                        section.id
                      )
                        ? null
                        : el;
                    }}
                    className={
                      fillSectionSet.has(section.id)
                        ? 'flex h-full min-h-0 w-full min-w-0 flex-1 flex-col justify-start'
                        : 'flex w-full min-w-0 shrink-0 flex-col justify-start'
                    }
                  >
                    {section.content}
                  </div>
                ) : (
                  section.content
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Bottom Floating Liquid Glass Thumb Rail with 120Hz horizontal-only oval lens + dual-layer clip-path reveal */}
      {(showRail || railTrailingAction) && (
        <div
          data-section-rail-bar="true"
          className="shrink-0 px-3 pt-1.5 pb-[max(0.5rem,calc(env(safe-area-inset-bottom)*0.55+0.2rem))]"
          style={{ background: 'var(--sheet-surface, var(--card))' }}
        >
          <div className="flex items-center gap-2">
            {showRail && (
              <div
                ref={mobileRailRef}
                data-no-swipe="true"
                onTouchStart={handleMobileRailTouchStart}
                onTouchMove={handleMobileRailTouchMove}
                onTouchEnd={handleMobileRailTouchEnd}
                onTouchCancel={handleMobileRailTouchEnd}
                onPointerDown={handleMobileRailPointerDown}
                onPointerMove={handleMobileRailPointerMove}
                onPointerUp={handleMobileRailPointerUp}
                onPointerCancel={handleMobileRailPointerUp}
                onDragStart={(e) => e.preventDefault()}
                className="apple-glass relative isolate min-w-0 flex-1 rounded-full p-1 select-none"
                style={{ touchAction: 'none' }}
              >
                <div
                  ref={mobileRailTrackRef}
                  role="tablist"
                  aria-orientation="horizontal"
                  aria-label={ariaLabel}
                  className="relative grid w-full"
                  style={{
                    gridTemplateColumns: `repeat(${sections.length}, minmax(0, 1fr))`,
                  }}
                >
                  {/* Layer 1: Interactive base tab buttons (neutral muted icons & labels at z-[1], right-offset badges unclipped at z-[4]) */}
                  {sections.map((section, idx) => {
                    const isActive = section.id === activeSection?.id;
                    const sTabId = `${layoutIdPrefix}-mtab-${section.id}`;
                    const sPanelId = `${layoutIdPrefix}-mpanel-${section.id}`;
                    const hasBadge =
                      section.badge !== undefined && section.badge !== '';
                    return (
                      <button
                        key={section.id}
                        ref={(el) => {
                          mobileTabRefs.current[idx] = el;
                        }}
                        id={sTabId}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        aria-controls={sPanelId}
                        aria-label={
                          hasBadge
                            ? `${section.label} ${section.badge}`
                            : section.label
                        }
                        tabIndex={isActive ? 0 : -1}
                        onClick={() => {
                          if (
                            performance.now() <
                            railScrubRef.current.suppressClickUntil
                          ) {
                            return;
                          }
                          onChange(section.id);
                        }}
                        onKeyDown={(e) => handleTabKeyDown(e, idx, false)}
                        className="relative flex h-10 min-w-0 flex-col items-center justify-center gap-0.5 rounded-full border-0 bg-transparent px-1.5 py-0.5 cursor-pointer"
                        style={{ color: 'var(--muted)' }}
                      >
                        <span className="relative flex h-4 w-4 items-center justify-center">
                          {section.icon && (
                            <span
                              className="relative z-[1] flex h-4 w-4 items-center justify-center"
                              aria-hidden="true"
                            >
                              {section.icon}
                            </span>
                          )}
                          {hasBadge ? (
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute left-[calc(100%+2px)] -top-1.5 z-[4] inline-flex h-[16px] min-w-[16px] items-center justify-center rounded-full px-1 text-[11px] font-bold leading-none tabular-nums scale-[0.86] origin-left"
                              style={
                                isActive
                                  ? {
                                      background:
                                        'var(--brand-fill, var(--brand))',
                                      color: '#ffffff',
                                      boxShadow: '0 0 0 1.5px var(--card)',
                                    }
                                  : {
                                      background: 'var(--subtle)',
                                      color: 'var(--ink)',
                                      border: '1px solid var(--border)',
                                      boxShadow: '0 0 0 1.5px var(--card)',
                                    }
                              }
                            >
                              {section.badge}
                            </span>
                          ) : section.dot ? (
                            <span
                              className="pointer-events-none absolute left-[calc(100%+2px)] -top-0.5 z-[4] h-2 w-2 rounded-full"
                              style={{
                                background: getDotColor(section.dot),
                                boxShadow: '0 0 0 1.5px var(--card)',
                              }}
                              aria-hidden="true"
                            />
                          ) : null}
                        </span>
                        <span className="relative z-[1] max-w-full truncate text-[11px] font-semibold leading-tight">
                          {section.label}
                        </span>
                      </button>
                    );
                  })}

                  {/* Layer 2: Synchronized 120Hz Liquid Glass oval lens (strictly 1D horizontal X-axis transform) */}
                  <span
                    ref={mobilePillRef}
                    aria-hidden="true"
                    data-dragging="false"
                    className="liquid-glass-lens pointer-events-none absolute inset-y-0 left-0 z-[2] rounded-full will-change-transform"
                  />

                  {/* Layer 3: Clipped Active Overlay — identical aligned grid glowing brand accent inside the live oval lens */}
                  <div
                    ref={mobileOverlayRef}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 z-[3] grid w-full"
                    style={{
                      gridTemplateColumns: `repeat(${sections.length}, minmax(0, 1fr))`,
                      color: 'var(--brand-text, var(--brand))',
                    }}
                  >
                    {sections.map((section) => (
                      <div
                        key={section.id}
                        className="flex h-10 min-w-0 flex-col items-center justify-center gap-0.5 px-1.5 py-0.5"
                      >
                        <span className="flex h-4 w-4 items-center justify-center">
                          {section.icon}
                        </span>
                        <span className="max-w-full truncate text-[11px] font-semibold leading-tight">
                          {section.label}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {railTrailingAction && (
              <div className="shrink-0">{railTrailingAction}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * BoundedPageDeck<T> — Zero-vertical-scroll bounded pagination deck with
 * continuous GPU horizontal track & whisper-thin Apple UIPageControl capsule
 * ========================================================================== */

export interface BoundedPageDeckProps<T> {
  items: T[];
  renderItem: (item: T, index: number) => ReactNode;
  getKey: (item: T, index: number) => string;
  maxItemsPerPage?: number;
  largeFontMaxItemsPerPage?: number;
  allowHorizontalSwipe?: boolean;
  freezeOnFocus?: boolean;
  emptyState?: ReactNode;
  ariaLabel: string;
  pageIndex?: number;
  onPageIndexChange?: (idx: number) => void;
  /** Reports computed total page count whenever pagination changes */
  onTotalPagesChange?: (totalPages: number) => void;
  /** Reports computed items-per-page count whenever viewport or detent size changes */
  onItemsPerPageChange?: (itemsPerPage: number) => void;
  /**
   * Derive page height budget from viewport height instead of self-measuring `offsetHeight`.
   * Use when the deck sits inside a scrollable panel without a fixed flex-1 height constraint
   * so shrinking page count never triggers a ResizeObserver oscillation loop.
   */
  useViewportBudget?: boolean;
  /** Optional estimated row height in px used with ResizeObserver (default 68) */
  estimatedItemHeight?: number;
  /** Optional Tailwind gap class between rows on a page (default 'gap-2') */
  itemGapClassName?: string;
  /**
   * Optional mobile sheet ceiling height (e.g. `Math.round(vh * largeRatio)`).
   * When provided inside a bottom sheet dialog, `BoundedPageDeck` derives the invariant
   * non-deck chrome overhead (`sheetH - deckH`), packs items by their real measured DOM
   * heights against `sheetMaxHeightPx - overhead`, and reports `onIdealSheetHeightChange`
   * so the sheet hugs the tallest packed page with zero dead void and zero oscillation.
   */
  sheetMaxHeightPx?: number;
  /** Reports exact content-fitted sheet height (px) whenever packed page height changes */
  onIdealSheetHeightChange?: (idealSheetHeightPx: number) => void;
  /** Optional primitive signature for row attributes that affect height without changing keys */
  contentSignature?: string;
  /** Optional wrapper className */
  className?: string;
}

function measureDeckSheetOverhead(
  deckEl: HTMLElement,
  sheetEl: HTMLElement
): number {
  const sheetRect = sheetEl.getBoundingClientRect();
  const deckRect = deckEl.getBoundingClientRect();

  // Fast exact identity whenever deckEl sits cleanly inside the flex-1 sheet viewport
  if (
    sheetRect.height > 80 &&
    deckRect.height >= 24 &&
    deckRect.bottom <= sheetRect.bottom + 2
  ) {
    return Math.max(0, Math.round(sheetRect.height - deckRect.height));
  }

  // Fallback for collapsed inactive tabs: top offset + bottom siblings + rail bar
  const topUsed = Math.max(0, Math.round(deckRect.top - sheetRect.top));
  const railBar = sheetEl.querySelector(
    '[data-section-rail-bar="true"]'
  ) as HTMLElement | null;
  const railH = railBar ? railBar.offsetHeight : 76;

  let bottomSiblingsH = 0;
  let cur: HTMLElement | null = deckEl;
  while (cur && cur !== sheetEl && cur.getAttribute('role') !== 'tabpanel') {
    let next = cur.nextElementSibling as HTMLElement | null;
    while (next) {
      bottomSiblingsH += next.offsetHeight + 8;
      next = next.nextElementSibling as HTMLElement | null;
    }
    cur = cur.parentElement;
  }

  return Math.ceil(topUsed + railH + bottomSiblingsH + 10);
}

export function BoundedPageDeck<T>({
  items,
  renderItem,
  getKey,
  maxItemsPerPage = 5,
  largeFontMaxItemsPerPage,
  allowHorizontalSwipe = false,
  freezeOnFocus = true,
  emptyState,
  ariaLabel,
  pageIndex: controlledPageIndex,
  onPageIndexChange,
  onTotalPagesChange,
  onItemsPerPageChange,
  useViewportBudget = false,
  estimatedItemHeight = 68,
  itemGapClassName = 'gap-2',
  sheetMaxHeightPx,
  onIdealSheetHeightChange,
  contentSignature,
  className = '',
}: BoundedPageDeckProps<T>) {
  const reducedMotion = useReducedMotion();
  const isLargeFont = useIsLargeFont();

  const deckRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<Array<HTMLDivElement | null>>([]);
  const itemNodeRefs = useRef<Array<HTMLDivElement | null>>([]);
  const scrubberRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const scrubRafRef = useRef<number | null>(null);
  const deckInitializedRef = useRef(false);
  const lastMeasuredWidthRef = useRef<number>(0);
  const onIdealSheetHeightChangeRef = useRef(onIdealSheetHeightChange);
  onIdealSheetHeightChangeRef.current = onIdealSheetHeightChange;

  const isInputFocusedRef = useRef(false);
  const [measuredHeight, setMeasuredHeight] = useState<number>(0);
  const [deckWidthTick, setDeckWidthTick] = useState(0);
  const [detentSettleTick, setDetentSettleTick] = useState(0);
  const [packedState, setPackedState] = useState<{
    sig: string;
    itemsSig: string;
    slices: PackedPageSlice[];
    singleItemOverflow: boolean;
  } | null>(null);

  const baseMax = isLargeFont
    ? Math.max(1, largeFontMaxItemsPerPage ?? Math.max(1, maxItemsPerPage - 1))
    : Math.max(1, maxItemsPerPage);

  const rowEst = Math.max(
    40,
    Math.round(estimatedItemHeight * (isLargeFont ? 1.18 : 1))
  );
  const pagerReservePx = isLargeFont ? 50 : 40;
  const gapPx = itemGapClassName === 'gap-1.5' ? 6 : 8;

  const hasSheetCeiling =
    typeof sheetMaxHeightPx === 'number' &&
    Number.isFinite(sheetMaxHeightPx) &&
    sheetMaxHeightPx > 0 &&
    !useViewportBudget;

  // Stable primitive signature so inline-created item arrays never trigger spurious resets/loops
  const itemsSignature = items
    .map((item, idx) => getKey(item, idx))
    .join('\u0000');

  const measureDeckHeightRef = useRef<(() => void) | null>(null);

  // Track available deck dimensions (and width changes that affect wrapped member chips)
  // synchronously on frame 1 and after dual-detent height settles.
  useLayoutEffect(() => {
    const el = deckRef.current;
    if (!el) return;

    const inAdaptiveStage =
      useViewportBudget || Boolean(el.closest('[data-adaptive-stage="true"]'));

    const computeCapacity = (h: number): number => {
      if (h <= 0) return baseMax;
      const totalNoPager =
        items.length * rowEst + Math.max(0, items.length - 1) * gapPx;
      if (items.length <= baseMax && totalNoPager <= h) {
        return baseMax;
      }
      const usable = Math.max(rowEst, h - pagerReservePx);
      return Math.max(
        1,
        Math.min(baseMax, Math.floor((usable + gapPx) / (rowEst + gapPx)))
      );
    };

    const measure = () => {
      if (freezeOnFocus && isInputFocusedRef.current) return;
      const w = Math.round(el.clientWidth);
      if (w > 0 && Math.abs(w - lastMeasuredWidthRef.current) >= 4) {
        lastMeasuredWidthRef.current = w;
        setDeckWidthTick((t) => t + 1);
      }

      const detentSheetEl = (el.closest('[data-sheet-detent]') ??
        el.closest('[role="dialog"]')) as HTMLElement | null;
      const isDraggingOrAnimating = Boolean(
        el.closest('[data-sheet-dragging="true"], [data-sheet-animating="true"]')
      );

      let nextH = 0;
      if (inAdaptiveStage) {
        const hasSheetDetentHeight =
          detentSheetEl &&
          (detentSheetEl.hasAttribute('data-sheet-detent') ||
            Boolean(detentSheetEl.style.height));
        if (hasSheetDetentHeight && detentSheetEl) {
          const sheetH =
            Number.parseFloat(detentSheetEl.style.height) ||
            detentSheetEl.getBoundingClientRect().height;
          const railBar = detentSheetEl.querySelector(
            '[data-section-rail-bar="true"]'
          ) as HTMLElement | null;
          const railH = railBar ? railBar.offsetHeight : 76;
          const topUsed = Math.max(
            0,
            el.getBoundingClientRect().top -
              detentSheetEl.getBoundingClientRect().top
          );
          const overhead =
            topUsed > 60
              ? Math.ceil(topUsed + railH + 12)
              : isLargeFont
                ? 390
                : 270;
          nextH = Math.max(120, Math.floor(sheetH - overhead));
        } else {
          const vh = typeof window !== 'undefined' ? window.innerHeight : 844;
          nextH = Math.max(220, Math.floor(vh * 0.52));
        }
      } else if (hasSheetCeiling && detentSheetEl) {
        const overhead = measureDeckSheetOverhead(el, detentSheetEl);
        nextH = Math.max(120, Math.floor(sheetMaxHeightPx! - overhead));
      } else {
        nextH = el.offsetHeight;
      }

      if (nextH <= 0) return;

      setMeasuredHeight((prev) => {
        if (prev <= 0) return nextH;
        if (isDraggingOrAnimating) {
          return computeCapacity(prev) !== computeCapacity(nextH) ? nextH : prev;
        }
        return Math.abs(prev - nextH) >= 8 ? nextH : prev;
      });
    };

    const onDetentSettled = () => {
      measure();
      setDetentSettleTick((t) => t + 1);
    };

    measureDeckHeightRef.current = measure;
    measure();
    const ro =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (inAdaptiveStage) {
      const detentSheetEl = (el.closest('[data-sheet-detent]') ??
        el.closest('[role="dialog"]')) as HTMLElement | null;
      if (detentSheetEl) {
        ro?.observe(detentSheetEl);
      }
      ro?.observe(el);
      if (typeof window !== 'undefined') {
        window.addEventListener('resize', measure);
        window.addEventListener(SHEET_DETENT_SETTLED_EVENT, onDetentSettled);
      }
      return () => {
        if (measureDeckHeightRef.current === measure) {
          measureDeckHeightRef.current = null;
        }
        ro?.disconnect();
        if (typeof window !== 'undefined') {
          window.removeEventListener('resize', measure);
          window.removeEventListener(
            SHEET_DETENT_SETTLED_EVENT,
            onDetentSettled
          );
        }
      };
    }

    ro?.observe(el);
    if (hasSheetCeiling) {
      const detentSheetEl = (el.closest('[data-sheet-detent]') ??
        el.closest('[role="dialog"]')) as HTMLElement | null;
      if (detentSheetEl) {
        ro?.observe(detentSheetEl);
      }
    }
    if (typeof window !== 'undefined') {
      window.addEventListener(SHEET_DETENT_SETTLED_EVENT, onDetentSettled);
    }
    return () => {
      if (measureDeckHeightRef.current === measure) {
        measureDeckHeightRef.current = null;
      }
      ro?.disconnect();
      if (typeof window !== 'undefined') {
        window.removeEventListener(SHEET_DETENT_SETTLED_EVENT, onDetentSettled);
      }
    };
  }, [
    baseMax,
    freezeOnFocus,
    gapPx,
    hasSheetCeiling,
    isLargeFont,
    items.length,
    pagerReservePx,
    rowEst,
    sheetMaxHeightPx,
    useViewportBudget,
  ]);

  // Initial estimated packing (used only on pre-measurement Frame 1 or when items length changes)
  const fallbackPacked = useMemo(() => {
    if (items.length === 0) {
      return {
        pages: [] as PackedPageSlice[],
        maxPageContentHeight: 0,
        idealDeckHeight: 0,
        singleItemOverflow: false,
      };
    }
    const estAvail =
      measuredHeight > 0
        ? measuredHeight
        : hasSheetCeiling
          ? Math.max(140, Math.floor(sheetMaxHeightPx! - (isLargeFont ? 320 : 270)))
          : 360;
    const estHeights = new Array<number>(items.length).fill(rowEst);
    return packBoundedPagesByHeight({
      itemHeights: estHeights,
      gapPx,
      availableHeight: estAvail,
      pagerReservePx,
      maxItemsPerPage: baseMax,
      balanceTwoPageOrphan: true,
    });
  }, [
    baseMax,
    gapPx,
    hasSheetCeiling,
    isLargeFont,
    items.length,
    measuredHeight,
    pagerReservePx,
    rowEst,
    sheetMaxHeightPx,
  ]);

  const rawActiveSlices: PackedPageSlice[] =
    packedState &&
    packedState.itemsSig === itemsSignature &&
    packedState.slices.length > 0 &&
    packedState.slices[packedState.slices.length - 1]!.end === items.length
      ? packedState.slices
      : fallbackPacked.pages;

  const singleItemOverflow =
    packedState && packedState.itemsSig === itemsSignature
      ? packedState.singleItemOverflow
      : fallbackPacked.singleItemOverflow;

  // Freeze effective page slices while an input inside the deck has focus
  const frozenSlicesRef = useRef<PackedPageSlice[]>(rawActiveSlices);
  const canReuseFrozen =
    freezeOnFocus &&
    isInputFocusedRef.current &&
    frozenSlicesRef.current.length > 0 &&
    frozenSlicesRef.current[frozenSlicesRef.current.length - 1]!.end ===
      items.length;
  if (!canReuseFrozen) {
    frozenSlicesRef.current = rawActiveSlices;
  }
  const effectiveSlices = frozenSlicesRef.current;

  const pages = useMemo<Array<{ items: T[]; startIndex: number }>>(() => {
    if (items.length === 0) return [];
    return effectiveSlices.map((slice) => ({
      items: items.slice(slice.start, slice.end),
      startIndex: slice.start,
    }));
  }, [effectiveSlices, items]);

  const itemsPerPage = pages[0]?.items.length ?? baseMax;
  const totalPages = pages.length;

  const [internalPageIndex, setInternalPageIndex] = useState(0);
  const rawPageIndex =
    controlledPageIndex !== undefined ? controlledPageIndex : internalPageIndex;
  const safePageIndex =
    totalPages > 0 ? Math.max(0, Math.min(totalPages - 1, rawPageIndex)) : 0;

  // Pre-paint real DOM item measurement & variable-height greedy packing:
  // measures EVERY rendered item's true pixel height in a single synchronous layout pass,
  // packs each page to maximum natural density with zero clipping and zero worst-page penalty,
  // and reports exact content-fitted sheet height to parent modals.
  useLayoutEffect(() => {
    slideRefs.current.length = pages.length;
    itemNodeRefs.current.length = items.length;
    if (freezeOnFocus && isInputFocusedRef.current) return;
    const deckEl = deckRef.current;
    if (!deckEl) return;
    if (deckEl.closest('[data-sheet-dragging="true"]')) {
      return;
    }
    const alreadyMeasuredCurrentItems =
      packedState !== null && packedState.itemsSig === itemsSignature;
    if (
      alreadyMeasuredCurrentItems &&
      deckEl.closest('[data-sheet-animating="true"]')
    ) {
      return;
    }

    const detentSheetEl = (deckEl.closest('[data-sheet-detent]') ??
      deckEl.closest('[role="dialog"]')) as HTMLElement | null;

    let nonDeckH: number | null = null;
    let budgetH = 0;

    if (hasSheetCeiling && detentSheetEl) {
      nonDeckH = measureDeckSheetOverhead(deckEl, detentSheetEl);
      budgetH = Math.max(120, Math.floor(sheetMaxHeightPx! - nonDeckH));
    } else {
      budgetH =
        measuredHeight > 0
          ? measuredHeight
          : Math.max(120, deckEl.clientHeight || 360);
    }

    if (items.length === 0) {
      setPackedState((prev) => (prev === null ? prev : null));
      if (
        onIdealSheetHeightChangeRef.current &&
        hasSheetCeiling &&
        nonDeckH !== null
      ) {
        const emptyNode = deckEl.firstElementChild as HTMLElement | null;
        const emptyH = emptyNode
          ? Math.ceil(emptyNode.getBoundingClientRect().height)
          : 78;
        const nextIdeal = Math.min(
          sheetMaxHeightPx!,
          Math.round(nonDeckH + Math.max(56, emptyH) + 6)
        );
        onIdealSheetHeightChangeRef.current(nextIdeal);
      }
      return;
    }

    const heights: number[] = new Array(items.length);
    for (let i = 0; i < items.length; i += 1) {
      const node = itemNodeRefs.current[i];
      const rectH = node ? Math.ceil(node.getBoundingClientRect().height) : 0;
      heights[i] = rectH > 0 ? rectH : rowEst;
    }

    const packed = packBoundedPagesByHeight({
      itemHeights: heights,
      gapPx,
      availableHeight: budgetH,
      pagerReservePx,
      maxItemsPerPage: baseMax,
      balanceTwoPageOrphan: true,
    });
    const nextSig = getPackedPagesSignature(packed.pages);

    setPackedState((prev) => {
      if (
        prev &&
        prev.sig === nextSig &&
        prev.itemsSig === itemsSignature &&
        prev.singleItemOverflow === packed.singleItemOverflow
      ) {
        return prev;
      }
      return {
        sig: nextSig,
        itemsSig: itemsSignature,
        slices: packed.pages,
        singleItemOverflow: packed.singleItemOverflow,
      };
    });

    if (
      onIdealSheetHeightChangeRef.current &&
      hasSheetCeiling &&
      nonDeckH !== null
    ) {
      const clampedPageIdx = Math.max(
        0,
        Math.min(packed.pages.length - 1, safePageIndex)
      );
      const activePageH =
        packed.pages[clampedPageIdx]?.contentHeight ??
        packed.maxPageContentHeight;
      const activeIdealDeckH =
        packed.pages.length > 1 ? activePageH + pagerReservePx : activePageH;
      const nextIdeal = Math.min(
        sheetMaxHeightPx!,
        Math.round(nonDeckH + activeIdealDeckH)
      );
      onIdealSheetHeightChangeRef.current(nextIdeal);
    }
  }, [
    baseMax,
    contentSignature,
    deckWidthTick,
    detentSettleTick,
    freezeOnFocus,
    gapPx,
    hasSheetCeiling,
    items.length,
    itemsSignature,
    measuredHeight,
    packedState,
    pagerReservePx,
    pages.length,
    rowEst,
    safePageIndex,
    sheetMaxHeightPx,
  ]);

  const needsCompactScrollFallback =
    singleItemOverflow ||
    (measuredHeight > 0 && measuredHeight < rowEst + pagerReservePx);

  const pagesSig = getPackedPagesSignature(effectiveSlices);
  const prevPagesSigRef = useRef(pagesSig);
  const prevRawPageIndexRef = useRef(rawPageIndex);
  const anchorItemIndexRef = useRef(0);

  const setPage = useCallback(
    (nextIdx: number) => {
      if (totalPages <= 0) return;
      const clamped = Math.max(0, Math.min(totalPages - 1, nextIdx));
      if (pages[clamped]) {
        anchorItemIndexRef.current = pages[clamped]!.startIndex;
      }
      if (controlledPageIndex === undefined) {
        setInternalPageIndex(clamped);
      }
      if (clamped !== safePageIndex) {
        onPageIndexChange?.(clamped);
      }
    },
    [controlledPageIndex, onPageIndexChange, pages, safePageIndex, totalPages]
  );

  // Single atomic effect: honor explicit caller page jumps, preserve anchor item across
  // variable-height re-packs, and clamp safely when items shrink.
  useEffect(() => {
    const prevSig = prevPagesSigRef.current;
    const sigChanged = prevSig !== pagesSig;
    const rawChanged = prevRawPageIndexRef.current !== rawPageIndex;
    prevPagesSigRef.current = pagesSig;
    prevRawPageIndexRef.current = rawPageIndex;

    if (freezeOnFocus && isInputFocusedRef.current) return;
    if (totalPages <= 0) return;

    if (rawChanged) {
      const clamped = Math.max(0, Math.min(totalPages - 1, rawPageIndex));
      if (pages[clamped]) {
        anchorItemIndexRef.current = pages[clamped]!.startIndex;
      }
      if (clamped !== rawPageIndex) {
        if (controlledPageIndex === undefined) {
          setInternalPageIndex(clamped);
        }
        onPageIndexChange?.(clamped);
      }
      return;
    }

    if (sigChanged) {
      const nextPage = findPageIndexForItem(
        effectiveSlices,
        anchorItemIndexRef.current
      );
      if (pages[nextPage]) {
        anchorItemIndexRef.current = pages[nextPage]!.startIndex;
      }
      if (nextPage !== rawPageIndex) {
        if (controlledPageIndex === undefined) {
          setInternalPageIndex(nextPage);
        }
        onPageIndexChange?.(nextPage);
      }
      return;
    }

    if (rawPageIndex >= totalPages) {
      const clamped = totalPages - 1;
      if (pages[clamped]) {
        anchorItemIndexRef.current = pages[clamped]!.startIndex;
      }
      if (controlledPageIndex === undefined) {
        setInternalPageIndex(clamped);
      }
      onPageIndexChange?.(clamped);
    } else if (pages[safePageIndex]) {
      anchorItemIndexRef.current = pages[safePageIndex]!.startIndex;
    }
  }, [
    controlledPageIndex,
    effectiveSlices,
    freezeOnFocus,
    onPageIndexChange,
    pages,
    pagesSig,
    rawPageIndex,
    safePageIndex,
    totalPages,
  ]);

  // GPU 1:1 horizontal swipe state (when allowHorizontalSwipe is true)
  const gestureRef = useRef({
    active: false,
    touchId: -1,
    axisLock: null as 'x' | 'y' | null,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastTime: 0,
    velocityX: 0,
    rawDx: 0,
    pendingDx: 0,
  });

  const deckSuppressClickUntilRef = useRef(0);
  const mouseGestureRef = useRef({
    active: false,
    pointerId: -1,
    captured: false,
    axisLock: null as 'x' | 'y' | null,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastTime: 0,
    velocityX: 0,
    rawDx: 0,
  });
  const wheelGestureRef = useRef({
    acc: 0,
    lockedDir: 0 as -1 | 0 | 1,
    lastAbs: 0,
    lastEventTs: 0,
    lastStepTs: 0,
  });
  const wheelDeckStateRef = useRef({
    safePageIndex,
    totalPages,
    needsCompactScrollFallback,
    setPage,
  });
  wheelDeckStateRef.current = {
    safePageIndex,
    totalPages,
    needsCompactScrollFallback,
    setPage,
  };

  useEffect(() => {
    onTotalPagesChange?.(totalPages);
  }, [onTotalPagesChange, totalPages]);

  useEffect(() => {
    onItemsPerPageChange?.(itemsPerPage);
  }, [itemsPerPage, onItemsPerPageChange]);

  // Apple UIPageControl capsule tap & horizontal scrub state (prevents duplicate touch + click double-fire)
  const touchHandledUntilRef = useRef(0);
  const capsuleScrubRef = useRef({
    active: false,
    moved: false,
    isMouse: false,
    startX: 0,
    pendingProgress: safePageIndex,
    targetPage: safePageIndex,
    suppressMouseClickUntil: 0,
  });

  const settleTransition = reducedMotion ? 'none' : IOS_SETTLE_TRANSITION;

  const applyDeckPosition = useCallback(
    (targetIdx: number, animate: boolean) => {
      const track = trackRef.current;
      if (!track) return;
      const targetTransform = `translate3d(${-targetIdx * 100}%, 0, 0)`;
      if (!animate || track.style.transform !== targetTransform) {
        track.style.transition = animate ? settleTransition : 'none';
        track.style.transform = targetTransform;
      }
    },
    [settleTransition]
  );

  // Purely imperative GPU track positioning (never overwritten by JSX style prop mid-drag)
  useLayoutEffect(() => {
    if (items.length === 0) {
      deckInitializedRef.current = false;
      return;
    }
    if (
      gestureRef.current.axisLock === 'x' ||
      mouseGestureRef.current.axisLock === 'x' ||
      capsuleScrubRef.current.moved
    ) {
      return;
    }
    if (!deckInitializedRef.current) {
      applyDeckPosition(safePageIndex, false);
      deckInitializedRef.current = true;
    } else {
      applyDeckPosition(safePageIndex, true);
    }
  }, [applyDeckPosition, items.length, safePageIndex]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
      if (scrubRafRef.current !== null) {
        window.cancelAnimationFrame(scrubRafRef.current);
      }
    };
  }, []);

  const flushDeckDrag = useCallback(() => {
    rafRef.current = null;
    const track = trackRef.current;
    if (!track) return;
    const offset = gestureRef.current.pendingDx;
    track.style.transition = 'none';
    track.style.transform = `translate3d(calc(${-safePageIndex * 100}% + ${offset}px), 0, 0)`;
  }, [safePageIndex]);

  const flushCapsuleScrub = useCallback(() => {
    scrubRafRef.current = null;
    const track = trackRef.current;
    if (!track) return;
    const progress = capsuleScrubRef.current.pendingProgress;
    track.style.transition = 'none';
    track.style.transform = `translate3d(${-progress * 100}%, 0, 0)`;
  }, []);

  useEffect(() => {
    if (allowHorizontalSwipe && totalPages > 1) return;
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const g = gestureRef.current;
    const wasDragging = g.axisLock === 'x';
    g.active = false;
    g.touchId = -1;
    g.axisLock = null;
    g.rawDx = 0;
    g.pendingDx = 0;
    g.velocityX = 0;
    if (wasDragging) {
      applyDeckPosition(safePageIndex, true);
    }
  }, [allowHorizontalSwipe, totalPages, safePageIndex, applyDeckPosition]);

  function handleDeckTouchStart(e: TouchEvent<HTMLDivElement>) {
    // Preserve Finger 1's active drag if a stray 2nd finger brushes the screen
    if (e.touches.length > 1 && gestureRef.current.active) return;

    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    gestureRef.current = {
      active: false,
      touchId: -1,
      axisLock: null,
      startX: 0,
      startY: 0,
      lastX: 0,
      lastTime: 0,
      velocityX: 0,
      rawDx: 0,
      pendingDx: 0,
    };

    if (!allowHorizontalSwipe || totalPages <= 1 || e.touches.length !== 1) {
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-no-swipe="true"]')) return;
    if (isFocusedFormControl(target)) return;

    const t = e.touches[0]!;
    gestureRef.current = {
      active: true,
      touchId: t.identifier,
      axisLock: null,
      startX: t.clientX,
      startY: t.clientY,
      lastX: t.clientX,
      lastTime: performance.now(),
      velocityX: 0,
      rawDx: 0,
      pendingDx: 0,
    };
  }

  function handleDeckTouchMove(e: TouchEvent<HTMLDivElement>) {
    const g = gestureRef.current;
    if (!allowHorizontalSwipe || totalPages <= 1 || !g.active) {
      return;
    }
    const t =
      g.touchId !== -1
        ? Array.from(e.touches).find((item) => item.identifier === g.touchId)
        : e.touches.length === 1
          ? e.touches[0]
          : undefined;
    if (!t) return;
    const dx = t.clientX - g.startX;
    const dy = t.clientY - g.startY;

    if (!g.axisLock) {
      if (Math.abs(dx) < 5 && Math.abs(dy) < 5) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.15) {
        g.axisLock = 'y';
        g.active = false;
        return;
      }
      // If nested inside ResponsiveSectionRail stage OR an active swipe-back container
      // and swiping past our boundary, yield cleanly to the outer gesture handler!
      const isNestedInRail = Boolean(
        viewportRef.current?.parentElement?.closest(
          '[data-section-rail-stage="horizontal"]'
        )
      );
      const isNestedInEdgeBack = Boolean(
        viewportRef.current?.parentElement?.closest(
          '[data-edge-swipe-back="true"]'
        )
      );
      const atBoundary =
        (safePageIndex === 0 && dx > 0) ||
        (safePageIndex === totalPages - 1 && dx < 0);
      if (
        (isNestedInRail && atBoundary) ||
        (isNestedInEdgeBack && safePageIndex === 0 && dx > 0)
      ) {
        g.active = false;
        g.axisLock = null;
        return;
      }
      g.axisLock = 'x';
    }

    if (g.axisLock === 'x') {
      e.stopPropagation();
      const now = performance.now();
      const dt = now - g.lastTime;
      if (dt > 0) {
        const instV = (t.clientX - g.lastX) / dt;
        g.velocityX = g.velocityX * 0.35 + instV * 0.65;
        g.lastX = t.clientX;
        g.lastTime = now;
      }
      g.rawDx = dx;
      const vw = viewportRef.current?.clientWidth || 340;
      const atStart = safePageIndex === 0 && dx > 0;
      const atEnd = safePageIndex === totalPages - 1 && dx < 0;
      const resisted = atStart || atEnd ? dx * 0.26 : dx;
      const clamped = Math.max(-vw * 0.94, Math.min(vw * 0.94, resisted));
      g.pendingDx = clamped;
      if (rafRef.current === null) {
        rafRef.current = window.requestAnimationFrame(flushDeckDrag);
      }
    }
  }

  function handleDeckTouchEnd(e: TouchEvent<HTMLDivElement>) {
    const g = gestureRef.current;
    if (!g.active && g.axisLock !== 'x') return;
    if (
      e.type !== 'touchcancel' &&
      e.touches.length > 0 &&
      g.touchId !== -1 &&
      !Array.from(e.changedTouches).some((t) => t.identifier === g.touchId)
    ) {
      return;
    }

    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    let nextIdx = safePageIndex;
    if (g.axisLock === 'x') {
      e.stopPropagation();
      deckSuppressClickUntilRef.current = performance.now() + 360;
      const vw = viewportRef.current?.clientWidth || 340;
      const dx = g.rawDx;
      const vx = g.velocityX;
      const distThreshold = Math.min(44, vw * 0.14);

      const shouldNext =
        (dx <= -distThreshold || (vx < -0.2 && dx < -12)) &&
        safePageIndex < totalPages - 1;
      const shouldPrev =
        (dx >= distThreshold || (vx > 0.2 && dx > 12)) && safePageIndex > 0;

      if (shouldNext) nextIdx = safePageIndex + 1;
      else if (shouldPrev) nextIdx = safePageIndex - 1;

      applyDeckPosition(nextIdx, true);
    }

    g.active = false;
    g.touchId = -1;
    g.axisLock = null;
    g.rawDx = 0;
    g.pendingDx = 0;
    g.velocityX = 0;

    if (nextIdx !== safePageIndex) {
      setPage(nextIdx);
    }
  }

  // Desktop Mouse Click-and-Drag Horizontal Page Swipe (mirrors mobile 1:1 GPU touch paging)
  function handleDeckPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (
      !allowHorizontalSwipe ||
      totalPages <= 1 ||
      e.pointerType !== 'mouse' ||
      e.button !== 0
    ) {
      return;
    }
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        '[data-no-swipe="true"], [data-swipe-row-enabled="true"], input, textarea, select, a'
      )
    ) {
      return;
    }
    if (isFocusedFormControl(target)) return;

    clearBrowserTextSelection();
    if (
      !target?.closest(
        'button, a, input, textarea, select, label, [role="button"], [tabindex]'
      )
    ) {
      e.preventDefault();
    }

    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    mouseGestureRef.current = {
      active: true,
      pointerId: e.pointerId,
      captured: false,
      axisLock: null,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastTime: performance.now(),
      velocityX: 0,
      rawDx: 0,
    };
  }

  function handleDeckPointerMove(e: PointerEvent<HTMLDivElement>) {
    const mg = mouseGestureRef.current;
    if (
      !allowHorizontalSwipe ||
      totalPages <= 1 ||
      !mg.active ||
      e.pointerType !== 'mouse' ||
      mg.pointerId !== e.pointerId
    ) {
      return;
    }
    if (e.buttons !== 1) {
      handleDeckPointerEnd(e);
      return;
    }

    const dx = e.clientX - mg.startX;
    const dy = e.clientY - mg.startY;

    if (!mg.axisLock) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.15) {
        mg.axisLock = 'y';
        mg.active = false;
        return;
      }
      mg.axisLock = 'x';
      beginHorizontalMouseDrag();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
        mg.captured = true;
      } catch {
        // Ignore synthetic events without active pointerId
      }
    }

    if (mg.axisLock === 'x') {
      e.stopPropagation();
      const now = performance.now();
      const dt = now - mg.lastTime;
      if (dt > 0) {
        const instV = (e.clientX - mg.lastX) / dt;
        mg.velocityX = mg.velocityX * 0.35 + instV * 0.65;
        mg.lastX = e.clientX;
        mg.lastTime = now;
      }
      mg.rawDx = dx;
      const vw = viewportRef.current?.clientWidth || 340;
      const atStart = safePageIndex === 0 && dx > 0;
      const atEnd = safePageIndex === totalPages - 1 && dx < 0;
      const resisted = atStart || atEnd ? dx * 0.26 : dx;
      const clamped = Math.max(-vw * 0.94, Math.min(vw * 0.94, resisted));
      gestureRef.current.pendingDx = clamped;
      if (rafRef.current === null) {
        rafRef.current = window.requestAnimationFrame(flushDeckDrag);
      }
    }
  }

  function handleDeckPointerEnd(e: PointerEvent<HTMLDivElement>) {
    const mg = mouseGestureRef.current;
    if (!mg.active && mg.axisLock !== 'x') return;

    if (mg.captured) {
      try {
        if (e.currentTarget.hasPointerCapture(mg.pointerId)) {
          e.currentTarget.releasePointerCapture(mg.pointerId);
        }
      } catch {
        // Ignore release errors
      }
      mg.captured = false;
    }

    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    let nextIdx = safePageIndex;
    if (mg.axisLock === 'x') {
      e.stopPropagation();
      deckSuppressClickUntilRef.current = performance.now() + 360;
      const vw = viewportRef.current?.clientWidth || 340;
      const dx = mg.rawDx;
      const vx = mg.velocityX;
      const distThreshold = Math.min(44, vw * 0.12);

      const shouldNext =
        (dx <= -distThreshold || (vx < -0.2 && dx < -12)) &&
        safePageIndex < totalPages - 1;
      const shouldPrev =
        (dx >= distThreshold || (vx > 0.2 && dx > 12)) && safePageIndex > 0;

      if (shouldNext) nextIdx = safePageIndex + 1;
      else if (shouldPrev) nextIdx = safePageIndex - 1;

      applyDeckPosition(nextIdx, true);
    }

    mg.active = false;
    mg.pointerId = -1;
    mg.axisLock = null;
    mg.rawDx = 0;
    mg.velocityX = 0;
    gestureRef.current.pendingDx = 0;
    endHorizontalMouseDrag();

    if (nextIdx !== safePageIndex) {
      setPage(nextIdx);
    }
  }

  // MacBook / Desktop Trackpad 2-Finger Swipe (deltaX) & Mouse Wheel Paging (deltaY) with Inertia Guard
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || totalPages <= 1) return;

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      const state = wheelDeckStateRef.current;
      if (state.totalPages <= 1) return;

      const target = e.target as HTMLElement | null;
      if (
        target?.closest(
          '[data-no-swipe="true"], textarea, select'
        )
      ) {
        return;
      }
      if (
        typeof document !== 'undefined' &&
        document.activeElement instanceof HTMLInputElement &&
        document.activeElement.type === 'number' &&
        target === document.activeElement
      ) {
        return;
      }

      const useX = Math.abs(e.deltaX) >= Math.abs(e.deltaY);
      if (!useX && state.needsCompactScrollFallback) {
        return;
      }

      const mult = e.deltaMode === 1 ? 28 : e.deltaMode === 2 ? 240 : 1;
      const delta = (useX ? e.deltaX : e.deltaY) * mult;
      if (Math.abs(delta) < 0.6) return;

      // Prevent browser Back/Forward swipe navigation & modal overscroll bounce
      e.preventDefault();
      e.stopPropagation();

      const wg = wheelGestureRef.current;
      const now = performance.now();
      const dir: -1 | 1 = delta > 0 ? 1 : -1;
      const abs = Math.abs(delta);

      if (now - wg.lastEventTs > 140) {
        wg.acc = 0;
        wg.lockedDir = 0;
        wg.lastAbs = 0;
      }
      wg.lastEventTs = now;

      if (wg.lockedDir !== 0) {
        const reversed = dir !== wg.lockedDir;
        const secondDistinctSwipe =
          now - wg.lastStepTs > 130 && abs > Math.max(14, wg.lastAbs * 1.45);
        if (reversed || secondDistinctSwipe) {
          wg.lockedDir = 0;
          wg.acc = 0;
        } else {
          wg.lastAbs = abs;
          return;
        }
      }

      wg.lastAbs = abs;
      wg.acc += delta;

      const threshold = e.deltaMode === 1 || (!useX && abs >= 40) ? 24 : 36;
      if (Math.abs(wg.acc) >= threshold) {
        wg.acc = 0;
        wg.lockedDir = dir;
        wg.lastStepTs = now;
        const nextPage = state.safePageIndex + dir;
        if (nextPage >= 0 && nextPage < state.totalPages) {
          state.setPage(nextPage);
        }
      }
    };

    viewport.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      viewport.removeEventListener('wheel', onWheel);
    };
  }, [totalPages]);

  // Interactive Apple UIPageControl capsule: tap left/right half to step, drag horizontally to scrub
  function resolveCapsuleProgress(clientX: number): number | null {
    const bar = scrubberRef.current;
    if (!bar || totalPages <= 1) return null;
    const rect = bar.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * (totalPages - 1);
  }

  function stepFromTapClientX(clientX: number) {
    const bar = scrubberRef.current;
    if (!bar || totalPages <= 1) return;
    const rect = bar.getBoundingClientRect();
    const midX = rect.left + rect.width / 2;
    if (clientX >= midX) {
      setPage(safePageIndex + 1);
    } else {
      setPage(safePageIndex - 1);
    }
  }

  function handleCapsuleTouchStart(e: TouchEvent<HTMLDivElement>) {
    if (totalPages <= 1 || e.touches.length !== 1) return;
    e.stopPropagation();
    touchHandledUntilRef.current = performance.now() + 500;
    const t = e.touches[0]!;
    capsuleScrubRef.current = {
      active: true,
      moved: false,
      isMouse: false,
      startX: t.clientX,
      pendingProgress: safePageIndex,
      targetPage: safePageIndex,
      suppressMouseClickUntil: 0,
    };
  }

  function handleCapsuleTouchMove(e: TouchEvent<HTMLDivElement>) {
    const s = capsuleScrubRef.current;
    if (!s.active || s.isMouse || e.touches.length !== 1) return;
    e.stopPropagation();
    touchHandledUntilRef.current = performance.now() + 500;
    const t = e.touches[0]!;
    if (!s.moved && Math.abs(t.clientX - s.startX) < 6) return;
    s.moved = true;

    const progress = resolveCapsuleProgress(t.clientX);
    if (progress === null) return;
    s.pendingProgress = progress;
    if (scrubRafRef.current === null) {
      scrubRafRef.current = window.requestAnimationFrame(flushCapsuleScrub);
    }

    const nearest = Math.round(progress);
    s.targetPage = nearest;
    if (nearest !== safePageIndex) {
      setPage(nearest);
    }
  }

  function handleCapsuleTouchEnd(e: TouchEvent<HTMLDivElement>) {
    const s = capsuleScrubRef.current;
    if (!s.active || s.isMouse) return;
    e.stopPropagation();
    touchHandledUntilRef.current = performance.now() + 500;

    if (scrubRafRef.current !== null) {
      window.cancelAnimationFrame(scrubRafRef.current);
      scrubRafRef.current = null;
    }

    const wasMoved = s.moved;
    const targetPage = s.targetPage;
    const startX = s.startX;
    s.active = false;
    s.moved = false;

    if (wasMoved) {
      applyDeckPosition(targetPage, true);
      if (targetPage !== safePageIndex) {
        setPage(targetPage);
      }
    } else {
      const endX = e.changedTouches[0]?.clientX ?? startX;
      stepFromTapClientX(endX);
    }
  }

  function handleCapsulePointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType !== 'mouse' || e.button !== 0 || totalPages <= 1) return;
    capsuleScrubRef.current = {
      active: true,
      moved: false,
      isMouse: true,
      startX: e.clientX,
      pendingProgress: safePageIndex,
      targetPage: safePageIndex,
      suppressMouseClickUntil: 0,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without active pointerId
    }
  }

  function handleCapsulePointerMove(e: PointerEvent<HTMLDivElement>) {
    const s = capsuleScrubRef.current;
    if (!s.active || !s.isMouse || e.pointerType !== 'mouse') return;
    if (!s.moved && Math.abs(e.clientX - s.startX) < 6) return;
    s.moved = true;

    const progress = resolveCapsuleProgress(e.clientX);
    if (progress === null) return;
    s.pendingProgress = progress;
    if (scrubRafRef.current === null) {
      scrubRafRef.current = window.requestAnimationFrame(flushCapsuleScrub);
    }

    const nearest = Math.round(progress);
    s.targetPage = nearest;
    if (nearest !== safePageIndex) {
      setPage(nearest);
    }
  }

  function handleCapsulePointerUp(e: PointerEvent<HTMLDivElement>) {
    const s = capsuleScrubRef.current;
    if (!s.active || !s.isMouse) return;

    if (scrubRafRef.current !== null) {
      window.cancelAnimationFrame(scrubRafRef.current);
      scrubRafRef.current = null;
    }

    const wasMoved = s.moved;
    const targetPage = s.targetPage;
    s.active = false;
    s.moved = false;
    s.isMouse = false;

    if (wasMoved) {
      s.suppressMouseClickUntil = performance.now() + 260;
      applyDeckPosition(targetPage, true);
      if (targetPage !== safePageIndex) {
        setPage(targetPage);
      }
    }
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }
  }

  function handleCapsuleClick(e: React.MouseEvent<HTMLDivElement>) {
    const now = performance.now();
    if (
      now < touchHandledUntilRef.current ||
      now < capsuleScrubRef.current.suppressMouseClickUntil
    ) {
      return;
    }
    stepFromTapClientX(e.clientX);
  }

  function handleScrubberKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setPage(safePageIndex - 1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setPage(safePageIndex + 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      setPage(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setPage(totalPages - 1);
    }
  }

  function handleFocusCapture(e: React.FocusEvent<HTMLDivElement>) {
    if (!freezeOnFocus) return;
    if (
      e.target instanceof HTMLElement &&
      e.target.matches('input, textarea, select')
    ) {
      isInputFocusedRef.current = true;
    }
  }

  function handleBlurCapture(e: React.FocusEvent<HTMLDivElement>) {
    if (!freezeOnFocus) return;
    const related = e.relatedTarget;
    if (
      related instanceof HTMLElement &&
      deckRef.current?.contains(related) &&
      related.matches('input, textarea, select')
    ) {
      return;
    }
    isInputFocusedRef.current = false;
    window.requestAnimationFrame(() => {
      const el = deckRef.current;
      if (!el || isInputFocusedRef.current) return;
      if (useViewportBudget || el.closest('[data-adaptive-stage="true"]')) {
        measureDeckHeightRef.current?.();
        return;
      }
      const h = el.offsetHeight;
      if (h > 0) {
        setMeasuredHeight((prev) => (Math.abs(prev - h) >= 8 ? h : prev));
      }
    });
  }

  if (items.length === 0) {
    return (
      <div
        ref={deckRef}
        className={`flex h-full min-h-0 w-full flex-col justify-start ${className}`}
      >
        {emptyState ?? (
          <div
            className="rounded-2xl px-4 py-8 text-center text-xs"
            style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
          >
            目前沒有項目
          </div>
        )}
      </div>
    );
  }

  const activeMeasuredSliceHeight =
    packedState && packedState.itemsSig === itemsSignature
      ? effectiveSlices[safePageIndex]?.contentHeight
      : undefined;

  return (
    <div
      ref={deckRef}
      role="region"
      aria-label={ariaLabel}
      onFocusCapture={handleFocusCapture}
      onBlurCapture={handleBlurCapture}
      className={`kairos-no-select select-none flex h-full min-h-0 w-full flex-col justify-start overflow-hidden ${className}`}
    >
      {/* Always-mounted continuous GPU horizontal track with 24px inter-page breathing whitespace */}
      <div
        ref={viewportRef}
        className={`relative -mx-3 flex min-h-0 w-[calc(100%+1.5rem)] shrink flex-initial flex-col justify-start ${
          needsCompactScrollFallback
            ? 'overflow-x-hidden overflow-y-auto overscroll-contain'
            : 'overflow-hidden'
        }`}
        style={{
          ...(activeMeasuredSliceHeight &&
          activeMeasuredSliceHeight > 0 &&
          !needsCompactScrollFallback
            ? {
                height: `${activeMeasuredSliceHeight}px`,
                transition: reducedMotion
                  ? 'none'
                  : 'height 220ms cubic-bezier(0.32, 0.72, 0, 1)',
              }
            : {}),
          maxHeight:
            totalPages > 1 ? `calc(100% - ${pagerReservePx}px)` : '100%',
          touchAction:
            allowHorizontalSwipe && totalPages > 1 ? 'pan-y' : 'auto',
        }}
        onDragStart={
          allowHorizontalSwipe ? (e) => e.preventDefault() : undefined
        }
        onPointerDown={allowHorizontalSwipe ? handleDeckPointerDown : undefined}
        onPointerMove={allowHorizontalSwipe ? handleDeckPointerMove : undefined}
        onPointerUp={allowHorizontalSwipe ? handleDeckPointerEnd : undefined}
        onPointerCancel={
          allowHorizontalSwipe ? handleDeckPointerEnd : undefined
        }
        onTouchStart={allowHorizontalSwipe ? handleDeckTouchStart : undefined}
        onTouchMove={allowHorizontalSwipe ? handleDeckTouchMove : undefined}
        onTouchEnd={allowHorizontalSwipe ? handleDeckTouchEnd : undefined}
        onTouchCancel={allowHorizontalSwipe ? handleDeckTouchEnd : undefined}
        onClickCapture={(e) => {
          if (performance.now() < deckSuppressClickUntilRef.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        <div
          ref={trackRef}
          className="flex w-full items-start will-change-transform"
        >
          {pages.map((page, pIdx) => {
            const isActive = pIdx === safePageIndex;
            return (
              <div
                key={`deck-page-${pIdx}`}
                ref={(node) => {
                  slideRefs.current[pIdx] = node;
                }}
                aria-hidden={!isActive}
                inert={!isActive}
                className={`flex w-full min-w-0 shrink-0 flex-col justify-start px-3 ${itemGapClassName}`}
              >
                {page.items.map((item, localIdx) => {
                  const globalIdx = page.startIndex + localIdx;
                  return (
                    <div
                      key={getKey(item, globalIdx)}
                      ref={(node) => {
                        itemNodeRefs.current[globalIdx] = node;
                      }}
                      className="min-w-0"
                    >
                      {renderItem(item, globalIdx)}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      {/* Centered Apple UIPageControl Pager: tabular counter above 7-dot sliding capsule (zero arrow boxes) */}
      {totalPages > 1 &&
        (() => {
          const MAX_DOTS = 7;
          let windowStart = 0;
          let windowEnd = totalPages - 1;
          if (totalPages > MAX_DOTS) {
            const half = Math.floor(MAX_DOTS / 2);
            windowStart = Math.max(0, safePageIndex - half);
            windowEnd = windowStart + MAX_DOTS - 1;
            if (windowEnd >= totalPages) {
              windowEnd = totalPages - 1;
              windowStart = windowEnd - MAX_DOTS + 1;
            }
          }
          const hasMoreLeft = windowStart > 0;
          const hasMoreRight = windowEnd < totalPages - 1;
          const visibleDotIndices: number[] = [];
          for (let i = windowStart; i <= windowEnd; i++) {
            visibleDotIndices.push(i);
          }

          return (
            <div
              data-no-swipe="true"
              className="mt-1.5 flex shrink-0 items-center justify-center"
            >
              <div
                role="slider"
                tabIndex={0}
                aria-label={`${ariaLabel}頁數切換`}
                aria-valuemin={1}
                aria-valuemax={totalPages}
                aria-valuenow={safePageIndex + 1}
                aria-valuetext={`第 ${safePageIndex + 1} 頁，共 ${totalPages} 頁`}
                onKeyDown={handleScrubberKeyDown}
                onClick={handleCapsuleClick}
                onPointerDown={handleCapsulePointerDown}
                onPointerMove={handleCapsulePointerMove}
                onPointerUp={handleCapsulePointerUp}
                onPointerCancel={handleCapsulePointerUp}
                onTouchStart={handleCapsuleTouchStart}
                onTouchMove={handleCapsuleTouchMove}
                onTouchEnd={handleCapsuleTouchEnd}
                onTouchCancel={handleCapsuleTouchEnd}
                className="inline-flex flex-col items-center gap-1 rounded-xl select-none cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--brand)]"
                style={{ touchAction: 'none' }}
              >
                <span
                  className="text-[11px] font-medium tabular-nums leading-none"
                  style={{ color: 'var(--muted)' }}
                >
                  {safePageIndex + 1} / {totalPages}
                </span>
                <div
                  ref={scrubberRef}
                  aria-hidden="true"
                  className="relative inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-3"
                  style={{
                    background: 'var(--subtle)',
                    border: '1px solid var(--border)',
                  }}
                >
                  {visibleDotIndices.map((idx) => {
                    const active = idx === safePageIndex;
                    const isEdgeShrink =
                      !active &&
                      ((idx === windowStart && hasMoreLeft) ||
                        (idx === windowEnd && hasMoreRight));
                    return (
                      <span
                        key={idx}
                        className={`rounded-full transition-all duration-200 motion-reduce:transition-none ${
                          active
                            ? 'h-[5px] w-3.5'
                            : isEdgeShrink
                              ? 'h-[3.5px] w-[3.5px] opacity-60'
                              : 'h-[5px] w-[5px]'
                        }`}
                        style={{
                          background: active
                            ? 'var(--brand-fill, var(--brand))'
                            : 'var(--grabber)',
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })()}
    </div>
  );
}
