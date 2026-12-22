import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

interface Props {
  images: string[];
  initialIndex?: number;
  onClose: () => void;
}

export function PhotoLightbox({ images, initialIndex = 0, onClose }: Props) {
  const safeInitial = Math.min(
    Math.max(0, initialIndex),
    Math.max(0, images.length - 1)
  );
  const [index, setIndex] = useState(safeInitial);
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);

  const startXRef = useRef<number | null>(null);
  const startYRef = useRef<number | null>(null);
  const lockAxisRef = useRef<'x' | 'y' | null>(null);

  const count = images.length;
  const canPrev = index > 0;
  const canNext = index < count - 1;

  const goPrev = useCallback(() => {
    setIndex((i) => (i > 0 ? i - 1 : i));
  }, []);

  const goNext = useCallback(() => {
    setIndex((i) => (i < count - 1 ? i + 1 : i));
  }, [count]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') goPrev();
      else if (e.key === 'ArrowRight') goNext();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, goPrev, goNext]);

  if (count === 0) return null;

  function handleTouchStart(e: React.TouchEvent) {
    if (e.touches.length !== 1) return;
    const t = e.touches[0]!;
    startXRef.current = t.clientX;
    startYRef.current = t.clientY;
    lockAxisRef.current = null;
    setDragging(true);
  }

  function handleTouchMove(e: React.TouchEvent) {
    if (startXRef.current === null || startYRef.current === null) return;
    const t = e.touches[0];
    if (!t) return;
    const dx = t.clientX - startXRef.current;
    const dy = t.clientY - startYRef.current;

    if (!lockAxisRef.current && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
      lockAxisRef.current = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
    }
    if (lockAxisRef.current === 'x') {
      const resistance =
        (dx > 0 && !canPrev) || (dx < 0 && !canNext) ? 0.25 : 1;
      setDragOffsetX(dx * resistance);
    }
  }

  function handleTouchEnd() {
    if (lockAxisRef.current === 'x') {
      if (dragOffsetX <= -50 && canNext) {
        goNext();
      } else if (dragOffsetX >= 50 && canPrev) {
        goPrev();
      }
    }
    startXRef.current = null;
    startYRef.current = null;
    lockAxisRef.current = null;
    setDragOffsetX(0);
    setDragging(false);
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex flex-col justify-between bg-black/92 text-white select-none"
      onClick={onClose}
    >
      {/* Top Bar: Counter + Close */}
      <div
        className="flex items-center justify-between px-4 pt-4 pb-2"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold tabular-nums">
          {index + 1} / {count}
          {count > 1 ? ' · 左右滑動切換' : ''}
        </span>
        <button
          type="button"
          aria-label="關閉圖片預覽"
          onClick={onClose}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Main Swipeable Viewport */}
      <div
        className="relative flex flex-1 items-center justify-center overflow-hidden px-4"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onClick={(e) => e.stopPropagation()}
      >
        {canPrev && (
          <button
            type="button"
            aria-label="上一張"
            onClick={goPrev}
            className="hidden sm:flex absolute left-4 z-10 h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur-sm transition hover:bg-white/25"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
        )}

        <div
          className="flex max-h-[78dvh] max-w-full items-center justify-center"
          style={{
            transform: `translateX(${dragOffsetX}px)`,
            transition: dragging ? 'none' : 'transform 200ms ease-out',
          }}
        >
          <img
            src={images[index]}
            alt={`圖片 ${index + 1}`}
            draggable={false}
            className="max-h-[78dvh] max-w-[92vw] rounded-2xl object-contain shadow-2xl"
          />
        </div>

        {canNext && (
          <button
            type="button"
            aria-label="下一張"
            onClick={goNext}
            className="hidden sm:flex absolute right-4 z-10 h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur-sm transition hover:bg-white/25"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        )}
      </div>

      {/* Bottom Thumbnail / Dot Strip (When Multiple Photos) */}
      <div
        className="flex items-center justify-center gap-2 px-4 pb-6 pt-2"
        onClick={(e) => e.stopPropagation()}
      >
        {count > 1 &&
          images.map((src, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setIndex(i)}
              className="overflow-hidden rounded-lg transition"
              style={{
                border:
                  i === index
                    ? '2px solid #ffffff'
                    : '2px solid rgba(255,255,255,0.2)',
                opacity: i === index ? 1 : 0.55,
              }}
            >
              <img
                src={src}
                alt={`縮圖 ${i + 1}`}
                className="h-11 w-9 object-cover"
              />
            </button>
          ))}
      </div>
    </div>
  );
}
