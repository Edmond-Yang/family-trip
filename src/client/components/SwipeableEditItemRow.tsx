import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type TouchEvent,
} from 'react';
import { useReducedMotion } from 'motion/react';
import { Pencil, Trash2 } from 'lucide-react';
import {
  beginHorizontalMouseDrag,
  endHorizontalMouseDrag,
} from '../lib/motion';

interface Props {
  onEdit: () => void;
  onDelete: () => void;
  /** Accessible label used for keyboard/screen-reader Edit & Delete controls */
  itemLabel?: string;
  /** Disables row horizontal swipe (e.g. when parent multi-page deck owns horizontal paging) */
  swipeDisabled?: boolean;
  /** Uses sleeker vertical padding (12px total) for high-density itemized rows */
  compact?: boolean;
  children: ReactNode;
}

const RIGHT_ACTION_WIDTH = 132;
const SNAP_THRESHOLD = 34;
const FLICK_VELOCITY = 0.32;
const SNAP_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';

function readLiveTranslateX(el: HTMLElement | null): number {
  if (!el || typeof window === 'undefined') return 0;
  const transform = window.getComputedStyle(el).transform;
  if (!transform || transform === 'none') return 0;
  try {
    const matrix = new DOMMatrix(transform);
    return Number.isFinite(matrix.m41) ? Math.min(0, matrix.m41) : 0;
  } catch {
    return 0;
  }
}

/**
 * LINE / iOS-style left-swipe row for Edit Modal line items:
 * - Pure 120Hz rAF DOM transforms & interpolated action opacity (zero per-pixel React re-renders).
 * - Keeps action tray visible and smoothly fading during 200ms snap-back (no blank flash).
 * - Low 5px horizontal lock threshold (`|dx| > |dy| * 0.9`) with crisp 34px snap & flick support,
 *   calling stopPropagation on both touch & pointer horizontal moves so swipes never conflict.
 * - Desktop hover/keyboard Edit & Delete controls reserve zero space on mobile.
 */
