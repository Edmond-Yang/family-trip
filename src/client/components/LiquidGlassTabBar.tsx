import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type JSX,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { prefersReducedMotion } from '../lib/motion';

export interface LiquidGlassTabItem<T extends string = string> {
  id: T;
  label: string;
  icon: ReactNode;
  badge?: string | number;
  dotColor?: string;
  tourId?: string;
}

export interface LiquidGlassTabBarProps<T extends string = string> {
  items: ReadonlyArray<LiquidGlassTabItem<T>>;
  activeId: T;
  onSelect: (id: T) => void;
  ariaLabel: string;
  /** 'dock' = mobile bottom pill (icon above label); 'inline' = iPad & Desktop top pill (icon beside label) */
  variant?: 'dock' | 'inline';
  className?: string;
  disabled?: boolean;
  /** Fires when user begins horizontally dragging the liquid glass oval lens. */
  onScrubStart?: () => void;
  /** Fires imperatively on each drag rAF with continuous tab index progress (0 .. count - 1). */
  onScrubProgress?: (progress: number) => void;
  /** Fires when drag finishes or cancels, reporting target tab id, index, and whether selection commits. */
  onScrubEnd?: (targetId: T, targetIndex: number, committed: boolean) => void;
}

const X_STIFFNESS = 440;
const X_DAMPING = 36;
const SCALE_STIFFNESS = 420;
const SCALE_DAMPING = 32;
const DRAG_THRESHOLD_PX = 8;
const DRAG_LIFT_SCALE = 1.04;
const RUBBER_BAND_FACTOR = 0.16;
const RUBBER_BAND_MAX_PX = 6;
const CATCHUP_RATE = 26;

/**
 * iOS 26 Liquid Glass Tab Bar:
 * - Strictly 1D horizontal-only movement on the X-axis (zero Framer Motion layoutId, zero vertical jump)
 * - Free-drag translucent frosted refractive oval lens via rAF spring physics
 * - Dual-layer dynamic clip-path overlay revealing brand-accent icons & labels strictly inside the live oval lens
 */
