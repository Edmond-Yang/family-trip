import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronRight,
  Image as ImageIcon,
  Lock,
  Pencil,
  Pin,
  PinOff,
  Trash2,
} from 'lucide-react';
import {
  beginHorizontalMouseDrag,
  endHorizontalMouseDrag,
  prefersReducedMotion,
} from '../lib/motion';
import {
  formatForeign,
  formatShortDateTime,
  formatTimezoneLabel,
  formatTwd,
  type ExpenseRecord,
} from '../types';
import { MemberAvatar } from './MemberAvatar';

interface Props {
  expense: ExpenseRecord;
  currentUserId: string;
  memberNameMap: Map<string, string>;
  memberAvatarMap: Map<string, string>;
  elderFont: boolean;
  variant: 'pending' | 'regular';
  /** Set true when rendered inside a grouped bordered card so pending rows avoid double borders */
  contained?: boolean;
  canEdit?: boolean;
  onOpen: () => void;
  onPeek?: () => void;
  onEdit?: () => void;
  onTogglePin: () => void;
  onDelete: () => void;
}

const LEFT_ACTION_WIDTH = 84;
const SINGLE_RIGHT_WIDTH = 84;
const DUAL_RIGHT_WIDTH = 148;
const SNAP_THRESHOLD = 42;
const CLOSE_DRAG_THRESHOLD = 22;
const FLICK_VELOCITY = 0.24;
const TAP_WOBBLE_TOLERANCE = 18;
const FULL_PIN_THRESHOLD = 80;
const LONG_PRESS_VISUAL_MS = 130;
const LONG_PRESS_TRIGGER_MS = 420;
const LONG_PRESS_MOVE_TOLERANCE = 8;

let activeOpenExpenseRowCloseFn: (() => void) | null = null;

