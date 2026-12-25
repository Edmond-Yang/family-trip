import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useReducedMotion } from 'motion/react';

export interface SwipeCarouselPage {
  id: string;
  label: string;
  hasValue?: boolean;
  content: ReactNode;
}

interface Props {
  pages: SwipeCarouselPage[];
  activeId: string;
  onChange: (nextId: string) => void;
  ariaLabel: string;
  /** Swipe axis: horizontal (default) or vertical */
  orientation?: 'horizontal' | 'vertical';
  /** Optional fixed height class for the slide viewport (e.g. 'h-[192px]' or 'flex-1 min-h-0') */
  heightClass?: string;
  /** Optional inline style for the scroll track (e.g. explicit pixel height for vertical snap) */
  trackStyle?: CSSProperties;
  /** Optional wrapper class (e.g. 'flex-1 flex flex-col min-h-0') */
  className?: string;
  /** Hide the centered active page title when parent renders its own header */
  hideTitle?: boolean;
  /** Hide the pagination dots when parent already renders its own tab/step bar */
  hideDots?: boolean;
  /** Position of horizontal pagination dots relative to slides (default 'top') */
  dotsPosition?: 'top' | 'bottom';
  /** Side of vertical pagination dots relative to slides (default 'right') */
  verticalDotsSide?: 'left' | 'right';
  /** Optional class override for the centered active page title */
  titleClassName?: string;
  /** Disable vertical scrolling inside pages (horizontal pagination only) */
  disableVerticalScroll?: boolean;
  /** Temporarily disable scroll-snap (e.g. while an inline editor is expanded) */
  disableSnap?: boolean;
}

/**
 * Apple-style swipe carousel:
 * - Horizontal mode renders all slides side-by-side on a GPU-accelerated flex track
 *   with 1:1 finger tracking, velocity-aware ±1 page snapping, and smooth continuous
 *   transitions.
 * - Vertical mode uses native CSS scroll-snap (`snap-y`).
 * - Respects prefers-reduced-motion, uses semantic accent tokens, and provides
 *   keyboard arrow navigation + touch-friendly dot hit areas.
 */
