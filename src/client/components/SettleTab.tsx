import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  FileJson,
  FileSpreadsheet,
  Info,
  Loader2,
  Plus,
  Receipt,
  RotateCcw,
  Share,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  APPLE_EASE,
  RAIL_SPRING,
  beginHorizontalMouseDrag,
  endHorizontalMouseDrag,
} from '../lib/motion';
import { useDesktopLayout } from '../lib/useDesktopLayout';
import { useEdgeSwipeBack } from '../lib/useEdgeSwipeBack';
import {
  buildProxyInvoiceData,
  generateProxyInvoiceImages,
  type ProxyInvoiceData,
} from '../lib/proxy-invoice-image';
import { generateSettlementCardImages } from '../lib/settlement-image';
import {
  downloadImagePages,
  shareImagePages,
  type ShareImagePage,
} from '../lib/share-image-utils';
import { useSheetSwipeDismiss } from '../lib/useSheetSwipeDismiss';
import { ConfirmDialog } from './ConfirmDialog';
import { MemberAvatar } from './MemberAvatar';
import { ShareImagePreviewModal } from './ShareImagePreviewModal';
import { TripReviewPanel } from './TripReviewPanel';
import {
  formatMemberLabel,
  formatTwd,
  type ExpenseRecord,
  type SettlementResponse,
  type TripDetail,
  type TripMember,
  type TripPrepaymentRecord,
} from '../types';

type TransferMarkStatus = 'pending' | 'owed' | 'paid';

interface SwipeableTransferRowProps {
  canSwipe: boolean;
  markStatus: TransferMarkStatus;
  busy: boolean;
  onMarkReceived: () => void;
  onMarkOwed: () => void;
  onOpenActions: () => void;
  children: React.ReactNode;
}

const TRANSFER_ACTION_WIDTH = 152;
const TRANSFER_SNAP_THRESHOLD = 64;

function SwipeableTransferRow({
  canSwipe,
  markStatus,
  busy,
  onMarkReceived,
  onMarkOwed,
  onOpenActions,
  children,
}: SwipeableTransferRowProps) {
  const reducedMotion = useReducedMotion();
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);

  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const startOffsetRef = useRef(0);
  const axisRef = useRef<'none' | 'x' | 'y'>('none');
  const lastSwipeEndRef = useRef(0);

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    if (!canSwipe || busy) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button[data-row-action="true"]')) {
      return;
    }
    startXRef.current = e.clientX;
    startYRef.current = e.clientY;
    startOffsetRef.current = offsetX;
    axisRef.current = 'none';
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!canSwipe || busy) return;
    if (e.pointerType === 'mouse' && e.buttons !== 1) return;
    const dx = e.clientX - startXRef.current;
    const dy = e.clientY - startYRef.current;

    if (axisRef.current === 'none') {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.15) {
        axisRef.current = 'x';
        setDragging(true);
        if (e.pointerType === 'mouse') {
          beginHorizontalMouseDrag();
        }
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic pointer capture errors
        }
      } else {
        axisRef.current = 'y';
        return;
      }
    }

    if (axisRef.current === 'x') {
      e.stopPropagation();
      const raw = startOffsetRef.current + dx;
      setOffsetX(Math.min(0, Math.max(-(TRANSFER_ACTION_WIDTH + 14), raw)));
    }
  }

  function finishDrag(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'mouse') {
      endHorizontalMouseDrag();
    }
    if (axisRef.current !== 'x') {
      axisRef.current = 'none';
      return;
    }
    axisRef.current = 'none';
    lastSwipeEndRef.current = performance.now();
    setDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore synthetic pointer capture errors
    }
    const startedOpen = startOffsetRef.current < -10;
    setOffsetX((cur) => {
      const keepOpen = startedOpen
        ? cur <= startOffsetRef.current + 26
        : cur <= -TRANSFER_SNAP_THRESHOLD;
      return keepOpen ? -TRANSFER_ACTION_WIDTH : 0;
    });
  }

  function handleForegroundClick(e: React.MouseEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest('button[data-row-action="true"]')) {
      return;
    }
    if (performance.now() - lastSwipeEndRef.current < 300) {
      return;
    }
    if (offsetX < 0) {
      setOffsetX(0);
      return;
    }
    onOpenActions();
  }

  const revealed = offsetX < -20;

  return (
    <div
      data-no-swipe={canSwipe ? 'true' : undefined}
      className="relative overflow-hidden select-none"
      style={{ borderColor: 'var(--border)' }}
    >
      {canSwipe && (
        <div
          aria-hidden={!revealed}
          className="absolute inset-y-0 right-0 flex items-stretch"
          style={{
            width: `${TRANSFER_ACTION_WIDTH}px`,
            opacity: offsetX < 0 ? Math.min(1, Math.abs(offsetX) / 48) : 0,
            pointerEvents: revealed ? 'auto' : 'none',
            transition:
              dragging || reducedMotion ? 'none' : 'opacity 180ms ease-out',
          }}
        >
          <button
            type="button"
            tabIndex={revealed ? 0 : -1}
            disabled={busy}
            aria-pressed={markStatus === 'paid'}
            onClick={() => {
              setOffsetX(0);
              onMarkReceived();
            }}
            className="flex h-full flex-1 flex-col items-center justify-center gap-1 px-1 text-xs font-bold whitespace-nowrap text-white transition active:opacity-85 disabled:opacity-50 cursor-pointer"
            style={{
              background: 'var(--pos-fill)',
              color: '#ffffff',
            }}
          >
            <Check className="h-4 w-4 shrink-0" />
            <span>確認收到</span>
          </button>
          <button
            type="button"
            tabIndex={revealed ? 0 : -1}
            disabled={busy}
            aria-pressed={markStatus === 'owed'}
            onClick={() => {
              setOffsetX(0);
              onMarkOwed();
            }}
            className="flex h-full flex-1 flex-col items-center justify-center gap-1 px-1 text-xs font-bold whitespace-nowrap text-white transition active:opacity-85 disabled:opacity-50 cursor-pointer"
            style={{
              background: 'var(--warn-fill)',
              color: '#ffffff',
            }}
          >
            <X className="h-4 w-4 shrink-0 stroke-[2.6]" />
            <span>確認欠款</span>
          </button>
        </div>
      )}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onClick={handleForegroundClick}
        className="relative touch-pan-y"
        style={{
          background: 'var(--card)',
          transform: `translate3d(${offsetX}px, 0, 0)`,
          transition:
            dragging || reducedMotion
              ? 'none'
              : 'transform 200ms cubic-bezier(0.32, 0.72, 0, 1)',
        }}
      >
        {children}
      </div>
    </div>
  );
}

interface SwipeablePrepayRowProps {
  canDelete: boolean;
  disabled: boolean;
  onDelete: () => void;
  children: React.ReactNode;
}

const PREPAY_DELETE_WIDTH = 84;
const PREPAY_SNAP_THRESHOLD = 42;