export function LiquidGlassTabBar<T extends string = string>({
  items,
  activeId,
  onSelect,
  ariaLabel,
  variant = 'dock',
  className = '',
  disabled = false,
  onScrubStart,
  onScrubProgress,
  onScrubEnd,
}: LiquidGlassTabBarProps<T>): JSX.Element {
  const count = items.length;
  const activeIndex = Math.max(
    0,
    items.findIndex((item) => item.id === activeId)
  );

  const trackRef = useRef<HTMLDivElement | null>(null);
  const lensRef = useRef<HTMLSpanElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Latest prop mirrors so window pointer listeners never read stale closures
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const onScrubStartRef = useRef(onScrubStart);
  onScrubStartRef.current = onScrubStart;
  const onScrubProgressRef = useRef(onScrubProgress);
  onScrubProgressRef.current = onScrubProgress;
  const onScrubEndRef = useRef(onScrubEnd);
  onScrubEndRef.current = onScrubEnd;

  const initializedRef = useRef(false);
  const suppressClickUntilRef = useRef(0);

  // Purely imperative 1D horizontal spring + scale physics state
  const physRef = useRef({
    x: 0,
    vx: 0,
    targetX: 0,
    scale: 1,
    vScale: 0,
    targetScale: 1,
    trackW: 0,
    rafId: null as number | null,
    lastTime: 0,
  });

  // Active pointer drag state
  const dragRef = useRef({
    active: false,
    dragging: false,
    pointerId: -1,
    startX: 0,
    startTime: 0,
    maxDeltaX: 0,
    grabOffset: 0,
    grabbedLens: false,
    rectLeft: 0,
    trackW: 0,
    desiredX: 0,
    catchupOffset: 0,
    lastMoveX: 0,
    lastMoveTime: 0,
    cleanupListeners: null as (() => void) | null,
  });

  const setDraggingVisual = useCallback((isDragging: boolean) => {
    const lens = lensRef.current;
    if (lens) {
      lens.dataset.dragging = isDragging ? 'true' : 'false';
    }
  }, []);

  const renderLens = useCallback(() => {
    const track = trackRef.current;
    const lens = lensRef.current;
    const overlay = overlayRef.current;
    const itemCount = itemsRef.current.length;
    if (!track || !lens || itemCount <= 0) return;

    const phys = physRef.current;
    const trackW = track.clientWidth || phys.trackW;
    if (trackW <= 0) {
      const slotPct = 100 / itemCount;
      const idx = Math.max(0, Math.min(itemCount - 1, activeIndexRef.current));
      lens.style.width = `${slotPct}%`;
      lens.style.transform = `translate3d(${idx * 100}%, 0, 0) scale(${phys.scale.toFixed(4)})`;
      if (overlay) {
        const leftPct = idx * slotPct;
        const rightPct = Math.max(0, 100 - leftPct - slotPct);
        const clip = `inset(0px ${rightPct.toFixed(3)}% 0px ${leftPct.toFixed(3)}% round 9999px)`;
        overlay.style.clipPath = clip;
        overlay.style.setProperty('-webkit-clip-path', clip);
      }
      return;
    }

    phys.trackW = trackW;
    const slotW = trackW / itemCount;
    const x = phys.x;
    const scale = phys.scale;

    lens.style.width = `${slotW.toFixed(2)}px`;
    lens.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0) scale(${scale.toFixed(4)})`;

    if (overlay) {
      const halfDelta = (slotW * (scale - 1)) / 2;
      const leftInset = Math.max(0, Math.min(trackW, x - halfDelta));
      const rightEdge = Math.max(0, Math.min(trackW, x + slotW + halfDelta));
      const rightInset = Math.max(0, trackW - rightEdge);
      const clip = `inset(0px ${rightInset.toFixed(2)}px 0px ${leftInset.toFixed(2)}px round 9999px)`;
      overlay.style.clipPath = clip;
      overlay.style.setProperty('-webkit-clip-path', clip);
    }

    if (dragRef.current.dragging && slotW > 0) {
      onScrubProgressRef.current?.(x / slotW);
    }
  }, []);

  const stopRaf = useCallback(() => {
    const phys = physRef.current;
    if (phys.rafId !== null) {
      window.cancelAnimationFrame(phys.rafId);
      phys.rafId = null;
    }
  }, []);

  const startPhysicsLoop = useCallback(() => {
    const phys = physRef.current;
    if (phys.rafId !== null) return;
    phys.lastTime = performance.now();

    const step = (now: number) => {
      const dt = Math.min(0.032, Math.max(0.001, (now - phys.lastTime) / 1000));
      phys.lastTime = now;
      const drag = dragRef.current;

      const substeps = dt > 0.012 ? 2 : 1;
      const subDt = dt / substeps;

      if (drag.dragging) {
        if (Math.abs(drag.catchupOffset) >= 0.2) {
          drag.catchupOffset *= Math.exp(-CATCHUP_RATE * dt);
          if (Math.abs(drag.catchupOffset) < 0.2) {
            drag.catchupOffset = 0;
          }
        }
        const nextX = drag.desiredX + drag.catchupOffset;
        phys.vx = (nextX - phys.x) / dt;
        phys.x = nextX;

        for (let i = 0; i < substeps; i++) {
          const aScale =
            (phys.targetScale - phys.scale) * SCALE_STIFFNESS -
            phys.vScale * SCALE_DAMPING;
          phys.vScale += aScale * subDt;
          phys.scale += phys.vScale * subDt;
        }

        renderLens();

        const settledWhileDragging =
          Math.abs(drag.catchupOffset) < 0.2 &&
          Math.abs(phys.targetScale - phys.scale) < 0.0008 &&
          Math.abs(phys.vScale) < 0.008;

        if (settledWhileDragging) {
          phys.scale = phys.targetScale;
          phys.vScale = 0;
          renderLens();
          phys.rafId = null;
          return;
        }

        phys.rafId = window.requestAnimationFrame(step);
        return;
      }

      for (let i = 0; i < substeps; i++) {
        const ax = (phys.targetX - phys.x) * X_STIFFNESS - phys.vx * X_DAMPING;
        phys.vx += ax * subDt;
        phys.x += phys.vx * subDt;

        const aScale =
          (phys.targetScale - phys.scale) * SCALE_STIFFNESS -
          phys.vScale * SCALE_DAMPING;
        phys.vScale += aScale * subDt;
        phys.scale += phys.vScale * subDt;
      }

      const settled =
        Math.abs(phys.targetX - phys.x) < 0.2 &&
        Math.abs(phys.vx) < 1.2 &&
        Math.abs(phys.targetScale - phys.scale) < 0.0008 &&
        Math.abs(phys.vScale) < 0.008;

      if (settled) {
        phys.x = phys.targetX;
        phys.vx = 0;
        phys.scale = phys.targetScale;
        phys.vScale = 0;
        renderLens();
        phys.rafId = null;
        return;
      }

      renderLens();
      phys.rafId = window.requestAnimationFrame(step);
    };

    phys.rafId = window.requestAnimationFrame(step);
  }, [renderLens]);

  const moveToIndex = useCallback(
    (targetIdx: number, animate: boolean) => {
      const track = trackRef.current;
      const itemCount = itemsRef.current.length;
      if (!track || itemCount <= 0) return;

      const clampedIdx = Math.max(0, Math.min(itemCount - 1, targetIdx));
      const trackW = track.clientWidth;
      const slotW = trackW > 0 ? trackW / itemCount : 0;
      const nextTargetX = clampedIdx * slotW;
      const phys = physRef.current;
      phys.trackW = trackW;
      phys.targetX = nextTargetX;
      phys.targetScale = 1;

      if (!animate || prefersReducedMotion() || trackW <= 0) {
        stopRaf();
        phys.x = nextTargetX;
        phys.vx = 0;
        phys.scale = 1;
        phys.vScale = 0;
        renderLens();
        return;
      }

      startPhysicsLoop();
    },
    [renderLens, startPhysicsLoop, stopRaf]
  );

  const cancelActiveDrag = useCallback(
    (snapBack: boolean) => {
      const drag = dragRef.current;
      if (drag.cleanupListeners) {
        drag.cleanupListeners();
        drag.cleanupListeners = null;
      }
      if (drag.pointerId !== -1 && trackRef.current) {
        try {
          if (trackRef.current.hasPointerCapture(drag.pointerId)) {
            trackRef.current.releasePointerCapture(drag.pointerId);
          }
        } catch {
          // ignore release errors
        }
      }
      const wasDragging = drag.dragging;
      drag.active = false;
      drag.dragging = false;
      drag.pointerId = -1;
      drag.catchupOffset = 0;
      setDraggingVisual(false);

      if (snapBack && wasDragging) {
        const fallbackIdx = activeIndexRef.current;
        const fallbackItem = itemsRef.current[fallbackIdx];
        if (fallbackItem) {
          onScrubEndRef.current?.(fallbackItem.id, fallbackIdx, false);
        }
        moveToIndex(fallbackIdx, true);
      }
    },
    [moveToIndex, setDraggingVisual]
  );

  // Synchronize initial frame immediately & animate horizontally on activeId changes
  useLayoutEffect(() => {
    if (count <= 0) return;
    if (dragRef.current.dragging) return;

    if (!initializedRef.current) {
      moveToIndex(activeIndex, false);
      initializedRef.current = true;
    } else {
      moveToIndex(activeIndex, true);
    }
  }, [activeIndex, count, moveToIndex]);

  // Keep pixel alignment crisp whenever container width changes (resize, orientation, font-scale)
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track || count <= 0) return;

    const syncSize = () => {
      const nextW = track.clientWidth;
      if (nextW <= 0) return;
      const phys = physRef.current;
      const prevW = phys.trackW;
      phys.trackW = nextW;
      const slotW = nextW / count;

      if (dragRef.current.dragging) {
        dragRef.current.trackW = nextW;
        dragRef.current.rectLeft = track.getBoundingClientRect().left;
        renderLens();
        return;
      }

      const targetX = activeIndexRef.current * slotW;
      if (phys.rafId !== null && prevW > 0) {
        const ratio = nextW / prevW;
        phys.x *= ratio;
        phys.targetX = targetX;
        renderLens();
      } else {
        phys.x = targetX;
        phys.targetX = targetX;
        phys.vx = 0;
        phys.scale = 1;
        phys.vScale = 0;
        renderLens();
      }
    };

    syncSize();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncSize);
    ro.observe(track);
    return () => ro.disconnect();
  }, [count, renderLens]);

  // Cancel any in-flight drag if bar becomes disabled
  useEffect(() => {
    if (disabled && dragRef.current.active) {
      cancelActiveDrag(true);
    }
  }, [cancelActiveDrag, disabled]);

  // Clean up rAF and window listeners on unmount
  useEffect(() => {
    return () => {
      cancelActiveDrag(false);
      stopRaf();
    };
  }, [cancelActiveDrag, stopRaf]);

  function resolveDesiredX(clientX: number): number {
    const drag = dragRef.current;
    const itemCount = itemsRef.current.length;
    const trackW = drag.trackW || trackRef.current?.clientWidth || 0;
    if (trackW <= 0 || itemCount <= 0) return 0;

    const slotW = trackW / itemCount;
    const maxX = Math.max(0, trackW - slotW);
    const localX = clientX - drag.rectLeft;
    const rawX = localX - drag.grabOffset - slotW / 2;

    if (rawX < 0) {
      return Math.max(-RUBBER_BAND_MAX_PX, rawX * RUBBER_BAND_FACTOR);
    }
    if (rawX > maxX) {
      return Math.min(
        maxX + RUBBER_BAND_MAX_PX,
        maxX + (rawX - maxX) * RUBBER_BAND_FACTOR
      );
    }
    return rawX;
  }

  function handleTrackPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (disabledRef.current || itemsRef.current.length <= 1) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (dragRef.current.active) return;

    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return;

    const slotW = rect.width / itemsRef.current.length;
    const phys = physRef.current;
    phys.trackW = rect.width;
    const localX = e.clientX - rect.left;
    const lensCenter = phys.x + slotW / 2;
    const grabbedLens = Math.abs(localX - lensCenter) <= slotW * 0.58;

    const drag = dragRef.current;
    drag.active = true;
    drag.dragging = false;
    drag.pointerId = e.pointerId;
    drag.startX = e.clientX;
    drag.startTime = performance.now();
    drag.maxDeltaX = 0;
    drag.grabbedLens = grabbedLens;
    drag.grabOffset = grabbedLens ? localX - lensCenter : 0;
    drag.rectLeft = rect.left;
    drag.trackW = rect.width;
    drag.desiredX = phys.x;
    drag.catchupOffset = 0;
    drag.lastMoveX = phys.x;
    drag.lastMoveTime = performance.now();

    const handleWindowPointerMove = (ev: PointerEvent) => {
      if (!drag.active || ev.pointerId !== drag.pointerId) return;

      const now = performance.now();
      const absDeltaX = Math.abs(ev.clientX - drag.startX);
      if (absDeltaX > drag.maxDeltaX) {
        drag.maxDeltaX = absDeltaX;
      }
      if (!drag.dragging) {
        if (absDeltaX < DRAG_THRESHOLD_PX) return;
        drag.dragging = true;
        setDraggingVisual(true);
        onScrubStartRef.current?.();
        try {
          trackRef.current?.setPointerCapture(ev.pointerId);
        } catch {
          // ignore synthetic or unsupported capture
        }
        const initialDesired = resolveDesiredX(ev.clientX);
        drag.desiredX = initialDesired;
        drag.catchupOffset =
          drag.grabbedLens || prefersReducedMotion()
            ? 0
            : phys.x - initialDesired;
        drag.lastMoveX = initialDesired;
        drag.lastMoveTime = now;
      } else {
        const nextDesired = resolveDesiredX(ev.clientX);
        const moveDt = (now - drag.lastMoveTime) / 1000;
        if (moveDt > 0.001 && moveDt < 0.1) {
          const instV = (nextDesired - drag.lastMoveX) / moveDt;
          phys.vx = phys.vx * 0.4 + instV * 0.6;
        } else if (moveDt >= 0.1) {
          phys.vx = 0;
        }
        drag.desiredX = nextDesired;
        drag.lastMoveX = nextDesired;
        drag.lastMoveTime = now;
      }

      const reduced = prefersReducedMotion();
      phys.targetScale = reduced ? 1 : DRAG_LIFT_SCALE;

      if (reduced) {
        stopRaf();
        phys.x = drag.desiredX;
        phys.vx = 0;
        phys.scale = 1;
        phys.vScale = 0;
        renderLens();
        return;
      }

      const needsLoop =
        Math.abs(drag.catchupOffset) >= 0.2 ||
        Math.abs(phys.targetScale - phys.scale) >= 0.0008 ||
        Math.abs(phys.vScale) >= 0.008;

      if (needsLoop) {
        startPhysicsLoop();
      } else {
        phys.x = drag.desiredX;
        renderLens();
      }
    };

    const finishDrag = (commitSelection: boolean) => {
      const wasDragging = drag.dragging;
      const pointerId = drag.pointerId;
      if (drag.cleanupListeners) {
        drag.cleanupListeners();
        drag.cleanupListeners = null;
      }
      if (pointerId !== -1 && trackRef.current) {
        try {
          if (trackRef.current.hasPointerCapture(pointerId)) {
            trackRef.current.releasePointerCapture(pointerId);
          }
        } catch {
          // ignore release errors
        }
      }

      const staleVelocity = performance.now() - drag.lastMoveTime > 80;
      drag.active = false;
      drag.dragging = false;
      drag.pointerId = -1;
      drag.catchupOffset = 0;
      setDraggingVisual(false);

      if (!wasDragging) return;

      suppressClickUntilRef.current = performance.now() + 260;

      const itemCount = itemsRef.current.length;
      const trackW = drag.trackW || trackRef.current?.clientWidth || 0;
      const slotWidth = trackW > 0 && itemCount > 0 ? trackW / itemCount : 0;
      const maxX = Math.max(0, trackW - slotWidth);
      const releaseX = drag.grabbedLens ? phys.x : drag.desiredX;
      const clampedX = Math.max(0, Math.min(maxX, releaseX));

      const targetIdx =
        commitSelection && slotWidth > 0
          ? Math.max(0, Math.min(itemCount - 1, Math.round(clampedX / slotWidth)))
          : activeIndexRef.current;

      // Preserve subtle directional velocity without harsh overshoot
      phys.vx = staleVelocity
        ? 0
        : Math.max(-360, Math.min(360, phys.vx * 0.2));
      moveToIndex(targetIdx, true);

      const nextItem = itemsRef.current[targetIdx];
      if (nextItem) {
        onScrubEndRef.current?.(nextItem.id, targetIdx, commitSelection);
      }

      if (commitSelection && nextItem) {
        if (nextItem.id !== activeIdRef.current) {
          onSelectRef.current(nextItem.id);
        } else if (
          drag.grabbedLens &&
          drag.maxDeltaX < 18 &&
          performance.now() - drag.startTime < 280
        ) {
          onSelectRef.current(nextItem.id);
        }
      }
    };

    const handleWindowPointerUp = (ev: PointerEvent) => {
      if (!drag.active || ev.pointerId !== drag.pointerId) return;
      finishDrag(true);
    };

    const handleWindowPointerCancel = (ev: PointerEvent) => {
      if (!drag.active || ev.pointerId !== drag.pointerId) return;
      finishDrag(false);
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerCancel);

    drag.cleanupListeners = () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerCancel);
    };
  }

  function handleTabKeyDown(e: KeyboardEvent<HTMLButtonElement>, idx: number) {
    if (disabled || count <= 1) return;
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') {
      nextIdx = (idx + 1) % count;
    } else if (e.key === 'ArrowLeft') {
      nextIdx = (idx - 1 + count) % count;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = count - 1;
    }
    if (nextIdx === null) return;
    e.preventDefault();
    const targetItem = items[nextIdx];
    if (targetItem) {
      onSelect(targetItem.id);
      tabButtonRefs.current[nextIdx]?.focus();
    }
  }

  if (count === 0) {
    return (
      <nav
        aria-label={ariaLabel}
        className={`apple-tabbar relative isolate rounded-full p-1 select-none ${className}`}
      />
    );
  }

  const isInline = variant === 'inline';

  return (
    <nav
      aria-label={ariaLabel}
      className={`apple-tabbar relative isolate rounded-full p-1 select-none ${className}`}
      style={{
        touchAction: disabled ? 'auto' : 'none',
        pointerEvents: disabled ? 'none' : 'auto',
      }}
      onDragStart={(e) => e.preventDefault()}
    >
      <div
        ref={trackRef}
        role="tablist"
        aria-orientation="horizontal"
        aria-label={ariaLabel}
        onPointerDown={handleTrackPointerDown}
        className="relative grid w-full"
        style={{
          gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))`,
          touchAction: disabled ? 'auto' : 'none',
        }}
      >
        {/* Layer 1: Interactive base tab buttons (muted neutral icon & label at z-[1], badges/dots unclipped at z-[4]) */}
        {items.map((item, idx) => {
          const isActive = item.id === activeId;
          const hasBadge = item.badge !== undefined && item.badge !== '';
          return (
            <button
              key={item.id}
              ref={(el) => {
                tabButtonRefs.current[idx] = el;
              }}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-current={isActive ? 'page' : undefined}
              aria-label={hasBadge ? `${item.label} ${item.badge}` : item.label}
              data-tour={item.tourId}
              tabIndex={disabled ? -1 : isActive ? 0 : -1}
              disabled={disabled}
              onClick={() => {
                if (disabled) return;
                if (performance.now() < suppressClickUntilRef.current) return;
                onSelect(item.id);
              }}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              className={
                isInline
                  ? "relative flex min-h-[34px] min-w-0 flex-row items-center justify-center gap-1.5 rounded-full border-0 bg-transparent px-3.5 py-1 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--brand)]"
                  : 'relative flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-full border-0 bg-transparent px-1.5 py-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--brand)]'
              }
              style={{ color: 'var(--muted)' }}
            >
              {isInline ? (
                <>
                  <span
                    className="relative z-[1] flex h-4 w-4 shrink-0 items-center justify-center"
                    aria-hidden="true"
                  >
                    {item.icon}
                  </span>
                  <span className="relative z-[1] truncate text-[13px] font-semibold leading-none whitespace-nowrap">
                    {item.label}
                  </span>
                  {hasBadge ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none relative z-[4] inline-flex h-[16px] min-w-[16px] shrink-0 items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none tabular-nums"
                      style={
                        isActive
                          ? {
                              background: 'var(--brand-fill, var(--brand))',
                              color: '#ffffff',
                            }
                          : {
                              background: 'var(--subtle)',
                              color: 'var(--ink)',
                              border: '1px solid var(--border)',
                            }
                      }
                    >
                      {item.badge}
                    </span>
                  ) : item.dotColor ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none relative z-[4] h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ background: item.dotColor }}
                    />
                  ) : null}
                </>
              ) : (
                <>
                  <span className="relative flex h-[18px] w-[18px] items-center justify-center">
                    <span
                      className="relative z-[1] flex h-[18px] w-[18px] items-center justify-center"
                      aria-hidden="true"
                    >
                      {item.icon}
                    </span>
                    {hasBadge ? (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute left-[calc(100%+2px)] -top-1.5 z-[4] inline-flex h-[16px] min-w-[16px] items-center justify-center rounded-full px-1 text-[11px] font-bold leading-none tabular-nums scale-[0.86] origin-left"
                        style={
                          isActive
                            ? {
                                background: 'var(--brand-fill, var(--brand))',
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
                        {item.badge}
                      </span>
                    ) : item.dotColor ? (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute left-[calc(100%+2px)] -top-0.5 z-[4] h-2 w-2 rounded-full"
                        style={{
                          background: item.dotColor,
                          boxShadow: '0 0 0 1.5px var(--card)',
                        }}
                      />
                    ) : null}
                  </span>
                  <span className="relative z-[1] max-w-full truncate text-[11px] font-semibold leading-none">
                    {item.label}
                  </span>
                </>
              )}
            </button>
          );
        })}

        {/* Layer 2: Moving translucent frosted refractive Liquid Glass oval lens (strictly 1D X-axis) */}
        <span
          ref={lensRef}
          aria-hidden="true"
          data-dragging="false"
          className="liquid-glass-lens pointer-events-none absolute inset-y-0 left-0 z-[2] rounded-full will-change-transform"
        />

        {/* Layer 3: Clipped Active Overlay — identical grid in brand accent clipped strictly to live oval lens pixel bounds */}
        <div
          ref={overlayRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[3] grid w-full"
          style={{
            gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))`,
            color: 'var(--brand-text, var(--brand))',
          }}
        >
          {items.map((item) => {
            const hasBadge = item.badge !== undefined && item.badge !== '';
            return isInline ? (
              <div
                key={item.id}
                className="flex min-h-[34px] min-w-0 flex-row items-center justify-center gap-1.5 px-3.5 py-1"
              >
                <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                  {item.icon}
                </span>
                <span className="truncate text-[13px] font-semibold leading-none whitespace-nowrap">
                  {item.label}
                </span>
                {hasBadge ? (
                  <span className="inline-flex h-[16px] min-w-[16px] shrink-0 items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none opacity-0">
                    {item.badge}
                  </span>
                ) : item.dotColor ? (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full opacity-0" />
                ) : null}
              </div>
            ) : (
              <div
                key={item.id}
                className="flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 px-1.5 py-1"
              >
                <span className="flex h-[18px] w-[18px] items-center justify-center">
                  {item.icon}
                </span>
                <span className="max-w-full truncate text-[11px] font-semibold leading-none">
                  {item.label}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