export function SwipeCarousel({
  pages,
  activeId,
  onChange,
  ariaLabel,
  orientation = 'horizontal',
  heightClass = '',
  trackStyle,
  className = '',
  hideTitle = false,
  hideDots = false,
  dotsPosition = 'top',
  verticalDotsSide = 'right',
  titleClassName = 'text-sm font-bold tracking-tight',
  disableSnap = false,
}: Props) {
  const reducedMotion = useReducedMotion();
  const trackRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<Array<HTMLDivElement | null>>([]);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const programmaticRef = useRef(false);
  const lastScrollIdRef = useRef<string | null>(null);
  const scrollTimerRef = useRef<number | null>(null);
  const isVertical = orientation === 'vertical';

  const activeIndex = Math.max(
    0,
    pages.findIndex((p) => p.id === activeId)
  );
  const activePage = pages[activeIndex] ?? pages[0];

  // Continuous horizontal track gesture state
  const [dragX, setDragX] = useState(0);
  const [isDraggingX, setIsDraggingX] = useState(false);
  const [activeHeight, setActiveHeight] = useState<number | null>(null);
  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const lastMoveXRef = useRef<number>(0);
  const lastMoveTimeRef = useRef<number>(0);
  const velocityXRef = useRef<number>(0);
  const rawDxRef = useRef<number>(0);
  const axisLockRef = useRef<'x' | 'y' | null>(null);

  // Hug active slide height smoothly when no fixed heightClass is provided
  useEffect(() => {
    if (isVertical || heightClass) {
      setActiveHeight(null);
      return;
    }
    const el = slideRefs.current[activeIndex];
    if (!el) return;

    const measure = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      if (h > 0) setActiveHeight(h);
    };
    measure();

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeIndex, heightClass, isVertical, pages.length]);

  // Vertical scroll-snap sync
  useEffect(() => {
    if (!isVertical) return;
    if (lastScrollIdRef.current === activeId) {
      lastScrollIdRef.current = null;
      return;
    }
    const el = trackRef.current;
    if (!el) return;
    const targetTop = activeIndex * el.clientHeight;
    if (Math.abs(el.scrollTop - targetTop) < 4) return;
    programmaticRef.current = true;
    el.scrollTo({
      top: targetTop,
      behavior: reducedMotion ? 'auto' : 'smooth',
    });
    if (scrollTimerRef.current !== null) {
      window.clearTimeout(scrollTimerRef.current);
    }
    scrollTimerRef.current = window.setTimeout(
      () => {
        programmaticRef.current = false;
      },
      reducedMotion ? 40 : 360
    );
  }, [activeId, activeIndex, isVertical, reducedMotion]);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current !== null) {
        window.clearTimeout(scrollTimerRef.current);
      }
    };
  }, []);

  function handleVerticalScroll() {
    const el = trackRef.current;
    if (!el || programmaticRef.current) return;
    const stride = el.clientHeight;
    if (stride <= 0) return;
    const idx = Math.round(el.scrollTop / stride);
    const clamped = Math.max(0, Math.min(pages.length - 1, idx));
    const page = pages[clamped];
    if (page && page.id !== activeId) {
      lastScrollIdRef.current = page.id;
      onChange(page.id);
    }
  }

  function handleDotKeyDown(
    e: KeyboardEvent<HTMLButtonElement>,
    idx: number,
    vertical: boolean
  ) {
    const prevKey = vertical ? 'ArrowUp' : 'ArrowLeft';
    const nextKey = vertical ? 'ArrowDown' : 'ArrowRight';
    let nextIdx: number | null = null;
    if (e.key === nextKey) {
      nextIdx = (idx + 1) % pages.length;
    } else if (e.key === prevKey) {
      nextIdx = (idx - 1 + pages.length) % pages.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = pages.length - 1;
    }
    if (nextIdx === null) return;
    e.preventDefault();
    const target = pages[nextIdx];
    if (target) {
      onChange(target.id);
      tabRefs.current[nextIdx]?.focus();
    }
  }

  function handleTouchStart(e: React.TouchEvent) {
    if (disableSnap || pages.length <= 1 || e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-no-swipe="true"]')) {
      return;
    }
    const activeEl =
      typeof document !== 'undefined' ? document.activeElement : null;
    if (
      target &&
      activeEl &&
      (target === activeEl || target.closest('input, textarea') === activeEl) &&
      activeEl.matches('input, textarea')
    ) {
      return;
    }
    const t = e.touches[0]!;
    touchStartXRef.current = t.clientX;
    touchStartYRef.current = t.clientY;
    lastMoveXRef.current = t.clientX;
    lastMoveTimeRef.current = performance.now();
    velocityXRef.current = 0;
    rawDxRef.current = 0;
    axisLockRef.current = null;
  }

  function handleTouchMove(e: React.TouchEvent) {
    if (touchStartXRef.current === null || touchStartYRef.current === null) {
      return;
    }
    const t = e.touches[0];
    if (!t) return;
    const dx = t.clientX - touchStartXRef.current;
    const dy = t.clientY - touchStartYRef.current;

    if (!axisLockRef.current) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      if (Math.abs(dx) > Math.abs(dy) * 0.95) {
        const isNested = Boolean(
          viewportRef.current?.parentElement?.closest(
            '[data-swipe-carousel="horizontal"], [data-section-rail-stage="horizontal"]'
          )
        );
        const atBoundary =
          (activeIndex === 0 && dx > 0) ||
          (activeIndex === pages.length - 1 && dx < 0);
        if (isNested && atBoundary) {
          touchStartXRef.current = null;
          touchStartYRef.current = null;
          rawDxRef.current = 0;
          axisLockRef.current = null;
          return;
        }
        axisLockRef.current = 'x';
      } else {
        axisLockRef.current = 'y';
      }
    }

    if (axisLockRef.current === 'x') {
      e.stopPropagation();
      const now = performance.now();
      const dt = now - lastMoveTimeRef.current;
      if (dt > 0) {
        const instV = (t.clientX - lastMoveXRef.current) / dt;
        velocityXRef.current = velocityXRef.current * 0.35 + instV * 0.65;
        lastMoveXRef.current = t.clientX;
        lastMoveTimeRef.current = now;
      }
      if (!isDraggingX) setIsDraggingX(true);
      rawDxRef.current = dx;
      const vw = viewportRef.current?.clientWidth || 360;
      const atStart = activeIndex === 0 && dx > 0;
      const atEnd = activeIndex === pages.length - 1 && dx < 0;
      const effectiveDx = atStart || atEnd ? dx * 0.28 : dx;
      const maxDrag = vw * 0.92;
      setDragX(Math.max(-maxDrag, Math.min(maxDrag, effectiveDx)));
    }
  }

  function handleTouchEnd(e: React.TouchEvent) {
    if (axisLockRef.current === 'x') {
      e.stopPropagation();
      const vw = viewportRef.current?.clientWidth || 360;
      const dx = rawDxRef.current;
      const velocityX = velocityXRef.current;
      const distThreshold = Math.min(48, vw * 0.14);

      const shouldGoNext =
        (dx <= -distThreshold || (velocityX < -0.2 && dx < -10)) &&
        activeIndex < pages.length - 1;
      const shouldGoPrev =
        (dx >= distThreshold || (velocityX > 0.2 && dx > 10)) &&
        activeIndex > 0;

      if (shouldGoNext) {
        onChange(pages[activeIndex + 1]!.id);
      } else if (shouldGoPrev) {
        onChange(pages[activeIndex - 1]!.id);
      }
    }
    touchStartXRef.current = null;
    touchStartYRef.current = null;
    rawDxRef.current = 0;
    velocityXRef.current = 0;
    axisLockRef.current = null;
    setDragX(0);
    setIsDraggingX(false);
  }

  if (isVertical) {
    const verticalDots =
      pages.length > 1 ? (
        <div
          className="flex shrink-0 flex-col items-center justify-center gap-0.5 py-1"
          role="tablist"
          aria-orientation="vertical"
          aria-label={ariaLabel}
        >
          {pages.map((page, idx) => {
            const selected = page.id === activePage?.id;
            return (
              <button
                key={page.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-label={page.label}
                tabIndex={selected ? 0 : -1}
                onClick={() => onChange(page.id)}
                onKeyDown={(e) => handleDotKeyDown(e, idx, true)}
                className="flex min-h-[32px] min-w-[32px] items-center justify-center rounded-full cursor-pointer"
              >
                <span
                  className="block rounded-full transition-all duration-200 motion-reduce:transition-none"
                  style={{
                    width: 7,
                    height: selected ? 18 : 7,
                    background: selected
                      ? 'var(--brand-fill, var(--brand))'
                      : page.hasValue
                        ? 'var(--brand-text, var(--brand))'
                        : 'var(--grabber)',
                    opacity: !selected && page.hasValue ? 0.45 : 1,
                  }}
                />
              </button>
            );
          })}
        </div>
      ) : null;

    return (
      <div className={`flex items-center gap-1.5 ${className}`}>
        {verticalDotsSide === 'left' && verticalDots}
        <div
          ref={trackRef}
          onScroll={handleVerticalScroll}
          className={`flex min-w-0 flex-1 flex-col overflow-y-auto ${
            disableSnap ? '' : 'snap-y snap-mandatory'
          } [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${heightClass}`}
          style={{
            WebkitOverflowScrolling: 'touch',
            overscrollBehaviorY: 'contain',
            ...trackStyle,
          }}
        >
          {pages.map((page, idx) => (
            <div
              key={page.id}
              aria-hidden={idx !== activeIndex}
              inert={idx !== activeIndex}
              className={`h-full w-full shrink-0 py-1.5 ${
                disableSnap
                  ? 'overflow-y-auto'
                  : 'snap-start snap-always overflow-hidden'
              } [scrollbar-width:none] [&::-webkit-scrollbar]:hidden`}
            >
              {page.content}
            </div>
          ))}
        </div>
        {verticalDotsSide !== 'left' && verticalDots}
      </div>
    );
  }

  const showDots = !hideDots && pages.length > 1;
  const dotsElement = showDots ? (
    <div
      className="flex items-center justify-center gap-0.5"
      role="tablist"
      aria-orientation="horizontal"
      aria-label={ariaLabel}
    >
      {pages.map((page, idx) => {
        const selected = page.id === activePage?.id;
        return (
          <button
            key={page.id}
            ref={(el) => {
              tabRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-label={page.label}
            tabIndex={selected ? 0 : -1}
            onClick={() => {
              if (idx !== activeIndex) {
                onChange(page.id);
              }
            }}
            onKeyDown={(e) => handleDotKeyDown(e, idx, false)}
            className="flex min-h-[32px] min-w-[32px] items-center justify-center rounded-full cursor-pointer"
          >
            <span
              className="block rounded-full transition-all duration-200 motion-reduce:transition-none"
              style={{
                height: 7,
                width: selected ? 18 : 7,
                background: selected
                  ? 'var(--brand-fill, var(--brand))'
                  : page.hasValue
                    ? 'var(--brand-text, var(--brand))'
                    : 'var(--grabber)',
                opacity: !selected && page.hasValue ? 0.45 : 1,
              }}
            />
          </button>
        );
      })}
    </div>
  ) : null;

  const showTopHeader = !hideTitle || (showDots && dotsPosition === 'top');

  return (
    <div
      className={`min-w-0 ${showTopHeader || showDots ? 'space-y-2' : ''} ${className}`}
    >
      {showTopHeader && (
        <div className="flex flex-col items-center justify-center gap-1 px-1">
          {dotsPosition === 'top' && dotsElement}
          {!hideTitle && activePage && (
            <span className={titleClassName}>{activePage.label}</span>
          )}
        </div>
      )}

      <div
        ref={viewportRef}
        data-swipe-carousel="horizontal"
        className={`-mx-3.5 w-[calc(100%+1.75rem)] min-w-0 overflow-hidden overscroll-x-contain ${heightClass}`}
        style={{
          touchAction: 'pan-y',
          height: !heightClass && activeHeight ? `${activeHeight}px` : undefined,
          transition:
            !heightClass && !isDraggingX && !reducedMotion
              ? 'height 0.28s cubic-bezier(0.22, 1, 0.36, 1)'
              : undefined,
          ...trackStyle,
        }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
      >
        <div
          className={`flex w-full ${heightClass ? 'h-full items-stretch' : 'items-start'}`}
          style={{
            transform: `translate3d(calc(${-activeIndex * 100}% + ${dragX}px), 0, 0)`,
            transition:
              isDraggingX || reducedMotion
                ? 'none'
                : 'transform 0.34s cubic-bezier(0.32, 0.72, 0, 1)',
            willChange: 'transform',
          }}
        >
          {pages.map((page, idx) => (
            <div
              key={page.id}
              ref={(el) => {
                slideRefs.current[idx] = el;
              }}
              className={`w-full min-w-0 shrink-0 overflow-x-hidden px-3.5 ${
                heightClass ? 'h-full overflow-y-auto overscroll-contain' : ''
              }`}
              aria-hidden={idx !== activeIndex}
              inert={idx !== activeIndex}
            >
              {page.content}
            </div>
          ))}
        </div>
      </div>

      {dotsPosition === 'bottom' && dotsElement && (
        <div className="flex items-center justify-center pt-0.5">
          {dotsElement}
        </div>
      )}
    </div>
  );
}