function SwipeablePrepayRow({
  canDelete,
  disabled,
  onDelete,
  children,
}: SwipeablePrepayRowProps) {
  const reducedMotion = useReducedMotion();
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);

  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const startOffsetRef = useRef(0);
  const axisRef = useRef<'none' | 'x' | 'y'>('none');
  const lastSwipeEndRef = useRef(0);

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    if (!canDelete || disabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    startXRef.current = e.clientX;
    startYRef.current = e.clientY;
    startOffsetRef.current = offsetX;
    axisRef.current = 'none';
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!canDelete || disabled) return;
    if (e.pointerType === 'mouse' && e.buttons !== 1) return;
    const dx = e.clientX - startXRef.current;
    const dy = e.clientY - startYRef.current;

    if (axisRef.current === 'none') {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.15) {
        axisRef.current = 'x';
        setDragging(true);
        if (e.pointerType === 'mouse') {
          beginHorizontalMouseDrag();
        }
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic pointer capture errors
        }
      } else {
        axisRef.current = 'y';
        return;
      }
    }

    if (axisRef.current === 'x') {
      e.stopPropagation();
      const raw = startOffsetRef.current + dx;
      setOffsetX(Math.min(0, Math.max(-(PREPAY_DELETE_WIDTH + 12), raw)));
    }
  }

  function finishDrag(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'mouse') {
      endHorizontalMouseDrag();
    }
    if (axisRef.current !== 'x') {
      axisRef.current = 'none';
      return;
    }
    axisRef.current = 'none';
    lastSwipeEndRef.current = performance.now();
    setDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore synthetic pointer capture errors
    }
    const startedOpen = startOffsetRef.current < -10;
    setOffsetX((cur) => {
      const keepOpen = startedOpen
        ? cur <= startOffsetRef.current + 22
        : cur <= -PREPAY_SNAP_THRESHOLD;
      return keepOpen ? -PREPAY_DELETE_WIDTH : 0;
    });
  }

  function handleRowToggle() {
    if (!canDelete || disabled) return;
    if (performance.now() - lastSwipeEndRef.current < 300) {
      return;
    }
    setOffsetX((cur) => (cur < 0 ? 0 : -PREPAY_DELETE_WIDTH));
  }

  const revealed = offsetX < -20;

  return (
    <div
      data-no-swipe={canDelete ? 'true' : undefined}
      className="relative overflow-hidden select-none"
      style={{ borderColor: 'var(--border)' }}
    >
      {canDelete && (
        <div
          aria-hidden={!revealed}
          className="absolute inset-y-0 right-0 flex items-stretch"
          style={{
            width: `${PREPAY_DELETE_WIDTH}px`,
            opacity: offsetX < 0 ? Math.min(1, Math.abs(offsetX) / 36) : 0,
            pointerEvents: revealed ? 'auto' : 'none',
            transition:
              dragging || reducedMotion ? 'none' : 'opacity 180ms ease-out',
          }}
        >
          <button
            type="button"
            tabIndex={revealed ? 0 : -1}
            disabled={disabled}
            aria-label="刪除預付紀錄"
            onClick={() => {
              setOffsetX(0);
              onDelete();
            }}
            className="flex h-full w-full flex-col items-center justify-center gap-1 text-xs font-bold text-white transition active:opacity-85 disabled:opacity-50 cursor-pointer"
            style={{
              background: 'var(--danger-fill)',
              color: '#ffffff',
            }}
          >
            <Trash2 className="h-4 w-4" />
            <span>刪除</span>
          </button>
        </div>
      )}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        className="relative touch-pan-y"
        style={{
          background: 'var(--card)',
          transform: `translate3d(${offsetX}px, 0, 0)`,
          transition:
            dragging || reducedMotion
              ? 'none'
              : 'transform 200ms cubic-bezier(0.32, 0.72, 0, 1)',
        }}
      >
        {canDelete ? (
          <button
            type="button"
            disabled={disabled}
            onClick={handleRowToggle}
            className="w-full text-left cursor-pointer active:opacity-85 disabled:opacity-60"
          >
            {children}
          </button>
        ) : (
          children
        )}
      </div>
    </div>
  );
}

interface TransferActionSheetProps {
  fromLabel: string;
  toLabel: string;
  amountBaseMinor: number;
  isRecipient: boolean;
  markStatus: TransferMarkStatus;
  busy: boolean;
  generating: boolean;
  onClose: () => void;
  onMarkReceived: () => void;
  onMarkOwed: () => void;
  onResetPending: () => void;
  onShareMemberCard: () => void;
  onCopyAmount: () => void;
}

