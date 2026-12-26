import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useReducedMotion } from 'motion/react';
import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut } from 'lucide-react';

export interface PhotoLightboxProps {
  images: string[];
  initialIndex?: number;
  onClose: () => void;
}

const DOUBLE_TAP_SCALE = 2.4;
const MIN_SCALE = 1;
const MAX_SCALE = 3.2;
const ENTER_EXIT_MS = 180;
const SWIPE_DISMISS_MS = 220;
const APPLE_EASE_CSS = 'cubic-bezier(0.32, 0.72, 0, 1)';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function useMediaFlag(query: string): boolean {
  const [matched, setMatched] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mql = window.matchMedia(query);
    const update = () => setMatched(mql.matches);
    update();
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', update);
      return () => mql.removeEventListener('change', update);
    }
    mql.addListener(update);
    return () => mql.removeListener(update);
  }, [query]);

  return matched;
}

export function PhotoLightbox({
  images,
  initialIndex = 0,
  onClose,
}: PhotoLightboxProps) {
  const safeInitial = Math.min(
    Math.max(0, initialIndex),
    Math.max(0, images.length - 1)
  );
  const reducedMotion = useReducedMotion();
  const [phase, setPhase] = useState<
    'entering' | 'open' | 'closing-fade' | 'closing-swipe'
  >(() => (reducedMotion ? 'open' : 'entering'));
  const [index, setIndex] = useState(safeInitial);
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [dismissOffsetY, setDismissOffsetY] = useState(0);
  const [dragging, setDragging] = useState(false);

  // Zoom & pan state (for reading fine receipt print)
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [naturalRatios, setNaturalRatios] = useState<Record<string, number>>(
    {}
  );
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  const reducedTransparency = useMediaFlag(
    '(prefers-reduced-transparency: reduce)'
  );
  const isTouchDevice = useMediaFlag('(pointer: coarse), (hover: none)');

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);
  const gestureModeRef = useRef<
    'none' | 'swipe-x' | 'dismiss-y' | 'pan' | 'pinch'
  >('none');
  const startXRef = useRef<number | null>(null);
  const startYRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const lastXRef = useRef<number>(0);
  const lastYRef = useRef<number>(0);
  const lastMoveTimeRef = useRef<number>(0);
  const velocityYRef = useRef<number>(0);
  const didGestureRef = useRef<boolean>(false);

  // Pan & pinch anchors
  const panStartRef = useRef({ x: 0, y: 0 });
  const pinchStartDistRef = useRef<number>(0);
  const pinchStartScaleRef = useRef<number>(1);
  const pinchStartPanRef = useRef({ x: 0, y: 0 });
  const pinchStartMidRef = useRef({ x: 0, y: 0 });

  // Mouse pan support while zoomed on desktop
  const mousePanActiveRef = useRef(false);
  const mouseStartRef = useRef({ x: 0, y: 0 });

  // Double-tap tracking
  const lastTapRef = useRef<{ time: number; x: number; y: number }>({
    time: 0,
    x: 0,
    y: 0,
  });

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const count = images.length;
  const activeIndex = Math.min(index, Math.max(0, count - 1));
  const canPrev = activeIndex > 0;
  const canNext = activeIndex < count - 1;

  // Smooth 180ms entrance fade/scale via double-rAF so initial frame commits before transitioning
  useEffect(() => {
    if (reducedMotion) {
      setPhase('open');
      return;
    }
    let raf2: number | null = null;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        if (!closingRef.current) {
          setPhase('open');
        }
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2 !== null) window.cancelAnimationFrame(raf2);
    };
  }, [reducedMotion]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  const triggerClose = useCallback(
    (mode: 'fade' | 'swipe') => {
      if (closingRef.current) return;
      closingRef.current = true;
      gestureModeRef.current = 'none';
      setDragging(false);

      if (reducedMotion) {
        onCloseRef.current();
        return;
      }

      if (mode === 'swipe') {
        const vh =
          typeof window !== 'undefined' ? window.innerHeight : 844;
        setPhase('closing-swipe');
        setDismissOffsetY(Math.max(vh * 0.72, 560));
        closeTimerRef.current = window.setTimeout(() => {
          closeTimerRef.current = null;
          onCloseRef.current();
        }, SWIPE_DISMISS_MS);
      } else {
        setPhase('closing-fade');
        closeTimerRef.current = window.setTimeout(() => {
          closeTimerRef.current = null;
          onCloseRef.current();
        }, ENTER_EXIT_MS);
      }
    },
    [reducedMotion]
  );

  const triggerCloseRef = useRef(triggerClose);
  triggerCloseRef.current = triggerClose;

  const resetZoom = useCallback(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const clampPanForScale = useCallback(
    (nextX: number, nextY: number, targetScale: number) => {
      if (targetScale <= 1) return { x: 0, y: 0 };
      const rect = viewportRef.current?.getBoundingClientRect();
      const vw = rect?.width || window.innerWidth || 375;
      const vh = rect?.height || window.innerHeight * 0.78 || 600;
      const maxX = ((targetScale - 1) * vw) / 2;
      const maxY = ((targetScale - 1) * vh) / 2;
      return {
        x: clamp(nextX, -maxX, maxX),
        y: clamp(nextY, -maxY, maxY),
      };
    },
    []
  );

  const toggleZoomAt = useCallback(
    (clientX?: number, clientY?: number) => {
      if (closingRef.current) return;
      if (scale > 1.05) {
        resetZoom();
        return;
      }
      const nextScale = DOUBLE_TAP_SCALE;
      const rect = viewportRef.current?.getBoundingClientRect();
      if (rect && clientX !== undefined && clientY !== undefined) {
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dx = clientX - cx;
        const dy = clientY - cy;
        const nextPan = clampPanForScale(
          -dx * (nextScale - 1),
          -dy * (nextScale - 1),
          nextScale
        );
        setScale(nextScale);
        setPan(nextPan);
      } else {
        setScale(nextScale);
        setPan({ x: 0, y: 0 });
      }
    },
    [clampPanForScale, resetZoom, scale]
  );

  const goPrev = useCallback(() => {
    if (closingRef.current) return;
    setScale(1);
    setPan({ x: 0, y: 0 });
    setIndex((i) => (i > 0 ? i - 1 : i));
  }, []);

  const goNext = useCallback(() => {
    if (closingRef.current) return;
    setScale(1);
    setPan({ x: 0, y: 0 });
    setIndex((i) => (i < count - 1 ? i + 1 : i));
  }, [count]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        triggerCloseRef.current('fade');
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        goNext();
      }
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [goPrev, goNext]);

  if (count === 0) return null;

  function handleTouchStart(e: React.TouchEvent) {
    e.stopPropagation();
    if (closingRef.current) return;
    if (e.touches.length === 2) {
      const t1 = e.touches[0]!;
      const t2 = e.touches[1]!;
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      pinchStartDistRef.current = Math.max(1, dist);
      pinchStartScaleRef.current = scale;
      pinchStartPanRef.current = pan;
      pinchStartMidRef.current = {
        x: (t1.clientX + t2.clientX) / 2,
        y: (t1.clientY + t2.clientY) / 2,
      };
      gestureModeRef.current = 'pinch';
      didGestureRef.current = true;
      setDragging(true);
      setDragOffsetX(0);
      setDismissOffsetY(0);
      return;
    }

    if (e.touches.length !== 1) return;
    const t = e.touches[0]!;
    startXRef.current = t.clientX;
    startYRef.current = t.clientY;
    lastXRef.current = t.clientX;
    lastYRef.current = t.clientY;
    const now = performance.now();
    startTimeRef.current = now;
    lastMoveTimeRef.current = now;
    velocityYRef.current = 0;
    didGestureRef.current = false;

    if (scale > 1.02) {
      gestureModeRef.current = 'pan';
      panStartRef.current = pan;
    } else {
      gestureModeRef.current = 'none';
    }
    setDragging(true);
  }

  function handleTouchMove(e: React.TouchEvent) {
    e.stopPropagation();
    if (closingRef.current) return;

    if (gestureModeRef.current === 'pinch' && e.touches.length === 2) {
      const t1 = e.touches[0]!;
      const t2 = e.touches[1]!;
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      const midX = (t1.clientX + t2.clientX) / 2;
      const midY = (t1.clientY + t2.clientY) / 2;
      const nextScale = clamp(
        pinchStartScaleRef.current * (dist / pinchStartDistRef.current),
        MIN_SCALE,
        MAX_SCALE
      );
      const deltaMidX = midX - pinchStartMidRef.current.x;
      const deltaMidY = midY - pinchStartMidRef.current.y;
      const nextPan = clampPanForScale(
        pinchStartPanRef.current.x + deltaMidX,
        pinchStartPanRef.current.y + deltaMidY,
        nextScale
      );
      setScale(nextScale);
      setPan(nextPan);
      return;
    }

    if (
      startXRef.current === null ||
      startYRef.current === null ||
      e.touches.length !== 1
    ) {
      return;
    }

    const t = e.touches[0]!;
    const dx = t.clientX - startXRef.current;
    const dy = t.clientY - startYRef.current;
    const now = performance.now();
    const dt = now - lastMoveTimeRef.current;
    if (dt > 0) {
      const instVy = (t.clientY - lastYRef.current) / dt;
      velocityYRef.current = velocityYRef.current * 0.35 + instVy * 0.65;
      lastMoveTimeRef.current = now;
    }
    lastXRef.current = t.clientX;
    lastYRef.current = t.clientY;

    if (gestureModeRef.current === 'pan') {
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        didGestureRef.current = true;
      }
      const nextPan = clampPanForScale(
        panStartRef.current.x + dx,
        panStartRef.current.y + dy,
        scale
      );
      setPan(nextPan);
      return;
    }

    if (gestureModeRef.current === 'none') {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      if (Math.abs(dx) >= Math.abs(dy)) {
        gestureModeRef.current = 'swipe-x';
      } else if (dy > 0) {
        gestureModeRef.current = 'dismiss-y';
      } else {
        return;
      }
    }

    if (gestureModeRef.current === 'swipe-x') {
      didGestureRef.current = true;
      const resistance =
        (dx > 0 && !canPrev) || (dx < 0 && !canNext) ? 0.28 : 1;
      setDragOffsetX(dx * resistance);
    } else if (gestureModeRef.current === 'dismiss-y') {
      didGestureRef.current = true;
      setDismissOffsetY(Math.max(0, dy));
    }
  }

  function handleTouchEnd(e: React.TouchEvent) {
    e.stopPropagation();
    if (closingRef.current) return;

    const mode = gestureModeRef.current;

    if (mode === 'pinch') {
      if (e.touches.length === 1) {
        // Smooth transition from 2-finger pinch to 1-finger pan
        const t = e.touches[0]!;
        startXRef.current = t.clientX;
        startYRef.current = t.clientY;
        panStartRef.current = pan;
        gestureModeRef.current = scale > 1.05 ? 'pan' : 'none';
        return;
      }
      if (scale < 1.08) {
        resetZoom();
      }
    } else if (mode === 'swipe-x' && startXRef.current !== null) {
      const dx = lastXRef.current - startXRef.current;
      const elapsed = Math.max(1, performance.now() - startTimeRef.current);
      const velocity = dx / elapsed;
      const width = viewportRef.current?.clientWidth || window.innerWidth || 375;
      const threshold = Math.min(80, width * 0.2);

      if ((dx <= -threshold || velocity <= -0.35) && canNext) {
        goNext();
      } else if ((dx >= threshold || velocity >= 0.35) && canPrev) {
        goPrev();
      }
    } else if (mode === 'dismiss-y' && startYRef.current !== null) {
      const dy = Math.max(0, lastYRef.current - startYRef.current);
      const vy = velocityYRef.current;
      if (dy >= 96 || (dy >= 28 && vy >= 0.42)) {
        startXRef.current = null;
        startYRef.current = null;
        triggerClose('swipe');
        return;
      }
    } else if (
      !didGestureRef.current &&
      startXRef.current !== null &&
      startYRef.current !== null &&
      (e.target as HTMLElement | null)?.tagName === 'IMG'
    ) {
      // Check for double-tap on the photo to toggle 1× ↔ 2.4× zoom
      const now = performance.now();
      const prev = lastTapRef.current;
      const dist = Math.hypot(
        startXRef.current - prev.x,
        startYRef.current - prev.y
      );
      if (now - prev.time < 280 && dist < 36) {
        lastTapRef.current = { time: 0, x: 0, y: 0 };
        didGestureRef.current = true;
        toggleZoomAt(startXRef.current, startYRef.current);
      } else {
        lastTapRef.current = {
          time: now,
          x: startXRef.current,
          y: startYRef.current,
        };
      }
    }

    startXRef.current = null;
    startYRef.current = null;
    gestureModeRef.current = 'none';
    setDragOffsetX(0);
    setDismissOffsetY(0);
    setDragging(false);
  }

  function handleMouseDown(e: React.MouseEvent) {
    if (closingRef.current || scale <= 1.02) return;
    e.preventDefault();
    e.stopPropagation();
    mousePanActiveRef.current = true;
    mouseStartRef.current = { x: e.clientX, y: e.clientY };
    panStartRef.current = pan;
    didGestureRef.current = false;
    setDragging(true);
  }

  function handleMouseMove(e: React.MouseEvent) {
    if (!mousePanActiveRef.current) return;
    const dx = e.clientX - mouseStartRef.current.x;
    const dy = e.clientY - mouseStartRef.current.y;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      didGestureRef.current = true;
    }
    setPan(
      clampPanForScale(
        panStartRef.current.x + dx,
        panStartRef.current.y + dy,
        scale
      )
    );
  }

  function handleMouseUp() {
    if (!mousePanActiveRef.current) return;
    mousePanActiveRef.current = false;
    setDragging(false);
  }

  function handleBackdropClick(e: React.MouseEvent) {
    e.stopPropagation();
    if (closingRef.current) return;
    if (didGestureRef.current) {
      didGestureRef.current = false;
      return;
    }
    if (scale > 1.05) {
      resetZoom();
      return;
    }
    triggerClose('fade');
  }

  const isEnteringOrFading =
    phase === 'entering' || phase === 'closing-fade';
  const isSwipeClosing = phase === 'closing-swipe';
  const dismissProgress = isSwipeClosing
    ? 1
    : clamp(dismissOffsetY / 360, 0, 1);
  const dismissScale = isSwipeClosing
    ? 0.86
    : 1 - dismissProgress * 0.12;
  const backdropAlpha = isSwipeClosing
    ? 0
    : reducedTransparency
      ? 1
      : clamp(0.94 - dismissProgress * 0.68, 0.24, 0.94);

  const chromeOpacity = isSwipeClosing
    ? 0
    : clamp(1 - dismissProgress * 1.4, 0, 1);

  const controlBgClass = reducedTransparency
    ? 'bg-neutral-800 hover:bg-neutral-700 border border-white/20'
    : 'bg-white/15 hover:bg-white/25 backdrop-blur-sm';

  const trackTransition =
    dragging || reducedMotion
      ? 'none'
      : isSwipeClosing
        ? `transform ${SWIPE_DISMISS_MS}ms ${APPLE_EASE_CSS}, opacity ${SWIPE_DISMISS_MS}ms ${APPLE_EASE_CSS}`
        : `transform 320ms ${APPLE_EASE_CSS}`;

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="收據照片檢視"
      className="fixed inset-0 z-[70] flex flex-col justify-between text-white select-none overscroll-contain"
      style={{
        backgroundColor: `rgba(0, 0, 0, ${backdropAlpha})`,
        opacity: isEnteringOrFading ? 0 : 1,
        transition:
          dragging || reducedMotion
            ? 'none'
            : `background-color ${SWIPE_DISMISS_MS}ms ${APPLE_EASE_CSS}, opacity ${ENTER_EXIT_MS}ms ${APPLE_EASE_CSS}`,
      }}
      onClick={handleBackdropClick}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      onTouchCancel={(e) => e.stopPropagation()}
    >
      {/* Top Bar: Counter + crisp 36px Zoom & Close buttons (44px expanded touch hit area) */}
      <div
        className="flex items-center justify-between gap-2 px-4 pb-2"
        style={{
          paddingTop: 'calc(env(safe-area-inset-top, 0px) + 0.875rem)',
          opacity: chromeOpacity,
          transition:
            dragging || reducedMotion
              ? 'none'
              : `opacity ${SWIPE_DISMISS_MS}ms ${APPLE_EASE_CSS}`,
        }}
      >
        <span
          className={`rounded-full px-3 py-1.5 text-xs font-semibold tabular-nums ${
            reducedTransparency
              ? 'bg-neutral-800 border border-white/20'
              : 'bg-white/15'
          }`}
          onClick={(e) => e.stopPropagation()}
        >
          {activeIndex + 1} / {count}
          {count > 1 && isTouchDevice && scale <= 1.05
            ? ' · 左右滑動切換'
            : scale > 1.05
              ? ` · ${scale.toFixed(1)}×`
              : ''}
        </span>

        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label={scale > 1.05 ? '重設縮放' : '放大檢視'}
            onClick={(e) => {
              e.stopPropagation();
              toggleZoomAt();
            }}
            className={`relative flex h-9 w-9 items-center justify-center rounded-full text-white transition active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100 cursor-pointer before:content-[''] before:absolute before:-inset-1 ${controlBgClass}`}
          >
            {scale > 1.05 ? (
              <ZoomOut className="h-[18px] w-[18px]" />
            ) : (
              <ZoomIn className="h-[18px] w-[18px]" />
            )}
          </button>

          <button
            type="button"
            aria-label="關閉圖片預覽"
            onClick={(e) => {
              e.stopPropagation();
              triggerClose('fade');
            }}
            className={`relative flex h-9 w-9 items-center justify-center rounded-full text-white transition active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100 cursor-pointer before:content-[''] before:absolute before:-inset-1 ${controlBgClass}`}
          >
            <X className="h-[18px] w-[18px]" />
          </button>
        </div>
      </div>

      {/* Main Continuous Swipeable + Zoomable Track */}
      <div
        ref={viewportRef}
        className="relative flex flex-1 items-center overflow-hidden"
        style={{
          touchAction: 'none',
          paddingBottom:
            count === 1 ? 'env(safe-area-inset-bottom, 0px)' : undefined,
          transform: isEnteringOrFading ? 'scale(0.95)' : 'scale(1)',
          transition: reducedMotion
            ? 'none'
            : `transform ${ENTER_EXIT_MS}ms ${APPLE_EASE_CSS}`,
        }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
      >
        {canPrev && scale <= 1.05 && (
          <button
            type="button"
            aria-label="上一張"
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
            className={`hidden sm:flex absolute left-4 z-10 h-10 w-10 items-center justify-center rounded-full text-white transition motion-reduce:transition-none cursor-pointer before:content-[''] before:absolute before:-inset-1 ${controlBgClass}`}
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}

        <div
          className="flex h-full w-full items-center will-change-transform"
          style={{
            transform: `translate3d(calc(${-activeIndex * 100}% + ${dragOffsetX}px), ${dismissOffsetY}px, 0) scale(${dismissScale})`,
            opacity: isSwipeClosing ? 0 : 1,
            transition: trackTransition,
          }}
        >
          {images.map((src, i) => {
            const isActive = i === activeIndex;
            const ratio = naturalRatios[src];
            const isWideReceipt = ratio !== undefined && ratio > 1.25;
            const isBroken = Boolean(brokenImages[src]);
            return (
              <div
                key={`${src}-${i}`}
                className="flex h-full w-full shrink-0 items-center justify-center px-4"
              >
                {isBroken ? (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="flex max-w-xs flex-col items-center justify-center gap-2 rounded-3xl border border-white/15 bg-white/10 px-6 py-8 text-center backdrop-blur-md"
                  >
                    <p className="text-sm font-bold text-white">
                      收據原圖無法載入
                    </p>
                    <p className="text-xs leading-relaxed text-white/75">
                      圖片可能已被清除、損毀，或目前處於離線狀態
                    </p>
                  </div>
                ) : (
                  <img
                    src={src}
                    alt={`收據照片 ${i + 1}`}
                    draggable={false}
                    onError={() =>
                      setBrokenImages((prev) => ({ ...prev, [src]: true }))
                    }
                    onLoad={(e) => {
                      const el = e.currentTarget;
                      if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                        const nextRatio = el.naturalWidth / el.naturalHeight;
                        setNaturalRatios((prev) =>
                          prev[src] === nextRatio
                            ? prev
                            : { ...prev, [src]: nextRatio }
                        );
                      }
                    }}
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      toggleZoomAt(e.clientX, e.clientY);
                    }}
                    className={`rounded-2xl object-contain shadow-2xl will-change-transform ${
                      isWideReceipt
                        ? 'w-[88vw] max-w-5xl h-auto max-h-[80dvh]'
                        : 'h-[80dvh] max-h-[80dvh] w-auto max-w-[92vw]'
                    }`}
                    style={
                      isActive
                        ? {
                            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`,
                            transition:
                              dragging || reducedMotion
                                ? 'none'
                                : `transform 240ms ${APPLE_EASE_CSS}`,
                            cursor: scale > 1.05 ? 'grab' : 'zoom-in',
                          }
                        : undefined
                    }
                  />
                )}
              </div>
            );
          })}
        </div>

        {canNext && scale <= 1.05 && (
          <button
            type="button"
            aria-label="下一張"
            onClick={(e) => {
              e.stopPropagation();
              goNext();
            }}
            className={`hidden sm:flex absolute right-4 z-10 h-10 w-10 items-center justify-center rounded-full text-white transition motion-reduce:transition-none cursor-pointer before:content-[''] before:absolute before:-inset-1 ${controlBgClass}`}
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Bottom Thumbnail Strip — ONLY rendered when count > 1 so single photos stay centered */}
      {count > 1 && (
        <div
          className="flex items-center justify-center gap-2 px-4 pt-2"
          style={{
            paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 1.25rem)',
            opacity: chromeOpacity,
            transition:
              dragging || reducedMotion
                ? 'none'
                : `opacity ${SWIPE_DISMISS_MS}ms ${APPLE_EASE_CSS}`,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {images.map((src, i) => (
            <button
              key={`thumb-${i}`}
              type="button"
              onClick={() => {
                resetZoom();
                setIndex(i);
              }}
              aria-label={`切換到第 ${i + 1} 張`}
              aria-current={i === activeIndex ? 'true' : undefined}
              className={`h-11 w-11 overflow-hidden rounded-xl border-2 transition motion-reduce:transition-none cursor-pointer ${
                i === activeIndex
                  ? 'border-white scale-105 opacity-100 motion-reduce:scale-100'
                  : 'border-transparent opacity-55 hover:opacity-85'
              }`}
            >
              <img
                src={src}
                alt={`縮圖 ${i + 1}`}
                draggable={false}
                className="h-full w-full object-cover"
              />
            </button>
          ))}
        </div>
      )}
    </div>,
    document.body
  );
}
