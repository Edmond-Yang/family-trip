import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Share,
  X,
} from 'lucide-react';
import { APPLE_EASE } from '../lib/motion';
import type { ShareImagePage } from '../lib/share-image-utils';
import { useSheetSwipeDismiss } from '../lib/useSheetSwipeDismiss';

export interface ShareImagePreviewModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  imageUrl?: string | null;
  filename?: string;
  pages?: ShareImagePage[];
  sharing?: boolean;
  shareLabel?: string;
  downloadLabel?: string;
  onClose: () => void;
  onShare?: () => void | Promise<void>;
  onDownload?: () => void;
}

interface PreviewPageItem {
  dataUrl: string;
  filename: string;
  label?: string;
}

interface InnerProps {
  title: string;
  subtitle?: string;
  pages: PreviewPageItem[];
  sharing: boolean;
  shareLabel: string;
  downloadLabel: string;
  onClose: () => void;
  onShare?: () => void | Promise<void>;
  onDownload?: () => void;
}

function ShareImagePreviewSheet({
  title,
  subtitle,
  pages,
  sharing,
  shareLabel,
  downloadLabel,
  onClose,
  onShare,
  onDownload,
}: InnerProps) {
  const titleId = useId();
  const subtitleId = useId();
  const reducedMotion = useReducedMotion();
  const [isDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 640px)').matches;
  });
  const [activeIndex, setActiveIndex] = useState(0);
  const carouselRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const thumbStripRef = useRef<HTMLDivElement | null>(null);
  const captionRef = useRef<HTMLParagraphElement | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);
  const thumbRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const programmaticTargetRef = useRef<number | null>(null);
  const programmaticTimerRef = useRef<number | null>(null);

  const totalPages = pages.length;
  const isMulti = totalPages > 1;
  const [maxImageHeightPx, setMaxImageHeightPx] = useState<number | null>(null);

  const recomputeMaxImageHeight = useCallback(() => {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    const viewportH = vv ? vv.height : window.innerHeight;
    const desktopLayout = window.matchMedia?.('(min-width: 640px)').matches;
    const sheetBudgetH = Math.floor(viewportH * (desktopLayout ? 0.88 : 0.91));
    const headerH = headerRef.current?.offsetHeight ?? 64;
    const footerH = footerRef.current?.offsetHeight ?? 72;
    const extraH = isMulti
      ? (thumbStripRef.current?.offsetHeight ?? 100)
      : (captionRef.current?.offsetHeight ?? 24);
    const stagePaddingH = isMulti ? 16 : 20;
    const available = Math.max(
      160,
      sheetBudgetH - headerH - footerH - extraH - stagePaddingH
    );
    setMaxImageHeightPx((prev) =>
      prev !== null && Math.abs(prev - available) <= 1 ? prev : available
    );
  }, [isMulti]);

  useEffect(() => {
    recomputeMaxImageHeight();
    if (typeof window === 'undefined') return;
    const onResize = () => recomputeMaxImageHeight();
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => recomputeMaxImageHeight());
      if (headerRef.current) ro.observe(headerRef.current);
      if (thumbStripRef.current) ro.observe(thumbStripRef.current);
      if (captionRef.current) ro.observe(captionRef.current);
      if (footerRef.current) ro.observe(footerRef.current);
    }
    return () => {
      window.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
      ro?.disconnect();
    };
  }, [recomputeMaxImageHeight]);

  const { sheetRef, backdropRef, dismiss, handleTouchProps } =
    useSheetSwipeDismiss({ onClose });
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;

  const goToPage = useCallback(
    (nextIndex: number) => {
      const clamped = Math.max(0, Math.min(totalPages - 1, nextIndex));
      setActiveIndex(clamped);
      const container = carouselRef.current;
      if (container) {
        programmaticTargetRef.current = clamped;
        if (programmaticTimerRef.current !== null) {
          window.clearTimeout(programmaticTimerRef.current);
        }
        container.scrollTo({
          left: clamped * container.clientWidth,
          behavior: reducedMotion ? 'auto' : 'smooth',
        });
        programmaticTimerRef.current = window.setTimeout(() => {
          programmaticTargetRef.current = null;
        }, 420);
      }
    },
    [totalPages, reducedMotion]
  );

  useEffect(() => {
    return () => {
      if (programmaticTimerRef.current !== null) {
        window.clearTimeout(programmaticTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isMulti) return;
    const thumb = thumbRefs.current[activeIndex];
    thumb?.scrollIntoView({
      behavior: reducedMotion ? 'auto' : 'smooth',
      inline: 'center',
      block: 'nearest',
    });
  }, [activeIndex, isMulti, reducedMotion]);

  useEffect(() => {
    if (!isMulti) return;
    function handleResize() {
      const container = carouselRef.current;
      if (container && container.clientWidth > 0) {
        container.scrollLeft = activeIndex * container.clientWidth;
      }
    }
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [isMulti, activeIndex]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        dismissRef.current();
      } else if (isMulti && e.key === 'ArrowLeft') {
        e.preventDefault();
        goToPage(activeIndex - 1);
      } else if (isMulti && e.key === 'ArrowRight') {
        e.preventDefault();
        goToPage(activeIndex + 1);
      }
    }
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isMulti, activeIndex, goToPage]);

  function handleCarouselScroll() {
    const container = carouselRef.current;
    if (!container || container.clientWidth <= 0) return;
    const idx = Math.max(
      0,
      Math.min(totalPages - 1, Math.round(container.scrollLeft / container.clientWidth))
    );
    if (programmaticTargetRef.current !== null) {
      if (idx === programmaticTargetRef.current) {
        programmaticTargetRef.current = null;
      }
      return;
    }
    if (idx !== activeIndex) {
      setActiveIndex(idx);
    }
  }

  function handleFallbackDownload() {
    pages.forEach((page, idx) => {
      const trigger = () => {
        const a = document.createElement('a');
        a.href = page.dataUrl;
        a.download = page.filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      };
      if (idx === 0) {
        trigger();
      } else {
        window.setTimeout(trigger, idx * 220);
      }
    });
  }

  const resolvedShareText = isMulti ? `分享全部 ${totalPages} 張` : shareLabel;
  const resolvedDownloadText = isMulti
    ? `儲存全部 ${totalPages} 張`
    : downloadLabel;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Outer non-motion backdrop wrapper owned by useSheetSwipeDismiss */}
      <div
        ref={backdropRef}
        className="absolute inset-x-0 -inset-y-24"
        onClick={(e) => {
          e.stopPropagation();
          dismiss();
        }}
      >
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: reducedMotion ? 0.01 : 0.22, ease: APPLE_EASE }}
          className="apple-sheet-scrim h-full w-full"
        />
      </div>

      {/* Outer non-motion swipe-dismiss wrapper owned by useSheetSwipeDismiss */}
      <div
        ref={sheetRef}
        className="relative z-10 flex w-full justify-center will-change-transform sm:max-w-lg min-[1920px]:max-w-xl min-[2400px]:max-w-2xl"
      >
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={subtitle ? subtitleId : undefined}
          initial={
            reducedMotion
              ? { opacity: 0 }
              : isDesktop
                ? { opacity: 0, scale: 0.96 }
                : { y: '100%' }
          }
          animate={
            reducedMotion
              ? { opacity: 1 }
              : isDesktop
                ? { opacity: 1, scale: 1 }
                : { y: 0 }
          }
          transition={{
            duration: reducedMotion ? 0.01 : 0.28,
            ease: APPLE_EASE,
          }}
          onClick={(e) => e.stopPropagation()}
          className="apple-sheet-elevated apple-bottom-sheet flex max-h-[91dvh] w-full flex-col overflow-hidden rounded-t-[28px] border-t sm:max-h-[88dvh] sm:rounded-[28px] sm:border"
          style={{
            background: 'var(--sheet-surface, var(--card))',
            color: 'var(--ink)',
            borderColor: 'var(--border)',
          }}
        >
          {/* Swipe-down header */}
          <div
            ref={headerRef}
            className="shrink-0 px-5 pt-2.5 pb-2 sm:pt-3.5"
            {...handleTouchProps}
          >
            <div className="apple-sheet-grabber mb-2.5 sm:hidden" aria-hidden="true" />
            <div className="flex items-start justify-between gap-2.5">
              <div className="min-w-0 flex-1 pt-0.5">
                <div className="flex items-center gap-2">
                  <h2
                    id={titleId}
                    className="truncate text-base font-bold tracking-tight"
                  >
                    {title}
                  </h2>
                  {isMulti && (
                    <span
                      className="inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-[11px] font-bold tabular-nums"
                      style={{
                        background: 'var(--brand-soft)',
                        color: 'var(--brand-text)',
                      }}
                    >
                      第 {activeIndex + 1} / {totalPages} 張
                    </span>
                  )}
                </div>
                {subtitle && (
                  <p
                    id={subtitleId}
                    className="mt-0.5 text-xs leading-snug"
                    style={{ color: 'var(--muted)' }}
                  >
                    {subtitle}
                  </p>
                )}
              </div>
              <button
                type="button"
                aria-label="關閉"
                onClick={(e) => {
                  e.stopPropagation();
                  dismiss();
                }}
                className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Main preview stage — strictly fits entire card in view with ZERO vertical scroll */}
          {!isMulti ? (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden px-5 py-1.5">
              <div
                className="flex max-w-full items-center justify-center overflow-hidden rounded-2xl border shadow-xs"
                style={{
                  background: 'var(--subtle)',
                  borderColor: 'var(--border)',
                }}
              >
                <img
                  src={pages[0]!.dataUrl}
                  alt={title}
                  className="block h-auto w-auto max-w-full object-contain"
                  style={{
                    maxHeight:
                      maxImageHeightPx !== null
                        ? `${maxImageHeightPx}px`
                        : 'calc(90dvh - env(safe-area-inset-bottom) - 11.5rem)',
                  }}
                />
              </div>
              <p
                ref={captionRef}
                className="mt-2 shrink-0 text-center text-xs leading-snug"
                style={{ color: 'var(--muted)' }}
              >
                可長按圖片儲存到相簿，或點下方按鈕分享
              </p>
            </div>
          ) : (
            <div
              data-no-swipe="true"
              className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              {/* Horizontal scroll-snap carousel for strictly horizontal page slides (zero vertical scroll) */}
              <div className="relative flex min-h-0 flex-1 items-center overflow-hidden">
                <div
                  ref={carouselRef}
                  onScroll={handleCarouselScroll}
                  aria-label={`共 ${totalPages} 張預覽圖卡，可左右滑動切換`}
                  className="flex w-full items-center overflow-x-auto overflow-y-hidden snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                >
                  {pages.map((page, idx) => (
                    <div
                      key={`${page.filename}-${idx}`}
                      className="flex w-full shrink-0 snap-center snap-always items-center justify-center overflow-hidden px-5 py-1.5"
                    >
                      <div
                        className="flex max-w-full items-center justify-center overflow-hidden rounded-2xl border shadow-xs"
                        style={{
                          background: 'var(--subtle)',
                          borderColor: 'var(--border)',
                        }}
                      >
                        <img
                          src={page.dataUrl}
                          alt={`${title} 第 ${idx + 1} 張`}
                          className="block h-auto w-auto max-w-full object-contain"
                          style={{
                            maxHeight:
                              maxImageHeightPx !== null
                                ? `${maxImageHeightPx}px`
                                : 'calc(90dvh - env(safe-area-inset-bottom) - 17rem)',
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop / quick horizontal navigation arrows */}
                {activeIndex > 0 && (
                  <button
                    type="button"
                    aria-label="上一張"
                    onClick={() => goToPage(activeIndex - 1)}
                    className="apple-glass hidden sm:flex absolute left-2.5 top-1/2 z-10 h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full transition active:scale-95 cursor-pointer"
                    style={{ color: 'var(--ink)' }}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                )}
                {activeIndex < totalPages - 1 && (
                  <button
                    type="button"
                    aria-label="下一張"
                    onClick={() => goToPage(activeIndex + 1)}
                    className="apple-glass hidden sm:flex absolute right-2.5 top-1/2 z-10 h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full transition active:scale-95 cursor-pointer"
                    style={{ color: 'var(--ink)' }}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                )}
              </div>

              {/* Horizontal Thumbnail Strip showing ALL generated pages */}
              <div
                ref={thumbStripRef}
                className="shrink-0 border-t px-4 pt-2 pb-1.5"
                style={{ borderColor: 'var(--border)' }}
              >
                <div className="flex items-center justify-center">
                  <div
                    role="tablist"
                    aria-label="預覽所有圖卡頁面"
                    className="flex max-w-full items-center gap-2 overflow-x-auto px-1 py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  >
                    {pages.map((page, idx) => {
                      const isActive = idx === activeIndex;
                      return (
                        <button
                          key={`thumb-${page.filename}-${idx}`}
                          ref={(el) => {
                            thumbRefs.current[idx] = el;
                          }}
                          type="button"
                          role="tab"
                          aria-selected={isActive}
                          aria-label={`檢視第 ${idx + 1} 張`}
                          onClick={() => goToPage(idx)}
                          className={`group flex shrink-0 flex-col items-center gap-1 rounded-xl p-1 transition active:scale-95 motion-reduce:transition-none cursor-pointer ${
                            isActive ? 'opacity-100' : 'opacity-70 hover:opacity-100'
                          }`}
                        >
                          <div
                            className="h-13 w-10 overflow-hidden rounded-lg border transition-all"
                            style={{
                              background: 'var(--subtle)',
                              borderColor: isActive
                                ? 'var(--brand)'
                                : 'var(--border)',
                              boxShadow: isActive
                                ? '0 0 0 2px var(--brand)'
                                : 'none',
                            }}
                          >
                            <img
                              src={page.dataUrl}
                              alt=""
                              aria-hidden="true"
                              className="h-full w-full object-cover object-top"
                            />
                          </div>
                          <span
                            className="text-[11px] font-semibold leading-none tabular-nums"
                            style={{
                              color: isActive
                                ? 'var(--brand-text)'
                                : 'var(--muted)',
                            }}
                          >
                            第 {idx + 1} 張
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <p
                  className="mt-1.5 text-center text-[11px] leading-snug"
                  style={{ color: 'var(--muted)' }}
                >
                  左右滑動或點選縮圖檢查全部 {totalPages} 張，確認後可一次分享
                </p>
              </div>
            </div>
          )}

          {/* Bottom CTA footer with standardized safe-area padding */}
          <div
            ref={footerRef}
            className="shrink-0 border-t px-5 pt-2.5 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] sm:pb-4"
            style={{ borderColor: 'var(--border)' }}
          >
            <div
              className={`grid gap-2.5 ${onShare ? 'grid-cols-2' : 'grid-cols-1'}`}
            >
              {onShare && (
                <button
                  type="button"
                  disabled={sharing}
                  onClick={() => void onShare()}
                  className="btn-soft-pos relative inline-flex h-10 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 disabled:opacity-55 cursor-pointer disabled:cursor-not-allowed before:content-[''] before:absolute before:-inset-y-0.5 before:inset-x-0"
                >
                  {sharing ? (
                    <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                  ) : (
                    <Share className="h-4 w-4" />
                  )}
                  <span>{sharing ? '準備分享中…' : resolvedShareText}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  if (onDownload) {
                    onDownload();
                  } else {
                    handleFallbackDownload();
                  }
                }}
                className="relative inline-flex h-10 items-center justify-center gap-2 rounded-xl border px-4 text-sm font-semibold transition active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 cursor-pointer before:content-[''] before:absolute before:-inset-y-0.5 before:inset-x-0"
                style={{
                  background: 'var(--subtle)',
                  color: 'var(--ink)',
                  borderColor: 'var(--border)',
                }}
              >
                <Download className="h-4 w-4" />
                <span>{resolvedDownloadText}</span>
              </button>
            </div>
          </div>
        </motion.div>
      </div>
    </div>
  );
}

export function ShareImagePreviewModal({
  open,
  title,
  subtitle,
  imageUrl,
  filename = 'kairos-share.jpg',
  pages,
  sharing = false,
  shareLabel = '分享圖片',
  downloadLabel = '儲存圖片',
  onClose,
  onShare,
  onDownload,
}: ShareImagePreviewModalProps) {
  if (typeof document === 'undefined' || !open) return null;

  const resolvedPages: PreviewPageItem[] =
    pages && pages.length > 0
      ? pages.map((p) => ({
          dataUrl: p.dataUrl,
          filename: p.filename,
          label: p.label,
        }))
      : imageUrl
        ? [{ dataUrl: imageUrl, filename }]
        : [];

  if (resolvedPages.length === 0) return null;

  const sheetKey = `${resolvedPages.map((p) => p.filename).join('|')}-${resolvedPages[0]!.dataUrl.slice(-32)}`;

  return createPortal(
    <ShareImagePreviewSheet
      key={sheetKey}
      title={title}
      subtitle={subtitle}
      pages={resolvedPages}
      sharing={sharing}
      shareLabel={shareLabel}
      downloadLabel={downloadLabel}
      onClose={onClose}
      onShare={onShare}
      onDownload={onDownload}
    />,
    document.body
  );
}