function TransferActionSheet({
  fromLabel,
  toLabel,
  amountBaseMinor,
  isRecipient,
  markStatus,
  busy,
  generating,
  onClose,
  onMarkReceived,
  onMarkOwed,
  onResetPending,
  onShareMemberCard,
  onCopyAmount,
}: TransferActionSheetProps) {
  const titleId = useId();
  const reducedMotion = useReducedMotion();
  const [isDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 640px)').matches;
  });
  const { sheetRef, backdropRef, dismiss, handleTouchProps } =
    useSheetSwipeDismiss({ onClose });

  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        dismissRef.current();
      }
    }
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, []);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
      onClick={(e) => e.stopPropagation()}
    >
      <div
        ref={backdropRef}
        className="absolute inset-x-0 -inset-y-24"
        onClick={dismiss}
      >
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: reducedMotion ? 0.01 : 0.2, ease: APPLE_EASE }}
          className="apple-sheet-scrim h-full w-full"
        />
      </div>

      <div
        ref={sheetRef}
        className="relative z-10 flex w-full justify-center will-change-transform sm:max-w-sm"
      >
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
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
            duration: reducedMotion ? 0.01 : 0.24,
            ease: APPLE_EASE,
          }}
          className="apple-sheet-elevated apple-bottom-sheet w-full touch-none overflow-hidden rounded-t-[28px] border-t sm:rounded-[28px] sm:border"
          style={{
            background: 'var(--sheet-surface)',
            color: 'var(--ink)',
            borderColor: 'var(--border)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="touch-none px-5 pt-2.5 pb-2.5 sm:pt-4" {...handleTouchProps}>
            <div className="apple-sheet-grabber mb-2.5 sm:hidden" aria-hidden="true" />
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 space-y-0.5">
                <h3 id={titleId} className="truncate text-base font-bold">
                  {fromLabel} → {toLabel}
                </h3>
                <div className="flex items-center gap-2 text-xs tabular-nums">
                  <span className="font-bold" style={{ color: 'var(--ink)' }}>
                    {formatTwd(amountBaseMinor)}
                  </span>
                  {markStatus === 'paid' ? (
                    <span
                      className="inline-flex items-center gap-0.5 font-semibold"
                      style={{ color: 'var(--pos-text)' }}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      已收款
                    </span>
                  ) : markStatus === 'owed' ? (
                    <span
                      className="inline-flex items-center gap-0.5 font-semibold"
                      style={{ color: 'var(--warn)' }}
                    >
                      <X className="h-3.5 w-3.5 stroke-[2.6]" />
                      已借款
                    </span>
                  ) : (
                    <span
                      className="inline-flex items-center gap-0.5 font-medium"
                      style={{ color: 'var(--muted)' }}
                    >
                      待轉帳
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                aria-label="關閉"
                onClick={dismiss}
                className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="space-y-2 px-5 pt-1 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] sm:pb-5">
            {isRecipient && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    aria-pressed={markStatus === 'paid'}
                    onClick={() => {
                      dismiss();
                      onMarkReceived();
                    }}
                    className={`btn-soft-pos flex flex-col justify-between gap-2.5 rounded-2xl p-3 text-left transition active:scale-[0.98] disabled:opacity-50 cursor-pointer ${
                      markStatus === 'paid'
                        ? 'ring-1 ring-[var(--pos-fill)]'
                        : ''
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-1.5">
                      <span
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                        style={{
                          background: 'var(--pos-soft)',
                          color: 'var(--pos-text)',
                        }}
                      >
                        <Check className="h-4 w-4" />
                      </span>
                      {markStatus === 'paid' && (
                        <span
                          className="rounded-full px-2 py-0.5 text-[11px] font-bold leading-tight whitespace-nowrap"
                          style={{
                            background: 'var(--card)',
                            color: 'var(--pos-text)',
                          }}
                        >
                          目前狀態
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-sm font-bold leading-tight">確認收到</p>
                      <p
                        className="text-[11px] leading-snug"
                        style={{ color: 'var(--muted)' }}
                      >
                        歸入下方「已收款」
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    aria-pressed={markStatus === 'owed'}
                    onClick={() => {
                      dismiss();
                      onMarkOwed();
                    }}
                    className={`btn-soft-warn flex flex-col justify-between gap-2.5 rounded-2xl p-3 text-left transition active:scale-[0.98] disabled:opacity-50 cursor-pointer ${
                      markStatus === 'owed'
                        ? 'ring-1 ring-[var(--warn-fill)]'
                        : ''
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-1.5">
                      <span
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                        style={{
                          background: 'var(--warn-soft)',
                          color: 'var(--warn)',
                        }}
                      >
                        <X className="h-4 w-4 stroke-[2.6]" />
                      </span>
                      {markStatus === 'owed' && (
                        <span
                          className="rounded-full px-2 py-0.5 text-[11px] font-bold leading-tight whitespace-nowrap"
                          style={{
                            background: 'var(--card)',
                            color: 'var(--warn)',
                          }}
                        >
                          目前狀態
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-sm font-bold leading-tight">確認欠款</p>
                      <p
                        className="text-[11px] leading-snug"
                        style={{ color: 'var(--muted)' }}
                      >
                        標記 ✕ 已借款並移至下方
                      </p>
                    </div>
                  </button>
                </div>

                {markStatus !== 'pending' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      dismiss();
                      onResetPending();
                    }}
                    className="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition active:scale-[0.99] disabled:opacity-50 cursor-pointer"
                    style={{
                      background: 'var(--subtle)',
                      color: 'var(--muted)',
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>改回待轉帳</span>
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              disabled={generating}
              onClick={() => {
                dismiss();
                onShareMemberCard();
              }}
              className="flex min-h-[54px] w-full items-center gap-3 rounded-2xl p-3 text-left transition active:scale-[0.99] disabled:opacity-50 cursor-pointer"
              style={{ background: 'var(--subtle)' }}
            >
              <div
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{
                  background: 'var(--brand-soft)',
                  color: 'var(--brand-text)',
                }}
              >
                <Receipt className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold">
                  {generating ? '產生明細中…' : '分享明細'}
                </p>
                <p className="text-xs" style={{ color: 'var(--muted)' }}>
                  產生 {fromLabel} 的消費明細圖卡
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                dismiss();
                onCopyAmount();
              }}
              className="flex min-h-[54px] w-full items-center gap-3 rounded-2xl p-3 text-left transition active:scale-[0.99] cursor-pointer"
              style={{ background: 'var(--subtle)' }}
            >
              <div
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{
                  background: 'var(--card)',
                  color: 'var(--ink)',
                }}
              >
                <Copy className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold">複製轉帳金額</p>
                <p className="text-xs" style={{ color: 'var(--muted)' }}>
                  複製數字方便轉帳輸入
                </p>
              </div>
            </button>
          </div>
        </motion.div>
      </div>
    </div>,
    document.body
  );
}

interface ExportSheetProps {
  generatingImg: boolean;
  onClose: () => void;
  onShareCard: () => void;
  onExportCsv: () => void;
  onExportJson: () => void;
}

function ExportSheet({
  generatingImg,
  onClose,
  onShareCard,
  onExportCsv,
  onExportJson,
}: ExportSheetProps) {
  const titleId = useId();
  const reducedMotion = useReducedMotion();
  const [isDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 640px)').matches;
  });
  const { sheetRef, backdropRef, dismiss, handleTouchProps } =
    useSheetSwipeDismiss({ onClose });

  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        dismissRef.current();
      }
    }
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, []);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
      onClick={(e) => e.stopPropagation()}
    >
      <div
        ref={backdropRef}
        className="absolute inset-x-0 -inset-y-24"
        onClick={dismiss}
      >
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: reducedMotion ? 0.01 : 0.22, ease: APPLE_EASE }}
          className="apple-sheet-scrim h-full w-full"
        />
      </div>

      <div
        ref={sheetRef}
        className="relative z-10 flex w-full justify-center will-change-transform sm:max-w-sm"
      >
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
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
          className="apple-sheet-elevated apple-bottom-sheet w-full touch-none overflow-hidden rounded-t-[28px] border-t sm:rounded-[28px] sm:border"
          style={{
            background: 'var(--sheet-surface)',
            color: 'var(--ink)',
            borderColor: 'var(--border)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="touch-none px-5 pt-2.5 pb-2 sm:pt-4" {...handleTouchProps}>
            <div className="apple-sheet-grabber mb-2.5 sm:hidden" aria-hidden="true" />
            <div className="flex items-center justify-between gap-2">
              <h3 id={titleId} className="text-base font-bold">
                匯出與分享
              </h3>
              <button
                type="button"
                aria-label="關閉"
                onClick={dismiss}
                className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="space-y-2 px-5 pt-1 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] sm:pb-5">
            <button
              type="button"
              disabled={generatingImg}
              onClick={() => {
                dismiss();
                onShareCard();
              }}
              className="flex min-h-[54px] w-full items-center gap-3 rounded-2xl p-3 text-left transition active:scale-[0.99] disabled:opacity-50 cursor-pointer"
              style={{ background: 'var(--subtle)' }}
            >
              <div
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{
                  background: 'var(--brand-soft)',
                  color: 'var(--brand-text)',
                }}
              >
                <Share className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold">
                  {generatingImg ? '產生圖卡中…' : '結算總覽圖卡'}
                </p>
                <p className="text-xs" style={{ color: 'var(--muted)' }}>
                  產生圖片直接傳到旅遊群組
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                dismiss();
                onExportCsv();
              }}
              className="flex min-h-[54px] w-full items-center gap-3 rounded-2xl p-3 text-left transition active:scale-[0.99] cursor-pointer"
              style={{ background: 'var(--subtle)' }}
            >
              <div
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{
                  background: 'var(--pos-soft)',
                  color: 'var(--pos-text)',
                }}
              >
                <FileSpreadsheet className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold">Excel CSV 報表</p>
                <p className="text-xs" style={{ color: 'var(--muted)' }}>
                  下載本趟消費與個人份額明細
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                dismiss();
                onExportJson();
              }}
              className="flex min-h-[54px] w-full items-center gap-3 rounded-2xl p-3 text-left transition active:scale-[0.99] cursor-pointer"
              style={{ background: 'var(--subtle)' }}
            >
              <div
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{
                  background: 'var(--brand-soft)',
                  color: 'var(--brand-text)',
                }}
              >
                <FileJson className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold">個人帳本 JSON</p>
                <p className="text-xs" style={{ color: 'var(--muted)' }}>
                  匯出個人記帳同步格式
                </p>
              </div>
            </button>
          </div>
        </motion.div>
      </div>
    </div>,
    document.body
  );
}

interface Props {
  trip: TripDetail;
  members: TripMember[];
  expenses: ExpenseRecord[];
  currentUserId: string;
  settlement: SettlementResponse | null;
  elderFont: boolean;
  initialSubView?: 'settle' | 'review';
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
  onGoToExpenses: () => void;
  onSelectExpense: (exp: ExpenseRecord) => void;
  onEnsureStepUp?: () => Promise<boolean>;
}