export function SwipeableExpenseRow({
  expense,
  currentUserId,
  memberNameMap,
  memberAvatarMap,
  elderFont,
  variant,
  contained = false,
  canEdit = true,
  onOpen,
  onPeek,
  onEdit,
  onTogglePin,
  onDelete,
}: Props) {
  const rightActionWidth = onEdit ? DUAL_RIGHT_WIDTH : SINGLE_RIGHT_WIDTH;
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [pressing, setPressing] = useState(false);

  const rowRootRef = useRef<HTMLDivElement | null>(null);
  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const startOffsetRef = useRef(0);
  const lastXRef = useRef(0);
  const lastTimeRef = useRef(0);
  const velocityXRef = useRef(0);
  const axisRef = useRef<'none' | 'x' | 'y'>('none');
  const didSwipeRef = useRef(false);
  const didLongPressRef = useRef(false);
  const suppressClickUntilRef = useRef(0);
  const capturedPointerIdRef = useRef<number | null>(null);
  const pressVisualTimerRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const onPeekRef = useRef(onPeek);
  onPeekRef.current = onPeek;
  const onTogglePinRef = useRef(onTogglePin);
  onTogglePinRef.current = onTogglePin;
  const canEditRef = useRef(canEdit);
  canEditRef.current = canEdit;
  const rightWidthRef = useRef(rightActionWidth);
  rightWidthRef.current = rightActionWidth;
  const offsetXRef = useRef(offsetX);
  offsetXRef.current = offsetX;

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

  const closeRow = useCallback(() => {
    setDragging(false);
    offsetXRef.current = 0;
    setOffsetX(0);
  }, []);

  // Ensure at most one row stays swiped open, and auto-close on outside tap or real vertical list scroll
  useEffect(() => {
    if (offsetX === 0) {
      if (activeOpenExpenseRowCloseFn === closeRow) {
        activeOpenExpenseRowCloseFn = null;
      }
      return;
    }

    if (
      activeOpenExpenseRowCloseFn &&
      activeOpenExpenseRowCloseFn !== closeRow
    ) {
      activeOpenExpenseRowCloseFn();
    }
    activeOpenExpenseRowCloseFn = closeRow;

    const initialWinY = typeof window !== 'undefined' ? window.scrollY : 0;
    let scrollTargetBase: WeakMap<EventTarget, number> | null =
      typeof WeakMap !== 'undefined' ? new WeakMap() : null;

    const onDocPointerDown = (ev: PointerEvent) => {
      const root = rowRootRef.current;
      if (root && ev.target instanceof Node && !root.contains(ev.target)) {
        closeRow();
      }
    };
    const onDocScroll = (ev: Event) => {
      if (dragging || wheelStateRef.current.axis === 'x') return;
      if (
        ev.target === document ||
        ev.target === window ||
        ev.target === document.documentElement
      ) {
        if (Math.abs(window.scrollY - initialWinY) < 6) return;
        closeRow();
        return;
      }
      if (ev.target instanceof HTMLElement && scrollTargetBase) {
        const prevTop = scrollTargetBase.get(ev.target);
        if (prevTop === undefined) {
          scrollTargetBase.set(ev.target, ev.target.scrollTop);
          return;
        }
        if (Math.abs(ev.target.scrollTop - prevTop) < 6) return;
      }
      closeRow();
    };

    document.addEventListener('pointerdown', onDocPointerDown, true);
    window.addEventListener('scroll', onDocScroll, true);
    return () => {
      scrollTargetBase = null;
      document.removeEventListener('pointerdown', onDocPointerDown, true);
      window.removeEventListener('scroll', onDocScroll, true);
      if (activeOpenExpenseRowCloseFn === closeRow) {
        activeOpenExpenseRowCloseFn = null;
      }
    };
  }, [offsetX, dragging, closeRow]);

  const clearLongPressTimers = useCallback(() => {
    if (pressVisualTimerRef.current !== null) {
      window.clearTimeout(pressVisualTimerRef.current);
      pressVisualTimerRef.current = null;
    }
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    setPressing(false);
  }, []);

  useEffect(() => {
    return () => clearLongPressTimers();
  }, [clearLongPressTimers]);

  // Native macOS / Windows Trackpad 2-Finger Horizontal Swipe Support (`wheel` deltaX)
  useEffect(() => {
    const root = rowRootRef.current;
    if (!root) return;

    const clampForWidth = (
      val: number,
      startOffset: number,
      rWidth: number
    ) => {
      if (startOffset < -10) {
        return Math.max(-rWidth - 12, Math.min(0, val));
      }
      if (startOffset > 10) {
        return Math.max(0, Math.min(LEFT_ACTION_WIDTH + 12, val));
      }
      return Math.max(-rWidth - 12, Math.min(LEFT_ACTION_WIDTH + 12, val));
    };

    const snapWheel = () => {
      const ws = wheelStateRef.current;
      if (ws.settleTimer !== null) {
        window.clearTimeout(ws.settleTimer);
        ws.settleTimer = null;
      }
      ws.snapped = true;
      setDragging(false);
      suppressClickUntilRef.current = performance.now() + 220;

      const rWidth = rightWidthRef.current;
      const startOffset = ws.startOffset;
      const liveX = clampForWidth(startOffset + ws.accDx, startOffset, rWidth);

      let nextX = 0;
      if (startOffset < -10) {
        nextX =
          liveX >= startOffset + CLOSE_DRAG_THRESHOLD ? 0 : -rWidth;
      } else if (startOffset > 10) {
        if (ws.accDx > 18 && liveX >= FULL_PIN_THRESHOLD) {
          offsetXRef.current = 0;
          setOffsetX(0);
          onTogglePinRef.current();
          return;
        }
        nextX =
          liveX <= startOffset - CLOSE_DRAG_THRESHOLD ? 0 : LEFT_ACTION_WIDTH;
      } else {
        if (liveX >= FULL_PIN_THRESHOLD) {
          offsetXRef.current = 0;
          setOffsetX(0);
          onTogglePinRef.current();
          return;
        }
        if (liveX >= SNAP_THRESHOLD) {
          nextX = LEFT_ACTION_WIDTH;
        } else if (liveX <= -SNAP_THRESHOLD) {
          nextX = -rWidth;
        } else {
          nextX = 0;
        }
      }
      offsetXRef.current = nextX;
      setOffsetX(nextX);
    };

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || !canEditRef.current) return;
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
        ws.startOffset = offsetXRef.current;
      }
      ws.lastTs = now;

      if (ws.axis === 'none') {
        if (Math.abs(dx) < 1.5 && Math.abs(dy) < 1.5) return;
        if (Math.abs(dx) > Math.abs(dy) * 1.2) {
          ws.axis = 'x';
          ws.startOffset = offsetXRef.current;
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
          ws.startOffset = offsetXRef.current;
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

      const rWidth = rightWidthRef.current;
      const liveX = clampForWidth(
        ws.startOffset + ws.accDx,
        ws.startOffset,
        rWidth
      );
      offsetXRef.current = liveX;
      setDragging(true);
      setOffsetX(liveX);

      if (ws.settleTimer !== null) {
        window.clearTimeout(ws.settleTimer);
        ws.settleTimer = null;
      }

      const hitTerminalStop =
        (ws.startOffset < -10 && liveX >= 0) ||
        (ws.startOffset > 10 && liveX <= 0) ||
        (ws.startOffset >= -10 && liveX <= -rWidth) ||
        (ws.startOffset <= 10 && liveX >= FULL_PIN_THRESHOLD);
      const enteredMomentumDecay =
        Math.abs(ws.accDx) >= SNAP_THRESHOLD &&
        ws.peakAbs >= 8 &&
        absDx < ws.peakAbs * 0.35;

      if (hitTerminalStop || enteredMomentumDecay) {
        snapWheel();
      } else {
        ws.settleTimer = window.setTimeout(snapWheel, 110);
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
  }, []);

  function clampOffset(val: number, startOffset: number) {
    // Directional zero-crossing lock:
    // Closing an open right tray ([編輯 | 刪除]) stops cleanly at 0 and NEVER crosses into [釘選],
    // and closing an open left tray ([釘選]) stops cleanly at 0 and NEVER crosses into [編輯 | 刪除].
    if (startOffset < -10) {
      return Math.max(-rightActionWidth - 12, Math.min(0, val));
    }
    if (startOffset > 10) {
      return Math.max(0, Math.min(LEFT_ACTION_WIDTH + 12, val));
    }
    return Math.max(
      -rightActionWidth - 12,
      Math.min(LEFT_ACTION_WIDTH + 12, val)
    );
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    startXRef.current = e.clientX;
    startYRef.current = e.clientY;
    startOffsetRef.current = offsetX;
    lastXRef.current = e.clientX;
    lastTimeRef.current = performance.now();
    velocityXRef.current = 0;
    axisRef.current = 'none';
    didSwipeRef.current = false;
    didLongPressRef.current = false;
    capturedPointerIdRef.current = null;
    clearLongPressTimers();

    if (onPeekRef.current && offsetX === 0) {
      pressVisualTimerRef.current = window.setTimeout(() => {
        pressVisualTimerRef.current = null;
        if (axisRef.current === 'none') {
          setPressing(true);
        }
      }, LONG_PRESS_VISUAL_MS);

      longPressTimerRef.current = window.setTimeout(() => {
        longPressTimerRef.current = null;
        if (axisRef.current !== 'none') return;
        didLongPressRef.current = true;
        suppressClickUntilRef.current = performance.now() + 650;
        setPressing(false);
        try {
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(12);
          }
        } catch {
          // Ignore unsupported haptics
        }
        onPeekRef.current?.();
      }, LONG_PRESS_TRIGGER_MS);
    }
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'mouse' && e.buttons !== 1) return;
    const dx = e.clientX - startXRef.current;
    const dy = e.clientY - startYRef.current;

    if (
      Math.abs(dx) >= LONG_PRESS_MOVE_TOLERANCE ||
      Math.abs(dy) >= LONG_PRESS_MOVE_TOLERANCE
    ) {
      clearLongPressTimers();
    }

    if (!canEdit || didLongPressRef.current) return;

    if (axisRef.current === 'none') {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.15) {
        axisRef.current = 'x';
        didSwipeRef.current = true;
        setDragging(true);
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
      const now = performance.now();
      const dt = now - lastTimeRef.current;
      if (dt > 0) {
        const instV = (e.clientX - lastXRef.current) / dt;
        velocityXRef.current = velocityXRef.current * 0.35 + instV * 0.65;
        lastXRef.current = e.clientX;
        lastTimeRef.current = now;
      }
      setOffsetX(
        clampOffset(startOffsetRef.current + dx, startOffsetRef.current)
      );
    }
  }

  function finishDrag(e: React.PointerEvent<HTMLDivElement>) {
    clearLongPressTimers();
    if (e.pointerType === 'mouse') {
      endHorizontalMouseDrag();
    }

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

    const dx = e.clientX - startXRef.current;
    const dy = e.clientY - startYRef.current;
    const startOffset = startOffsetRef.current;
    const vx = velocityXRef.current;
    velocityXRef.current = 0;

    if (axisRef.current !== 'x') {
      axisRef.current = 'none';
      return;
    }
    axisRef.current = 'none';
    setDragging(false);
    // Suppress immediate click after pointer drag release; never leave didSwipeRef stuck true
    suppressClickUntilRef.current = performance.now() + 280;
    didSwipeRef.current = false;

    // 1. Closing from an already-open right tray ([編輯 | 刪除], startOffset < -10):
    // Any gentle right drag (>= 22px), right flick, or tap-with-wobble closes straight to 0 (never opens Pin).
    if (startOffset < -10) {
      const liveX = clampOffset(startOffset + dx, startOffset);
      const isTapWobble = Math.hypot(dx, dy) < TAP_WOBBLE_TOLERANCE;
      const shouldClose =
        isTapWobble ||
        liveX >= startOffset + CLOSE_DRAG_THRESHOLD ||
        vx > FLICK_VELOCITY;
      if (shouldClose) {
        suppressClickUntilRef.current = performance.now() + 260;
        didSwipeRef.current = false;
        setOffsetX(0);
      } else {
        setOffsetX(-rightActionWidth);
      }
      return;
    }

    // 2. Closing or completing Pin from an already-open left tray ([釘選], startOffset > 10):
    if (startOffset > 10) {
      const liveX = clampOffset(startOffset + dx, startOffset);
      if (dx > 18 && liveX >= FULL_PIN_THRESHOLD) {
        suppressClickUntilRef.current = performance.now() + 260;
        didSwipeRef.current = false;
        setOffsetX(0);
        onTogglePin();
        return;
      }
      const isTapWobble = Math.hypot(dx, dy) < TAP_WOBBLE_TOLERANCE;
      const shouldClose =
        isTapWobble ||
        liveX <= startOffset - CLOSE_DRAG_THRESHOLD ||
        vx < -FLICK_VELOCITY;
      if (shouldClose) {
        suppressClickUntilRef.current = performance.now() + 260;
        didSwipeRef.current = false;
        setOffsetX(0);
      } else {
        setOffsetX(LEFT_ACTION_WIDTH);
      }
      return;
    }

    // 3. Starting from closed rest state (startOffset === 0):
    const liveX = clampOffset(dx, 0);
    if (liveX >= FULL_PIN_THRESHOLD) {
      setOffsetX(0);
      onTogglePin();
      return;
    }
    if (liveX >= SNAP_THRESHOLD || (vx > 0.32 && liveX >= 18)) {
      setOffsetX(LEFT_ACTION_WIDTH);
      return;
    }
    if (liveX <= -SNAP_THRESHOLD || (vx < -0.32 && liveX <= -18)) {
      setOffsetX(-rightActionWidth);
      return;
    }
    setOffsetX(0);
  }

  function handlePointerLeave(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'mouse' && axisRef.current === 'none') {
      clearLongPressTimers();
    }
  }

  function handleContextMenu(e: React.MouseEvent<HTMLDivElement>) {
    if (!onPeekRef.current) return;
    e.preventDefault();
    clearLongPressTimers();
    if (
      offsetX === 0 &&
      !didLongPressRef.current &&
      performance.now() >= suppressClickUntilRef.current
    ) {
      suppressClickUntilRef.current = performance.now() + 300;
      onPeekRef.current();
    }
  }

  function handleRowClick() {
    if (
      didLongPressRef.current ||
      performance.now() < suppressClickUntilRef.current
    ) {
      didLongPressRef.current = false;
      return;
    }
    if (didSwipeRef.current) {
      didSwipeRef.current = false;
      return;
    }
    if (offsetX !== 0) {
      setOffsetX(0);
      return;
    }
    onOpen();
  }

  void currentUserId;
  const textMain = elderFont ? 'text-base' : 'text-sm';
  const isPending = variant === 'pending';
  const leftRevealed = offsetX > 20;
  const rightRevealed = offsetX < -20;

  const pendingReason = (() => {
    if (!isPending) return null;
    const missing: string[] = [];
    if (expense.subtotalMinor <= 0) missing.push('缺金額');
    if (!expense.paidBy) missing.push('缺付款人');
    if (expense.splitMode === 'equal') {
      if (expense.participantIds.length === 0) missing.push('未選分攤人');
    } else if (expense.splitMode === 'shares') {
      const sumW = Object.values(expense.shares ?? {}).reduce(
        (a, b) => a + b,
        0
      );
      if (sumW <= 0) missing.push('未設份數');
    } else if (expense.splitMode === 'exact') {
      const sumE = Object.values(expense.exactForeignAmounts ?? {}).reduce(
        (a, b) => a + b,
        0
      );
      if (sumE <= 0) missing.push('未填各人金額');
    } else if (
      expense.items.length === 0 ||
      expense.items.some(
        (i) =>
          !i.label.trim() ||
          i.amountMinor <= 0 ||
          i.participantIds.length === 0
      )
    ) {
      missing.push('項目未填完');
    }
    return missing.length > 0 ? missing.join(' · ') : '待補齊';
  })();

  const dateTimeLabel = formatShortDateTime(expense.spentAt);
  const tzLabel = expense.spentTimezone
    ? formatTimezoneLabel(expense.spentTimezone)
    : '';
  const reducedMotion = prefersReducedMotion();

  return (
    <div
      ref={rowRootRef}
      className={`group relative overflow-hidden select-none ${
        isPending && !contained ? 'rounded-2xl' : ''
      }`}
      style={
        isPending && !contained
          ? { border: '1px solid var(--border)' }
          : { borderColor: 'var(--border)' }
      }
    >
      {canEdit && (
        <>
          {/* Left Revealed Action: Swipe Right -> Pin / Unpin */}
          <button
            type="button"
            tabIndex={leftRevealed ? 0 : -1}
            aria-hidden={!leftRevealed}
            onClick={() => {
              setOffsetX(0);
              onTogglePin();
            }}
            className="absolute inset-y-0 left-0 flex flex-col items-center justify-center gap-1 text-[11px] font-semibold text-white cursor-pointer"
            style={{
              width: `${LEFT_ACTION_WIDTH}px`,
              background: 'var(--brand-fill, var(--brand))',
              color: '#ffffff',
              opacity:
                offsetX > 0 ? Math.min(1, offsetX / 36) : 0,
              transition:
                dragging || reducedMotion
                  ? 'none'
                  : offsetX > 0
                    ? 'opacity 160ms ease-out'
                    : 'opacity 200ms cubic-bezier(0.7, 0, 1, 1)',
              pointerEvents: leftRevealed ? 'auto' : 'none',
            }}
          >
            {expense.isPinned ? (
              <>
                <PinOff className="h-4 w-4" />
                <span>取消釘選</span>
              </>
            ) : (
              <>
                <Pin className="h-4 w-4" />
                <span>釘選</span>
              </>
            )}
          </button>

          {/* Right Revealed Actions: Swipe Left -> Edit + Delete */}
          <div
            aria-hidden={!rightRevealed}
            className="absolute inset-y-0 right-0 flex"
            style={{
              width: `${rightActionWidth}px`,
              opacity:
                offsetX < 0 ? Math.min(1, Math.abs(offsetX) / 36) : 0,
              transition:
                dragging || reducedMotion
                  ? 'none'
                  : offsetX < 0
                    ? 'opacity 160ms ease-out'
                    : 'opacity 200ms cubic-bezier(0.7, 0, 1, 1)',
              pointerEvents: rightRevealed ? 'auto' : 'none',
            }}
          >
            {onEdit && (
              <button
                type="button"
                tabIndex={rightRevealed ? 0 : -1}
                onClick={() => {
                  setOffsetX(0);
                  onEdit();
                }}
                className="flex flex-1 flex-col items-center justify-center gap-1 text-[11px] font-semibold text-white cursor-pointer"
                style={{
                  background: 'var(--brand-fill, var(--brand))',
                  color: '#ffffff',
                }}
              >
                <Pencil className="h-4 w-4" />
                <span>編輯</span>
              </button>
            )}
            <button
              type="button"
              tabIndex={rightRevealed ? 0 : -1}
              onClick={() => {
                setOffsetX(0);
                onDelete();
              }}
              className="flex flex-1 flex-col items-center justify-center gap-1 text-[11px] font-semibold text-white cursor-pointer"
              style={{
                background: 'var(--danger-fill, var(--danger))',
                color: '#ffffff',
              }}
            >
              <Trash2 className="h-4 w-4" />
              <span>刪除</span>
            </button>
          </div>
        </>
      )}

      {/* Foreground Swipeable Content */}
      <div
        onDragStart={(e) => e.preventDefault()}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onPointerLeave={handlePointerLeave}
        onContextMenu={handleContextMenu}
        className="relative touch-pan-y will-change-transform"
        style={{
          background: isPending
            ? 'linear-gradient(var(--warn-soft), var(--warn-soft)), var(--card)'
            : 'var(--card)',
          transform:
            pressing && offsetX === 0 && !reducedMotion
              ? 'translate3d(0, 0, 0) scale(0.985)'
              : `translate3d(${offsetX}px, 0, 0)`,
          transition:
            dragging || reducedMotion
              ? 'none'
              : 'transform 200ms cubic-bezier(0.32, 0.72, 0, 1)',
        }}
      >
        <button
          type="button"
          onClick={handleRowClick}
          className="flex min-h-[56px] w-full min-w-0 items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors cursor-pointer active:opacity-80 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-black/[0.022] dark:[@media(hover:hover)_and_(pointer:fine)]:hover:bg-white/[0.03] select-none"
          style={{ WebkitTouchCallout: 'none' }}
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
              {expense.paidBy ? (
                <MemberAvatar
                  name={memberNameMap.get(expense.paidBy) || '員'}
                  avatar={memberAvatarMap.get(expense.paidBy)}
                  userId={expense.paidBy}
                  size="md"
                />
              ) : (
                <span
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold"
                  style={{
                    background: 'var(--subtle)',
                    color: 'var(--muted)',
                  }}
                >
                  ?
                </span>
              )}
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-1.5">
                  {expense.isPinned && (
                    <Pin
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: 'var(--brand-text)' }}
                    />
                  )}
                  <p className={`truncate font-semibold ${textMain}`}>
                    {expense.title}
                  </p>
                  {expense.receiptR2Keys.length > 0 && (
                    <ImageIcon
                      className="h-3.5 w-3.5 shrink-0"
                      style={{
                        color: isPending ? 'var(--warn)' : 'var(--brand-text)',
                      }}
                    />
                  )}
                </div>

                {/* Subtitle line: date/time, timezone, category + calm 行前/私帳/pending badges */}
                <div
                  className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs tabular-nums"
                  style={{ color: 'var(--muted)' }}
                >
                  <span className="truncate">
                    {dateTimeLabel ? `${dateTimeLabel} ` : ''}
                    {tzLabel ? `${tzLabel} ` : ''}
                    {dateTimeLabel || tzLabel ? '· ' : ''}
                    {expense.category}
                  </span>
                  {expense.isPreTrip && (
                    <span
                      className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold leading-none"
                      style={{
                        background: 'var(--brand-soft)',
                        color: 'var(--brand-text)',
                      }}
                    >
                      行前
                    </span>
                  )}
                  {expense.visibility === 'private' && (
                    <span
                      className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold leading-none"
                      style={{
                        background: 'var(--subtle)',
                        color: 'var(--muted)',
                      }}
                    >
                      <Lock className="h-3 w-3" />
                      私帳
                    </span>
                  )}
                  {pendingReason && (
                    <span
                      className="font-semibold"
                      style={{ color: 'var(--warn)' }}
                    >
                      · {pendingReason}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {expense.currency === 'TWD' ? (
                <div className="flex flex-col items-end justify-center leading-tight tabular-nums whitespace-nowrap">
                  <span
                    className={`font-bold ${
                      elderFont ? 'text-lg' : 'text-[15px]'
                    }`}
                    style={{ color: 'var(--ink)' }}
                  >
                    {formatTwd(expense.breakdown?.finalBaseTotalMinor ?? 0)}
                  </span>
                </div>
              ) : (
                <div className="flex flex-col items-end justify-center leading-tight tabular-nums whitespace-nowrap">
                  <span
                    className={`font-bold ${
                      elderFont ? 'text-lg' : 'text-[15px]'
                    }`}
                    style={{ color: 'var(--ink)' }}
                  >
                    {formatForeign(
                      expense.currency,
                      expense.breakdown?.netForeignMinor ??
                        Math.max(
                          0,
                          expense.subtotalMinor +
                            expense.taxMinor +
                            expense.tipMinor -
                            expense.discountMinor -
                            expense.taxRefundMinor
                        )
                    )}
                  </span>
                  <span
                    className="mt-0.5 text-[11px] font-medium"
                    style={{ color: 'var(--muted)' }}
                  >
                    {formatTwd(expense.breakdown?.finalBaseTotalMinor ?? 0)}
                  </span>
                </div>
              )}

              <ChevronRight
                className="h-4 w-4 shrink-0"
                style={{ color: isPending ? 'var(--warn)' : 'var(--muted)' }}
              />
            </div>
        </button>
      </div>
    </div>
  );
}