export function SwipeableEditItemRow({
  onEdit,
  onDelete,
  itemLabel = '細項',
  swipeDisabled = false,
  compact = false,
  children,
}: Props) {
  const reducedMotion = useReducedMotion();
  const [revealed, setRevealed] = useState(false);

  const foregroundRef = useRef<HTMLDivElement | null>(null);
  const actionsRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);

  const offsetRef = useRef(0);
  const pendingOffsetRef = useRef(0);
  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const startOffsetRef = useRef(0);
  const lastXRef = useRef(0);
  const lastTimeRef = useRef(0);
  const velocityXRef = useRef(0);
  const axisRef = useRef<'none' | 'x' | 'y'>('none');
  const didSwipeRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const capturedPointerIdRef = useRef<number | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const swipeDisabledRef = useRef(swipeDisabled);
  swipeDisabledRef.current = swipeDisabled;
  const wheelStateRef = useRef({
    axis: 'none' as 'none' | 'x' | 'y',
    startOffset: 0,
    accDx: 0,
    peakAbs: 0,
    lastAbs: 0,
    lastTs: 0,
    snapped: false,
    settleTimer: null as number | null,
  });

  // Parallel touch guard so horizontal swipes stop propagation immediately on touchmove/touchend
  const touchGuardRef = useRef({
    active: false,
    startX: 0,
    startY: 0,
    startOffset: 0,
    claimed: false,
    yielded: false,
  });

  function clampOffset(val: number) {
    return Math.max(-RIGHT_ACTION_WIDTH - 10, Math.min(0, val));
  }

  const applyVisualOffset = useCallback(
    (x: number, animate: boolean) => {
      const fg = foregroundRef.current;
      const actions = actionsRef.current;
      const duration = reducedMotion ? '0ms' : '200ms';
      if (fg) {
        fg.style.transition = animate
          ? `transform ${duration} ${SNAP_EASE}`
          : 'none';
        fg.style.transform = `translate3d(${x}px, 0, 0)`;
      }
      if (actions) {
        const opacity = Math.min(1, Math.abs(x) / 48);
        actions.style.transition = animate
          ? `opacity ${duration} ${SNAP_EASE}`
          : 'none';
        actions.style.opacity = String(opacity);
      }
    },
    [reducedMotion]
  );

  const flushOffset = useCallback(() => {
    rafRef.current = null;
    const x = pendingOffsetRef.current;
    offsetRef.current = x;
    applyVisualOffset(x, false);
  }, [applyVisualOffset]);

  const scheduleOffset = useCallback(
    (x: number) => {
      pendingOffsetRef.current = x;
      if (rafRef.current === null) {
        rafRef.current = window.requestAnimationFrame(flushOffset);
      }
    },
    [flushOffset]
  );

  const snapTo = useCallback(
    (target: number) => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      offsetRef.current = target;
      pendingOffsetRef.current = target;
      applyVisualOffset(target, true);
      setRevealed(target <= -20);
    },
    [applyVisualOffset]
  );

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (swipeDisabled && (offsetRef.current !== 0 || revealed)) {
      snapTo(0);
    }
  }, [swipeDisabled, revealed, snapTo]);

  // Trackpad 2-Finger Left-Swipe Support when single-page row swipe is active (`!swipeDisabled`)
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const finishWheel = () => {
      const ws = wheelStateRef.current;
      if (ws.settleTimer !== null) {
        window.clearTimeout(ws.settleTimer);
        ws.settleTimer = null;
      }
      ws.snapped = true;
      const finalX =
        rafRef.current !== null ? pendingOffsetRef.current : offsetRef.current;
      if (ws.startOffset < -20) {
        snapTo(
          finalX > -RIGHT_ACTION_WIDTH + SNAP_THRESHOLD
            ? 0
            : -RIGHT_ACTION_WIDTH
        );
      } else {
        snapTo(finalX <= -SNAP_THRESHOLD ? -RIGHT_ACTION_WIDTH : 0);
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || swipeDisabledRef.current) return;
      const ws = wheelStateRef.current;
      const now = performance.now();
      const mult = e.deltaMode === 1 ? 28 : e.deltaMode === 2 ? 240 : 1;
      const dx = -e.deltaX * mult;
      const dy = e.deltaY * mult;

      if (now - ws.lastTs > 140) {
        if (ws.settleTimer !== null) {
          window.clearTimeout(ws.settleTimer);
          ws.settleTimer = null;
        }
        ws.axis = 'none';
        ws.accDx = 0;
        ws.peakAbs = 0;
        ws.lastAbs = 0;
        ws.snapped = false;
        ws.startOffset = offsetRef.current;
      }
      ws.lastTs = now;

      if (ws.axis === 'none') {
        if (Math.abs(dx) < 1.5 && Math.abs(dy) < 1.5) return;
        if (
          Math.abs(dx) > Math.abs(dy) * 1.2 &&
          (dx < 0 || ws.startOffset < -1)
        ) {
          ws.axis = 'x';
          ws.startOffset = offsetRef.current;
          ws.accDx = 0;
          ws.peakAbs = 0;
          ws.snapped = false;
        } else {
          ws.axis = 'y';
          return;
        }
      }

      if (ws.axis !== 'x') return;

      e.preventDefault();
      e.stopPropagation();

      const absDx = Math.abs(dx);
      if (ws.snapped) {
        const reversed =
          (dx > 1.5 && ws.accDx < 0) || (dx < -1.5 && ws.accDx > 0);
        const freshSpike = absDx > Math.max(14, ws.lastAbs * 1.5);
        if (reversed || freshSpike) {
          ws.snapped = false;
          ws.startOffset = offsetRef.current;
          ws.accDx = 0;
          ws.peakAbs = 0;
        } else {
          ws.lastAbs = absDx;
          return;
        }
      }

      ws.lastAbs = absDx;
      ws.peakAbs = Math.max(ws.peakAbs, absDx);
      ws.accDx += dx;

      const liveX = clampOffset(ws.startOffset + ws.accDx);
      scheduleOffset(liveX);

      if (ws.settleTimer !== null) {
        window.clearTimeout(ws.settleTimer);
        ws.settleTimer = null;
      }

      const hitStop =
        (ws.startOffset < -10 && liveX >= 0) || liveX <= -RIGHT_ACTION_WIDTH;
      const enteredDecay =
        Math.abs(ws.accDx) >= SNAP_THRESHOLD &&
        ws.peakAbs >= 8 &&
        absDx < ws.peakAbs * 0.35;

      if (hitStop || enteredDecay) {
        finishWheel();
      } else {
        ws.settleTimer = window.setTimeout(finishWheel, 110);
      }
    };

    root.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      root.removeEventListener('wheel', onWheel);
      if (wheelStateRef.current.settleTimer !== null) {
        window.clearTimeout(wheelStateRef.current.settleTimer);
        wheelStateRef.current.settleTimer = null;
      }
    };
  }, [scheduleOffset, snapTo]);

  function handleTouchStart(e: TouchEvent<HTMLDivElement>) {
    if (swipeDisabled || e.touches.length !== 1) return;
    if ((e.target as HTMLElement).closest('button[data-chip-btn="true"]')) {
      return;
    }
    const t = e.touches[0]!;
    const liveX = readLiveTranslateX(foregroundRef.current);
    const baseOffset = liveX < -1 ? liveX : offsetRef.current;
    touchGuardRef.current = {
      active: true,
      startX: t.clientX,
      startY: t.clientY,
      startOffset: baseOffset,
      claimed: false,
      yielded: false,
    };
  }

  function handleTouchMove(e: TouchEvent<HTMLDivElement>) {
    const tg = touchGuardRef.current;
    if (!tg.active || e.touches.length !== 1) return;
    if (tg.claimed) {
      e.stopPropagation();
      return;
    }
    if (tg.yielded) return;

    const t = e.touches[0]!;
    const dx = t.clientX - tg.startX;
    const dy = t.clientY - tg.startY;
    if (Math.abs(dx) < 5 && Math.abs(dy) < 5) return;

    if (
      Math.abs(dy) <= Math.abs(dx) * 1.15 &&
      (dx < 0 || tg.startOffset < -1)
    ) {
      tg.claimed = true;
      e.stopPropagation();
    } else {
      tg.yielded = true;
    }
  }

  function handleTouchEnd(e: TouchEvent<HTMLDivElement>) {
    if (touchGuardRef.current.claimed) {
      e.stopPropagation();
    }
    touchGuardRef.current.active = false;
    touchGuardRef.current.claimed = false;
    touchGuardRef.current.yielded = false;
  }

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    if (swipeDisabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button[data-chip-btn="true"]')) {
      return;
    }
    const liveX = readLiveTranslateX(foregroundRef.current);
    const currentX = liveX < -1 ? liveX : offsetRef.current;
    if (liveX < -1 && Math.abs(liveX - offsetRef.current) > 1) {
      offsetRef.current = liveX;
      pendingOffsetRef.current = liveX;
      applyVisualOffset(liveX, false);
    }
    activePointerIdRef.current = e.pointerId;
    startXRef.current = e.clientX;
    startYRef.current = e.clientY;
    startOffsetRef.current = currentX;
    lastXRef.current = e.clientX;
    lastTimeRef.current = performance.now();
    velocityXRef.current = 0;
    axisRef.current = 'none';
    didSwipeRef.current = false;
    capturedPointerIdRef.current = null;
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    if (activePointerIdRef.current !== e.pointerId) return;
    if (e.pointerType === 'mouse' && e.buttons !== 1) return;
    const dx = e.clientX - startXRef.current;
    const dy = e.clientY - startYRef.current;

    if (axisRef.current === 'none') {
      if (Math.abs(dx) < 5 && Math.abs(dy) < 5) return;
      if (
        Math.abs(dy) <= Math.abs(dx) * 1.15 &&
        (dx < 0 || startOffsetRef.current < -1)
      ) {
        axisRef.current = 'x';
        didSwipeRef.current = true;
        if (e.pointerType === 'mouse') {
          beginHorizontalMouseDrag();
        }
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
          capturedPointerIdRef.current = e.pointerId;
        } catch {
          // Ignore synthetic events without active pointerId
        }
      } else {
        axisRef.current = 'y';
        return;
      }
    }

    if (axisRef.current === 'x') {
      e.stopPropagation();
      const now = performance.now();
      const dt = now - lastTimeRef.current;
      if (dt > 0) {
        const instV = (e.clientX - lastXRef.current) / dt;
        velocityXRef.current = velocityXRef.current * 0.35 + instV * 0.65;
        lastXRef.current = e.clientX;
        lastTimeRef.current = now;
      }
      scheduleOffset(clampOffset(startOffsetRef.current + dx));
    }
  }

  function finishDrag(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'mouse') {
      endHorizontalMouseDrag();
    }
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;

    if (capturedPointerIdRef.current !== null) {
      try {
        if (e.currentTarget.hasPointerCapture(capturedPointerIdRef.current)) {
          e.currentTarget.releasePointerCapture(capturedPointerIdRef.current);
        }
      } catch {
        // Ignore release errors
      }
      capturedPointerIdRef.current = null;
    }

    if (axisRef.current !== 'x') {
      axisRef.current = 'none';
      return;
    }
    e.stopPropagation();
    axisRef.current = 'none';

    const finalX =
      rafRef.current !== null ? pendingOffsetRef.current : offsetRef.current;
    const vx = velocityXRef.current;
    velocityXRef.current = 0;

    if (startOffsetRef.current < -20) {
      const shouldClose =
        finalX > -RIGHT_ACTION_WIDTH + SNAP_THRESHOLD || vx > FLICK_VELOCITY;
      snapTo(shouldClose ? 0 : -RIGHT_ACTION_WIDTH);
    } else {
      const shouldOpen =
        finalX <= -SNAP_THRESHOLD || (vx < -FLICK_VELOCITY && finalX <= -18);
      snapTo(shouldOpen ? -RIGHT_ACTION_WIDTH : 0);
    }
  }

  function handleRowClick(e: React.MouseEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest('button[data-chip-btn="true"]')) {
      return;
    }
    if (didSwipeRef.current) {
      didSwipeRef.current = false;
      return;
    }
    if (offsetRef.current < -2) {
      snapTo(0);
      return;
    }
    onEdit();
  }

  function handleRowKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onEdit();
    }
  }

  return (
    <div
      ref={rootRef}
      data-swipe-row-enabled={!swipeDisabled ? 'true' : undefined}
      onDragStart={(e) => e.preventDefault()}
      className="group relative overflow-hidden rounded-2xl select-none"
      style={{ background: 'var(--subtle)' }}
    >
      {/* Right Revealed Actions: Swipe Left -> Edit + Delete */}
      <div
        ref={actionsRef}
        data-no-swipe="true"
        aria-hidden={!revealed}
        className="absolute inset-y-0 right-0 flex opacity-0"
        style={{
          width: `${RIGHT_ACTION_WIDTH}px`,
          pointerEvents: revealed ? 'auto' : 'none',
        }}
      >
        <button
          type="button"
          tabIndex={revealed ? 0 : -1}
          aria-label={`編輯 ${itemLabel}`}
          onClick={() => {
            snapTo(0);
            onEdit();
          }}
          className="flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-white cursor-pointer"
          style={{
            background: 'var(--brand-fill, var(--brand))',
            color: '#ffffff',
          }}
        >
          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          <span>編輯</span>
        </button>
        <button
          type="button"
          tabIndex={revealed ? 0 : -1}
          aria-label={`刪除 ${itemLabel}`}
          onClick={() => {
            snapTo(0);
            onDelete();
          }}
          className="flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-white cursor-pointer"
          style={{
            background: 'var(--danger-fill, var(--danger))',
            color: '#ffffff',
          }}
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>刪除</span>
        </button>
      </div>

      {/* Foreground Swipeable Content + Desktop/Keyboard Non-Swipe Controls */}
      <div
        ref={foregroundRef}
        role="button"
        tabIndex={0}
        aria-label={`編輯 ${itemLabel}`}
        onKeyDown={handleRowKeyDown}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onClick={handleRowClick}
        className={`relative flex items-start gap-2 px-3 ${
          compact ? 'py-1.5' : 'py-2'
        } touch-pan-y will-change-transform cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--brand)]`}
        style={{ background: 'var(--subtle)' }}
      >
        <div className="min-w-0 flex-1">{children}</div>

        {/* Desktop hover-only actions (zero horizontal space reserved when not hovered; mobile uses left-swipe + inline editor) */}
        {!revealed && (
          <div className="hidden sm:group-hover:flex sm:group-focus-within:flex shrink-0 items-center gap-1 pt-0.5">
            <button
              type="button"
              data-chip-btn="true"
              aria-label={`編輯 ${itemLabel}`}
              onClick={(e) => {
                e.stopPropagation();
                snapTo(0);
                onEdit();
              }}
              className="hidden sm:group-hover:inline-flex sm:group-focus-within:inline-flex relative before:content-[''] before:absolute before:-inset-1 h-8 w-8 items-center justify-center rounded-xl transition-opacity opacity-75 hover:opacity-100 focus-visible:opacity-100 motion-reduce:transition-none cursor-pointer"
              style={{ background: 'var(--card)', color: 'var(--muted)' }}
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              data-chip-btn="true"
              aria-label={`刪除 ${itemLabel}`}
              onClick={(e) => {
                e.stopPropagation();
                snapTo(0);
                onDelete();
              }}
              className="hidden sm:group-hover:inline-flex sm:group-focus-within:inline-flex relative before:content-[''] before:absolute before:-inset-1.5 h-8 w-8 items-center justify-center rounded-xl transition-colors opacity-80 hover:opacity-100 focus-visible:opacity-100 motion-reduce:transition-none cursor-pointer"
              style={{ background: 'var(--card)', color: 'var(--danger)' }}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