export function SettleTab({
  trip,
  members,
  expenses,
  currentUserId,
  settlement,
  elderFont,
  initialSubView = 'settle',
  onRefresh,
  onNotify,
  onGoToExpenses,
  onSelectExpense,
  onEnsureStepUp,
}: Props) {
  const uid = useId();
  const reducedMotion = useReducedMotion();
  const isDesktopLayout = useDesktopLayout();

  const [subView, setSubView] = useState<'settle' | 'review'>(initialSubView);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [sharePreview, setSharePreview] = useState<{
    pages: ShareImagePage[];
    title: string;
    subtitle?: string;
    shareLabel: string;
  } | null>(null);
  const [sharingPreview, setSharingPreview] = useState(false);
  const [generatingImg, setGeneratingImg] = useState(false);
  const [generatingProxyId, setGeneratingProxyId] = useState<string | null>(
    null
  );
  const [showExportModal, setShowExportModal] = useState(false);
  const [activeTransferAction, setActiveTransferAction] = useState<{
    fromUserId: string;
    toUserId: string;
    amountBaseMinor: number;
  } | null>(null);

  const activeMembers = useMemo(
    () => members.filter((m) => m.status === 'active'),
    [members]
  );
  const defaultFromMemberId =
    activeMembers.find((m) => m.user_id !== currentUserId)?.user_id ?? '';

  const prepayments = settlement?.prepayments ?? [];
  const [prepayExpanded, setPrepayExpanded] = useState(
    () => (settlement?.prepayments?.length ?? 0) > 0
  );
  const [showPrepayForm, setShowPrepayForm] = useState(false);
  const [prepayFrom, setPrepayFrom] = useState(defaultFromMemberId);
  const [prepayTo, setPrepayTo] = useState(currentUserId);
  const [prepayAmount, setPrepayAmount] = useState('');
  const [prepayNote, setPrepayNote] = useState('');
  const [prepayBusy, setPrepayBusy] = useState(false);
  const prepayIdemRef = useRef<{ sig: string; key: string } | null>(null);
  const [confirmDeletePrepay, setConfirmDeletePrepay] =
    useState<TripPrepaymentRecord | null>(null);

  // Keep prepayFrom / prepayTo synchronized whenever active members list changes
  useEffect(() => {
    if (activeMembers.length === 0) return;
    const validIds = new Set(activeMembers.map((m) => m.user_id));
    if (!prepayFrom || !validIds.has(prepayFrom)) {
      setPrepayFrom(defaultFromMemberId);
    }
    if (!prepayTo || !validIds.has(prepayTo)) {
      setPrepayTo(currentUserId);
    }
  }, [activeMembers, defaultFromMemberId, currentUserId, prepayFrom, prepayTo]);

  const memberNameMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.display_name])),
    [members]
  );
  const memberAvatarMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.avatar ?? ''])),
    [members]
  );

  const myBalance = settlement?.balances.find((b) => b.userId === currentUserId);
  const isAdmin = trip.role === 'owner' || trip.role === 'admin';

  const memberById = useMemo(
    () => new Map(members.map((m) => [m.user_id, m])),
    [members]
  );

  async function handleCreatePrepayment(e?: FormEvent) {
    e?.preventDefault();
    const fromId = prepayFrom || defaultFromMemberId;
    const toId = prepayTo || currentUserId;
    const amount = Math.round(Number(prepayAmount));
    if (!fromId || !toId || fromId === toId) {
      onNotify('請選擇不同的付款人與收款人');
      return;
    }
    if (!Number.isInteger(amount) || amount <= 0) {
      onNotify('請輸入有效的台幣金額');
      return;
    }
    setPrepayBusy(true);
    try {
      const trimmedNote = prepayNote.trim();
      const sig = `${fromId}:${toId}:${amount}:${trimmedNote}`;
      if (!prepayIdemRef.current || prepayIdemRef.current.sig !== sig) {
        prepayIdemRef.current = {
          sig,
          key:
            typeof crypto !== 'undefined' &&
            typeof crypto.randomUUID === 'function'
              ? crypto.randomUUID()
              : `prepay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        };
      }
      const res = await fetch(`/api/trips/${trip.id}/prepayments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromUserId: fromId,
          toUserId: toId,
          amountBaseMinor: amount,
          note: trimmedNote,
          idempotencyKey: prepayIdemRef.current.key,
        }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error || '新增預付紀錄失敗');
      }
      prepayIdemRef.current = null;
      setPrepayAmount('');
      setPrepayNote('');
      setShowPrepayForm(false);
      setPrepayExpanded(true);
      await onRefresh();
      onNotify('已記錄預付／公費，結算已自動扣除');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '操作失敗');
    } finally {
      setPrepayBusy(false);
    }
  }

  async function handleDeletePrepayment(prepaymentId: string) {
    setBusyKey(`prepay-${prepaymentId}`);
    try {
      const res = await fetch(
        `/api/trips/${trip.id}/prepayments/${prepaymentId}`,
        { method: 'DELETE' }
      );
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error || '刪除預付紀錄失敗');
      }
      setConfirmDeletePrepay(null);
      await onRefresh();
      onNotify('已刪除預付紀錄');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '刪除失敗');
    } finally {
      setBusyKey(null);
    }
  }

  function findMatchingMark(
    fromUserId: string,
    toUserId: string,
    amountBaseMinor: number
  ) {
    return settlement?.marks.find(
      (m) =>
        m.from_user_id === fromUserId &&
        m.to_user_id === toUserId &&
        m.amount_base_minor === amountBaseMinor
    );
  }

  function getTransferMarkStatus(
    fromUserId: string,
    toUserId: string,
    amountBaseMinor: number
  ): TransferMarkStatus {
    const m = findMatchingMark(fromUserId, toUserId, amountBaseMinor);
    if (!m) return 'pending';
    return m.status === 'owed' ? 'owed' : 'paid';
  }

  async function setTransferMarkState(
    fromUserId: string,
    toUserId: string,
    amountBaseMinor: number,
    nextStatus: TransferMarkStatus
  ) {
    if (toUserId !== currentUserId) return;
    const existing = findMatchingMark(fromUserId, toUserId, amountBaseMinor);
    const currentStatus: TransferMarkStatus = existing
      ? existing.status === 'owed'
        ? 'owed'
        : 'paid'
      : 'pending';

    if (nextStatus === currentStatus) {
      if (nextStatus === 'pending') return;
      onNotify(
        nextStatus === 'paid' ? '此筆已標記為已收款' : '此筆已標記為已借款'
      );
      return;
    }

    const key = `${fromUserId}-${toUserId}-${amountBaseMinor}`;
    setBusyKey(key);
    try {
      if (nextStatus === 'pending') {
        if (existing) {
          const res = await fetch(
            `/api/trips/${trip.id}/settlement/marks/${existing.id}`,
            { method: 'DELETE' }
          );
          if (!res.ok) {
            const err = (await res.json()) as { error?: string };
            throw new Error(err.error || '重設狀態失敗');
          }
        }
        onNotify('已改回待轉帳');
      } else {
        const res = await fetch(`/api/trips/${trip.id}/settlement/marks`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fromUserId,
            toUserId,
            amountBaseMinor,
            status: nextStatus,
          }),
        });
        if (!res.ok) {
          const err = (await res.json()) as { error?: string };
          throw new Error(
            err.error ||
              (nextStatus === 'paid' ? '標記收款失敗' : '標記已借款失敗')
          );
        }
        onNotify(
          nextStatus === 'paid' ? '已確認收到款項' : '已確認欠款（✕ 已借款）'
        );
      }
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '操作失敗');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleGenerateShareCard() {
    if (!settlement || generatingImg) return;
    setGeneratingImg(true);
    try {
      const isDark = document.documentElement.classList.contains('dark');
      const pages = await generateSettlementCardImages({
        tripName: trip.name,
        dateLabel: new Date().toISOString().slice(0, 10),
        settlement,
        memberNameMap,
        dark: isDark,
        filenameBase: `${trip.name}-結算總覽.jpg`,
      });
      setSharePreview({
        pages,
        title: '結算總覽圖卡預覽',
        subtitle:
          pages.length > 1
            ? `共分為 ${pages.length} 張高畫質圖卡，確認後可一次分享`
            : undefined,
        shareLabel: '分享到旅遊群組',
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '產生圖片失敗');
    } finally {
      setGeneratingImg(false);
    }
  }

  async function handleGenerateMemberCard(userId: string) {
    if (generatingProxyId) return;
    const member = memberById.get(userId);
    if (!member) return;
    const invoice: ProxyInvoiceData = buildProxyInvoiceData(
      member,
      expenses,
      memberNameMap,
      settlement
    );
    setGeneratingProxyId(userId);
    try {
      const isDark = document.documentElement.classList.contains('dark');
      const pages = await generateProxyInvoiceImages({
        tripName: trip.name,
        dateLabel: new Date().toISOString().slice(0, 10),
        invoice,
        dark: isDark,
        filenameBase: `${trip.name}-${member.display_name}-消費明細.jpg`,
      });
      setSharePreview({
        pages,
        title: `${member.display_name} · 消費明細`,
        subtitle:
          pages.length > 1
            ? `共 ${invoice.totalItemCount} 項商品 · 分為 ${pages.length} 張高畫質圖卡`
            : undefined,
        shareLabel: '分享給對方',
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '產生明細圖卡失敗');
    } finally {
      setGeneratingProxyId(null);
    }
  }

  async function handleShareImageToGroup() {
    if (!sharePreview || sharingPreview) return;
    setSharingPreview(true);
    try {
      const outcome = await shareImagePages(
        sharePreview.pages,
        sharePreview.title
      );
      if (outcome === 'shared') {
        onNotify(
          sharePreview.pages.length > 1
            ? `已開啟系統分享全部 ${sharePreview.pages.length} 張圖卡`
            : '已開啟系統分享'
        );
        setSharePreview(null);
      } else if (outcome === 'downloaded') {
        onNotify(
          sharePreview.pages.length > 1
            ? `已下載全部 ${sharePreview.pages.length} 張圖卡，可直接傳給對方`
            : '已下載圖卡，可直接傳給對方'
        );
        setSharePreview(null);
      }
    } finally {
      setSharingPreview(false);
    }
  }

  function handleDownloadSharePreview() {
    if (!sharePreview) return;
    downloadImagePages(sharePreview.pages);
    onNotify(
      sharePreview.pages.length > 1
        ? `已儲存全部 ${sharePreview.pages.length} 張圖片`
        : '已儲存圖片'
    );
    setSharePreview(null);
  }

  async function handleExport(format: 'trip_export_v1' | 'csv') {
    const mode = settlement?.mode ?? 'minimal';
    const exportUrl = `/api/trips/${trip.id}/export?format=${format}&mode=${mode}`;
    let res = await fetch(exportUrl);
    if (res.status === 403 && onEnsureStepUp) {
      const errData = (await res
        .clone()
        .json()
        .catch(() => ({}))) as { code?: string };
      if (errData.code === 'STEP_UP_REQUIRED') {
        try {
          const verified = await onEnsureStepUp();
          if (!verified) return;
          res = await fetch(exportUrl);
        } catch (err) {
          onNotify(err instanceof Error ? err.message : '生物辨識驗證取消');
          return;
        }
      }
    }
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      onNotify(errData.error || '匯出失敗，請稍後再試');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      format === 'csv'
        ? `${trip.name}-export.csv`
        : `${trip.name}-ledger-v1.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(
      format === 'csv' ? '已下載 Excel CSV 報表' : '已匯出個人帳本 JSON'
    );
  }

  const textMain = elderFont ? 'text-base' : 'text-sm';
  const hasReceivableTransfer =
    settlement?.transfers.some((t) => t.toUserId === currentUserId) ?? false;
  const hasDeletablePrepayment = prepayments.some(
    (p) =>
      isAdmin ||
      p.created_by === currentUserId ||
      p.from_user_id === currentUserId ||
      p.to_user_id === currentUserId
  );

  const { pendingTransfers, owedTransfers, paidTransfers } = useMemo(() => {
    const pending: NonNullable<SettlementResponse['transfers']> = [];
    const owed: NonNullable<SettlementResponse['transfers']> = [];
    const paid: NonNullable<SettlementResponse['transfers']> = [];
    for (const t of settlement?.transfers ?? []) {
      const m = settlement?.marks.find(
        (mk) =>
          mk.from_user_id === t.fromUserId &&
          mk.to_user_id === t.toUserId &&
          mk.amount_base_minor === t.amountBaseMinor
      );
      if (!m) {
        pending.push(t);
      } else if (m.status === 'owed') {
        owed.push(t);
      } else {
        paid.push(t);
      }
    }
    return {
      pendingTransfers: pending,
      owedTransfers: owed,
      paidTransfers: paid,
    };
  }, [settlement?.marks, settlement?.transfers]);

  function renderTransferRow(
    t: SettlementResponse['transfers'][number],
    status: TransferMarkStatus
  ) {
    const key = `${t.fromUserId}-${t.toUserId}-${t.amountBaseMinor}`;
    const isRecipient = t.toUserId === currentUserId;
    const isBusy = busyKey === key;
    const isGen = generatingProxyId === t.fromUserId;
    const fromLabel = formatMemberLabel(
      t.fromUserId,
      currentUserId,
      memberNameMap
    );
    const toLabel = formatMemberLabel(
      t.toUserId,
      currentUserId,
      memberNameMap
    );
    const statusAriaLabel =
      status === 'paid' ? '已收款' : status === 'owed' ? '已借款' : '待轉帳';

    return (
      <SwipeableTransferRow
        key={key}
        canSwipe={isRecipient}
        markStatus={status}
        busy={isBusy}
        onMarkReceived={() =>
          void setTransferMarkState(
            t.fromUserId,
            t.toUserId,
            t.amountBaseMinor,
            'paid'
          )
        }
        onMarkOwed={() =>
          void setTransferMarkState(
            t.fromUserId,
            t.toUserId,
            t.amountBaseMinor,
            'owed'
          )
        }
        onOpenActions={() =>
          setActiveTransferAction({
            fromUserId: t.fromUserId,
            toUserId: t.toUserId,
            amountBaseMinor: t.amountBaseMinor,
          })
        }
      >
        <div className="flex w-full min-h-[62px] items-center justify-between gap-2 pl-3.5 pr-3 transition-colors [@media(hover:hover)_and_(pointer:fine)]:hover:bg-black/[0.02] dark:[@media(hover:hover)_and_(pointer:fine)]:hover:bg-white/[0.025] sm:gap-2.5 sm:pl-4 sm:pr-3.5">
          <button
            type="button"
            aria-label={`${fromLabel} 轉給 ${toLabel} ${formatTwd(t.amountBaseMinor)} · ${statusAriaLabel}，開啟選項`}
            className="flex min-w-0 flex-1 items-center justify-between gap-2.5 py-3 text-left cursor-pointer active:opacity-80"
          >
            <div
              className={`flex min-w-0 flex-1 items-center gap-1.5 font-semibold ${textMain}`}
            >
              <MemberAvatar
                name={memberNameMap.get(t.fromUserId) || '員'}
                avatar={memberAvatarMap.get(t.fromUserId)}
                userId={t.fromUserId}
                size="sm"
              />
              <span className="truncate">{fromLabel}</span>
              <ArrowRight
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: 'var(--muted)' }}
              />
              <MemberAvatar
                name={memberNameMap.get(t.toUserId) || '員'}
                avatar={memberAvatarMap.get(t.toUserId)}
                userId={t.toUserId}
                size="sm"
              />
              <span className="truncate">{toLabel}</span>
            </div>

            <div className="flex shrink-0 flex-col items-end justify-center leading-tight text-right tabular-nums">
              <p
                className={`font-bold ${
                  elderFont ? 'text-lg' : 'text-[15px] sm:text-base'
                }`}
                style={{
                  color: status === 'paid' ? 'var(--muted)' : 'var(--ink)',
                }}
              >
                {formatTwd(t.amountBaseMinor)}
              </p>
              {status === 'paid' ? (
                <span
                  className="mt-0.5 inline-flex items-center gap-0.5 text-[11px] font-semibold"
                  style={{ color: 'var(--pos-text)' }}
                >
                  <CheckCircle2 className="h-3 w-3" />
                  已收款
                </span>
              ) : status === 'owed' ? (
                <span
                  className="mt-0.5 inline-flex items-center gap-0.5 text-[11px] font-semibold"
                  style={{ color: 'var(--warn)' }}
                >
                  <X className="h-3 w-3 stroke-[2.6]" />
                  已借款
                </span>
              ) : (
                <span
                  className="mt-0.5 text-[11px] font-medium"
                  style={{ color: 'var(--muted)' }}
                >
                  待轉帳
                </span>
              )}
            </div>
          </button>

          <span
            aria-hidden="true"
            className="h-6 w-px shrink-0"
            style={{ background: 'var(--border)' }}
          />

          <button
            type="button"
            data-row-action="true"
            disabled={isGen}
            aria-label={`分享 ${fromLabel} 消費明細`}
            title="分享明細"
            onClick={(e) => {
              e.stopPropagation();
              void handleGenerateMemberCard(t.fromUserId);
            }}
            className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100 disabled:opacity-45 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
            style={{
              background: 'var(--subtle)',
              color: 'var(--muted)',
            }}
          >
            {isGen ? (
              <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />
            ) : (
              <Share className="h-4 w-4" />
            )}
          </button>
        </div>
      </SwipeableTransferRow>
    );
  }

  const prepayTotalBase = prepayments.reduce(
    (sum, p) => sum + p.amount_base_minor,
    0
  );

  const prepayFromId = `${uid}-prepay-from`;
  const prepayToId = `${uid}-prepay-to`;
  const prepayAmountId = `${uid}-prepay-amount`;
  const prepayNoteId = `${uid}-prepay-note`;
  const prepayPanelId = `${uid}-prepay-panel`;

  const inlinePrepayForm = (
    <form
      onSubmit={(e) => void handleCreatePrepayment(e)}
      className="space-y-3 rounded-2xl p-3.5 text-xs"
      style={{
        background: 'var(--subtle)',
        border: '1px solid var(--border)',
      }}
    >
      <p
        className="text-[11px] leading-relaxed"
        style={{ color: 'var(--muted)' }}
      >
        適合記錄行前訂金、共用現金或交給保管人的旅費，結算時自動折抵且不計入總花費。
      </p>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="space-y-1">
          <label
            htmlFor={prepayFromId}
            className="block font-medium"
            style={{ color: 'var(--muted)' }}
          >
            誰先給
          </label>
          <div className="relative">
            <select
              id={prepayFromId}
              value={prepayFrom || defaultFromMemberId}
              onChange={(e) => setPrepayFrom(e.target.value)}
              className="min-h-[40px] w-full appearance-none rounded-xl px-3 pr-8 text-xs font-semibold focus:outline-none"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
                color: 'var(--ink)',
              }}
            >
              {activeMembers.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.user_id === currentUserId ? '我' : m.display_name}
                </option>
              ))}
            </select>
            <ChevronDown
              aria-hidden="true"
              className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2"
              style={{ color: 'var(--muted)' }}
            />
          </div>
        </div>

        <div className="space-y-1">
          <label
            htmlFor={prepayToId}
            className="block font-medium"
            style={{ color: 'var(--muted)' }}
          >
            給誰保管
          </label>
          <div className="relative">
            <select
              id={prepayToId}
              value={prepayTo}
              onChange={(e) => setPrepayTo(e.target.value)}
              className="min-h-[40px] w-full appearance-none rounded-xl px-3 pr-8 text-xs font-semibold focus:outline-none"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
                color: 'var(--ink)',
              }}
            >
              {activeMembers.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.user_id === currentUserId ? '我' : m.display_name}
                </option>
              ))}
            </select>
            <ChevronDown
              aria-hidden="true"
              className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2"
              style={{ color: 'var(--muted)' }}
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="space-y-1">
          <label
            htmlFor={prepayAmountId}
            className="block font-medium"
            style={{ color: 'var(--muted)' }}
          >
            預付金額
          </label>
          <div className="relative">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-semibold tabular-nums"
              style={{ color: 'var(--muted)' }}
            >
              NT$
            </span>
            <input
              id={prepayAmountId}
              type="number"
              inputMode="numeric"
              min={1}
              value={prepayAmount}
              onChange={(e) => setPrepayAmount(e.target.value)}
              placeholder="10000"
              className="min-h-[40px] w-full rounded-xl pl-11 pr-3 py-2 text-xs font-semibold tabular-nums focus:outline-none"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
                color: 'var(--ink)',
              }}
            />
          </div>
        </div>

        <div className="space-y-1">
          <label
            htmlFor={prepayNoteId}
            className="block font-medium"
            style={{ color: 'var(--muted)' }}
          >
            備註
          </label>
          <input
            id={prepayNoteId}
            type="text"
            value={prepayNote}
            onChange={(e) => setPrepayNote(e.target.value)}
            placeholder="選填，例如行前預算、訂金"
            className="min-h-[40px] w-full rounded-xl px-3 py-2 text-xs focus:outline-none"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
              color: 'var(--ink)',
            }}
          />
        </div>
      </div>

      <button
        type="submit"
        disabled={prepayBusy || !prepayAmount.trim()}
        className="btn-soft-brand min-h-[42px] w-full rounded-xl text-xs font-semibold transition active:scale-[0.99] disabled:opacity-45 cursor-pointer"
      >
        {prepayBusy ? '儲存中…' : '儲存預付紀錄'}
      </button>
    </form>
  );

  const { swipeRef: reviewSwipeRef, swipeBackTouchProps: reviewSwipeBackProps } =
    useEdgeSwipeBack({
      enabled: subView === 'review',
      onBack: () => setSubView('settle'),
      edgeWidthPx: 32,
      allowSurfaceSwipe: false,
    });

  return (
    <div className="space-y-3.5 sm:space-y-4">
      {/* Top 2-Way Segmented Switcher */}
      <div className="flex items-center justify-between gap-2 md:justify-start">
        <div
          role="tablist"
          aria-label="結算與花費回顧"
          className="grid flex-1 md:flex-none md:w-80 grid-cols-2 gap-0.5 rounded-[14px] p-[3px] text-xs font-semibold"
          style={{ background: 'var(--subtle)' }}
        >
          {[
            { id: 'settle', label: '結算轉帳' },
            { id: 'review', label: '花費回顧' },
          ].map((v) => {
            const active = subView === v.id;
            return (
              <button
                key={v.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubView(v.id as 'settle' | 'review')}
                className="relative flex h-8 items-center justify-center rounded-[11px] px-3 transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
                style={{ color: active ? 'var(--ink)' : 'var(--muted)' }}
              >
                {active && (
                  <motion.span
                    layoutId="settle-subview-pill"
                    transition={reducedMotion ? { duration: 0.01 } : RAIL_SPRING}
                    className="absolute inset-0 rounded-[11px] shadow-xs"
                    style={{ background: 'var(--card)' }}
                  />
                )}
                <span className="relative z-10">{v.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {subView === 'review' ? (
        <div ref={reviewSwipeRef} {...reviewSwipeBackProps}>
          <motion.div
            key="review-panel"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{
              duration: reducedMotion ? 0.01 : 0.14,
              ease: APPLE_EASE,
            }}
          >
            <TripReviewPanel
              tripName={trip.name}
              expenses={expenses}
              members={members}
              currentUserId={currentUserId}
              settlement={settlement}
              tripStartDate={trip.startDate ?? null}
              elderFont={elderFont}
              onSelectExpense={onSelectExpense}
              onGoToExpenses={onGoToExpenses}
              onNotify={onNotify}
            />
          </motion.div>
        </div>
      ) : (
        <motion.div
          key="settle-panel"
          role="tabpanel"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{
            duration: reducedMotion ? 0.01 : 0.14,
            ease: APPLE_EASE,
          }}
          className="grid grid-cols-1 gap-3.5 sm:gap-5 lg:grid-cols-12 xl:gap-7 2xl:gap-10 min-[2400px]:gap-12 lg:items-start"
        >
            {/* Left Column: Pending Warning + Hero Summary Card */}
            <div className="space-y-3 lg:col-span-5 xl:col-span-4 lg:sticky lg:top-20 min-[2400px]:top-24">
              {settlement && settlement.pendingSplitCount > 0 && (
                <button
                  type="button"
                  onClick={onGoToExpenses}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-2xl px-4 py-2.5 text-left text-xs transition active:opacity-85 cursor-pointer"
                  style={{
                    background: 'var(--warn-soft)',
                    color: 'var(--warn)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <span className="inline-flex items-center gap-2 font-medium">
                    <Info className="h-4 w-4 shrink-0" />
                    還有 {settlement.pendingSplitCount}{' '}
                    筆資料待補齊，補完後自動納入結算
                  </span>
                  <span className="shrink-0 font-semibold underline">
                    前往補完
                  </span>
                </button>
              )}

              {/* High-Contrast Personal Summary Hero */}
              <section className="colored-hero-card colored-hero-glossy rounded-3xl p-4 sm:p-5 text-white space-y-2.5">
                <p className="text-xs font-medium text-white/95">你的結算摘要</p>
                {!myBalance || myBalance.netBalanceBase === 0 ? (
                  <p className="text-2xl font-bold text-white">目前帳目已平衡</p>
                ) : myBalance.netBalanceBase > 0 ? (
                  <p
                    className={`${
                      elderFont ? 'text-4xl' : 'text-3xl'
                    } font-bold tracking-tight tabular-nums text-white`}
                  >
                    應收 {formatTwd(myBalance.netBalanceBase)}
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p
                      className={`${
                        elderFont ? 'text-4xl' : 'text-3xl'
                      } font-bold tracking-tight tabular-nums text-white`}
                    >
                      應付 {formatTwd(Math.abs(myBalance.netBalanceBase))}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(
                          String(Math.abs(myBalance.netBalanceBase))
                        );
                        onNotify('已複製應付金額');
                      }}
                      className="relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-white/20 px-3 text-xs font-semibold text-white transition hover:bg-white/25 active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>複製金額</span>
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-white/20 pt-2.5 text-xs text-white/95 tabular-nums">
                  <span>我已代墊 {formatTwd(myBalance?.totalPaidBase ?? 0)}</span>
                  <span>
                    我實際消費 {formatTwd(myBalance?.totalOwedBase ?? 0)}
                  </span>
                  {(myBalance?.prepaidNetBase ?? 0) !== 0 && (
                    <span>
                      {(myBalance?.prepaidNetBase ?? 0) > 0
                        ? '已預付'
                        : '已收預付'}{' '}
                      {formatTwd(Math.abs(myBalance?.prepaidNetBase ?? 0))}
                    </span>
                  )}
                </div>
              </section>

              {/* Laptop & Desktop (>= lg): Sleek Export & Share CTA paired neatly under Summary Hero Card */}
              <button
                type="button"
                disabled={!settlement}
                onClick={() => setShowExportModal(true)}
                className="btn-soft-brand hidden lg:inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl text-xs font-semibold transition active:scale-[0.99] disabled:opacity-45 cursor-pointer"
              >
                <Share className="h-4 w-4" />
                <span>匯出與分享</span>
              </button>
            </div>

            {/* Right Column: Calm Vertical Flow — Prepayments -> Pending Transfers -> Bottom Owed & Paid Groups */}
            <div className="min-w-0 space-y-3.5 sm:space-y-4 lg:col-span-7 xl:col-span-8">
              {/* Collapsible Prepayments / Upfront Budget Disclosure Card */}
              {activeMembers.length >= 2 && (
                <section
                  className="overflow-hidden rounded-2xl"
                  style={{
                    background: 'var(--card)',
                    border: '1px solid var(--border)',
                  }}
                >
                  {prepayments.length === 0 ? (
                    <>
                      <button
                        type="button"
                        aria-expanded={showPrepayForm}
                        aria-controls={prepayPanelId}
                        onClick={() => setShowPrepayForm((v) => !v)}
                        className="flex min-h-[56px] w-full items-center justify-between gap-2.5 px-3.5 py-2.5 text-left transition active:opacity-85 cursor-pointer sm:px-4"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <Wallet
                            className="h-4 w-4 shrink-0"
                            style={{ color: 'var(--brand-text)' }}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold">預付／公費</p>
                            <p
                              className="truncate text-[11px]"
                              style={{ color: 'var(--muted)' }}
                            >
                              先給預算或訂金，結算自動折抵且不計入總花費
                            </p>
                          </div>
                        </div>
                        <span
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-semibold"
                          style={
                            showPrepayForm
                              ? {
                                  background: 'var(--subtle)',
                                  color: 'var(--muted)',
                                }
                              : {
                                  background: 'var(--brand-soft)',
                                  color: 'var(--brand-text)',
                                }
                          }
                        >
                          {showPrepayForm ? (
                            <span>收合表單</span>
                          ) : (
                            <>
                              <Plus className="h-3.5 w-3.5" />
                              <span>記一筆</span>
                            </>
                          )}
                        </span>
                      </button>

                      <AnimatePresence initial={false}>
                        {showPrepayForm && (
                          <motion.div
                            id={prepayPanelId}
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{
                              duration: reducedMotion ? 0.01 : 0.22,
                              ease: APPLE_EASE,
                            }}
                            className="overflow-hidden"
                          >
                            <div
                              className="border-t p-3"
                              style={{ borderColor: 'var(--border)' }}
                            >
                              {inlinePrepayForm}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        aria-expanded={prepayExpanded}
                        aria-controls={prepayPanelId}
                        onClick={() =>
                          setPrepayExpanded((v) => {
                            if (v) setShowPrepayForm(false);
                            return !v;
                          })
                        }
                        className="flex min-h-[56px] w-full items-center justify-between gap-2.5 px-3.5 py-2.5 text-left transition active:opacity-85 cursor-pointer sm:px-4"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <Wallet
                            className="h-4 w-4 shrink-0"
                            style={{ color: 'var(--brand-text)' }}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold">
                              預付／公費 · {prepayments.length} 筆
                            </p>
                            <p
                              className="truncate text-[11px]"
                              style={{ color: 'var(--muted)' }}
                            >
                              先給預算或訂金，結算自動折抵且不計入總花費
                            </p>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2 tabular-nums">
                          <span
                            className="text-xs font-bold sm:text-sm"
                            style={{ color: 'var(--ink)' }}
                          >
                            {formatTwd(prepayTotalBase)}
                          </span>
                          <ChevronDown
                            className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                              prepayExpanded ? 'rotate-180' : ''
                            }`}
                            style={{ color: 'var(--muted)' }}
                          />
                        </div>
                      </button>

                      <AnimatePresence initial={false}>
                        {prepayExpanded && (
                          <motion.div
                            id={prepayPanelId}
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{
                              duration: reducedMotion ? 0.01 : 0.22,
                              ease: APPLE_EASE,
                            }}
                            className="overflow-hidden"
                          >
                            <div
                              className="border-t"
                              style={{ borderColor: 'var(--border)' }}
                            >
                              {/* Expanded List Header Bar with single + 記一筆 action */}
                              <div className="px-3 pt-3 pb-2.5">
                                <div
                                  className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
                                  style={{ background: 'var(--subtle)' }}
                                >
                                  <span
                                    className="min-w-0 truncate"
                                    style={{ color: 'var(--muted)' }}
                                  >
                                    {hasDeletablePrepayment
                                      ? isDesktopLayout
                                        ? '累計預付／公費 · 點按列可顯示刪除'
                                        : '累計預付／公費 · 左滑可刪除'
                                      : '累計預付／公費 · 不計入總花費'}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setShowPrepayForm((v) => !v)
                                    }
                                    className="relative inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-semibold transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1"
                                    style={
                                      showPrepayForm
                                        ? {
                                            background: 'var(--card)',
                                            color: 'var(--muted)',
                                          }
                                        : {
                                            background: 'var(--brand-soft)',
                                            color: 'var(--brand-text)',
                                          }
                                    }
                                  >
                                    {showPrepayForm ? (
                                      <span>收合表單</span>
                                    ) : (
                                      <>
                                        <Plus className="h-3.5 w-3.5" />
                                        <span>記一筆</span>
                                      </>
                                    )}
                                  </button>
                                </div>
                              </div>

                              {/* Inline Prepayment Form */}
                              <AnimatePresence initial={false}>
                                {showPrepayForm && (
                                  <motion.div
                                    initial={{ height: 0, opacity: 0 }}
                                    animate={{ height: 'auto', opacity: 1 }}
                                    exit={{ height: 0, opacity: 0 }}
                                    transition={{
                                      duration: reducedMotion ? 0.01 : 0.2,
                                      ease: APPLE_EASE,
                                    }}
                                    className="overflow-hidden"
                                  >
                                    <div className="px-3 pb-3">
                                      {inlinePrepayForm}
                                    </div>
                                  </motion.div>
                                )}
                              </AnimatePresence>

                              {/* Prepayments List */}
                              <div
                                className="divide-y divide-[var(--border)] border-t"
                                style={{ borderColor: 'var(--border)' }}
                              >
                                {prepayments.map((p) => {
                                  const canDelete =
                                    isAdmin ||
                                    p.created_by === currentUserId ||
                                    p.from_user_id === currentUserId ||
                                    p.to_user_id === currentUserId;
                                  return (
                                    <SwipeablePrepayRow
                                      key={p.id}
                                      canDelete={canDelete}
                                      disabled={busyKey === `prepay-${p.id}`}
                                      onDelete={() => setConfirmDeletePrepay(p)}
                                    >
                                      <div className="flex w-full items-center justify-between gap-3 px-3.5 py-3 sm:px-4">
                                        <div className="min-w-0 flex-1 space-y-0.5">
                                          <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
                                            <span>
                                              {formatMemberLabel(
                                                p.from_user_id,
                                                currentUserId,
                                                memberNameMap
                                              )}
                                            </span>
                                            <ArrowRight
                                              className="h-3.5 w-3.5 shrink-0"
                                              style={{ color: 'var(--muted)' }}
                                            />
                                            <span>
                                              {formatMemberLabel(
                                                p.to_user_id,
                                                currentUserId,
                                                memberNameMap
                                              )}
                                            </span>
                                            {p.note && (
                                              <span
                                                className="truncate font-normal"
                                                style={{
                                                  color: 'var(--muted)',
                                                }}
                                              >
                                                · {p.note}
                                              </span>
                                            )}
                                          </div>
                                          <p
                                            className="text-[11px] tabular-nums"
                                            style={{ color: 'var(--muted)' }}
                                          >
                                            {p.paid_at}
                                          </p>
                                        </div>
                                        <span className="shrink-0 text-right text-sm font-bold tabular-nums">
                                          {formatTwd(p.amount_base_minor)}
                                        </span>
                                      </div>
                                    </SwipeablePrepayRow>
                                  );
                                })}
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </>
                  )}
                </section>
              )}

              {/* Active Pending Suggested Transfers */}
              <section className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs px-0.5">
                  <h3 className="font-semibold" style={{ color: 'var(--muted)' }}>
                    建議轉帳 ·{' '}
                    {!settlement || settlement.transfers.length === 0
                      ? '共 0 筆'
                      : pendingTransfers.length === settlement.transfers.length
                        ? `共 ${settlement.transfers.length} 筆`
                        : `待處理 ${pendingTransfers.length} / ${settlement.transfers.length} 筆`}
                  </h3>
                  {hasReceivableTransfer && (
                    <span style={{ color: 'var(--muted)' }}>
                      {isDesktopLayout
                        ? '僅收款本人可點按標記狀態'
                        : '僅收款本人可左滑或點按標記'}
                    </span>
                  )}
                </div>

                {!settlement || settlement.transfers.length === 0 ? (
                  <div
                    className="rounded-2xl p-5 text-center text-sm"
                    style={{
                      background: 'var(--card)',
                      border: '1px solid var(--border)',
                      color: 'var(--muted)',
                    }}
                  >
                    目前沒有需要結算的款項。
                  </div>
                ) : pendingTransfers.length === 0 ? (
                  <div
                    className="rounded-2xl px-4 py-3.5 text-center text-xs font-medium"
                    style={{
                      background: 'var(--card)',
                      border: '1px solid var(--border)',
                      color: 'var(--muted)',
                    }}
                  >
                    所有轉帳皆已確認狀態，已歸類於下方群組。
                  </div>
                ) : (
                  <div
                    className="rounded-2xl divide-y divide-[var(--border)] overflow-hidden"
                    style={{
                      background: 'var(--card)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    {pendingTransfers.map((t) => renderTransferRow(t, 'pending'))}
                  </div>
                )}
              </section>

              {/* Bottom Group 1: Confirmed Owed / Borrowed (✕ 已借款) */}
              {owedTransfers.length > 0 && (
                <section className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs px-0.5">
                    <h3
                      className="inline-flex items-center gap-1 font-semibold"
                      style={{ color: 'var(--warn)' }}
                    >
                      <X className="h-3.5 w-3.5 stroke-[2.6]" />
                      <span>已借款 · 共 {owedTransfers.length} 筆</span>
                    </h3>
                  </div>
                  <div
                    className="rounded-2xl divide-y divide-[var(--border)] overflow-hidden"
                    style={{
                      background: 'var(--card)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    {owedTransfers.map((t) => renderTransferRow(t, 'owed'))}
                  </div>
                </section>
              )}

              {/* Bottom Group 2: Confirmed Paid / Received (✓ 已收款) */}
              {paidTransfers.length > 0 && (
                <section className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs px-0.5">
                    <h3
                      className="inline-flex items-center gap-1 font-semibold"
                      style={{ color: 'var(--pos-text)' }}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>已收款 · 共 {paidTransfers.length} 筆</span>
                    </h3>
                  </div>
                  <div
                    className="rounded-2xl divide-y divide-[var(--border)] overflow-hidden"
                    style={{
                      background: 'var(--card)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    {paidTransfers.map((t) => renderTransferRow(t, 'paid'))}
                  </div>
                </section>
              )}
            </div>

            {/* Single Unified Export & Share Trigger Button at Bottom (Mobile & Tablet 1-column layout) */}
            <div className="lg:hidden">
              <button
                type="button"
                disabled={!settlement}
                onClick={() => setShowExportModal(true)}
                className="btn-soft-brand inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl text-sm font-semibold transition active:scale-[0.99] disabled:opacity-45 cursor-pointer"
              >
                <Share className="h-4 w-4" />
                <span>匯出與分享</span>
              </button>
            </div>
        </motion.div>
      )}

      {/* Compact Transfer Row Action Sheet */}
      {activeTransferAction && (() => {
        const markStatus = getTransferMarkStatus(
          activeTransferAction.fromUserId,
          activeTransferAction.toUserId,
          activeTransferAction.amountBaseMinor
        );
        const key = `${activeTransferAction.fromUserId}-${activeTransferAction.toUserId}-${activeTransferAction.amountBaseMinor}`;
        return (
          <TransferActionSheet
            fromLabel={formatMemberLabel(
              activeTransferAction.fromUserId,
              currentUserId,
              memberNameMap
            )}
            toLabel={formatMemberLabel(
              activeTransferAction.toUserId,
              currentUserId,
              memberNameMap
            )}
            amountBaseMinor={activeTransferAction.amountBaseMinor}
            isRecipient={activeTransferAction.toUserId === currentUserId}
            markStatus={markStatus}
            busy={busyKey === key}
            generating={generatingProxyId === activeTransferAction.fromUserId}
            onClose={() => setActiveTransferAction(null)}
            onMarkReceived={() =>
              void setTransferMarkState(
                activeTransferAction.fromUserId,
                activeTransferAction.toUserId,
                activeTransferAction.amountBaseMinor,
                'paid'
              )
            }
            onMarkOwed={() =>
              void setTransferMarkState(
                activeTransferAction.fromUserId,
                activeTransferAction.toUserId,
                activeTransferAction.amountBaseMinor,
                'owed'
              )
            }
            onResetPending={() =>
              void setTransferMarkState(
                activeTransferAction.fromUserId,
                activeTransferAction.toUserId,
                activeTransferAction.amountBaseMinor,
                'pending'
              )
            }
            onShareMemberCard={() =>
              void handleGenerateMemberCard(activeTransferAction.fromUserId)
            }
            onCopyAmount={() => {
              void navigator.clipboard.writeText(
                String(activeTransferAction.amountBaseMinor)
              );
              onNotify('已複製轉帳金額');
            }}
          />
        );
      })()}

      {/* Unified Apple Export Sheet */}
      {showExportModal && (
        <ExportSheet
          generatingImg={generatingImg}
          onClose={() => setShowExportModal(false)}
          onShareCard={() => void handleGenerateShareCard()}
          onExportCsv={() => void handleExport('csv')}
          onExportJson={() => void handleExport('trip_export_v1')}
        />
      )}

      {/* Shared ShareImagePreviewModal */}
      <ShareImagePreviewModal
        open={Boolean(sharePreview)}
        title={sharePreview?.title ?? ''}
        subtitle={sharePreview?.subtitle}
        pages={sharePreview?.pages}
        sharing={sharingPreview}
        shareLabel={sharePreview?.shareLabel ?? '分享圖片'}
        downloadLabel="儲存圖片"
        onClose={() => setSharePreview(null)}
        onShare={handleShareImageToGroup}
        onDownload={handleDownloadSharePreview}
      />

      {/* Prepayment Delete Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(confirmDeletePrepay)}
        title="刪除這筆預付紀錄？"
        description={
          confirmDeletePrepay
            ? `${formatMemberLabel(
                confirmDeletePrepay.from_user_id,
                currentUserId,
                memberNameMap
              )} → ${formatMemberLabel(
                confirmDeletePrepay.to_user_id,
                currentUserId,
                memberNameMap
              )} ${formatTwd(confirmDeletePrepay.amount_base_minor)}${
                confirmDeletePrepay.note
                  ? ` · ${confirmDeletePrepay.note}`
                  : ''
              }，刪除後會重新計算結算金額。`
            : undefined
        }
        confirmLabel="確認刪除"
        confirmTone="danger"
        busy={
          confirmDeletePrepay
            ? busyKey === `prepay-${confirmDeletePrepay.id}`
            : false
        }
        onConfirm={() => {
          if (confirmDeletePrepay) {
            return handleDeletePrepayment(confirmDeletePrepay.id);
          }
        }}
        onCancel={() => setConfirmDeletePrepay(null)}
      />
    </div>
  );
}
