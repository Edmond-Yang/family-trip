import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type TouchEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import QRCode from 'qrcode';
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  Crown,
  Fingerprint,
  History,
  ImageOff,
  Languages,
  Lock,
  LogOut,
  MapPin,
  MoreHorizontal,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Trash2,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import { fetchLatestFxRate } from '../lib/fx-client';
import { APPLE_EASE, RAIL_SPRING } from '../lib/motion';
import { useSheetSwipeDismiss } from '../lib/useSheetSwipeDismiss';
import {
  formatBpsPercent,
  formatTrimmedDecimal,
  normalizeTrimmedNumericText,
  type AiModelConfig,
  type AiThinkingLevel,
  type TripDetail,
  type TripMember,
} from '../types';
import { AppleSwitch } from './AppleSwitch';
import { ConfirmDialog } from './ConfirmDialog';
import { MemberAvatar } from './MemberAvatar';
import { ServicePausedCard } from './ServicePausedCard';
import { DESTINATION_CHIPS, HOME_COUNTRY_CHIPS } from './TripSetupForm';

const DEFAULT_AI_MODEL_ID = 'gemini-helium';

const AI_MODEL_PRESETS = [
  {
    id: 'gemini-4-hydrogen',
    shortName: 'Gemini Hydrogen',
    label: 'Gemini Hydrogen · 平衡推理',
  },
  {
    id: 'gemini-helium',
    shortName: 'Gemini Helium',
    label: 'Gemini Helium · 預設推薦',
  },
  {
    id: 'gemini-4-neon',
    shortName: 'Gemini Neon',
    label: 'Gemini Neon · 深度旗艦',
  },
];

const DEFAULT_AI_MODELS: AiModelConfig = {
  chat: DEFAULT_AI_MODEL_ID,
  translate: DEFAULT_AI_MODEL_ID,
  voice: DEFAULT_AI_MODEL_ID,
  parseText: DEFAULT_AI_MODEL_ID,
  parseImage: DEFAULT_AI_MODEL_ID,
  thinkingLevel: 'off',
};

const THINKING_LEVEL_OPTIONS: Array<{
  id: AiThinkingLevel;
  label: string;
  desc: string;
}> = [
  { id: 'off', label: '最低／關閉', desc: '回應最快也最省費，適合日常翻譯、快記與問路' },
  { id: 'low', label: '輕量', desc: '稍微思考後作答，兼顧速度與收據計算準確度' },
  { id: 'medium', label: '中度', desc: '較仔細推理，回覆會稍等幾秒' },
  { id: 'high', label: '深度', desc: '最仔細分析複雜問題，等待時間最長' },
];

function isUnifiedModelConfig(cfg: AiModelConfig): boolean {
  return (
    cfg.chat === cfg.translate &&
    cfg.translate === cfg.voice &&
    cfg.voice === cfg.parseText &&
    cfg.parseText === cfg.parseImage
  );
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

type AiUsageSummary = {
  totals: { calls: number; promptTokens: number; outputTokens: number };
  byModel: Array<{
    model: string;
    calls: number;
    promptTokens: number;
    outputTokens: number;
  }>;
};

function getModelDisplayName(modelId: string): string {
  return (
    AI_MODEL_PRESETS.find((p) => p.id === modelId)?.shortName ||
    modelId ||
    '自訂模型'
  );
}

const EN_DESTINATION_FALLBACK = [
  '紐約',
  '洛杉磯',
  '舊金山',
  '倫敦',
  '雪梨',
  '新加坡',
];

const PROXY_DELETE_WIDTH = 84;
const PROXY_SNAP_THRESHOLD = 42;

function SwipeableProxyRow({
  canDelete,
  disabled,
  onDelete,
  children,
}: {
  canDelete: boolean;
  disabled: boolean;
  onDelete: () => void;
  children: React.ReactNode;
}) {
  const reducedMotion = useReducedMotion();
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);

  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const startOffsetRef = useRef(0);
  const axisRef = useRef<'none' | 'x' | 'y'>('none');
  const didSwipeRef = useRef(false);

  function clamp(val: number) {
    if (val > 0) return 0;
    if (val < -PROXY_DELETE_WIDTH) {
      return -PROXY_DELETE_WIDTH + (val + PROXY_DELETE_WIDTH) * 0.25;
    }
    return val;
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!canDelete || disabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, input, label')) return;
    startXRef.current = e.clientX;
    startYRef.current = e.clientY;
    startOffsetRef.current = offsetX;
    axisRef.current = 'none';
    didSwipeRef.current = false;
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!canDelete || disabled) return;
    if (e.pointerType === 'mouse' && e.buttons !== 1) return;
    const dx = e.clientX - startXRef.current;
    const dy = e.clientY - startYRef.current;

    if (axisRef.current === 'none') {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.15) {
        axisRef.current = 'x';
        didSwipeRef.current = true;
        setDragging(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore if capture is unavailable
        }
      } else {
        axisRef.current = 'y';
        return;
      }
    }

    if (axisRef.current === 'x') {
      setOffsetX(clamp(startOffsetRef.current + dx));
    }
  }

  function finishDrag(e?: React.PointerEvent<HTMLDivElement>) {
    if (e && e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    if (axisRef.current !== 'x') {
      axisRef.current = 'none';
      return;
    }
    axisRef.current = 'none';
    setDragging(false);
    const keepOpen =
      startOffsetRef.current < -10
        ? offsetX <= startOffsetRef.current + 22
        : offsetX <= -PROXY_SNAP_THRESHOLD;
    if (keepOpen) {
      setOffsetX(-PROXY_DELETE_WIDTH);
    } else {
      setOffsetX(0);
    }
  }

  function handleRowClick() {
    if (didSwipeRef.current) {
      didSwipeRef.current = false;
      return;
    }
    if (offsetX !== 0) {
      setOffsetX(0);
    }
  }

  const revealed = offsetX < -20;

  return (
    <li
      className="relative overflow-hidden select-none"
      style={{ borderColor: 'var(--border)' }}
    >
      {canDelete && (
        <div
          aria-hidden={!revealed}
          className="absolute inset-y-0 right-0 flex justify-end overflow-hidden"
          style={{
            width: `${PROXY_DELETE_WIDTH}px`,
            opacity: offsetX < 0 ? Math.min(1, Math.abs(offsetX) / 28) : 0,
            pointerEvents: revealed ? 'auto' : 'none',
            transition:
              dragging || reducedMotion ? 'none' : 'opacity 180ms ease-out',
          }}
        >
          <button
            type="button"
            tabIndex={revealed ? 0 : -1}
            disabled={disabled}
            onClick={() => {
              setOffsetX(0);
              onDelete();
            }}
            aria-label="移除代購對象"
            className="flex h-full shrink-0 flex-col items-center justify-center gap-1 text-[11px] font-semibold text-white cursor-pointer disabled:opacity-45"
            style={{
              width: `${PROXY_DELETE_WIDTH}px`,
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
        onClick={handleRowClick}
        className="relative flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 touch-pan-y sm:px-5 sm:py-3"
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
    </li>
  );
}

const PAGER_SETTLE_TRANSITION = 'transform 260ms cubic-bezier(0.32, 0.72, 0, 1)';
const PAGER_HEIGHT_TRANSITION = 'height 260ms cubic-bezier(0.32, 0.72, 0, 1)';

function isEditableControl(target: HTMLElement | null): boolean {
  if (!target) return false;
  return Boolean(target.closest('input, select, textarea'));
}

interface SwipePagerTrackProps {
  pageIndex: number;
  pageCount: number;
  onPageChange: (nextIndex: number) => void;
  pages: ReactNode[];
  pageKeys?: string[];
  className?: string;
  pageClassName?: string;
  adaptiveHeight?: boolean;
  ariaLabel?: string;
}

function SwipePagerTrack({
  pageIndex,
  pageCount,
  onPageChange,
  pages,
  pageKeys,
  className = '',
  pageClassName = '',
  adaptiveHeight = false,
  ariaLabel,
}: SwipePagerTrackProps) {
  const reducedMotion = useReducedMotion();
  const safeCount = Math.max(1, Math.min(pageCount, pages.length));
  const safePageIndex = Math.max(0, Math.min(safeCount - 1, pageIndex));

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<Array<HTMLDivElement | null>>([]);
  const initializedRef = useRef(false);
  const heightInitializedRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const suppressClickUntilRef = useRef(0);
  const gestureRef = useRef<{
    active: boolean;
    axisLock: 'x' | 'y' | null;
    startX: number;
    startY: number;
    lastX: number;
    lastTime: number;
    velocityX: number;
    rawDx: number;
    pendingDx: number;
  }>({
    active: false,
    axisLock: null,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastTime: 0,
    velocityX: 0,
    rawDx: 0,
    pendingDx: 0,
  });

  const settleTransition = reducedMotion ? 'none' : PAGER_SETTLE_TRANSITION;

  const applyTrackPosition = useCallback(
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

  useLayoutEffect(() => {
    if (gestureRef.current.axisLock === 'x') return;
    if (!initializedRef.current) {
      applyTrackPosition(safePageIndex, false);
      initializedRef.current = true;
    } else {
      applyTrackPosition(safePageIndex, true);
    }
  }, [applyTrackPosition, safePageIndex]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!adaptiveHeight || !viewport) {
      if (viewport && !adaptiveHeight) {
        viewport.style.height = '';
        viewport.style.transition = '';
      }
      heightInitializedRef.current = false;
      return;
    }

    const activeSlide = slideRefs.current[safePageIndex];
    if (!activeSlide) return;

    const measure = () => {
      const nextHeight = activeSlide.offsetHeight;
      if (nextHeight <= 0) return;
      viewport.style.transition =
        heightInitializedRef.current && !reducedMotion
          ? PAGER_HEIGHT_TRANSITION
          : 'none';
      viewport.style.height = `${nextHeight}px`;
      heightInitializedRef.current = true;
    };

    measure();

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(activeSlide);
    return () => ro.disconnect();
  }, [adaptiveHeight, reducedMotion, safePageIndex, safeCount]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  const flushDrag = useCallback(() => {
    rafRef.current = null;
    const track = trackRef.current;
    if (!track) return;
    const offset = gestureRef.current.pendingDx;
    track.style.transition = 'none';
    track.style.transform = `translate3d(calc(${-safePageIndex * 100}% + ${offset}px), 0, 0)`;
  }, [safePageIndex]);

  function handleTouchStart(e: TouchEvent<HTMLDivElement>) {
    if (safeCount <= 1 || e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-no-swipe="true"]')) return;
    if (isEditableControl(target)) return;
    const t = e.touches[0]!;
    gestureRef.current = {
      active: true,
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

  function handleTouchMove(e: TouchEvent<HTMLDivElement>) {
    const g = gestureRef.current;
    if (!g.active || e.touches.length !== 1) return;
    const t = e.touches[0]!;
    const dx = t.clientX - g.startX;
    const dy = t.clientY - g.startY;

    if (!g.axisLock) {
      if (Math.abs(dx) < 5 && Math.abs(dy) < 5) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.1) {
        g.axisLock = 'x';
      } else {
        g.axisLock = 'y';
        g.active = false;
        return;
      }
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
      const atEnd = safePageIndex === safeCount - 1 && dx < 0;
      const resisted = atStart || atEnd ? dx * 0.28 : dx;
      const clamped = Math.max(-vw * 0.94, Math.min(vw * 0.94, resisted));
      g.pendingDx = clamped;
      if (rafRef.current === null) {
        rafRef.current = window.requestAnimationFrame(flushDrag);
      }
    }
  }

  function handleTouchEnd(e: TouchEvent<HTMLDivElement>) {
    const g = gestureRef.current;
    if (!g.active && g.axisLock !== 'x') return;

    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    let nextIdx = safePageIndex;
    if (g.axisLock === 'x') {
      e.stopPropagation();
      suppressClickUntilRef.current = performance.now() + 340;
      if (e.type !== 'touchcancel') {
        const vw = viewportRef.current?.clientWidth || 340;
        const distThreshold = Math.min(44, vw * 0.14);
        const dx = g.rawDx;
        const vx = g.velocityX;
        const shouldNext =
          (dx <= -distThreshold || (vx < -0.22 && dx < -10)) &&
          safePageIndex < safeCount - 1;
        const shouldPrev =
          (dx >= distThreshold || (vx > 0.22 && dx > 10)) && safePageIndex > 0;
        if (shouldNext) nextIdx = safePageIndex + 1;
        else if (shouldPrev) nextIdx = safePageIndex - 1;
      }
      applyTrackPosition(nextIdx, true);
    }

    g.active = false;
    g.axisLock = null;
    g.rawDx = 0;
    g.pendingDx = 0;
    g.velocityX = 0;

    if (nextIdx !== safePageIndex) {
      onPageChange(nextIdx);
    }
  }

  return (
    <div
      ref={viewportRef}
      role={ariaLabel ? 'region' : undefined}
      aria-label={ariaLabel}
      className={`w-full overflow-hidden ${className}`}
      style={{ touchAction: safeCount > 1 ? 'pan-y' : 'auto' }}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      onClickCapture={(e) => {
        if (performance.now() < suppressClickUntilRef.current) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      <div
        ref={trackRef}
        className={`flex w-full items-start will-change-transform ${
          adaptiveHeight ? '' : 'h-full'
        }`}
      >
        {pages.slice(0, safeCount).map((pageContent, idx) => {
          const isActive = idx === safePageIndex;
          return (
            <div
              key={pageKeys?.[idx] ?? `pager-slide-${idx}`}
              ref={(node) => {
                slideRefs.current[idx] = node;
              }}
              aria-hidden={!isActive}
              inert={!isActive}
              className={`w-full min-w-0 shrink-0 ${pageClassName}`}
            >
              {pageContent}
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface InviteSheetProps {
  tripJoinPaused: boolean;
  inviteSeconds: 15 | 30;
  onChangeInviteSeconds: (sec: 15 | 30) => void;
  inviteMaxUses: 1 | 10;
  onChangeInviteMaxUses: (uses: 1 | 10) => void;
  autoRefreshQr: boolean;
  onChangeAutoRefreshQr: (next: boolean) => void;
  latestInvite: Props['latestInvite'];
  inviteQrDataUrl: string | null;
  inviteRemainingSec: number;
  busy: boolean;
  dismissHandleRef?: React.MutableRefObject<(() => void) | null>;
  onGenerateInvite: () => void;
  onCopyInviteUrl: () => void;
  onClearInvite: () => void;
  onClose: () => void;
}

function InviteQrSheet({
  tripJoinPaused,
  inviteSeconds,
  onChangeInviteSeconds,
  inviteMaxUses,
  onChangeInviteMaxUses,
  autoRefreshQr,
  onChangeAutoRefreshQr,
  latestInvite,
  inviteQrDataUrl,
  inviteRemainingSec,
  busy,
  dismissHandleRef,
  onGenerateInvite,
  onCopyInviteUrl,
  onClearInvite,
  onClose,
}: InviteSheetProps) {
  const titleId = useId();
  const autoRefreshSwitchId = useId();
  const autoRefreshLabelId = useId();
  const reducedMotion = useReducedMotion();
  const [isDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 640px)').matches;
  });
  const panelRef = useRef<HTMLDivElement | null>(null);
  const { sheetRef, backdropRef, dismiss, handleTouchProps } =
    useSheetSwipeDismiss({ onClose });
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;

  useEffect(() => {
    if (!dismissHandleRef) return;
    dismissHandleRef.current = dismiss;
    return () => {
      if (dismissHandleRef.current === dismiss) {
        dismissHandleRef.current = null;
      }
    };
  }, [dismiss, dismissHandleRef]);

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const frame = window.requestAnimationFrame(() => {
      panelRef.current?.focus({ preventScroll: true });
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        dismissRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKeyDown);
      if (previousFocus?.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
      onClick={(e) => e.stopPropagation()}
    >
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
          className="h-full w-full apple-sheet-scrim"
        />
      </div>

      <div
        ref={sheetRef}
        className="relative z-10 flex w-full justify-center will-change-transform sm:max-w-md"
      >
        <motion.div
          ref={panelRef}
          tabIndex={-1}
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
          onClick={(e) => e.stopPropagation()}
          className="apple-sheet-elevated apple-bottom-sheet flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-[28px] border-t outline-none sm:rounded-[28px] sm:border"
          style={{
            background: 'var(--sheet-surface)',
            color: 'var(--ink)',
            borderColor: 'var(--border)',
          }}
        >
          <div
            className="shrink-0 border-b px-5 pb-3 sm:pt-4"
            style={{ borderColor: 'var(--border)' }}
            {...handleTouchProps}
          >
            <div className="flex justify-center pt-2.5 pb-3 sm:hidden">
              <div className="apple-sheet-grabber" aria-hidden="true" />
            </div>
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2
                  id={titleId}
                  className="text-base font-bold tracking-tight"
                >
                  {latestInvite?.purpose === 'rebind_passkey'
                    ? '換機重綁 QR Code'
                    : '邀請同行成員'}
                </h2>
                <p
                  className="text-xs leading-snug"
                  style={{ color: 'var(--muted)' }}
                >
                  限時一次性邀請碼，掃描後即可加入此帳本
                </p>
              </div>
              <button
                type="button"
                onClick={dismiss}
                aria-label="關閉"
                className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full cursor-pointer transition active:scale-95 hover:opacity-85 before:content-[''] before:absolute before:-inset-1.5"
                style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-3.5 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] sm:pb-5 space-y-3.5">
            {tripJoinPaused && (
              <ServicePausedCard kind="trip_join_paused" compact />
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <span
                  className="block text-xs font-semibold"
                  style={{ color: 'var(--muted)' }}
                >
                  有效倒數
                </span>
                <div
                  role="radiogroup"
                  aria-label="邀請碼有效倒數"
                  className="grid grid-cols-2 gap-0.5 rounded-[14px] p-[3px] text-xs font-semibold"
                  style={{
                    background: 'var(--subtle)',
                    border: '1px solid var(--border)',
                  }}
                >
                  {(
                    [
                      { sec: 15, label: '15 秒' },
                      { sec: 30, label: '30 秒' },
                    ] as const
                  ).map((opt) => {
                    const active = inviteSeconds === opt.sec;
                    return (
                      <button
                        key={opt.sec}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => onChangeInviteSeconds(opt.sec)}
                        className="relative flex h-8 items-center justify-center rounded-[11px] px-2 transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
                        style={{
                          color: active ? 'var(--ink)' : 'var(--muted)',
                        }}
                      >
                        {active && (
                          <motion.span
                            layoutId="invite-seconds-pill"
                            transition={
                              reducedMotion ? { duration: 0.01 } : RAIL_SPRING
                            }
                            className="absolute inset-0 rounded-[11px] shadow-xs"
                            style={{ background: 'var(--card)' }}
                          />
                        )}
                        <span className="relative z-10">{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <span
                  className="block text-xs font-semibold"
                  style={{ color: 'var(--muted)' }}
                >
                  掃描次數
                </span>
                <div
                  role="radiogroup"
                  aria-label="邀請碼掃描次數"
                  className="grid grid-cols-2 gap-0.5 rounded-[14px] p-[3px] text-xs font-semibold"
                  style={{
                    background: 'var(--subtle)',
                    border: '1px solid var(--border)',
                  }}
                >
                  {(
                    [
                      { uses: 1, label: '限一人' },
                      { uses: 10, label: '多人同掃' },
                    ] as const
                  ).map((opt) => {
                    const active = inviteMaxUses === opt.uses;
                    return (
                      <button
                        key={opt.uses}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => onChangeInviteMaxUses(opt.uses)}
                        className="relative flex h-8 items-center justify-center rounded-[11px] px-2 transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
                        style={{
                          color: active ? 'var(--ink)' : 'var(--muted)',
                        }}
                      >
                        {active && (
                          <motion.span
                            layoutId="invite-maxuses-pill"
                            transition={
                              reducedMotion ? { duration: 0.01 } : RAIL_SPRING
                            }
                            className="absolute inset-0 rounded-[11px] shadow-xs"
                            style={{ background: 'var(--card)' }}
                          />
                        )}
                        <span className="relative z-10">{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div
              className="flex items-center justify-between gap-3 rounded-2xl px-4 py-3"
              style={{
                background: 'var(--subtle)',
                border: '1px solid var(--border)',
              }}
            >
              <label
                id={autoRefreshLabelId}
                htmlFor={autoRefreshSwitchId}
                className="text-xs font-semibold cursor-pointer"
                style={{ color: 'var(--ink)' }}
              >
                倒數歸零時自動更新 QR Code
              </label>
              <AppleSwitch
                id={autoRefreshSwitchId}
                ariaLabelledBy={autoRefreshLabelId}
                checked={autoRefreshQr}
                onChange={onChangeAutoRefreshQr}
              />
            </div>

            <button
              type="button"
              disabled={busy || tripJoinPaused}
              onClick={onGenerateInvite}
              className="btn-soft-brand inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl px-4 py-2.5 text-sm font-semibold transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <QrCode className="h-4 w-4" />
              產生帳本 QR Code
            </button>

            <AnimatePresence initial={false}>
              {latestInvite && (
                <motion.div
                  initial={
                    reducedMotion ? { opacity: 0 } : { height: 0, opacity: 0 }
                  }
                  animate={
                    reducedMotion
                      ? { opacity: 1 }
                      : { height: 'auto', opacity: 1 }
                  }
                  exit={
                    reducedMotion ? { opacity: 0 } : { height: 0, opacity: 0 }
                  }
                  transition={{
                    duration: reducedMotion ? 0.01 : 0.22,
                    ease: APPLE_EASE,
                  }}
                  className="!mt-0 overflow-hidden"
                >
                  <div className="pt-3.5">
                    <div
                      className="relative rounded-3xl p-4 flex flex-col items-center gap-3 text-center"
                      style={{
                        background: 'var(--subtle)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <button
                        type="button"
                        aria-label="清除 QR Code"
                        onClick={onClearInvite}
                        className="absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-full cursor-pointer transition active:scale-95 hover:opacity-80 before:content-[''] before:absolute before:-inset-2"
                        style={{ background: 'var(--card)', color: 'var(--muted)' }}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>

                      <div className="flex items-center gap-1.5 pt-1 text-xs font-semibold tabular-nums">
                        <Clock
                          className="h-4 w-4 shrink-0"
                          style={{
                            color:
                              inviteRemainingSec <= 5
                                ? 'var(--warn)'
                                : 'var(--brand-text)',
                          }}
                        />
                        <span
                          style={{
                            color:
                              inviteRemainingSec <= 5 ? 'var(--warn)' : 'var(--ink)',
                          }}
                        >
                          {`${
                            latestInvite.purpose === 'rebind_passkey'
                              ? '換機重綁 QR · '
                              : latestInvite.maxUses === 1
                                ? '限一人 QR · '
                                : '多人同掃 QR · '
                          }剩餘 ${Math.floor(inviteRemainingSec / 60)}:${String(
                            inviteRemainingSec % 60
                          ).padStart(2, '0')}`}
                          {autoRefreshQr && latestInvite.purpose === 'join_trip'
                            ? ' · 自動更新中'
                            : ''}
                        </span>
                      </div>

                      {inviteQrDataUrl && (
                        <div className="rounded-2xl bg-white p-3 shadow-sm">
                          <img
                            src={inviteQrDataUrl}
                            alt="限時帳本邀請 QR Code"
                            className="h-52 w-52 block"
                          />
                        </div>
                      )}

                      <p
                        className="text-xs leading-relaxed"
                        style={{ color: 'var(--muted)' }}
                      >
                        請同行成員在註冊登入後點「加入帳本」掃描此 QR Code
                      </p>

                      <button
                        type="button"
                        onClick={onCopyInviteUrl}
                        className="relative inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                        style={{
                          background: 'var(--card)',
                          color: 'var(--ink)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        <Copy className="h-3.5 w-3.5" />
                        複製連結
                      </button>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
      </div>
    </div>,
    document.body
  );
}

interface MemberMenuSheetProps {
  member: TripMember;
  isGlobalOwner: boolean;
  busy: boolean;
  deviceBindPaused: boolean;
  forceLogoutBusy: boolean;
  onRebindPasskey: (member: TripMember) => void;
  onForceLogout: (member: TripMember) => void;
  onRevokeMember: (member: TripMember) => void;
  onClose: () => void;
}

function MemberMenuSheet({
  member,
  isGlobalOwner,
  busy,
  deviceBindPaused,
  forceLogoutBusy,
  onRebindPasskey,
  onForceLogout,
  onRevokeMember,
  onClose,
}: MemberMenuSheetProps) {
  const reducedMotion = useReducedMotion();
  const [isDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 640px)').matches;
  });
  const pendingActionRef = useRef<(() => void) | null>(null);
  const { sheetRef, backdropRef, dismiss, handleTouchProps } =
    useSheetSwipeDismiss({
      onClose: () => {
        const nextAction = pendingActionRef.current;
        pendingActionRef.current = null;
        onClose();
        nextAction?.();
      },
    });
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        dismissRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
      onClick={(e) => e.stopPropagation()}
    >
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
          className="h-full w-full apple-sheet-scrim"
        />
      </div>

      <div
        ref={sheetRef}
        className="relative z-10 flex w-full justify-center will-change-transform sm:max-w-[380px]"
      >
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={`成員操作：${member.display_name}`}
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
          className="apple-sheet-elevated apple-bottom-sheet w-full touch-none overflow-hidden rounded-t-[28px] border-t sm:rounded-[26px] sm:border"
          style={{
            background: 'var(--sheet-surface)',
            color: 'var(--ink)',
            borderColor: 'var(--border)',
          }}
        >
          <div className="px-4 pb-2.5 sm:px-5 sm:pt-4" {...handleTouchProps}>
            <div className="flex justify-center pt-2.5 pb-3 sm:hidden">
              <div className="apple-sheet-grabber" aria-hidden="true" />
            </div>
            <div className="px-1 text-center sm:text-left">
              <p className="text-base font-bold leading-snug">
                {member.display_name}
              </p>
              <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
                成員安全與帳本權限管理
              </p>
            </div>
          </div>

          <div
            role="menu"
            className="space-y-2 px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] sm:px-5 sm:pb-5"
          >
            {isGlobalOwner && (
              <button
                type="button"
                role="menuitem"
                disabled={busy || deviceBindPaused}
                onClick={() => {
                  pendingActionRef.current = () => onRebindPasskey(member);
                  dismiss();
                }}
                className="flex min-h-[46px] w-full items-center gap-3 rounded-2xl px-4 py-2.5 text-left text-sm font-semibold transition cursor-pointer disabled:opacity-45"
                style={{
                  background: 'var(--subtle)',
                  color: 'var(--ink)',
                }}
              >
                <RefreshCw
                  className="h-4 w-4 shrink-0"
                  style={{ color: 'var(--brand-text)' }}
                />
                <span>
                  {deviceBindPaused
                    ? '換機重綁 Passkey · 已暫停'
                    : '換機重綁 Passkey'}
                </span>
              </button>
            )}

            {isGlobalOwner && member.status === 'active' && (
              <button
                type="button"
                role="menuitem"
                disabled={busy || forceLogoutBusy}
                onClick={() => {
                  pendingActionRef.current = () => onForceLogout(member);
                  dismiss();
                }}
                className="flex min-h-[46px] w-full items-center gap-3 rounded-2xl px-4 py-2.5 text-left text-sm font-semibold transition cursor-pointer disabled:opacity-45"
                style={{
                  background: 'var(--warn-soft)',
                  color: 'var(--warn)',
                }}
              >
                <LogOut className="h-4 w-4 shrink-0" />
                <span>強制登出所有裝置</span>
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              disabled={busy}
              onClick={() => {
                pendingActionRef.current = () => onRevokeMember(member);
                dismiss();
              }}
              className="flex min-h-[46px] w-full items-center gap-3 rounded-2xl px-4 py-2.5 text-left text-sm font-semibold transition cursor-pointer disabled:opacity-45"
              style={{
                background: 'var(--danger-soft)',
                color: 'var(--danger)',
              }}
            >
              <UserX className="h-4 w-4 shrink-0" />
              <span>撤銷帳本權限</span>
            </button>

            <button
              type="button"
              onClick={dismiss}
              className="flex min-h-[46px] w-full items-center justify-center rounded-2xl px-4 py-2.5 text-sm font-semibold transition cursor-pointer"
              style={{
                background: 'transparent',
                color: 'var(--muted)',
                border: '1px solid var(--border)',
              }}
            >
              取消
            </button>
          </div>
        </motion.div>
      </div>
    </div>,
    document.body
  );
}

type AuditLogEntry = {
  id: string;
  actor_name: string;
  action: string;
  summary: string;
  created_at: string;
};

interface AuditLogModalProps {
  tripName: string;
  logs: AuditLogEntry[];
  loading: boolean;
  onRefresh: () => void;
  onClose: () => void;
}

function AuditLogModal({
  tripName,
  logs,
  loading,
  onRefresh,
  onClose,
}: AuditLogModalProps) {
  const titleId = useId();
  const reducedMotion = useReducedMotion();
  const [isDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 640px)').matches;
  });
  const panelRef = useRef<HTMLDivElement | null>(null);
  const { sheetRef, backdropRef, dismiss, handleTouchProps } =
    useSheetSwipeDismiss({ onClose });
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const frame = window.requestAnimationFrame(() => {
      panelRef.current?.focus({ preventScroll: true });
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        dismissRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKeyDown);
      if (previousFocus?.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
      onClick={(e) => e.stopPropagation()}
    >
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
          className="h-full w-full apple-sheet-scrim"
        />
      </div>

      <div
        ref={sheetRef}
        className="relative z-10 flex w-full justify-center will-change-transform sm:max-w-lg"
      >
        <motion.div
          ref={panelRef}
          tabIndex={-1}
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
          onClick={(e) => e.stopPropagation()}
          className="apple-sheet-elevated apple-bottom-sheet flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-[28px] border-t outline-none sm:rounded-[28px] sm:border"
          style={{
            background: 'var(--sheet-surface)',
            color: 'var(--ink)',
            borderColor: 'var(--border)',
          }}
        >
          <div
            className="shrink-0 touch-none border-b px-5 pb-3.5 sm:pt-4"
            style={{ borderColor: 'var(--border)' }}
            {...handleTouchProps}
          >
            <div className="flex justify-center pt-2.5 pb-3 sm:hidden">
              <div className="apple-sheet-grabber" aria-hidden="true" />
            </div>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl"
                  style={{
                    background: 'var(--subtle)',
                    color: 'var(--ink)',
                  }}
                >
                  <History className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2
                      id={titleId}
                      className="text-base font-bold tracking-tight leading-snug"
                    >
                      帳本變更紀錄
                    </h2>
                    <span
                      className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums"
                      style={{
                        background: 'var(--brand-soft)',
                        color: 'var(--brand-text)',
                      }}
                    >
                      共 {logs.length} 筆
                    </span>
                  </div>
                  <p
                    className="mt-0.5 truncate text-xs leading-snug"
                    style={{ color: 'var(--muted)' }}
                  >
                    {tripName} · 最近新增、修改與刪除明細
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={loading}
                  aria-label="重新整理變更紀錄"
                  className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full cursor-pointer transition active:scale-95 hover:opacity-85 disabled:opacity-50 before:content-[''] before:absolute before:-inset-1.5"
                  style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                  />
                </button>
                <button
                  type="button"
                  onClick={dismiss}
                  aria-label="關閉"
                  className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full cursor-pointer transition active:scale-95 hover:opacity-85 before:content-[''] before:absolute before:-inset-1.5"
                  style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 pt-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] sm:pb-5">
            {loading && logs.length === 0 ? (
              <p
                className="py-10 text-center text-xs"
                style={{ color: 'var(--muted)' }}
              >
                載入紀錄中…
              </p>
            ) : logs.length === 0 ? (
              <p
                className="py-10 text-center text-xs"
                style={{ color: 'var(--muted)' }}
              >
                尚無變更紀錄
              </p>
            ) : (
              <ul className="space-y-2.5 text-xs">
                {logs.map((log) => (
                  <li
                    key={log.id}
                    className="rounded-2xl px-4 py-3"
                    style={{
                      background: 'var(--subtle)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">{log.actor_name}</span>
                      <span
                        className="text-[11px] tabular-nums"
                        style={{ color: 'var(--muted)' }}
                      >
                        {log.created_at.slice(0, 16).replace('T', ' ')}
                      </span>
                    </div>
                    <p
                      className="mt-1.5 text-xs leading-relaxed"
                      style={{ color: 'var(--muted)' }}
                    >
                      {log.summary}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </motion.div>
      </div>
    </div>,
    document.body
  );
}

interface FamilySettingSheetProps {
  title: string;
  subtitle?: string;
  badge?: string;
  icon: ReactNode;
  iconTone?: 'brand' | 'pos' | 'danger' | 'neutral';
  headerAction?: ReactNode;
  footer?: ReactNode;
  bodyClassName?: string;
  maxWidthClass?: string;
  dismissHandleRef?: React.MutableRefObject<(() => void) | null>;
  onArrowKey?: (dir: -1 | 1) => void;
  onClose: () => void;
  children: ReactNode;
}

function FamilySettingSheet({
  title,
  subtitle,
  badge,
  icon,
  iconTone = 'brand',
  headerAction,
  footer,
  bodyClassName = 'flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 pt-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] sm:pb-5',
  maxWidthClass = 'sm:max-w-lg',
  dismissHandleRef,
  onArrowKey,
  onClose,
  children,
}: FamilySettingSheetProps) {
  const titleId = useId();
  const reducedMotion = useReducedMotion();
  const [isDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 640px)').matches;
  });
  const panelRef = useRef<HTMLDivElement | null>(null);
  const { sheetRef, backdropRef, dismiss, handleTouchProps } =
    useSheetSwipeDismiss({ onClose });
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;
  const onArrowKeyRef = useRef(onArrowKey);
  onArrowKeyRef.current = onArrowKey;

  useEffect(() => {
    if (!dismissHandleRef) return;
    dismissHandleRef.current = dismiss;
    return () => {
      if (dismissHandleRef.current === dismiss) {
        dismissHandleRef.current = null;
      }
    };
  }, [dismiss, dismissHandleRef]);

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const frame = window.requestAnimationFrame(() => {
      panelRef.current?.focus({ preventScroll: true });
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        dismissRef.current();
        return;
      }
      if (!onArrowKeyRef.current) return;
      const tag = (document.activeElement?.tagName ?? '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        onArrowKeyRef.current(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onArrowKeyRef.current(-1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKeyDown);
      if (previousFocus?.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  if (typeof document === 'undefined') return null;

  const iconStyle =
    iconTone === 'pos'
      ? { background: 'var(--pos-soft)', color: 'var(--pos-text)' }
      : iconTone === 'danger'
        ? { background: 'var(--danger-soft)', color: 'var(--danger)' }
        : iconTone === 'neutral'
          ? { background: 'var(--subtle)', color: 'var(--ink)' }
          : { background: 'var(--brand-soft)', color: 'var(--brand-text)' };

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
      onClick={(e) => e.stopPropagation()}
    >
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
          className="h-full w-full apple-sheet-scrim"
        />
      </div>

      <div
        ref={sheetRef}
        className={`relative z-10 flex w-full justify-center will-change-transform ${maxWidthClass}`}
      >
        <motion.div
          ref={panelRef}
          tabIndex={-1}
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
          onClick={(e) => e.stopPropagation()}
          className="apple-sheet-elevated apple-bottom-sheet flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-[28px] border-t outline-none sm:rounded-[28px] sm:border"
          style={{
            background: 'var(--sheet-surface)',
            color: 'var(--ink)',
            borderColor: 'var(--border)',
          }}
        >
          <div
            className="shrink-0 touch-none border-b px-5 pb-3.5 sm:pt-4"
            style={{ borderColor: 'var(--border)' }}
            {...handleTouchProps}
          >
            <div className="flex justify-center pt-2.5 pb-3 sm:hidden">
              <div className="apple-sheet-grabber" aria-hidden="true" />
            </div>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl"
                  style={iconStyle}
                >
                  {icon}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2
                      id={titleId}
                      className="text-base font-bold tracking-tight leading-snug"
                      style={
                        iconTone === 'danger'
                          ? { color: 'var(--danger)' }
                          : undefined
                      }
                    >
                      {title}
                    </h2>
                    {badge && (
                      <span
                        className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums"
                        style={
                          iconTone === 'danger'
                            ? {
                                background: 'var(--danger-soft)',
                                color: 'var(--danger)',
                              }
                            : {
                                background: 'var(--brand-soft)',
                                color: 'var(--brand-text)',
                              }
                        }
                      >
                        {badge}
                      </span>
                    )}
                  </div>
                  {subtitle && (
                    <p
                      className="mt-0.5 text-xs leading-snug"
                      style={{ color: 'var(--muted)' }}
                    >
                      {subtitle}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {headerAction}
                <button
                  type="button"
                  onClick={dismiss}
                  aria-label="關閉"
                  className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full cursor-pointer transition active:scale-95 hover:opacity-85 before:content-[''] before:absolute before:-inset-1.5"
                  style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          <div className={bodyClassName}>{children}</div>

          {footer && (
            <div
              className="shrink-0 border-t px-5 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.85rem)] sm:pb-4"
              style={{
                background: 'var(--sheet-surface)',
                borderColor: 'var(--border)',
              }}
            >
              {footer}
            </div>
          )}
        </motion.div>
      </div>
    </div>,
    document.body
  );
}

const AI_FEATURE_SLOTS: Array<{
  key: 'chat' | 'translate' | 'voice' | 'parseText' | 'parseImage';
  label: string;
}> = [
  { key: 'chat', label: 'AI 推薦或詢問' },
  { key: 'translate', label: '雙向文字翻譯' },
  { key: 'voice', label: '語音功能 · 翻譯、快記與對話' },
  { key: 'parseText', label: '文字快記' },
  { key: 'parseImage', label: '拍菜單、商品與收據' },
];

type TripSettingPageId =
  | 'name'
  | 'schedule'
  | 'locale'
  | 'fx'
  | 'card'
  | 'categories';

const TRIP_SETTING_PAGES: ReadonlyArray<{
  id: TripSettingPageId;
  title: string;
  subtitle: string;
  Icon: typeof MapPin;
}> = [
  {
    id: 'name',
    title: '帳本名稱與地點',
    subtitle: '修改本趟帳本顯示名稱與主要旅遊目的地',
    Icon: MapPin,
  },
  {
    id: 'schedule',
    title: '出發日與海關國家',
    subtitle: '設定行程 Day 1 與回程入境國別',
    Icon: CalendarDays,
  },
  {
    id: 'locale',
    title: '主要語言與外幣',
    subtitle: '決定 AI 翻譯目標語言與預設記帳幣別',
    Icon: Languages,
  },
  {
    id: 'fx',
    title: '匯率模式與鎖定',
    subtitle: '設定即時或固定匯率，並管理全團統一鎖定',
    Icon: RefreshCw,
  },
  {
    id: 'card',
    title: '刷卡手續費與回饋',
    subtitle: '設定帳本預設刷卡費率與回饋折抵方式',
    Icon: CreditCard,
  },
  {
    id: 'categories',
    title: '消費分類',
    subtitle: '新增或整理記帳與 AI 辨識分類標籤',
    Icon: Tag,
  },
];

const CURRENCY_FALLBACK_FX: Record<string, number> = {
  JPY: 0.215,
  KRW: 0.0235,
  USD: 32.5,
  EUR: 35.0,
  HKD: 4.18,
  THB: 0.95,
  GBP: 41.2,
  SGD: 24.2,
  AUD: 21.0,
  TWD: 1,
};

const PAGE_SUCCESS_MESSAGES: Record<TripSettingPageId, string> = {
  name: '已更新帳本名稱與地點',
  schedule: '已更新出發日與海關國家',
  locale: '已更新主要語言與外幣',
  fx: '已更新匯率模式與鎖定設定',
  card: '已更新預設刷卡費率',
  categories: '已更新消費分類',
};

function appendCategoriesFromInput(raw: string, base: string[]): string[] {
  const incoming = raw
    .split(/[、,，\n]/)
    .map((s) => s.trim().slice(0, 20))
    .filter(Boolean);
  if (incoming.length === 0) return base;
  const next = [...base];
  for (const item of incoming) {
    if (next.length >= 20) break;
    if (!next.includes(item)) next.push(item);
  }
  return next;
}

interface TripSettingsSpotlightSheetProps {
  trip: TripDetail;
  initialPage: TripSettingPageId;
  focusField?: 'name' | 'destination';
  onTripUpdated: () => Promise<void>;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

function TripSettingsSpotlightSheet({
  trip,
  initialPage,
  focusField,
  onTripUpdated,
  onNotify,
  onClose,
}: TripSettingsSpotlightSheetProps) {
  const titleId = useId();
  const tripNameInputId = useId();
  const destSelectId = useId();
  const destCustomInputId = useId();
  const homeCountrySelectId = useId();
  const startDateInputId = useId();
  const defaultCurrencySelectId = useId();
  const defaultFxRateInputId = useId();
  const lockFxSwitchId = useId();
  const lockFxLabelId = useId();
  const defaultFxFeeInputId = useId();
  const defaultCashbackInputId = useId();
  const defaultCashbackSharedSwitchId = useId();
  const defaultCashbackSharedLabelId = useId();
  const newCategoryInputId = useId();

  const reducedMotion = useReducedMotion();
  const [isDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 640px)').matches;
  });

  const panelRef = useRef<HTMLDivElement | null>(null);
  const tripNameInputRef = useRef<HTMLInputElement | null>(null);
  const destSelectRef = useRef<HTMLSelectElement | null>(null);
  const { sheetRef, backdropRef, dismiss, handleTouchProps } =
    useSheetSwipeDismiss({ onClose });
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;

  const [pageIndex, setPageIndex] = useState<number>(() => {
    const idx = TRIP_SETTING_PAGES.findIndex((p) => p.id === initialPage);
    return idx >= 0 ? idx : 0;
  });

  // Draft values initialized cleanly from current trip
  const [tripName, setTripName] = useState(trip.name);
  const [destination, setDestination] = useState(trip.destination ?? '');
  const [useCustomDest, setUseCustomDest] = useState<boolean>(() => {
    const rawDest = (trip.destination ?? '').trim();
    if (!rawDest) return false;
    const chipsMap = DESTINATION_CHIPS as Record<string, string[]>;
    const initialOpts =
      chipsMap[trip.targetLanguage] ??
      (trip.targetLanguage === 'en'
        ? EN_DESTINATION_FALLBACK
        : DESTINATION_CHIPS.ja);
    return !initialOpts.includes(rawDest);
  });
  const [startDate, setStartDate] = useState(trip.startDate ?? '');
  const [homeCountry, setHomeCountry] = useState(trip.homeCountry || '台灣');
  const [targetLanguage, setTargetLanguage] = useState(trip.targetLanguage);
  const [defaultCurrency, setDefaultCurrency] = useState(
    trip.defaultForeignCurrency
  );
  const [defaultFxRateText, setDefaultFxRateText] = useState<string>(() =>
    String(trip.defaultFxRate)
  );
  const [fxTouched, setFxTouched] = useState(false);
  const [fxRateMode, setFxRateMode] = useState<'fixed' | 'live'>(
    trip.fxRateMode === 'live' ? 'live' : 'fixed'
  );
  const [lockFxRate, setLockFxRate] = useState(Boolean(trip.lockFxRate));
  const [defaultFxFeePct, setDefaultFxFeePct] = useState<string>(
    formatBpsPercent(trip.defaultFxFeeBps)
  );
  const [defaultCashbackPct, setDefaultCashbackPct] = useState<string>(
    formatBpsPercent(trip.defaultCashbackBps)
  );
  const [defaultCashbackShared, setDefaultCashbackShared] = useState(
    trip.defaultCashbackShared
  );
  const [categoryList, setCategoryList] = useState<string[]>(() => [
    ...trip.customCategories,
  ]);
  const [newCategoryInput, setNewCategoryInput] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [fetchingFx, setFetchingFx] = useState(false);

  function goToPage(nextIdx: number) {
    const clamped = Math.max(0, Math.min(TRIP_SETTING_PAGES.length - 1, nextIdx));
    if (clamped === pageIndex) return;
    setPageIndex(clamped);
  }

  const goToPageRef = useRef(goToPage);
  goToPageRef.current = goToPage;
  const pageIndexRef = useRef(pageIndex);
  pageIndexRef.current = pageIndex;

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const frame = window.requestAnimationFrame(() => {
      if (focusField === 'name' && initialPage === 'name' && tripNameInputRef.current) {
        tripNameInputRef.current.focus({ preventScroll: true });
      } else if (
        focusField === 'destination' &&
        initialPage === 'name' &&
        destSelectRef.current
      ) {
        destSelectRef.current.focus({ preventScroll: true });
      } else {
        panelRef.current?.focus({ preventScroll: true });
      }
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        dismissRef.current();
        return;
      }
      const tag = (document.activeElement?.tagName ?? '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        goToPageRef.current(pageIndexRef.current + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goToPageRef.current(pageIndexRef.current - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKeyDown);
      previousFocus?.focus?.({ preventScroll: true });
    };
  }, [focusField, initialPage]);

  async function handleFetchLiveFx(
    curOverride?: string,
    markFxTouched = false
  ) {
    const cur = curOverride ?? defaultCurrency;
    if (cur === 'TWD') {
      setDefaultFxRateText('1');
      if (markFxTouched) setFxTouched(true);
      return;
    }
    setFetchingFx(true);
    try {
      const quote = await fetchLatestFxRate(cur, 'TWD');
      setDefaultFxRateText(String(quote.rate));
      if (markFxTouched) setFxTouched(true);
      onNotify(`已更新 ${cur} 即時匯率 ${quote.rate} · ${quote.date}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '無法抓取即時匯率');
    } finally {
      setFetchingFx(false);
    }
  }

  function handleAddCategoryChip() {
    const trimmed = newCategoryInput.trim();
    if (!trimmed) return;
    if (categoryList.length >= 20) {
      onNotify('最多可設定 20 個消費分類');
      return;
    }
    const next = appendCategoriesFromInput(trimmed, categoryList);
    if (next.length === categoryList.length) {
      onNotify('此分類已存在清單中');
      setNewCategoryInput('');
      return;
    }
    setCategoryList(next);
    setNewCategoryInput('');
  }

  function handleRemoveCategoryChip(cat: string) {
    if (categoryList.length <= 1) {
      onNotify('至少需保留 1 個消費分類');
      return;
    }
    setCategoryList((prev) => prev.filter((item) => item !== cat));
  }

  // Compute dirty state per page relative to saved trip
  const parsedFxRate =
    defaultCurrency === 'TWD'
      ? 1
      : defaultFxRateText.trim() === ''
        ? Number.NaN
        : Number(defaultFxRateText);
  const parsedFeeBps = Number.isFinite(Number(defaultFxFeePct))
    ? Math.max(0, Math.round(Number(defaultFxFeePct) * 100))
    : 0;
  const parsedCashbackBps = Number.isFinite(Number(defaultCashbackPct))
    ? Math.max(0, Math.round(Number(defaultCashbackPct) * 100))
    : 0;
  const resolvedCategories = appendCategoriesFromInput(
    newCategoryInput,
    categoryList
  );

  const dirtyMap: Record<TripSettingPageId, boolean> = {
    name:
      tripName.trim() !== trip.name.trim() ||
      destination.trim() !== (trip.destination ?? '').trim(),
    schedule:
      (startDate.trim() || '') !== (trip.startDate ?? '') ||
      (homeCountry.trim() || '台灣') !== (trip.homeCountry || '台灣'),
    locale:
      targetLanguage !== trip.targetLanguage ||
      defaultCurrency !== trip.defaultForeignCurrency,
    fx:
      fxRateMode !== (trip.fxRateMode === 'live' ? 'live' : 'fixed') ||
      lockFxRate !== Boolean(trip.lockFxRate) ||
      (fxTouched &&
        (!Number.isFinite(parsedFxRate) ||
          Math.abs(parsedFxRate - trip.defaultFxRate) > 1e-9)),
    card:
      parsedFeeBps !== trip.defaultFxFeeBps ||
      parsedCashbackBps !== trip.defaultCashbackBps ||
      defaultCashbackShared !== trip.defaultCashbackShared,
    categories:
      resolvedCategories.length !== trip.customCategories.length ||
      resolvedCategories.some((c, i) => c !== trip.customCategories[i]),
  };

  const dirtyPageIds = TRIP_SETTING_PAGES.filter((p) => dirtyMap[p.id]).map(
    (p) => p.id
  );
  const currentPage = TRIP_SETTING_PAGES[pageIndex] ?? TRIP_SETTING_PAGES[0]!;
  const CurrentIcon = currentPage.Icon;

  function buildPagePayload(pageId: TripSettingPageId): Record<string, unknown> {
    if (pageId === 'name') {
      const cleanedName = tripName.trim().slice(0, 48);
      if (!cleanedName) {
        throw new Error('請輸入帳本名稱');
      }
      return {
        name: cleanedName,
        destination: destination.trim(),
      };
    }
    if (pageId === 'schedule') {
      return {
        startDate: startDate.trim() || null,
        homeCountry: homeCountry.trim() || '台灣',
      };
    }
    if (pageId === 'locale') {
      const localePayload: Record<string, unknown> = {
        targetLanguage,
        defaultForeignCurrency: defaultCurrency,
      };
      if (defaultCurrency === 'TWD') {
        localePayload.defaultFxRate = 1;
      } else if (
        defaultCurrency !== trip.defaultForeignCurrency &&
        Number.isFinite(parsedFxRate) &&
        parsedFxRate > 0
      ) {
        localePayload.defaultFxRate = parsedFxRate;
      }
      return localePayload;
    }
    if (pageId === 'fx') {
      if (!Number.isFinite(parsedFxRate) || parsedFxRate <= 0) {
        throw new Error('請輸入大於 0 的有效預設匯率');
      }
      return {
        fxRateMode,
        defaultFxRate: parsedFxRate,
        lockFxRate,
      };
    }
    if (pageId === 'card') {
      // CRITICAL: Omit defaultTaxRefundBps so existing trip tax refund rate is preserved!
      return {
        defaultFxFeeBps: parsedFeeBps,
        defaultCashbackBps: parsedCashbackBps,
        defaultCashbackShared,
      };
    }
    if (resolvedCategories.length === 0) {
      throw new Error('至少需保留 1 個消費分類');
    }
    return {
      customCategories: resolvedCategories,
    };
  }

  async function handleSave() {
    setSavingSettings(true);
    try {
      const targetPages: TripSettingPageId[] =
        dirtyPageIds.length > 0 ? dirtyPageIds : [currentPage.id];
      const mergedPayload: Record<string, unknown> = {};
      for (const pid of targetPages) {
        Object.assign(mergedPayload, buildPagePayload(pid));
      }
      if (defaultCurrency === 'TWD' && 'defaultForeignCurrency' in mergedPayload) {
        mergedPayload.defaultFxRate = 1;
      }

      const res = await fetch(`/api/trips/${trip.id}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mergedPayload),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error || '更新帳本設定失敗');
      }
      await onTripUpdated();
      const msg =
        targetPages.length === 1
          ? PAGE_SUCCESS_MESSAGES[targetPages[0]!]
          : `已更新 ${targetPages.length} 項帳本設定`;
      onNotify(msg);
      dismissRef.current();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '儲存失敗');
    } finally {
      setSavingSettings(false);
    }
  }

  const destinationChipsMap = DESTINATION_CHIPS as Record<string, string[]>;
  const destOptions =
    destinationChipsMap[targetLanguage] ??
    (targetLanguage === 'en' ? EN_DESTINATION_FALLBACK : DESTINATION_CHIPS.ja);
  const isPresetDest = destOptions.includes(destination);

  const hasInvalidActive =
    (currentPage.id === 'name' && !tripName.trim()) ||
    (dirtyMap.name && !tripName.trim()) ||
    ((currentPage.id === 'fx' || dirtyMap.fx) &&
      defaultCurrency !== 'TWD' &&
      (!Number.isFinite(parsedFxRate) || parsedFxRate <= 0)) ||
    ((currentPage.id === 'categories' || dirtyMap.categories) &&
      resolvedCategories.length === 0);

  const saveLabel = savingSettings
    ? '儲存中…'
    : dirtyPageIds.length > 1
      ? `儲存已修改設定 · ${dirtyPageIds.length} 頁`
      : '儲存此頁設定';

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
      onClick={(e) => e.stopPropagation()}
    >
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
          className="h-full w-full apple-sheet-scrim"
        />
      </div>

      <div
        ref={sheetRef}
        className="relative z-10 flex w-full justify-center will-change-transform sm:max-w-lg"
      >
        <motion.div
          ref={panelRef}
          tabIndex={-1}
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
          onClick={(e) => e.stopPropagation()}
          className="apple-sheet-elevated apple-bottom-sheet flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-[28px] border-t outline-none sm:rounded-[28px] sm:border"
          style={{
            background: 'var(--sheet-surface)',
            color: 'var(--ink)',
            borderColor: 'var(--border)',
          }}
        >
          {/* Swipe-down Header with Dedicated Grabber Strip & Current Focus Indicator */}
          <div
            className="shrink-0 touch-none border-b px-5 pb-3.5 sm:pt-4"
            style={{ borderColor: 'var(--border)' }}
            {...handleTouchProps}
          >
            <div className="flex justify-center pt-2.5 pb-3 sm:hidden">
              <div className="apple-sheet-grabber" aria-hidden="true" />
            </div>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl"
                  style={{
                    background: 'var(--brand-soft)',
                    color: 'var(--brand-text)',
                  }}
                >
                  <CurrentIcon className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2
                      id={titleId}
                      className="text-base font-bold tracking-tight leading-snug"
                    >
                      {currentPage.title}
                    </h2>
                    <span
                      className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums"
                      style={{
                        background: 'var(--brand-soft)',
                        color: 'var(--brand-text)',
                      }}
                    >
                      {pageIndex + 1} / {TRIP_SETTING_PAGES.length}
                    </span>
                  </div>
                  <p
                    className="mt-0.5 text-xs leading-snug"
                    style={{ color: 'var(--muted)' }}
                  >
                    {currentPage.subtitle}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={dismiss}
                aria-label="關閉"
                className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full cursor-pointer transition active:scale-95 hover:opacity-85 before:content-[''] before:absolute before:-inset-1.5"
                style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* 120Hz Continuous 1:1 Horizontal Swipe Stage */}
          <SwipePagerTrack
            pageIndex={pageIndex}
            pageCount={TRIP_SETTING_PAGES.length}
            onPageChange={goToPage}
            pageKeys={TRIP_SETTING_PAGES.map((p) => p.id)}
            ariaLabel="帳本設定分頁內容"
            className="relative h-[344px] max-h-[54dvh] shrink-0 sm:h-[324px]"
            pageClassName="h-full overflow-y-auto overflow-x-hidden overscroll-contain px-5 py-4 text-xs"
            pages={[
              <div key="page-name" className="space-y-4">
                    <div className="space-y-1.5">
                      <label
                        htmlFor={tripNameInputId}
                        className="block text-xs font-semibold"
                        style={{ color: 'var(--muted)' }}
                      >
                        帳本名稱
                      </label>
                      <input
                        ref={tripNameInputRef}
                        id={tripNameInputId}
                        type="text"
                        maxLength={48}
                        value={tripName}
                        onChange={(e) => setTripName(e.target.value)}
                        placeholder="例如：2026 關西家族行"
                        className="min-h-[44px] w-full rounded-xl px-3.5 py-2.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-[var(--brand)]/35"
                        style={{
                          background: 'var(--card)',
                          border: '1px solid var(--border)',
                          color: 'var(--ink)',
                        }}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor={destSelectId}
                        className="block text-xs font-semibold"
                        style={{ color: 'var(--muted)' }}
                      >
                        主要旅遊地點
                      </label>
                      <div className="relative">
                        <select
                          ref={destSelectRef}
                          id={destSelectId}
                          value={
                            useCustomDest
                              ? '__custom__'
                              : isPresetDest
                                ? destination
                                : destination.trim()
                                  ? '__custom__'
                                  : ''
                          }
                          onChange={(e) => {
                            const next = e.target.value;
                            if (next === '__custom__') {
                              setUseCustomDest(true);
                              if (isPresetDest) setDestination('');
                            } else {
                              setUseCustomDest(false);
                              setDestination(next);
                            }
                          }}
                          className="min-h-[44px] w-full appearance-none rounded-xl px-3.5 pr-9 py-2.5 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[var(--brand)]/35 cursor-pointer"
                          style={{
                            background: 'var(--card)',
                            border: '1px solid var(--border)',
                            color: 'var(--ink)',
                          }}
                        >
                          <option value="">請選擇主要旅遊地點</option>
                          {destOptions.map((city) => (
                            <option key={city} value={city}>
                              {city}
                            </option>
                          ))}
                          <option value="__custom__">其他 · 自行輸入</option>
                        </select>
                        <ChevronDown
                          className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2"
                          style={{ color: 'var(--muted)' }}
                        />
                      </div>

                      <AnimatePresence initial={false}>
                        {(useCustomDest ||
                          (destination.trim() !== '' && !isPresetDest)) && (
                          <motion.div
                            initial={
                              reducedMotion
                                ? { opacity: 0 }
                                : { height: 0, opacity: 0 }
                            }
                            animate={
                              reducedMotion
                                ? { opacity: 1 }
                                : { height: 'auto', opacity: 1 }
                            }
                            exit={
                              reducedMotion
                                ? { opacity: 0 }
                                : { height: 0, opacity: 0 }
                            }
                            transition={{
                              duration: reducedMotion ? 0.01 : 0.18,
                              ease: APPLE_EASE,
                            }}
                            className="!mt-0 overflow-hidden"
                          >
                            <div className="space-y-1.5 pt-2.5">
                              <label
                                htmlFor={destCustomInputId}
                                className="block text-[11px] font-semibold"
                                style={{ color: 'var(--muted)' }}
                              >
                                自訂旅遊地點
                              </label>
                              <input
                                id={destCustomInputId}
                                type="text"
                                value={destination}
                                onChange={(e) => setDestination(e.target.value)}
                                placeholder={
                                  targetLanguage === 'ko'
                                    ? '例如 首爾・明洞、釜山'
                                    : targetLanguage === 'en'
                                      ? '例如 紐約、倫敦、雪梨'
                                      : '例如 大阪・心齋橋、京都'
                                }
                                className="min-h-[44px] w-full rounded-xl px-3.5 py-2.5 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[var(--brand)]/35"
                                style={{
                                  background: 'var(--card)',
                                  border: '1px solid var(--border)',
                                  color: 'var(--ink)',
                                }}
                              />
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  </div>,
              <div key="page-schedule" className="space-y-4">
                    <div className="space-y-1.5">
                      <div className="flex min-h-[22px] items-center justify-between gap-2">
                        <label
                          htmlFor={startDateInputId}
                          className="text-xs font-semibold"
                          style={{ color: 'var(--muted)' }}
                        >
                          行程出發日 · Day 1，可留空
                        </label>
                        {startDate && (
                          <button
                            type="button"
                            onClick={() => setStartDate('')}
                            className="relative inline-flex h-6 items-center rounded-full px-1.5 text-[11px] font-semibold transition active:opacity-75 cursor-pointer before:content-[''] before:absolute before:-inset-y-2.5 before:-inset-x-2"
                            style={{ color: 'var(--brand-text)' }}
                          >
                            清除
                          </button>
                        )}
                      </div>
                      <input
                        id={startDateInputId}
                        type="date"
                        value={startDate}
                        onChange={(e) => setStartDate(e.target.value)}
                        className="block min-h-[44px] w-full min-w-0 max-w-full rounded-xl px-3.5 py-2.5 text-sm font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--brand)]/35"
                        style={{
                          background: 'var(--card)',
                          border: '1px solid var(--border)',
                          color: 'var(--ink)',
                        }}
                      />
                      <p
                        className="text-[11px] leading-relaxed"
                        style={{ color: 'var(--muted)' }}
                      >
                        早於出發日的消費自動歸為「行前準備」；留空則以首筆非行前消費為 Day 1。
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor={homeCountrySelectId}
                        className="block text-xs font-semibold"
                        style={{ color: 'var(--muted)' }}
                      >
                        回程國家 · 海關與免稅提醒用
                      </label>
                      <div className="relative">
                        <select
                          id={homeCountrySelectId}
                          value={
                            HOME_COUNTRY_CHIPS.includes(homeCountry)
                              ? homeCountry
                              : '台灣'
                          }
                          onChange={(e) => setHomeCountry(e.target.value)}
                          className="min-h-[44px] w-full appearance-none rounded-xl px-3.5 pr-9 py-2.5 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[var(--brand)]/35 cursor-pointer"
                          style={{
                            background: 'var(--card)',
                            border: '1px solid var(--border)',
                            color: 'var(--ink)',
                          }}
                        >
                          {HOME_COUNTRY_CHIPS.map((hc) => (
                            <option key={hc} value={hc}>
                              {hc}
                            </option>
                          ))}
                        </select>
                        <ChevronDown
                          className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2"
                          style={{ color: 'var(--muted)' }}
                        />
                      </div>
                    </div>
                  </div>,
              <div key="page-locale" className="space-y-4">
                    <div className="space-y-1.5">
                      <span
                        className="block text-xs font-semibold"
                        style={{ color: 'var(--muted)' }}
                      >
                        主要語言
                      </span>
                      <div
                        role="radiogroup"
                        aria-label="主要語言"
                        className="grid grid-cols-3 gap-0.5 rounded-[14px] p-[3px] font-semibold"
                        style={{
                          background: 'var(--subtle)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        {(
                          [
                            { id: 'ja', label: '日文', cur: 'JPY', fx: 0.215 },
                            { id: 'ko', label: '韓文', cur: 'KRW', fx: 0.0235 },
                            { id: 'en', label: '英文', cur: 'USD', fx: 32.5 },
                          ] as const
                        ).map((opt) => {
                          const active = targetLanguage === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              onClick={() => {
                                setTargetLanguage(opt.id);
                                setDefaultCurrency(opt.cur);
                                setDefaultFxRateText(String(opt.fx));
                                if (fxRateMode === 'live') {
                                  void handleFetchLiveFx(opt.cur, false);
                                }
                              }}
                              className="relative flex h-9 items-center justify-center rounded-[11px] text-xs transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
                              style={{
                                color: active ? 'var(--ink)' : 'var(--muted)',
                              }}
                            >
                              {active && (
                                <motion.span
                                  layoutId="spotlight-lang-pill"
                                  transition={
                                    reducedMotion
                                      ? { duration: 0.01 }
                                      : RAIL_SPRING
                                  }
                                  className="absolute inset-0 rounded-[11px] shadow-xs"
                                  style={{ background: 'var(--card)' }}
                                />
                              )}
                              <span className="relative z-10">{opt.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor={defaultCurrencySelectId}
                        className="block text-xs font-semibold"
                        style={{ color: 'var(--muted)' }}
                      >
                        預設外幣
                      </label>
                      <div className="relative">
                        <select
                          id={defaultCurrencySelectId}
                          value={defaultCurrency}
                          onChange={(e) => {
                            const next = e.target.value;
                            setDefaultCurrency(next);
                            if (next === 'TWD') {
                              setDefaultFxRateText('1');
                            } else if (next === trip.defaultForeignCurrency) {
                              setDefaultFxRateText(String(trip.defaultFxRate));
                            } else {
                              setDefaultFxRateText(
                                String(
                                  CURRENCY_FALLBACK_FX[next] ??
                                    (Number.isFinite(parsedFxRate)
                                      ? parsedFxRate
                                      : trip.defaultFxRate)
                                )
                              );
                              if (fxRateMode === 'live') {
                                void handleFetchLiveFx(next, false);
                              }
                            }
                          }}
                          className="min-h-[44px] w-full appearance-none rounded-xl px-3.5 pr-9 py-2.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-[var(--brand)]/35 cursor-pointer"
                          style={{
                            background: 'var(--card)',
                            border: '1px solid var(--border)',
                            color: 'var(--ink)',
                          }}
                        >
                          <option value="JPY">JPY 日圓</option>
                          <option value="KRW">KRW 韓元</option>
                          <option value="USD">USD 美元</option>
                          <option value="EUR">EUR 歐元</option>
                          <option value="HKD">HKD 港幣</option>
                          <option value="THB">THB 泰銖</option>
                          <option value="GBP">GBP 英鎊</option>
                          <option value="SGD">SGD 新加坡幣</option>
                          <option value="AUD">AUD 澳幣</option>
                          <option value="TWD">TWD 台幣</option>
                        </select>
                        <ChevronDown
                          className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2"
                          style={{ color: 'var(--muted)' }}
                        />
                      </div>
                    </div>

                    <div
                      className="flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5"
                      style={{
                        background: 'var(--subtle)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <div className="min-w-0">
                        <p
                          className="text-xs font-semibold tabular-nums"
                          style={{ color: 'var(--ink)' }}
                        >
                          1 {defaultCurrency} = NT$
                          {defaultCurrency === 'TWD'
                            ? 1
                            : defaultFxRateText || trip.defaultFxRate}
                        </p>
                        <p
                          className="text-[11px] leading-snug"
                          style={{ color: 'var(--muted)' }}
                        >
                          {defaultCurrency === 'TWD'
                            ? '選擇台幣時匯率會自動設為 1'
                            : '可在下一頁細調即時匯率與全團鎖定'}
                        </p>
                      </div>
                      {defaultCurrency !== 'TWD' && (
                        <button
                          type="button"
                          onClick={() => goToPage(3)}
                          className="relative inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-[11px] font-semibold transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                          style={{
                            background: 'var(--card)',
                            color: 'var(--brand-text)',
                            border: '1px solid var(--border)',
                          }}
                        >
                          <span>調整匯率</span>
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>,
              <div key="page-fx" className="space-y-4">
                    <div className="space-y-1.5">
                      <span
                        className="block text-xs font-semibold"
                        style={{ color: 'var(--muted)' }}
                      >
                        匯率更新方式
                      </span>
                      <div
                        role="radiogroup"
                        aria-label="匯率更新方式"
                        className="grid grid-cols-2 gap-0.5 rounded-[14px] p-[3px] font-semibold"
                        style={{
                          background: 'var(--subtle)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        {(
                          [
                            { id: 'fixed', label: '固定匯率' },
                            { id: 'live', label: '跟隨即時匯率' },
                          ] as const
                        ).map((opt) => {
                          const active = fxRateMode === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              onClick={() => {
                                setFxRateMode(opt.id);
                                if (
                                  opt.id === 'live' &&
                                  defaultCurrency !== 'TWD'
                                ) {
                                  void handleFetchLiveFx(undefined, true);
                                }
                              }}
                              className="relative flex h-9 items-center justify-center rounded-[11px] text-xs transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
                              style={{
                                color: active ? 'var(--ink)' : 'var(--muted)',
                              }}
                            >
                              {active && (
                                <motion.span
                                  layoutId="spotlight-fxmode-pill"
                                  transition={
                                    reducedMotion
                                      ? { duration: 0.01 }
                                      : RAIL_SPRING
                                  }
                                  className="absolute inset-0 rounded-[11px] shadow-xs"
                                  style={{ background: 'var(--card)' }}
                                />
                              )}
                              <span className="relative z-10">{opt.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex min-h-[22px] items-center justify-between gap-2">
                        <label
                          htmlFor={defaultFxRateInputId}
                          className="text-xs font-semibold"
                          style={{ color: 'var(--muted)' }}
                        >
                          {defaultCurrency === 'TWD'
                            ? '台幣帳本固定匯率'
                            : fxRateMode === 'live'
                              ? '目前即時匯率'
                              : '帳本固定匯率'}
                        </label>
                        {defaultCurrency !== 'TWD' && (
                          <button
                            type="button"
                            disabled={fetchingFx}
                            onClick={() =>
                              void handleFetchLiveFx(undefined, true)
                            }
                            className="relative inline-flex h-6 items-center gap-1 rounded-full px-1.5 text-[11px] font-semibold transition active:opacity-75 cursor-pointer disabled:opacity-50 before:content-[''] before:absolute before:-inset-y-2.5 before:-inset-x-2"
                            style={{ color: 'var(--brand-text)' }}
                          >
                            <RefreshCw
                              className={`h-3 w-3 ${fetchingFx ? 'animate-spin' : ''}`}
                            />
                            {fetchingFx ? '抓取中' : '一鍵抓即時匯率'}
                          </button>
                        )}
                      </div>
                      <div
                        className="flex min-h-[44px] items-center gap-2 rounded-xl px-3.5 transition-all focus-within:ring-2 focus-within:ring-[var(--brand)]/35"
                        style={{
                          background: 'var(--card)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        <span
                          className="shrink-0 text-xs font-semibold tabular-nums"
                          style={{ color: 'var(--muted)' }}
                        >
                          1 {defaultCurrency} =
                        </span>
                        <input
                          id={defaultFxRateInputId}
                          type="number"
                          step="0.0005"
                          min={0.001}
                          disabled={
                            fxRateMode === 'live' || defaultCurrency === 'TWD'
                          }
                          value={
                            defaultCurrency === 'TWD' ? '1' : defaultFxRateText
                          }
                          onChange={(e) => {
                            setFxTouched(true);
                            setDefaultFxRateText(e.target.value);
                          }}
                          className="min-w-0 flex-1 bg-transparent py-2 text-sm font-semibold tabular-nums focus:outline-none disabled:opacity-65"
                          style={{ color: 'var(--ink)' }}
                        />
                        <span
                          className="shrink-0 text-xs font-semibold"
                          style={{ color: 'var(--muted)' }}
                        >
                          NT$
                        </span>
                      </div>
                    </div>

                    <div
                      className="flex items-center justify-between gap-3 rounded-2xl px-4 py-3"
                      style={{
                        background: 'var(--card)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <div className="min-w-0">
                        <label
                          id={lockFxLabelId}
                          htmlFor={lockFxSwitchId}
                          className="block text-xs font-semibold cursor-pointer"
                        >
                          鎖定全團統一匯率
                        </label>
                        <p
                          className="mt-0.5 text-[11px] leading-snug"
                          style={{ color: 'var(--muted)' }}
                        >
                          開啟後所有成員統一採用本帳本匯率，不開放個別覆寫
                        </p>
                      </div>
                      <AppleSwitch
                        id={lockFxSwitchId}
                        ariaLabelledBy={lockFxLabelId}
                        checked={lockFxRate}
                        onChange={setLockFxRate}
                      />
                    </div>
                  </div>,
              <div key="page-card" className="space-y-4">
                    <p
                      className="text-xs leading-relaxed"
                      style={{ color: 'var(--muted)' }}
                    >
                      作為本帳本預設刷卡費率，現金消費會自動套用 0% 手續費。
                    </p>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <div className="flex min-h-[22px] items-center justify-between gap-1">
                          <label
                            htmlFor={defaultFxFeeInputId}
                            className="text-xs font-semibold"
                            style={{ color: 'var(--muted)' }}
                          >
                            預設海外手續費
                          </label>
                          <button
                            type="button"
                            onClick={() => setDefaultFxFeePct('0')}
                            className="relative inline-flex h-6 items-center rounded-full px-1.5 text-[11px] font-semibold transition active:opacity-75 cursor-pointer before:content-[''] before:absolute before:-inset-y-2.5 before:-inset-x-2"
                            style={{ color: 'var(--brand-text)' }}
                          >
                            清零
                          </button>
                        </div>
                        <div
                          className="flex min-h-[44px] items-center rounded-xl px-3.5 transition-all focus-within:ring-2 focus-within:ring-[var(--brand)]/35"
                          style={{
                            background: 'var(--card)',
                            border: '1px solid var(--border)',
                          }}
                        >
                          <input
                            id={defaultFxFeeInputId}
                            type="number"
                            step="0.1"
                            min={0}
                            value={defaultFxFeePct}
                            onChange={(e) => setDefaultFxFeePct(e.target.value)}
                            onBlur={() =>
                              setDefaultFxFeePct(
                                (v) => normalizeTrimmedNumericText(v) || '0'
                              )
                            }
                            placeholder="0"
                            className="min-w-0 flex-1 bg-transparent py-2.5 text-sm font-semibold tabular-nums focus:outline-none"
                            style={{ color: 'var(--ink)' }}
                          />
                          <span
                            className="ml-2 shrink-0 text-xs font-semibold"
                            style={{ color: 'var(--muted)' }}
                          >
                            %
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex min-h-[22px] items-center justify-between gap-1">
                          <label
                            htmlFor={defaultCashbackInputId}
                            className="text-xs font-semibold"
                            style={{ color: 'var(--muted)' }}
                          >
                            預設刷卡回饋
                          </label>
                          <button
                            type="button"
                            onClick={() => setDefaultCashbackPct('0')}
                            className="relative inline-flex h-6 items-center rounded-full px-1.5 text-[11px] font-semibold transition active:opacity-75 cursor-pointer before:content-[''] before:absolute before:-inset-y-2.5 before:-inset-x-2"
                            style={{ color: 'var(--brand-text)' }}
                          >
                            清零
                          </button>
                        </div>
                        <div
                          className="flex min-h-[44px] items-center rounded-xl px-3.5 transition-all focus-within:ring-2 focus-within:ring-[var(--brand)]/35"
                          style={{
                            background: 'var(--card)',
                            border: '1px solid var(--border)',
                          }}
                        >
                          <input
                            id={defaultCashbackInputId}
                            type="number"
                            step="0.1"
                            min={0}
                            value={defaultCashbackPct}
                            onChange={(e) =>
                              setDefaultCashbackPct(e.target.value)
                            }
                            onBlur={() =>
                              setDefaultCashbackPct(
                                (v) => normalizeTrimmedNumericText(v) || '0'
                              )
                            }
                            placeholder="0"
                            className="min-w-0 flex-1 bg-transparent py-2.5 text-sm font-semibold tabular-nums focus:outline-none"
                            style={{ color: 'var(--ink)' }}
                          />
                          <span
                            className="ml-2 shrink-0 text-xs font-semibold"
                            style={{ color: 'var(--muted)' }}
                          >
                            %
                          </span>
                        </div>
                      </div>
                    </div>

                    <div
                      className="flex items-center justify-between gap-3 rounded-2xl px-4 py-3"
                      style={{
                        background: 'var(--card)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <div className="min-w-0">
                        <label
                          id={defaultCashbackSharedLabelId}
                          htmlFor={defaultCashbackSharedSwitchId}
                          className="block text-xs font-semibold cursor-pointer"
                        >
                          預設刷卡回饋全團折抵
                        </label>
                        <p
                          className="mt-0.5 text-[11px] leading-snug"
                          style={{ color: 'var(--muted)' }}
                        >
                          開啟後刷卡回饋預設折抵給所有分攤成員
                        </p>
                      </div>
                      <AppleSwitch
                        id={defaultCashbackSharedSwitchId}
                        ariaLabelledBy={defaultCashbackSharedLabelId}
                        checked={defaultCashbackShared}
                        onChange={setDefaultCashbackShared}
                      />
                    </div>
                  </div>,
              <div key="page-categories" className="space-y-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="text-xs font-semibold tabular-nums"
                        style={{ color: 'var(--muted)' }}
                      >
                        目前分類 · {categoryList.length} / 20
                      </span>
                      <span
                        className="text-[11px]"
                        style={{ color: 'var(--muted)' }}
                      >
                        點 × 移除
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {categoryList.map((cat) => (
                        <span
                          key={cat}
                          className="inline-flex items-center gap-1 rounded-full py-1 pl-3 pr-1.5 text-xs font-semibold"
                          style={{
                            background: 'var(--card)',
                            border: '1px solid var(--border)',
                            color: 'var(--ink)',
                          }}
                        >
                          <span>{cat}</span>
                          <button
                            type="button"
                            aria-label={`移除分類 ${cat}`}
                            disabled={categoryList.length <= 1}
                            onClick={() => handleRemoveCategoryChip(cat)}
                            className="relative flex h-5 w-5 items-center justify-center rounded-full transition active:scale-90 cursor-pointer hover:opacity-80 disabled:opacity-35 disabled:cursor-not-allowed before:content-[''] before:absolute before:-inset-1.5"
                            style={{ color: 'var(--muted)' }}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor={newCategoryInputId}
                        className="block text-xs font-semibold"
                        style={{ color: 'var(--muted)' }}
                      >
                        新增消費分類
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          id={newCategoryInputId}
                          type="text"
                          value={newCategoryInput}
                          maxLength={20}
                          disabled={categoryList.length >= 20}
                          onChange={(e) => setNewCategoryInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddCategoryChip();
                            }
                          }}
                          placeholder="例如：藥妝、免稅、咖啡"
                          className="min-h-[44px] min-w-0 flex-1 rounded-xl px-3.5 py-2 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[var(--brand)]/35 disabled:opacity-50"
                          style={{
                            background: 'var(--card)',
                            border: '1px solid var(--border)',
                            color: 'var(--ink)',
                          }}
                        />
                        <button
                          type="button"
                          disabled={
                            !newCategoryInput.trim() ||
                            categoryList.length >= 20
                          }
                          onClick={handleAddCategoryChip}
                          className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl px-3.5 py-2 text-xs font-semibold transition active:scale-95 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                          style={{
                            background: 'var(--brand-soft)',
                            color: 'var(--brand-text)',
                          }}
                        >
                          <Plus className="h-3.5 w-3.5" />
                          加入
                        </button>
                      </div>
                    </div>

                    <p
                      className="text-[11px] leading-relaxed"
                      style={{ color: 'var(--muted)' }}
                    >
                      記帳或 AI 辨識到新分類時，也會自動加入此清單。
                    </p>
                  </div>,
            ]}
          />

          {/* Anchored Dot Pagination & Save Footer */}
          <div
            className="shrink-0 border-t px-5 pt-2.5 pb-[calc(env(safe-area-inset-bottom)+0.85rem)] sm:pb-4 space-y-2.5"
            style={{
              background: 'var(--sheet-surface)',
              borderColor: 'var(--border)',
            }}
          >
            {/* Morphing Capsule Dot Pagination (Swipe or Tap Dots — Zero Chevron Clutter) */}
            <div className="flex items-center justify-center">
              <div
                className="flex items-center justify-center"
                role="tablist"
                aria-label="帳本設定分頁"
              >
                {TRIP_SETTING_PAGES.map((p, idx) => {
                  const active = idx === pageIndex;
                  const dirty = dirtyMap[p.id];
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      aria-current={active ? 'step' : undefined}
                      aria-label={`第 ${idx + 1} 頁：${p.title}`}
                      onClick={() => goToPage(idx)}
                      className="relative flex h-7 min-w-[22px] items-center justify-center px-1 cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-0.5"
                    >
                      <span
                        className="block h-1.5 rounded-full transition-all duration-200 motion-reduce:transition-none"
                        style={{
                          width: active ? '22px' : dirty ? '9px' : '6px',
                          background: active
                            ? 'var(--brand-fill)'
                            : dirty
                              ? 'var(--brand)'
                              : 'var(--grabber)',
                        }}
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Action Row */}
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={savingSettings}
                onClick={dismiss}
                className="min-h-[44px] rounded-xl px-5 py-2.5 text-xs font-semibold cursor-pointer transition active:scale-[0.99] disabled:opacity-50"
                style={{
                  background: 'var(--subtle)',
                  color: 'var(--ink)',
                  border: '1px solid var(--border)',
                }}
              >
                取消
              </button>
              <button
                type="button"
                disabled={savingSettings || hasInvalidActive}
                onClick={() => void handleSave()}
                className="btn-soft-brand min-h-[44px] flex-1 rounded-xl px-5 py-2.5 text-xs font-semibold cursor-pointer transition active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {saveLabel}
              </button>
            </div>
          </div>
        </motion.div>
      </div>
    </div>,
    document.body
  );
}

type ConfirmDialogState = {
  title: string;
  description: string;
  confirmLabel: string;
  confirmTone: 'danger' | 'primary';
  onConfirm: () => Promise<void>;
};

interface Props {
  trip: TripDetail;
  trips: TripDetail[];
  members: TripMember[];
  currentUserId: string;
  isGlobalOwner?: boolean;
  personalFxFeeBps?: number | null;
  personalCashbackBps?: number | null;
  stepUpActive: boolean;
  deviceBindPaused: boolean;
  elderFont: boolean;
  onSelectTrip: (tripId: string) => void;
  onToggleTripJoinPaused: (paused: boolean) => Promise<void>;
  onOpenPersonalSettings: () => void;
  onCreateInvite: (
    purpose: 'join_trip' | 'rebind_passkey',
    targetUserId?: string,
    expiresInSeconds?: number,
    opts?: { maxUses?: number; silent?: boolean }
  ) => Promise<boolean>;
  onMemberAction: (
    userId: string,
    action: 'approve' | 'revoke'
  ) => Promise<void>;
  onPurgeReceipts?: () => Promise<void>;
  latestInvite: {
    id?: string;
    url: string;
    expiresAt: string;
    purpose: 'join_trip' | 'rebind_passkey';
    maxUses?: number;
    expiresInSeconds?: number;
  } | null;
  onClearInvite: () => void;
  onEnsureStepUp: () => Promise<boolean>;
  onTripDeleted: (deletedTripId: string) => Promise<void>;
  onTripUpdated: () => Promise<void>;
  onNotify: (msg: string) => void;
  busy: boolean;
}

type MyTripFxMode = 'inherit' | 'fixed' | 'live';

function resolveMyTripFxMode(trip: TripDetail): MyTripFxMode {
  if (trip.myFxRateMode === 'live') return 'live';
  if (
    trip.myFxRateMode === 'fixed' ||
    (trip.myFxRate !== null && trip.myFxRate !== undefined)
  ) {
    return 'fixed';
  }
  return 'inherit';
}

export function FamilyTab({
  trip,
  members,
  currentUserId,
  isGlobalOwner = false,
  personalFxFeeBps = null,
  personalCashbackBps = null,
  stepUpActive,
  deviceBindPaused,
  elderFont,
  onToggleTripJoinPaused,
  onCreateInvite,
  onMemberAction,
  onPurgeReceipts,
  latestInvite,
  onClearInvite,
  onEnsureStepUp,
  onTripDeleted,
  onTripUpdated,
  onNotify,
  busy,
}: Props) {
  const isOwner = trip.role === 'owner';
  const isAdmin = trip.role === 'owner' || trip.role === 'admin';
  const tripJoinPaused = Boolean(trip.joinPaused);
  const reducedMotion = useReducedMotion();

  // Accessible IDs for all form inputs & switches inside sheets
  const proxyNameInputId = useId();
  const proxyPublicSwitchId = useId();
  const proxyPublicLabelId = useId();

  const myFxInputId = useId();
  const myFxFeeInputId = useId();
  const myCashbackInputId = useId();
  const myCashbackSharedSwitchId = useId();
  const myCashbackSharedLabelId = useId();

  const tripJoinSwitchId = useId();
  const tripJoinLabelId = useId();

  const aiApplySwitchId = useId();
  const aiApplyLabelId = useId();
  const aiUnifiedSelectId = useId();
  const aiUnifiedCustomId = useId();
  const aiSlotBaseId = useId();

  const deleteTripInputId = useId();

  // Unified modal sheet state (zero inline accordions)
  const [spotlightState, setSpotlightState] = useState<{
    page: TripSettingPageId;
    focusField?: 'name' | 'destination';
  } | null>(null);
  const [inviteSheetOpen, setInviteSheetOpen] = useState(Boolean(latestInvite));
  const [activeSheet, setActiveSheet] = useState<
    'proxy' | 'my_prefs' | 'ai' | 'danger' | null
  >(null);
  const activeSheetDismissRef = useRef<(() => void) | null>(null);
  const [myPrefsPage, setMyPrefsPage] = useState<0 | 1>(0);
  const [aiPage, setAiPage] = useState<0 | 1 | 2>(0);
  const [auditModalOpen, setAuditModalOpen] = useState(false);

  const regularMembers = members.filter((m) => !m.is_proxy);
  const proxyMembers = members.filter((m) => Boolean(m.is_proxy));
  const activeCount = regularMembers.filter((m) => m.status !== 'revoked').length;

  const [proxyName, setProxyName] = useState('');
  const [proxyIsPublic, setProxyIsPublic] = useState(false);
  const [proxyBusy, setProxyBusy] = useState(false);
  const [deletingProxyId, setDeletingProxyId] = useState<string | null>(null);
  const [togglingProxyId, setTogglingProxyId] = useState<string | null>(null);

  // Member overflow action menu + ConfirmDialog
  const [actionMenuMember, setActionMenuMember] = useState<TripMember | null>(
    null
  );
  const [confirmState, setConfirmState] = useState<ConfirmDialogState | null>(
    null
  );
  const [confirmBusy, setConfirmBusy] = useState(false);

  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [forceLogoutBusyId, setForceLogoutBusyId] = useState<string | null>(null);

  function closeActiveSheet() {
    if (activeSheetDismissRef.current) {
      activeSheetDismissRef.current();
    } else {
      setActiveSheet(null);
    }
  }

  async function runConfirmedAction() {
    if (!confirmState) return;
    setConfirmBusy(true);
    try {
      await confirmState.onConfirm();
      setConfirmState(null);
    } finally {
      setConfirmBusy(false);
    }
  }

  async function handleCreateProxyMember() {
    const trimmed = proxyName.trim();
    if (!trimmed) {
      onNotify('請輸入代購對象的稱呼');
      return;
    }
    setProxyBusy(true);
    try {
      const res = await fetch(`/api/trips/${trip.id}/proxy-members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: trimmed, isPublic: proxyIsPublic }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || '新增代購對象失敗');
      }
      const createdPublic = proxyIsPublic;
      setProxyName('');
      setProxyIsPublic(false);
      await onTripUpdated();
      onNotify(
        `已新增代購對象「${trimmed}」· ${createdPublic ? '全團公開' : '僅自己可見'}`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '新增代購對象失敗');
    } finally {
      setProxyBusy(false);
    }
  }

  async function handleToggleProxyPublic(
    userId: string,
    displayName: string,
    nextPublic: boolean
  ) {
    setTogglingProxyId(userId);
    try {
      const res = await fetch(
        `/api/trips/${trip.id}/proxy-members/${encodeURIComponent(userId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isPublic: nextPublic }),
        }
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || '更新代購公開設定失敗');
      }
      await onTripUpdated();
      onNotify(
        `已將「${displayName}」設為${nextPublic ? '全團公開' : '僅自己可見'}`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '更新代購公開設定失敗');
    } finally {
      setTogglingProxyId(null);
    }
  }

  async function executeDeleteProxyMember(userId: string, displayName: string) {
    setDeletingProxyId(userId);
    try {
      const res = await fetch(
        `/api/trips/${trip.id}/proxy-members/${encodeURIComponent(userId)}`,
        { method: 'DELETE' }
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || '移除代購對象失敗');
      }
      await onTripUpdated();
      onNotify(`已移除代購對象「${displayName}」`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '移除代購對象失敗');
    } finally {
      setDeletingProxyId(null);
    }
  }

  function requestDeleteProxyMember(userId: string, displayName: string) {
    setConfirmState({
      title: `移除代購對象「${displayName}」？`,
      description:
        '移除後此代購對象將不會再出現在新增消費選項中，既有歷史消費與分帳紀錄仍會保留。',
      confirmLabel: '確認移除',
      confirmTone: 'danger',
      onConfirm: () => executeDeleteProxyMember(userId, displayName),
    });
  }

  async function loadAuditLogs() {
    setAuditLoading(true);
    try {
      const res = await fetch(`/api/trips/${trip.id}/audit-logs`);
      if (res.ok) {
        const data = (await res.json()) as { logs?: typeof auditLogs };
        if (Array.isArray(data.logs)) setAuditLogs(data.logs);
      }
    } catch {
      // ignore
    } finally {
      setAuditLoading(false);
    }
  }

  async function executeForceLogoutMember(userId: string, displayName: string) {
    setForceLogoutBusyId(userId);
    try {
      const ok = await onEnsureStepUp();
      if (!ok) return;
      const res = await fetch(
        `/api/admin/users/${encodeURIComponent(userId)}/force-logout`,
        { method: 'POST' }
      );
      const data = (await res.json()) as {
        ok?: boolean;
        revokedCount?: number;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '強制登出失敗，請先完成 Passkey 驗證');
      }
      onNotify(
        `已強制登出 ${displayName} 的所有裝置 · 共 ${data.revokedCount ?? 0} 台`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '強制登出失敗');
    } finally {
      setForceLogoutBusyId(null);
    }
  }

  // QR Invite state
  const [inviteSeconds, setInviteSeconds] = useState<15 | 30>(30);
  const [inviteMaxUses, setInviteMaxUses] = useState<1 | 10>(1);
  const [autoRefreshQr, setAutoRefreshQr] = useState(true);
  const [inviteQrDataUrl, setInviteQrDataUrl] = useState<string | null>(null);
  const [inviteRemainingSec, setInviteRemainingSec] = useState<number>(0);
  const inviteSheetOpenRef = useRef(inviteSheetOpen);
  inviteSheetOpenRef.current = inviteSheetOpen;
  const inviteSheetDismissRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (latestInvite) {
      setInviteSheetOpen(true);
    }
  }, [latestInvite]);

  useEffect(() => {
    if (tripJoinPaused && latestInvite?.purpose === 'join_trip') {
      onClearInvite();
    }
  }, [tripJoinPaused, latestInvite, onClearInvite]);

  useEffect(() => {
    if (!latestInvite) {
      setInviteQrDataUrl(null);
      setInviteRemainingSec(0);
      return;
    }
    let active = true;
    let closed = false;
    let refreshing = false;

    const dismissInvite = (reason: 'used' | 'expired') => {
      if (closed || !active) return;
      closed = true;
      const wasSheetOpen = inviteSheetOpenRef.current;
      onClearInvite();
      if (wasSheetOpen) {
        if (inviteSheetDismissRef.current) {
          inviteSheetDismissRef.current();
        } else {
          setInviteSheetOpen(false);
        }
      }
      if (reason === 'used') {
        onNotify(
          latestInvite.purpose === 'rebind_passkey'
            ? '換機重綁 QR Code 已使用，已自動關閉'
            : wasSheetOpen
              ? '帳本邀請 QR Code 已達上限，已自動關閉'
              : '新成員已透過邀請加入帳本'
        );
        void onTripUpdated();
      } else if (wasSheetOpen) {
        onNotify('QR Code 已過期，已自動關閉');
      }
    };

    QRCode.toDataURL(latestInvite.url, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((dataUrl) => {
        if (active) setInviteQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (active) setInviteQrDataUrl(null);
      });

    const calcRemaining = () =>
      Math.max(
        0,
        Math.ceil((Date.parse(latestInvite.expiresAt) - Date.now()) / 1000)
      );
    const initialRemaining = calcRemaining();
    if (initialRemaining <= 0) {
      dismissInvite('expired');
      return () => {
        active = false;
      };
    }
    setInviteRemainingSec(initialRemaining);

    const timer = window.setInterval(() => {
      const rem = calcRemaining();
      setInviteRemainingSec(rem);
      if (rem <= 0) {
        const canAutoRefresh =
          latestInvite.purpose === 'join_trip' &&
          autoRefreshQr &&
          !tripJoinPaused &&
          stepUpActive &&
          inviteSheetOpenRef.current;
        if (canAutoRefresh && !refreshing) {
          refreshing = true;
          void onCreateInvite(
            'join_trip',
            undefined,
            latestInvite.expiresInSeconds ?? inviteSeconds,
            { maxUses: latestInvite.maxUses ?? inviteMaxUses, silent: true }
          ).then((ok) => {
            if (!ok && active) dismissInvite('expired');
          });
        } else if (!refreshing) {
          dismissInvite('expired');
        }
      }
    }, 500);

    let lastSeenUsedCount = 0;

    const checkInviteStatus = async () => {
      if (
        !active ||
        closed ||
        !isAdmin ||
        !latestInvite.id ||
        !inviteSheetOpenRef.current
      ) {
        return;
      }
      try {
        const res = await fetch(`/api/trips/${trip.id}/invites`);
        if (!res.ok || !active || closed) return;
        const data = (await res.json()) as {
          invites?: Array<{
            id: string;
            used_count: number;
            max_uses: number;
            revoked_at: string | null;
          }>;
        };
        const matched = data.invites?.find((inv) => inv.id === latestInvite.id);
        if (!matched) return;
        if (matched.used_count >= matched.max_uses || matched.revoked_at !== null) {
          dismissInvite('used');
          return;
        }
        if (matched.used_count > lastSeenUsedCount) {
          lastSeenUsedCount = matched.used_count;
          onNotify('有新成員已掃碼送出申請，可於下方核准');
          void onTripUpdated();
        }
      } catch {
        // Ignore transient network errors
      }
    };

    const pollTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && inviteSheetOpenRef.current) {
        void checkInviteStatus();
      }
    }, 2500);

    const onVis = () => {
      if (document.visibilityState === 'visible' && inviteSheetOpenRef.current) {
        void checkInviteStatus();
      }
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      active = false;
      window.clearInterval(timer);
      window.clearInterval(pollTimer);
      document.removeEventListener('visibilitychange', onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestInvite, trip.id, isAdmin, autoRefreshQr, tripJoinPaused, stepUpActive]);

  // AI Models & Usage
  const initialAiModels = trip.aiModels ?? DEFAULT_AI_MODELS;
  const [aiModels, setAiModels] = useState<AiModelConfig>(initialAiModels);
  const [aiAssignMode, setAiAssignMode] = useState<'unified' | 'per_feature'>(
    isUnifiedModelConfig(initialAiModels) ? 'unified' : 'per_feature'
  );
  const [savingAiModels, setSavingAiModels] = useState(false);
  const [aiUsage, setAiUsage] = useState<AiUsageSummary | null>(null);
  const [aiUsageLoading, setAiUsageLoading] = useState(false);

  async function loadAiUsage() {
    setAiUsageLoading(true);
    try {
      const res = await fetch(`/api/trips/${trip.id}/ai/usage`);
      if (res.ok) setAiUsage((await res.json()) as AiUsageSummary);
    } catch {
      // Usage stats are informational only
    } finally {
      setAiUsageLoading(false);
    }
  }

  useEffect(() => {
    if (isOwner && activeSheet === 'ai') {
      void loadAiUsage();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOwner, activeSheet, trip.id]);

  useEffect(() => {
    if (isOwner && trip.aiModels) {
      setAiModels(trip.aiModels);
      setAiAssignMode(
        isUnifiedModelConfig(trip.aiModels) ? 'unified' : 'per_feature'
      );
    }
  }, [isOwner, trip.aiModels]);

  function applyUnifiedModel(modelId: string) {
    setAiModels((prev) => ({
      ...prev,
      chat: modelId,
      translate: modelId,
      voice: modelId,
      parseText: modelId,
      parseImage: modelId,
      thinkingLevel: prev.thinkingLevel ?? 'off',
    }));
  }

  // Danger deletion confirmation state
  const [deleteTripOpen, setDeleteTripOpen] = useState(false);
  const [deleteTripConfirmName, setDeleteTripConfirmName] = useState('');
  const [deletingTrip, setDeletingTrip] = useState(false);

  // Per-Member Trip FX & Card Prefs State
  const [myTripFxRateText, setMyTripFxRateText] = useState<string>(() =>
    trip.myFxRate !== null && trip.myFxRate !== undefined
      ? String(trip.myFxRate)
      : ''
  );
  const [myTripFxRateMode, setMyTripFxRateMode] = useState<MyTripFxMode>(() =>
    resolveMyTripFxMode(trip)
  );
  const [fetchingMyFx, setFetchingMyFx] = useState(false);
  const [myTripFxFeeText, setMyTripFxFeeText] = useState<string>(() =>
    trip.myFxFeeBps !== null && trip.myFxFeeBps !== undefined
      ? formatBpsPercent(trip.myFxFeeBps)
      : ''
  );
  const [myTripCashbackText, setMyTripCashbackText] = useState<string>(() =>
    trip.myCashbackBps !== null && trip.myCashbackBps !== undefined
      ? formatBpsPercent(trip.myCashbackBps)
      : ''
  );
  const [myTripCashbackShared, setMyTripCashbackShared] = useState<boolean>(
    () => trip.myCashbackShared ?? trip.defaultCashbackShared ?? false
  );
  const [savingMyTripPrefs, setSavingMyTripPrefs] = useState(false);

  const personalFxFeeDefault =
    personalFxFeeBps !== null && personalFxFeeBps !== undefined
      ? Number((personalFxFeeBps / 100).toFixed(2))
      : Number((trip.defaultFxFeeBps / 100).toFixed(2));
  const personalCashbackDefault =
    personalCashbackBps !== null && personalCashbackBps !== undefined
      ? Number((personalCashbackBps / 100).toFixed(2))
      : Number((trip.defaultCashbackBps / 100).toFixed(2));

  useEffect(() => {
    setDeleteTripOpen(false);
    setDeleteTripConfirmName('');
    setMyTripFxRateText(
      trip.myFxRate !== null && trip.myFxRate !== undefined
        ? String(trip.myFxRate)
        : ''
    );
    setMyTripFxRateMode(resolveMyTripFxMode(trip));
    setMyTripFxFeeText(
      trip.myFxFeeBps !== null && trip.myFxFeeBps !== undefined
        ? formatBpsPercent(trip.myFxFeeBps)
        : ''
    );
    setMyTripCashbackText(
      trip.myCashbackBps !== null && trip.myCashbackBps !== undefined
        ? formatBpsPercent(trip.myCashbackBps)
        : ''
    );
    setMyTripCashbackShared(
      trip.myCashbackShared ?? trip.defaultCashbackShared ?? false
    );
  }, [trip]);

  useEffect(() => {
    setSpotlightState(null);
    setActiveSheet(null);
    setMyPrefsPage(0);
    setAiPage(0);
    setAuditModalOpen(false);
  }, [trip.id]);

  async function handleFetchMyLiveFx() {
    const cur = trip.defaultForeignCurrency;
    if (cur === 'TWD') {
      setMyTripFxRateText('1');
      return;
    }
    setFetchingMyFx(true);
    try {
      const quote = await fetchLatestFxRate(cur, 'TWD');
      setMyTripFxRateText(String(quote.rate));
      onNotify(`已更新 ${cur} 即時匯率 ${quote.rate} · ${quote.date}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '無法抓取即時匯率');
    } finally {
      setFetchingMyFx(false);
    }
  }

  async function handleSaveMyTripPrefs(resetToDefault = false) {
    setSavingMyTripPrefs(true);
    try {
      const fxInherited = !resetToDefault && myTripFxRateMode === 'inherit';
      const nextFxRate =
        resetToDefault || fxInherited
          ? null
          : myTripFxRateText.trim() === ''
            ? null
            : Number(myTripFxRateText);
      if (
        !trip.lockFxRate &&
        nextFxRate !== null &&
        (!Number.isFinite(nextFxRate) || nextFxRate <= 0)
      ) {
        throw new Error('請輸入大於 0 的有效匯率');
      }
      const nextFeeBps = resetToDefault
        ? null
        : myTripFxFeeText.trim() === ''
          ? null
          : Math.max(0, Math.round(Number(myTripFxFeeText) * 100));
      const nextCashbackBps = resetToDefault
        ? null
        : myTripCashbackText.trim() === ''
          ? null
          : Math.max(0, Math.round(Number(myTripCashbackText) * 100));
      const payload: Record<string, unknown> = {
        myFxFeeBps: nextFeeBps,
        myCashbackBps: nextCashbackBps,
        myCashbackShared: resetToDefault ? null : myTripCashbackShared,
      };
      if (resetToDefault) {
        payload.myFxRate = null;
        payload.myFxRateMode = null;
      } else if (!trip.lockFxRate) {
        payload.myFxRate = fxInherited ? null : nextFxRate;
        payload.myFxRateMode = fxInherited ? null : myTripFxRateMode;
      }
      const res = await fetch(`/api/trips/${trip.id}/my-prefs`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error || '儲存我的設定失敗');
      }
      await onTripUpdated();
      closeActiveSheet();
      onNotify(
        resetToDefault
          ? '已恢復跟隨個人預設與帳本預設'
          : '已儲存我在本趟的匯率與刷卡設定，墊付時將自動套用'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '儲存失敗');
    } finally {
      setSavingMyTripPrefs(false);
    }
  }

  function openSpotlight(
    page: TripSettingPageId,
    opts?: { focusField?: 'name' | 'destination' }
  ) {
    if (!isAdmin) return;
    setActiveSheet(null);
    setAuditModalOpen(false);
    setSpotlightState({ page, focusField: opts?.focusField });
  }

  function openInviteSheet() {
    setActiveSheet(null);
    setAuditModalOpen(false);
    setInviteSheetOpen(true);
  }

  function openSettingSheet(sheet: 'proxy' | 'my_prefs' | 'ai' | 'danger') {
    setSpotlightState(null);
    setAuditModalOpen(false);
    if (sheet === 'my_prefs') setMyPrefsPage(0);
    if (sheet === 'ai') setAiPage(0);
    if (sheet !== 'danger') {
      setDeleteTripOpen(false);
      setDeleteTripConfirmName('');
    }
    setActiveSheet(sheet);
  }

  function openAuditModal() {
    setSpotlightState(null);
    setActiveSheet(null);
    setAuditModalOpen(true);
    void loadAuditLogs();
  }

  async function handleSaveAiModels() {
    if (!isOwner) return;
    setSavingAiModels(true);
    try {
      const payloadAiModels: AiModelConfig =
        aiAssignMode === 'unified'
          ? {
              chat: aiModels.chat,
              translate: aiModels.chat,
              voice: aiModels.chat,
              parseText: aiModels.chat,
              parseImage: aiModels.chat,
              thinkingLevel: aiModels.thinkingLevel ?? 'off',
              applyToTrip: aiModels.applyToTrip,
            }
          : {
              ...aiModels,
              thinkingLevel: aiModels.thinkingLevel ?? 'off',
            };

      const res = await fetch(`/api/trips/${trip.id}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aiModels: payloadAiModels }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error || '更新 AI 模型設定失敗');
      }
      await onTripUpdated();
      closeActiveSheet();
      onNotify('已更新本帳本 AI 模型設定');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '儲存失敗');
    } finally {
      setSavingAiModels(false);
    }
  }

  const textMain = elderFont ? 'text-base' : 'text-sm';
  const effectiveMyFxMode: 'fixed' | 'live' = trip.lockFxRate
    ? trip.fxRateMode === 'live'
      ? 'live'
      : 'fixed'
    : (trip.myFxRateMode ?? (trip.fxRateMode === 'live' ? 'live' : 'fixed'));

  const targetLangLabel =
    trip.targetLanguage === 'ko'
      ? '韓文'
      : trip.targetLanguage === 'en'
        ? '英文'
        : trip.targetLanguage === 'other'
          ? '其他語言'
          : '日文';

  const proxyPreviewText =
    proxyMembers.length > 0
      ? `${proxyMembers
          .slice(0, 3)
          .map((m) => m.display_name)
          .join('、')}${proxyMembers.length > 3 ? ` 等 ${proxyMembers.length} 位` : ''} · 管理與新增`
      : '免帳號虛擬分攤對象 · 點選新增';

  const myTripPrefsSummary = `${
    trip.lockFxRate
      ? `全團鎖定 ${trip.defaultFxRate} · ${effectiveMyFxMode === 'live' ? '跟隨即時' : '固定匯率'}`
      : trip.myFxRateMode == null &&
          (trip.myFxRate === null || trip.myFxRate === undefined)
        ? `沿用全團 ${trip.defaultFxRate} · ${effectiveMyFxMode === 'live' ? '跟隨即時' : '固定匯率'}`
        : `匯率 ${trip.myFxRate ?? trip.defaultFxRate} · ${effectiveMyFxMode === 'live' ? '個人即時' : '自訂固定'}`
  }${
    trip.myFxFeeBps !== null && trip.myFxFeeBps !== undefined
      ? ` · 手續費 ${formatBpsPercent(trip.myFxFeeBps)}%`
      : ''
  }${
    trip.myCashbackBps !== null && trip.myCashbackBps !== undefined
      ? ` · 回饋 ${formatBpsPercent(trip.myCashbackBps)}%`
      : ''
  }`;

  const aiSettingsSummary = `僅套用於 Gemini 金鑰 · ${
    trip.aiModels && isUnifiedModelConfig(trip.aiModels)
      ? `統一 ${getModelDisplayName(trip.aiModels.chat)}`
      : '按功能分開'
  } · 思考 ${
    THINKING_LEVEL_OPTIONS.find(
      (o) => o.id === (trip.aiModels?.thinkingLevel ?? 'off')
    )?.label ?? '最低／關閉'
  }`;

  // Aligned strictly 1 -> 6 with TRIP_SETTING_PAGES:
  // Header Title/Pill (1. name) -> Schedule Pill (2. schedule) -> 4 Rule Tiles (3. locale, 4. fx, 5. card, 6. categories)
  const heroTiles: Array<{
    id: TripSettingPageId;
    label: string;
    Icon: typeof MapPin;
    primary: string;
    secondary: string;
    tabular?: boolean;
  }> = [
    {
      id: 'locale',
      label: '語言與外幣',
      Icon: Languages,
      primary: `${targetLangLabel} · ${trip.defaultForeignCurrency}`,
      secondary: 'AI 翻譯與預設記帳幣別',
    },
    {
      id: 'fx',
      label: '匯率與鎖定',
      Icon: RefreshCw,
      primary: `1 ${trip.defaultForeignCurrency} = NT$${trip.defaultFxRate}`,
      secondary: `${
        trip.fxRateMode === 'live' ? '即時匯率' : '固定匯率'
      }${trip.lockFxRate ? ' · 全團鎖定' : ''}`,
      tabular: true,
    },
    {
      id: 'card',
      label: '預設刷卡費率',
      Icon: CreditCard,
      primary: `手續費 ${formatBpsPercent(trip.defaultFxFeeBps)}% · 回饋 ${formatBpsPercent(trip.defaultCashbackBps)}%`,
      secondary: trip.defaultCashbackShared
        ? '回饋預設全團折抵'
        : '回饋預設歸墊付者',
      tabular: true,
    },
    {
      id: 'categories',
      label: '消費分類',
      Icon: Tag,
      primary: `分類 · ${trip.customCategories.length} 個`,
      secondary:
        trip.customCategories.length > 0
          ? `${trip.customCategories.slice(0, 3).join('、')}${
              trip.customCategories.length > 3 ? '…' : ''
            }`
          : '尚未設定分類',
    },
  ];

  return (
    <div className="grid grid-cols-1 gap-3.5 sm:gap-5 lg:grid-cols-12 xl:gap-7 2xl:gap-10 min-[2400px]:gap-12 lg:items-start">
      {/* GROUP 1: 行程摘要卡 Hero 焦點 */}
      <section
        className="lg:col-span-12 rounded-3xl overflow-hidden"
        style={{
          background: 'var(--card)',
          border: '1px solid var(--border)',
        }}
      >
        <div className="p-4 sm:p-5 space-y-3">
          <div className="space-y-2.5">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                {isAdmin ? (
                  <button
                    type="button"
                    onClick={() => openSpotlight('name', { focusField: 'name' })}
                    className="group -mx-1.5 inline-flex max-w-full items-center gap-1.5 rounded-xl px-1.5 py-0.5 text-left transition active:scale-[0.99] cursor-pointer hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
                  >
                    <h2 className="text-lg font-bold tracking-tight leading-snug break-words">
                      {trip.name}
                    </h2>
                    <Pencil
                      className="h-3.5 w-3.5 shrink-0 transition-colors"
                      style={{ color: 'var(--brand-text)' }}
                    />
                  </button>
                ) : (
                  <h2 className="text-lg font-bold tracking-tight leading-snug break-words">
                    {trip.name}
                  </h2>
                )}
                <span
                  className="inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                  style={{
                    background: 'var(--brand-soft)',
                    color: 'var(--brand-text)',
                  }}
                >
                  {trip.role === 'owner'
                    ? '帳本建立者'
                    : trip.role === 'admin'
                      ? '共同管理員'
                      : '一般成員'}
                </span>
              </div>
              <p
                className="text-[11px] leading-snug"
                style={{ color: 'var(--muted)' }}
              >
                {isAdmin
                  ? '點選任一項目開啟焦點編輯'
                  : '本趟帳本基本資訊與全團預設規則'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isAdmin ? (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      openSpotlight('name', { focusField: 'destination' })
                    }
                    className="relative inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition active:scale-95 cursor-pointer hover:opacity-90 before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-0.5"
                    style={{
                      background: 'var(--subtle)',
                      color: 'var(--ink)',
                      border:
                        '1px solid color-mix(in srgb, var(--brand) 26%, var(--border))',
                    }}
                  >
                    <MapPin
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: 'var(--brand-text)' }}
                    />
                    <span>{trip.destination || '設定旅遊地點'}</span>
                    <ChevronRight
                      className="h-3.5 w-3.5 shrink-0 opacity-75"
                      style={{ color: 'var(--brand-text)' }}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => openSpotlight('schedule')}
                    className="relative inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold tabular-nums transition active:scale-95 cursor-pointer hover:opacity-90 before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-0.5"
                    style={{
                      background: 'var(--subtle)',
                      color: 'var(--ink)',
                      border:
                        '1px solid color-mix(in srgb, var(--brand) 26%, var(--border))',
                    }}
                  >
                    <CalendarDays
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: 'var(--brand-text)' }}
                    />
                    <span>
                      {trip.startDate || '設定出發日'} · 回程{' '}
                      {trip.homeCountry || '台灣'}
                    </span>
                    <ChevronRight
                      className="h-3.5 w-3.5 shrink-0 opacity-75"
                      style={{ color: 'var(--brand-text)' }}
                    />
                  </button>
                </>
              ) : (
                <>
                  <span
                    className="inline-flex min-h-[30px] items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold"
                    style={{
                      background: 'var(--subtle)',
                      color: 'var(--muted)',
                    }}
                  >
                    <MapPin className="h-3 w-3 shrink-0" />
                    <span>{trip.destination || '未設地點'}</span>
                  </span>
                  <span
                    className="inline-flex min-h-[30px] items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold tabular-nums"
                    style={{
                      background: 'var(--subtle)',
                      color: 'var(--muted)',
                    }}
                  >
                    <CalendarDays className="h-3 w-3 shrink-0" />
                    <span>
                      {trip.startDate || '未設出發日'} · 回程{' '}
                      {trip.homeCountry || '台灣'}
                    </span>
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Tap-to-Edit 2x2 / 4-Col Hero Metadata Tiles (Opens Dedicated Spotlight Sheet!) */}
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {heroTiles.map((tile) => {
              const TileIcon = tile.Icon;
              const tileContent = (
                <>
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className="inline-flex min-w-0 items-center gap-1 text-[11px] font-semibold"
                      style={{ color: 'var(--muted)' }}
                    >
                      <TileIcon
                        className="h-3 w-3 shrink-0"
                        style={
                          isAdmin ? { color: 'var(--brand-text)' } : undefined
                        }
                      />
                      <span className="truncate">{tile.label}</span>
                    </span>
                    {isAdmin && (
                      <ChevronRight
                        className="h-3.5 w-3.5 shrink-0"
                        style={{ color: 'var(--muted)' }}
                      />
                    )}
                  </div>
                  <p
                    className={`text-[13px] sm:text-sm font-semibold leading-snug break-words ${
                      tile.tabular ? 'tabular-nums' : ''
                    }`}
                  >
                    {tile.primary}
                  </p>
                  <p
                    className="truncate text-[11px]"
                    style={{ color: 'var(--muted)' }}
                  >
                    {tile.secondary}
                  </p>
                </>
              );

              if (isAdmin) {
                return (
                  <button
                    key={tile.id}
                    type="button"
                    onClick={() => openSpotlight(tile.id)}
                    className="w-full rounded-2xl px-3 py-2.5 text-left space-y-0.5 transition active:scale-[0.98] cursor-pointer hover:border-[var(--brand)]/40"
                    style={{
                      background: 'var(--subtle)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    {tileContent}
                  </button>
                );
              }

              return (
                <div
                  key={tile.id}
                  className="rounded-2xl px-3 py-2.5 space-y-0.5"
                  style={{
                    background: 'var(--subtle)',
                    border: '1px solid var(--border)',
                  }}
                >
                  {tileContent}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* GROUP 2 (Left Column on Desktop): 成員與代購 */}
      <div className="space-y-2.5 sm:space-y-3 lg:col-span-6">
        <p
          className="px-2 text-xs font-semibold tracking-wide"
          style={{ color: 'var(--muted)' }}
        >
          成員與代購
        </p>

        {/* 2a. 同行成員 (+ Integrated 開放加入帳本 Footer Switch for Admin) */}
        <section
          className="rounded-3xl overflow-hidden"
          style={{
            background: 'var(--card)',
            border: '1px solid var(--border)',
          }}
        >
          <div
            className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-3 sm:px-5 sm:py-3.5 border-b"
            style={{ borderColor: 'var(--border)' }}
          >
            <div>
              <h3 className="text-sm font-bold">同行成員 · {activeCount}</h3>
              <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
                參與本趟帳本分帳與同步的成員
              </p>
            </div>

            {isAdmin && (
              <button
                type="button"
                onClick={openInviteSheet}
                className="btn-soft-brand relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold cursor-pointer transition active:scale-95 before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span>邀請</span>
              </button>
            )}
          </div>

          <ul
            className="divide-y divide-[var(--border)]"
            style={{ borderColor: 'var(--border)' }}
          >
            {regularMembers.map((m) => {
              const showAdminMenu =
                isAdmin && m.user_id !== currentUserId && m.status !== 'revoked';
              return (
                <li
                  key={m.user_id}
                  className="flex items-center justify-between gap-3 px-4 py-2.5 sm:px-5 sm:py-3"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <MemberAvatar
                      name={m.display_name}
                      avatar={m.avatar}
                      userId={m.user_id}
                      size="lg"
                    />
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className={`font-semibold leading-snug break-words ${textMain}`}>
                          {m.display_name}
                          {m.user_id === currentUserId ? ' · 本人' : ''}
                        </p>
                        {Boolean(m.is_owner) && (
                          <span
                            className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                            style={{
                              background: 'var(--brand-soft)',
                              color: 'var(--brand-text)',
                            }}
                          >
                            <Crown className="h-3 w-3" />
                            系統管理員
                          </span>
                        )}
                      </div>
                      <p
                        className="text-xs leading-snug"
                        style={{
                          color:
                            m.status === 'pending_approval'
                              ? 'var(--warn)'
                              : 'var(--muted)',
                        }}
                      >
                        {m.status === 'pending_approval'
                          ? '等待核准'
                          : m.status === 'revoked'
                            ? '已撤銷'
                            : m.is_owner
                              ? '系統管理員'
                              : m.role === 'owner'
                                ? '帳本建立者'
                                : m.role === 'admin'
                                  ? '共同管理員'
                                  : '一般成員'}
                      </p>
                    </div>
                  </div>

                  {showAdminMenu && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      {m.status === 'pending_approval' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void onMemberAction(m.user_id, 'approve')}
                          title="核准前會要求 Face ID / Touch ID 確認"
                          className="btn-soft-pos relative inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-xs font-semibold cursor-pointer transition active:scale-95 disabled:opacity-45 before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                        >
                          <Fingerprint className="h-3.5 w-3.5" />
                          核准
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={busy || forceLogoutBusyId === m.user_id}
                        aria-label={`更多操作：${m.display_name}`}
                        aria-haspopup="menu"
                        aria-expanded={actionMenuMember?.user_id === m.user_id}
                        onClick={() => setActionMenuMember(m)}
                        className="relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:scale-95 cursor-pointer hover:opacity-85 disabled:opacity-45 before:content-[''] before:absolute before:-inset-1.5"
                        style={{
                          background: 'var(--subtle)',
                          color: 'var(--ink)',
                        }}
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {/* Integrated Member Admission Switch inside 同行成員 card (Admin only) */}
          {isAdmin && (
            <div
              className="flex min-h-[56px] items-center justify-between gap-3 border-t px-4 py-3 sm:px-5"
              style={{ borderColor: 'var(--border)' }}
            >
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                  style={{
                    background: tripJoinPaused
                      ? 'var(--warn-soft)'
                      : 'var(--brand-soft)',
                    color: tripJoinPaused ? 'var(--warn)' : 'var(--brand-text)',
                  }}
                >
                  <UserPlus className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <label
                    id={tripJoinLabelId}
                    htmlFor={tripJoinSwitchId}
                    className="block text-sm font-semibold cursor-pointer"
                  >
                    開放加入帳本
                  </label>
                  <p
                    className="mt-0.5 text-xs leading-snug"
                    style={{ color: 'var(--muted)' }}
                  >
                    {tripJoinPaused
                      ? '已停止 · 本帳本無法產生邀請碼或加入'
                      : '開放中 · 成員到齊後可隨時關閉'}
                  </p>
                </div>
              </div>
              <AppleSwitch
                id={tripJoinSwitchId}
                ariaLabelledBy={tripJoinLabelId}
                checked={!tripJoinPaused}
                disabled={busy}
                onChange={(next) => void onToggleTripJoinPaused(!next)}
              />
            </div>
          )}
        </section>

        {/* 2b. 代購對象 (Unified Settings Row -> Opens ProxyMembersSheet Modal) */}
        <section
          className="rounded-3xl overflow-hidden"
          style={{
            background: 'var(--card)',
            border: '1px solid var(--border)',
          }}
        >
          <button
            type="button"
            onClick={() => openSettingSheet('proxy')}
            className="flex min-h-[60px] w-full items-center justify-between gap-3 px-4 py-3.5 sm:px-5 text-left transition-colors cursor-pointer hover:bg-black/[0.02] dark:hover:bg-white/[0.03] active:opacity-80"
          >
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <div
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                style={{
                  background: 'var(--brand-soft)',
                  color: 'var(--brand-text)',
                }}
              >
                <ShoppingBag className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="text-sm font-semibold">
                    代購對象 · {proxyMembers.length}
                  </p>
                </div>
                <p
                  className="mt-0.5 truncate text-xs leading-snug"
                  style={{ color: 'var(--muted)' }}
                >
                  {proxyPreviewText}
                </p>
              </div>
            </div>
            <ChevronRight
              className="h-4 w-4 shrink-0"
              style={{ color: 'var(--muted)' }}
            />
          </button>
        </section>
      </div>

      {/* GROUP 3 (Right Column on Desktop): 個人與帳本管理 — Unified Apple Settings Rows (Every Tap Opens a Modal Sheet!) */}
      <div className="space-y-2.5 sm:space-y-3 lg:col-span-6">
        <p
          className="px-2 text-xs font-semibold tracking-wide"
          style={{ color: 'var(--muted)' }}
        >
          個人與帳本管理
        </p>

        {/* Grouped Settings Card: Personal Trip Prefs -> AI Models -> Audit Logs */}
        <section
          className="rounded-3xl overflow-hidden divide-y divide-[var(--border)]"
          style={{
            background: 'var(--card)',
            border: '1px solid var(--border)',
          }}
        >
          {/* Row 1: 我在本趟的匯率與刷卡 (Every Member -> MyTripPrefsSheet) */}
          <button
            type="button"
            onClick={() => openSettingSheet('my_prefs')}
            className="flex min-h-[60px] w-full items-center justify-between gap-3 px-4 py-3.5 sm:px-5 text-left transition-colors cursor-pointer hover:bg-black/[0.02] dark:hover:bg-white/[0.03] active:opacity-80"
          >
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <div
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                style={{
                  background: 'var(--pos-soft)',
                  color: 'var(--pos-text)',
                }}
              >
                <SlidersHorizontal className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">我在本趟的匯率與刷卡</p>
                <p
                  className="mt-0.5 text-xs leading-snug tabular-nums"
                  style={{ color: 'var(--muted)' }}
                >
                  {myTripPrefsSummary}
                </p>
              </div>
            </div>
            <ChevronRight
              className="h-4 w-4 shrink-0"
              style={{ color: 'var(--muted)' }}
            />
          </button>

          {/* Row 2: AI 模型與用量 (Owner Only -> TripAiSettingsSheet) */}
          {isOwner && (
            <button
              type="button"
              onClick={() => openSettingSheet('ai')}
              className="flex min-h-[60px] w-full items-center justify-between gap-3 px-4 py-3.5 sm:px-5 text-left transition-colors cursor-pointer hover:bg-black/[0.02] dark:hover:bg-white/[0.03] active:opacity-80"
            >
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                  style={{
                    background: 'var(--brand-soft)',
                    color: 'var(--brand-text)',
                  }}
                >
                  <Sparkles className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">AI 模型與用量</p>
                  <p
                    className="mt-0.5 text-xs leading-snug"
                    style={{ color: 'var(--muted)' }}
                  >
                    {aiSettingsSummary}
                  </p>
                </div>
              </div>
              <ChevronRight
                className="h-4 w-4 shrink-0"
                style={{ color: 'var(--muted)' }}
              />
            </button>
          )}

          {/* Row 3: 帳本變更紀錄 (Admin Only -> Directly Opens AuditLogModal) */}
          {isAdmin && (
            <button
              type="button"
              onClick={openAuditModal}
              className="flex min-h-[60px] w-full items-center justify-between gap-3 px-4 py-3.5 sm:px-5 text-left transition-colors cursor-pointer hover:bg-black/[0.02] dark:hover:bg-white/[0.03] active:opacity-80"
            >
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                  style={{
                    background: 'var(--subtle)',
                    color: 'var(--ink)',
                  }}
                >
                  <History className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">帳本變更紀錄</p>
                  <p
                    className="mt-0.5 text-xs leading-snug"
                    style={{ color: 'var(--muted)' }}
                  >
                    檢視最近 30 筆新增、修改與刪除紀錄
                  </p>
                </div>
              </div>
              <ChevronRight
                className="h-4 w-4 shrink-0"
                style={{ color: 'var(--muted)' }}
              />
            </button>
          )}
        </section>

        {/* Separated Calm Danger Card (Owner Only -> TripDangerSheet) */}
        {isOwner && (
          <section
            className="rounded-3xl overflow-hidden"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <button
              type="button"
              onClick={() => openSettingSheet('danger')}
              className="flex min-h-[60px] w-full items-center justify-between gap-3 px-4 py-3.5 sm:px-5 text-left transition-colors cursor-pointer hover:bg-black/[0.02] dark:hover:bg-white/[0.03] active:opacity-80"
            >
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                  style={{
                    background: 'var(--danger-soft)',
                    color: 'var(--danger)',
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p
                    className="text-sm font-semibold"
                    style={{ color: 'var(--danger)' }}
                  >
                    資料與危險操作
                  </p>
                  <p
                    className="mt-0.5 text-xs leading-snug"
                    style={{ color: 'var(--muted)' }}
                  >
                    清空收據原圖或永久刪除此帳本
                  </p>
                </div>
              </div>
              <ChevronRight
                className="h-4 w-4 shrink-0"
                style={{ color: 'var(--muted)' }}
              />
            </button>
          </section>
        )}
      </div>

      {/* Unified Modal Sheet 1: 代購對象管理與新增 */}
      {activeSheet === 'proxy' && (
        <FamilySettingSheet
          title="代購對象"
          badge={`共 ${proxyMembers.length} 位`}
          subtitle="免帳號虛擬分攤對象 · 清單左滑可移除"
          icon={<ShoppingBag className="h-4 w-4" />}
          iconTone="brand"
          dismissHandleRef={activeSheetDismissRef}
          onClose={() => setActiveSheet(null)}
        >
          <div className="space-y-4 text-xs">
            {/* Compact Add-Proxy Form */}
            <div
              className="rounded-2xl px-4 py-3.5 space-y-3"
              style={{
                background: 'var(--subtle)',
                border: '1px solid var(--border)',
              }}
            >
              <label
                htmlFor={proxyNameInputId}
                className="block font-semibold"
              >
                新增代購對象 · 免帳號
              </label>
              <div className="flex items-center gap-2">
                <input
                  id={proxyNameInputId}
                  type="text"
                  value={proxyName}
                  onChange={(e) => setProxyName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !proxyBusy) {
                      void handleCreateProxyMember();
                    }
                  }}
                  placeholder="例如：小美、阿姨、同事阿哲"
                  maxLength={32}
                  className="min-h-[44px] min-w-0 flex-1 rounded-xl px-3.5 py-2.5 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[var(--brand)]/35"
                  style={{
                    background: 'var(--card)',
                    border: '1px solid var(--border)',
                    color: 'var(--ink)',
                  }}
                />
                <button
                  type="button"
                  disabled={proxyBusy || !proxyName.trim()}
                  onClick={() => void handleCreateProxyMember()}
                  className="min-h-[44px] shrink-0 rounded-xl px-4 py-2.5 text-xs font-semibold transition cursor-pointer disabled:opacity-45"
                  style={{
                    background: 'var(--brand-soft)',
                    color: 'var(--brand-text)',
                  }}
                >
                  {proxyBusy ? '新增中…' : '新增'}
                </button>
              </div>
              <div
                className="flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5"
                style={{
                  background: 'var(--card)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="min-w-0">
                  <label
                    id={proxyPublicLabelId}
                    htmlFor={proxyPublicSwitchId}
                    className="block text-xs font-semibold cursor-pointer"
                  >
                    全團公開
                  </label>
                  <p
                    className="text-[11px] leading-snug"
                    style={{ color: 'var(--muted)' }}
                  >
                    讓本帳本所有成員都能看到與分攤
                  </p>
                </div>
                <AppleSwitch
                  id={proxyPublicSwitchId}
                  ariaLabelledBy={proxyPublicLabelId}
                  checked={proxyIsPublic}
                  disabled={proxyBusy}
                  onChange={setProxyIsPublic}
                />
              </div>
              <p
                className="text-[11px] leading-relaxed"
                style={{ color: 'var(--muted)' }}
              >
                不會加入預設平分；未公開時僅自己可見，開啟「全團公開」後本帳本所有成員都能使用此代購對象。
              </p>
            </div>

            {/* Existing Proxy Members List (Swipe-left to delete) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between px-0.5">
                <span
                  className="text-xs font-semibold"
                  style={{ color: 'var(--muted)' }}
                >
                  已建立代購對象 · {proxyMembers.length}
                </span>
                {proxyMembers.length > 0 && (
                  <span
                    className="text-[11px]"
                    style={{ color: 'var(--muted)' }}
                  >
                    左滑可刪除
                  </span>
                )}
              </div>

              {proxyMembers.length === 0 ? (
                <div
                  className="rounded-2xl px-4 py-6 text-center text-xs leading-relaxed"
                  style={{
                    background: 'var(--subtle)',
                    border: '1px solid var(--border)',
                    color: 'var(--muted)',
                  }}
                >
                  尚未新增代購對象，在上方輸入稱呼即可建立
                </div>
              ) : (
                <ul
                  className="overflow-hidden rounded-2xl divide-y divide-[var(--border)]"
                  style={{
                    background: 'var(--card)',
                    border: '1px solid var(--border)',
                  }}
                >
                  {proxyMembers.map((m) => {
                    const canManage = Boolean(m.is_proxy_creator || isAdmin);
                    const rowSwitchId = `proxy-pub-${m.user_id}`;
                    const rowLabelId = `proxy-pub-label-${m.user_id}`;
                    return (
                      <SwipeableProxyRow
                        key={m.user_id}
                        canDelete={canManage}
                        disabled={busy || deletingProxyId === m.user_id}
                        onDelete={() =>
                          requestDeleteProxyMember(m.user_id, m.display_name)
                        }
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <MemberAvatar
                            name={m.display_name}
                            avatar={m.avatar}
                            userId={m.user_id}
                            size="lg"
                          />
                          <div className="min-w-0">
                            <p
                              className={`font-semibold leading-snug break-words ${textMain}`}
                            >
                              {m.display_name}
                            </p>
                            <p
                              className="text-xs leading-snug"
                              style={{ color: 'var(--muted)' }}
                            >
                              {m.proxy_is_public
                                ? '全團公開 · 本帳本所有成員皆可使用'
                                : '僅自己可見 · 不會出現在他人清單'}
                            </p>
                          </div>
                        </div>

                        {canManage ? (
                          <div className="flex shrink-0 items-center gap-2">
                            <label
                              id={rowLabelId}
                              htmlFor={rowSwitchId}
                              className="text-[11px] font-semibold cursor-pointer"
                              style={{ color: 'var(--muted)' }}
                            >
                              全團公開
                            </label>
                            <AppleSwitch
                              id={rowSwitchId}
                              ariaLabelledBy={rowLabelId}
                              size="sm"
                              checked={Boolean(m.proxy_is_public)}
                              disabled={
                                busy || togglingProxyId === m.user_id
                              }
                              onChange={(next) =>
                                void handleToggleProxyPublic(
                                  m.user_id,
                                  m.display_name,
                                  next
                                )
                              }
                            />
                          </div>
                        ) : (
                          <span
                            className="inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-[11px] font-semibold"
                            style={{
                              background: 'var(--pos-soft)',
                              color: 'var(--pos-text)',
                            }}
                          >
                            全團公開
                          </span>
                        )}
                      </SwipeableProxyRow>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </FamilySettingSheet>
      )}

      {/* Unified Modal Sheet 2: 我在本趟的匯率與刷卡 (2-Page Swipe Sheet with Clean Bottom Dots Only) */}
      {activeSheet === 'my_prefs' && (
        <FamilySettingSheet
          title={myPrefsPage === 0 ? '我在本趟的匯率' : '我在本趟的刷卡費率'}
          badge={`${myPrefsPage + 1} / 2`}
          subtitle={
            myPrefsPage === 0
              ? '設定本人墊付時使用的本趟匯率方式'
              : '設定本人刷卡海外手續費與回饋折抵'
          }
          icon={<SlidersHorizontal className="h-4 w-4" />}
          iconTone="pos"
          dismissHandleRef={activeSheetDismissRef}
          onArrowKey={(dir) =>
            setMyPrefsPage((prev) =>
              Math.max(0, Math.min(1, prev + dir)) as 0 | 1
            )
          }
          bodyClassName="flex-1 min-h-0 overflow-y-auto overscroll-contain pt-4 pb-4 text-xs"
          footer={
            <div className="space-y-2.5">
              {/* Centered 2-Dot Indicator */}
              <div className="flex items-center justify-center">
                <div
                  className="flex items-center justify-center"
                  role="tablist"
                  aria-label="匯率與刷卡分頁指示"
                >
                  {(['匯率設定', '刷卡費率'] as const).map((label, idx) => {
                    const active = myPrefsPage === idx;
                    return (
                      <button
                        key={label}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        aria-current={active ? 'step' : undefined}
                        aria-label={`第 ${idx + 1} 頁：${label}`}
                        onClick={() => setMyPrefsPage(idx as 0 | 1)}
                        className="relative flex h-6 min-w-[22px] items-center justify-center px-1 cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-0.5"
                      >
                        <span
                          className="block h-1.5 rounded-full transition-all duration-200 motion-reduce:transition-none"
                          style={{
                            width: active ? '22px' : '6px',
                            background: active
                              ? 'var(--brand-fill)'
                              : 'var(--grabber)',
                          }}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={savingMyTripPrefs}
                  onClick={() => void handleSaveMyTripPrefs(true)}
                  className="min-h-[44px] rounded-xl px-4 py-2.5 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                  style={{
                    background: 'var(--subtle)',
                    color: 'var(--ink)',
                    border: '1px solid var(--border)',
                  }}
                >
                  恢復預設
                </button>
                <button
                  type="button"
                  disabled={savingMyTripPrefs}
                  onClick={() => void handleSaveMyTripPrefs(false)}
                  className="btn-soft-brand min-h-[44px] flex-1 rounded-xl px-5 py-2.5 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                >
                  {savingMyTripPrefs ? '儲存中…' : '儲存我的設定'}
                </button>
              </div>
            </div>
          }
          onClose={() => setActiveSheet(null)}
        >
          {/* Edge-to-Edge SwipePagerTrack with px-5 per page -> 40px crisp whitespace gap */}
          <SwipePagerTrack
            pageIndex={myPrefsPage}
            pageCount={2}
            onPageChange={(idx) => setMyPrefsPage(idx === 1 ? 1 : 0)}
            pageKeys={['my-prefs-fx', 'my-prefs-card']}
            adaptiveHeight
            ariaLabel="我在本趟的匯率與刷卡分頁內容"
            pageClassName="px-5 py-1"
            pages={[
              <div key="my-prefs-fx" className="space-y-3.5">
                <p
                  className="text-[11px] leading-relaxed"
                  style={{ color: 'var(--muted)' }}
                >
                  誰墊付就按誰在本帳本的匯率計算；若管理員未鎖定匯率可自由切換個人匯率。
                </p>

                {trip.lockFxRate ? (
                  <div
                    className="rounded-2xl px-3.5 py-3 space-y-1.5"
                    style={{
                      background: 'var(--subtle)',
                      border: '1px dashed var(--border)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className="text-xs font-semibold"
                        style={{ color: 'var(--muted)' }}
                      >
                        本趟匯率
                      </span>
                      <span
                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                        style={{
                          background: 'var(--brand-soft)',
                          color: 'var(--brand-text)',
                        }}
                      >
                        <Lock className="h-3 w-3" />
                        全團鎖定
                      </span>
                    </div>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-sm font-bold tabular-nums">
                        <span
                          className="mr-1.5 text-xs font-medium"
                          style={{ color: 'var(--muted)' }}
                        >
                          1 {trip.defaultForeignCurrency} =
                        </span>
                        {trip.defaultFxRate}
                        <span
                          className="ml-1.5 text-xs font-medium"
                          style={{ color: 'var(--muted)' }}
                        >
                          NT$
                        </span>
                      </p>
                      <span
                        className="text-[11px] font-semibold"
                        style={{ color: 'var(--muted)' }}
                      >
                        {trip.fxRateMode === 'live' ? '跟隨即時匯率' : '固定匯率'}
                      </span>
                    </div>
                    <p
                      className="text-[11px] leading-snug"
                      style={{ color: 'var(--brand-text)' }}
                    >
                      管理員已啟用「全團統一匯率」，此欄位不可修改
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <span
                        className="block text-xs font-semibold"
                        style={{ color: 'var(--muted)' }}
                      >
                        本趟匯率模式
                      </span>
                      <div
                        role="radiogroup"
                        aria-label="本趟匯率模式"
                        className="grid grid-cols-3 gap-0.5 rounded-[14px] p-[3px] font-semibold"
                        style={{
                          background: 'var(--subtle)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        {(
                          [
                            { id: 'inherit', label: '沿用全團' },
                            { id: 'fixed', label: '自訂固定' },
                            { id: 'live', label: '個人即時' },
                          ] as const
                        ).map((opt) => {
                          const active = myTripFxRateMode === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              onClick={() => {
                                setMyTripFxRateMode(opt.id);
                                if (
                                  opt.id === 'fixed' &&
                                  !myTripFxRateText.trim()
                                ) {
                                  setMyTripFxRateText(
                                    String(trip.defaultFxRate)
                                  );
                                }
                                if (
                                  opt.id === 'live' &&
                                  trip.defaultForeignCurrency !== 'TWD'
                                ) {
                                  void handleFetchMyLiveFx();
                                }
                              }}
                              className="relative flex h-8 items-center justify-center rounded-[11px] text-xs transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
                              style={{
                                color: active ? 'var(--ink)' : 'var(--muted)',
                              }}
                            >
                              {active && (
                                <motion.span
                                  layoutId="family-myfxmode-pill"
                                  transition={
                                    reducedMotion
                                      ? { duration: 0.01 }
                                      : RAIL_SPRING
                                  }
                                  className="absolute inset-0 rounded-[11px] shadow-xs"
                                  style={{ background: 'var(--card)' }}
                                />
                              )}
                              <span className="relative z-10">{opt.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {myTripFxRateMode === 'inherit' ? (
                      <div
                        className="rounded-2xl px-3.5 py-3 space-y-1"
                        style={{
                          background: 'var(--subtle)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <p className="text-sm font-bold tabular-nums">
                            <span
                              className="mr-1.5 text-xs font-medium"
                              style={{ color: 'var(--muted)' }}
                            >
                              1 {trip.defaultForeignCurrency} =
                            </span>
                            {trip.defaultFxRate}
                            <span
                              className="ml-1.5 text-xs font-medium"
                              style={{ color: 'var(--muted)' }}
                            >
                              NT$
                            </span>
                          </p>
                          <span
                            className="text-[11px] font-semibold"
                            style={{ color: 'var(--brand-text)' }}
                          >
                            {trip.fxRateMode === 'live'
                              ? '全團即時匯率'
                              : '全團固定匯率'}
                          </span>
                        </div>
                        <p
                          className="text-[11px] leading-snug"
                          style={{ color: 'var(--muted)' }}
                        >
                          自動同步本帳本預設匯率，無需額外維護。
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <div className="flex min-h-[22px] items-center justify-between gap-2">
                          <label
                            htmlFor={myFxInputId}
                            className="text-xs font-semibold"
                            style={{ color: 'var(--muted)' }}
                          >
                            {myTripFxRateMode === 'live'
                              ? '個人即時匯率'
                              : '自訂固定匯率'}
                          </label>
                          {trip.defaultForeignCurrency !== 'TWD' && (
                            <button
                              type="button"
                              disabled={fetchingMyFx}
                              onClick={() => void handleFetchMyLiveFx()}
                              className="relative inline-flex h-6 items-center gap-1 rounded-full px-1.5 text-[11px] font-semibold transition active:opacity-75 cursor-pointer disabled:opacity-50 before:content-[''] before:absolute before:-inset-y-2.5 before:-inset-x-2"
                              style={{ color: 'var(--brand-text)' }}
                            >
                              <RefreshCw
                                className={`h-3 w-3 ${fetchingMyFx ? 'animate-spin' : ''}`}
                              />
                              {fetchingMyFx ? '抓取中' : '一鍵抓即時匯率'}
                            </button>
                          )}
                        </div>
                        <div
                          className="flex min-h-[44px] items-center gap-2 rounded-xl px-3.5 transition-all focus-within:ring-2 focus-within:ring-[var(--brand)]/35"
                          style={{
                            background: 'var(--card)',
                            border: '1px solid var(--border)',
                          }}
                        >
                          <span
                            className="shrink-0 text-xs font-semibold tabular-nums"
                            style={{ color: 'var(--muted)' }}
                          >
                            1 {trip.defaultForeignCurrency} =
                          </span>
                          <input
                            id={myFxInputId}
                            type="number"
                            step="0.0001"
                            min={0}
                            disabled={myTripFxRateMode === 'live'}
                            value={myTripFxRateText}
                            onChange={(e) => setMyTripFxRateText(e.target.value)}
                            placeholder={String(trip.defaultFxRate)}
                            className="min-w-0 flex-1 bg-transparent py-2 text-sm font-semibold tabular-nums focus:outline-none disabled:opacity-65"
                            style={{ color: 'var(--ink)' }}
                          />
                          <span
                            className="shrink-0 text-xs font-semibold"
                            style={{ color: 'var(--muted)' }}
                          >
                            NT$
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>,
              <div key="my-prefs-card" className="space-y-3.5">
                <p
                  className="text-[11px] leading-relaxed"
                  style={{ color: 'var(--muted)' }}
                >
                  刷卡墊付時自動套用以下個人費率；現金消費會自動套用 0% 手續費。
                </p>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <div className="flex min-h-[22px] items-center justify-between gap-1">
                      <label
                        htmlFor={myFxFeeInputId}
                        className="text-xs font-semibold"
                        style={{ color: 'var(--muted)' }}
                      >
                        海外手續費
                      </label>
                      <button
                        type="button"
                        onClick={() => setMyTripFxFeeText('0')}
                        className="relative inline-flex h-6 items-center rounded-full px-1.5 text-[11px] font-semibold transition active:opacity-75 cursor-pointer before:content-[''] before:absolute before:-inset-y-2.5 before:-inset-x-2"
                        style={{ color: 'var(--brand-text)' }}
                      >
                        清零
                      </button>
                    </div>
                    <div
                      className="flex min-h-[44px] items-center rounded-xl px-3.5 transition-all focus-within:ring-2 focus-within:ring-[var(--brand)]/35"
                      style={{
                        background: 'var(--card)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <input
                        id={myFxFeeInputId}
                        type="number"
                        step="0.1"
                        min={0}
                        value={myTripFxFeeText}
                        onChange={(e) => setMyTripFxFeeText(e.target.value)}
                        onBlur={() =>
                          setMyTripFxFeeText((v) =>
                            normalizeTrimmedNumericText(v)
                          )
                        }
                        placeholder={formatTrimmedDecimal(personalFxFeeDefault)}
                        className="min-w-0 flex-1 bg-transparent py-2 text-sm font-semibold tabular-nums focus:outline-none"
                        style={{ color: 'var(--ink)' }}
                      />
                      <span
                        className="ml-2 shrink-0 text-xs font-semibold"
                        style={{ color: 'var(--muted)' }}
                      >
                        %
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex min-h-[22px] items-center justify-between gap-1">
                      <label
                        htmlFor={myCashbackInputId}
                        className="text-xs font-semibold"
                        style={{ color: 'var(--muted)' }}
                      >
                        刷卡回饋
                      </label>
                      <button
                        type="button"
                        onClick={() => setMyTripCashbackText('0')}
                        className="relative inline-flex h-6 items-center rounded-full px-1.5 text-[11px] font-semibold transition active:opacity-75 cursor-pointer before:content-[''] before:absolute before:-inset-y-2.5 before:-inset-x-2"
                        style={{ color: 'var(--brand-text)' }}
                      >
                        清零
                      </button>
                    </div>
                    <div
                      className="flex min-h-[44px] items-center rounded-xl px-3.5 transition-all focus-within:ring-2 focus-within:ring-[var(--brand)]/35"
                      style={{
                        background: 'var(--card)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <input
                        id={myCashbackInputId}
                        type="number"
                        step="0.1"
                        min={0}
                        value={myTripCashbackText}
                        onChange={(e) => setMyTripCashbackText(e.target.value)}
                        onBlur={() =>
                          setMyTripCashbackText((v) =>
                            normalizeTrimmedNumericText(v)
                          )
                        }
                        placeholder={formatTrimmedDecimal(personalCashbackDefault)}
                        className="min-w-0 flex-1 bg-transparent py-2 text-sm font-semibold tabular-nums focus:outline-none"
                        style={{ color: 'var(--ink)' }}
                      />
                      <span
                        className="ml-2 shrink-0 text-xs font-semibold"
                        style={{ color: 'var(--muted)' }}
                      >
                        %
                      </span>
                    </div>
                  </div>
                </div>

                <div
                  className="flex items-center justify-between gap-3 rounded-2xl px-4 py-3"
                  style={{
                    background: 'var(--card)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div className="min-w-0">
                    <label
                      id={myCashbackSharedLabelId}
                      htmlFor={myCashbackSharedSwitchId}
                      className="block text-xs font-semibold cursor-pointer"
                    >
                      回饋全團折抵
                    </label>
                    <p
                      className="mt-0.5 text-[11px] leading-snug"
                      style={{ color: 'var(--muted)' }}
                    >
                      開啟後由所有分攤成員共享刷卡回饋折抵
                    </p>
                  </div>
                  <AppleSwitch
                    id={myCashbackSharedSwitchId}
                    ariaLabelledBy={myCashbackSharedLabelId}
                    checked={myTripCashbackShared}
                    onChange={setMyTripCashbackShared}
                  />
                </div>
              </div>,
            ]}
          />
        </FamilySettingSheet>
      )}

      {/* Unified Modal Sheet 3: AI 模型與用量 (Owner Only — 3-Page Swipe Sheet with Clean Bottom Dots Only) */}
      {isOwner && activeSheet === 'ai' && (
        <FamilySettingSheet
          title={
            aiPage === 0
              ? 'AI 權限與思考深度'
              : aiPage === 1
                ? 'AI 模型選擇'
                : 'AI 用量統計'
          }
          badge={`${aiPage + 1} / 3`}
          subtitle={
            aiPage === 0
              ? '管理 Gemini 全團權限與思考深度'
              : aiPage === 1
                ? '統一指定或依功能分別選擇 Gemini 模型'
                : '檢視本趟累計呼叫次數與 Token 消耗'
          }
          icon={<Sparkles className="h-4 w-4" />}
          iconTone="brand"
          headerAction={
            aiPage === 2 ? (
              <button
                type="button"
                onClick={() => void loadAiUsage()}
                disabled={aiUsageLoading}
                aria-label="重新整理 AI 用量"
                className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full cursor-pointer transition active:scale-95 hover:opacity-85 disabled:opacity-50 before:content-[''] before:absolute before:-inset-1.5"
                style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${aiUsageLoading ? 'animate-spin' : ''}`}
                />
              </button>
            ) : undefined
          }
          dismissHandleRef={activeSheetDismissRef}
          onArrowKey={(dir) =>
            setAiPage((prev) =>
              Math.max(0, Math.min(2, prev + dir)) as 0 | 1 | 2
            )
          }
          bodyClassName="flex-1 min-h-0 overflow-y-auto overscroll-contain pt-4 pb-4 text-xs"
          footer={
            <div className="space-y-2.5">
              {/* Centered 3-Dot Indicator */}
              <div className="flex items-center justify-center">
                <div
                  className="flex items-center justify-center"
                  role="tablist"
                  aria-label="AI 模型與用量分頁指示"
                >
                  {(['權限思考', '模型選擇', '用量統計'] as const).map(
                    (label, idx) => {
                      const active = aiPage === idx;
                      return (
                        <button
                          key={label}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          aria-current={active ? 'step' : undefined}
                          aria-label={`第 ${idx + 1} 頁：${label}`}
                          onClick={() => setAiPage(idx as 0 | 1 | 2)}
                          className="relative flex h-6 min-w-[22px] items-center justify-center px-1 cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-0.5"
                        >
                          <span
                            className="block h-1.5 rounded-full transition-all duration-200 motion-reduce:transition-none"
                            style={{
                              width: active ? '22px' : '6px',
                              background: active
                                ? 'var(--brand-fill)'
                                : 'var(--grabber)',
                            }}
                          />
                        </button>
                      );
                    }
                  )}
                </div>
              </div>

              {aiPage < 2 ? (
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={savingAiModels}
                    onClick={closeActiveSheet}
                    className="min-h-[44px] rounded-xl px-5 py-2.5 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                    style={{
                      background: 'var(--subtle)',
                      color: 'var(--ink)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={savingAiModels}
                    onClick={() => void handleSaveAiModels()}
                    className="btn-soft-brand min-h-[44px] flex-1 rounded-xl px-5 py-2.5 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                  >
                    {savingAiModels
                      ? '儲存中…'
                      : aiPage === 0
                        ? '儲存權限與思考'
                        : '套用模型配置'}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={closeActiveSheet}
                  className="min-h-[44px] w-full rounded-xl px-5 py-2.5 text-xs font-semibold transition cursor-pointer"
                  style={{
                    background: 'var(--subtle)',
                    color: 'var(--ink)',
                    border: '1px solid var(--border)',
                  }}
                >
                  完成
                </button>
              )}
            </div>
          }
          onClose={() => setActiveSheet(null)}
        >
          {/* Edge-to-Edge SwipePagerTrack with px-5 per page -> 40px crisp whitespace gap */}
          <SwipePagerTrack
            pageIndex={aiPage}
            pageCount={3}
            onPageChange={(idx) =>
              setAiPage(idx === 2 ? 2 : idx === 1 ? 1 : 0)
            }
            pageKeys={['ai-policy', 'ai-models', 'ai-usage']}
            adaptiveHeight
            ariaLabel="AI 模型與用量分頁內容"
            pageClassName="px-5 py-1"
            pages={[
              <div key="ai-policy" className="space-y-3.5">
                <p
                  className="rounded-xl px-3.5 py-2.5 text-[11px] font-medium leading-relaxed"
                  style={{
                    background: 'var(--brand-soft)',
                    color: 'var(--brand-text)',
                  }}
                >
                  僅套用於 Gemini 金鑰：此處權限與思考深度只影響使用 Gemini API Key 的呼叫。
                </p>

                <div
                  className="flex items-center justify-between gap-3 rounded-2xl px-4 py-3"
                  style={{
                    background: 'var(--card)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div className="min-w-0">
                    <label
                      id={aiApplyLabelId}
                      htmlFor={aiApplySwitchId}
                      className="block text-xs font-semibold cursor-pointer"
                    >
                      帶入本帳本 AI 模型設定
                    </label>
                    <p
                      className="mt-0.5 text-[11px] leading-snug"
                      style={{ color: 'var(--muted)' }}
                    >
                      開啟後全團使用 Gemini 時套用此規則；關閉時改由各成員金鑰預設執行
                    </p>
                  </div>
                  <AppleSwitch
                    id={aiApplySwitchId}
                    ariaLabelledBy={aiApplyLabelId}
                    checked={aiModels.applyToTrip !== false}
                    onChange={(next) =>
                      setAiModels((prev) => ({
                        ...prev,
                        applyToTrip: next,
                      }))
                    }
                  />
                </div>

                <div className="space-y-1.5">
                  <span
                    className="block font-semibold"
                    style={{ color: 'var(--muted)' }}
                  >
                    AI 思考程度 · 預設最低最快
                  </span>
                  <div
                    role="radiogroup"
                    aria-label="AI 思考程度"
                    className="grid grid-cols-2 gap-0.5 rounded-[14px] p-[3px] text-xs font-semibold sm:grid-cols-4"
                    style={{
                      background: 'var(--subtle)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    {THINKING_LEVEL_OPTIONS.map((opt) => {
                      const active =
                        (aiModels.thinkingLevel ?? 'off') === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() =>
                            setAiModels((prev) => ({
                              ...prev,
                              thinkingLevel: opt.id,
                            }))
                          }
                          className="relative flex h-8 items-center justify-center rounded-[11px] px-2 transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
                          style={{
                            color: active ? 'var(--ink)' : 'var(--muted)',
                          }}
                        >
                          {active && (
                            <motion.span
                              layoutId="family-thinking-pill"
                              transition={
                                reducedMotion
                                  ? { duration: 0.01 }
                                  : RAIL_SPRING
                              }
                              className="absolute inset-0 rounded-[11px] shadow-xs"
                              style={{ background: 'var(--card)' }}
                            />
                          )}
                          <span className="relative z-10">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  <p
                    className="px-0.5 text-[11px] leading-relaxed"
                    style={{ color: 'var(--muted)' }}
                  >
                    {
                      THINKING_LEVEL_OPTIONS.find(
                        (o) => o.id === (aiModels.thinkingLevel ?? 'off')
                      )?.desc
                    }
                  </p>
                </div>
              </div>,
              <div key="ai-models" className="space-y-3.5">
                <div className="space-y-1.5">
                  <span
                    className="block font-semibold"
                    style={{ color: 'var(--muted)' }}
                  >
                    Gemini 模型指派方式
                  </span>
                  <div
                    role="tablist"
                    aria-label="模型指定方式"
                    className="grid grid-cols-2 gap-0.5 rounded-[14px] p-[3px] text-xs font-semibold"
                    style={{
                      background: 'var(--subtle)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    {(
                      [
                        { id: 'unified', label: '統一指定' },
                        { id: 'per_feature', label: '按功能分開' },
                      ] as const
                    ).map((opt) => {
                      const active = aiAssignMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => {
                            setAiAssignMode(opt.id);
                            if (opt.id === 'unified') {
                              applyUnifiedModel(
                                aiModels.chat || DEFAULT_AI_MODEL_ID
                              );
                            }
                          }}
                          className="relative flex h-8 items-center justify-center rounded-[11px] transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
                          style={{
                            color: active ? 'var(--ink)' : 'var(--muted)',
                          }}
                        >
                          {active && (
                            <motion.span
                              layoutId="family-aiassign-pill"
                              transition={
                                reducedMotion
                                  ? { duration: 0.01 }
                                  : RAIL_SPRING
                              }
                              className="absolute inset-0 rounded-[11px] shadow-xs"
                              style={{ background: 'var(--card)' }}
                            />
                          )}
                          <span className="relative z-10">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {aiAssignMode === 'unified' ? (
                  <motion.div
                    key="ai-unified"
                    initial={
                      reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }
                    }
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: reducedMotion ? 0.01 : 0.14,
                      ease: APPLE_EASE,
                    }}
                  >
                    {(() => {
                      const currentVal = aiModels.chat;
                      const isPreset = AI_MODEL_PRESETS.some(
                        (p) => p.id === currentVal
                      );
                      return (
                        <div className="space-y-2">
                          <div className="space-y-1.5">
                            <label
                              htmlFor={aiUnifiedSelectId}
                              className="block font-semibold"
                              style={{ color: 'var(--muted)' }}
                            >
                              全功能共用模型
                            </label>
                            <div className="relative">
                              <select
                                id={aiUnifiedSelectId}
                                value={isPreset ? currentVal : '__custom__'}
                                onChange={(e) => {
                                  const v = e.target.value;
                                  applyUnifiedModel(v === '__custom__' ? '' : v);
                                }}
                                className="min-h-[44px] w-full appearance-none rounded-xl px-3.5 pr-9 text-xs font-semibold focus:outline-none cursor-pointer"
                                style={{
                                  background: 'var(--card)',
                                  border: '1px solid var(--border)',
                                  color: 'var(--ink)',
                                }}
                              >
                                {AI_MODEL_PRESETS.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.label}
                                  </option>
                                ))}
                                <option value="__custom__">自訂模型</option>
                              </select>
                              <ChevronDown
                                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2"
                                style={{ color: 'var(--muted)' }}
                              />
                            </div>
                          </div>
                          {!isPreset ? (
                            <div className="space-y-1">
                              <label
                                htmlFor={aiUnifiedCustomId}
                                className="block text-[11px] font-semibold"
                                style={{ color: 'var(--muted)' }}
                              >
                                自訂 Gemini 模型代號
                              </label>
                              <input
                                id={aiUnifiedCustomId}
                                type="text"
                                value={currentVal}
                                onChange={(e) =>
                                  applyUnifiedModel(e.target.value)
                                }
                                placeholder="輸入 Gemini 模型代號"
                                className="min-h-[44px] w-full rounded-xl px-3.5 py-2.5 font-mono text-xs focus:outline-none"
                                style={{
                                  background: 'var(--card)',
                                  border: '1px solid var(--border)',
                                  color: 'var(--ink)',
                                }}
                              />
                            </div>
                          ) : (
                            <p
                              className="px-0.5 font-mono text-[11px]"
                              style={{ color: 'var(--muted)' }}
                            >
                              實際代號 {currentVal}
                            </p>
                          )}
                        </div>
                      );
                    })()}
                  </motion.div>
                ) : (
                  <motion.div
                    key="ai-per-feature"
                    initial={
                      reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }
                    }
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: reducedMotion ? 0.01 : 0.14,
                      ease: APPLE_EASE,
                    }}
                    className="space-y-3"
                  >
                    {AI_FEATURE_SLOTS.map((slot) => {
                      const currentVal = aiModels[slot.key];
                      const isPreset = AI_MODEL_PRESETS.some(
                        (p) => p.id === currentVal
                      );
                      const selectId = `${aiSlotBaseId}-${slot.key}`;
                      const customInputId = `${aiSlotBaseId}-${slot.key}-custom`;
                      return (
                        <div key={slot.key} className="space-y-1.5">
                          <label
                            htmlFor={selectId}
                            className="block font-semibold"
                            style={{ color: 'var(--muted)' }}
                          >
                            {slot.label}
                          </label>
                          <div className="relative">
                            <select
                              id={selectId}
                              value={
                                isPreset
                                  ? String(currentVal ?? '')
                                  : '__custom__'
                              }
                              onChange={(e) => {
                                const v = e.target.value;
                                setAiModels((prev) => ({
                                  ...prev,
                                  [slot.key]: v === '__custom__' ? '' : v,
                                }));
                              }}
                              className="min-h-[44px] w-full appearance-none rounded-xl px-3.5 pr-9 text-xs font-semibold focus:outline-none cursor-pointer"
                              style={{
                                background: 'var(--card)',
                                border: '1px solid var(--border)',
                                color: 'var(--ink)',
                              }}
                            >
                              {AI_MODEL_PRESETS.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.label}
                                </option>
                              ))}
                              <option value="__custom__">自訂模型</option>
                            </select>
                            <ChevronDown
                              className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2"
                              style={{ color: 'var(--muted)' }}
                            />
                          </div>
                          {!isPreset && (
                            <div className="space-y-1">
                              <label htmlFor={customInputId} className="sr-only">
                                {slot.label} 自訂 Gemini 模型代號
                              </label>
                              <input
                                id={customInputId}
                                type="text"
                                value={String(currentVal ?? '')}
                                onChange={(e) =>
                                  setAiModels((prev) => ({
                                    ...prev,
                                    [slot.key]: e.target.value,
                                  }))
                                }
                                placeholder="輸入 Gemini 模型代號"
                                className="min-h-[44px] w-full rounded-xl px-3.5 py-2.5 font-mono text-xs focus:outline-none"
                                style={{
                                  background: 'var(--card)',
                                  border: '1px solid var(--border)',
                                  color: 'var(--ink)',
                                }}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </motion.div>
                )}
              </div>,
              <div key="ai-usage" className="space-y-3">
                <div className="grid grid-cols-3 gap-2 text-center">
                  {[
                    {
                      label: '呼叫次數',
                      value: String(aiUsage?.totals.calls ?? 0),
                    },
                    {
                      label: '輸入 tokens',
                      value: formatTokens(aiUsage?.totals.promptTokens ?? 0),
                    },
                    {
                      label: '輸出含思考',
                      value: formatTokens(aiUsage?.totals.outputTokens ?? 0),
                    },
                  ].map((s) => (
                    <div
                      key={s.label}
                      className="rounded-2xl px-2 py-2.5"
                      style={{
                        background: 'var(--subtle)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <p className="text-sm font-bold tabular-nums">{s.value}</p>
                      <p
                        className="mt-0.5 text-[11px]"
                        style={{ color: 'var(--muted)' }}
                      >
                        {s.label}
                      </p>
                    </div>
                  ))}
                </div>

                {aiUsageLoading && !aiUsage ? (
                  <p
                    className="rounded-2xl px-3.5 py-4 text-center text-xs"
                    style={{
                      background: 'var(--subtle)',
                      color: 'var(--muted)',
                    }}
                  >
                    載入用量統計中…
                  </p>
                ) : aiUsage && aiUsage.byModel.length > 0 ? (
                  <div className="space-y-1.5">
                    <p
                      className="px-0.5 text-[11px] font-semibold"
                      style={{ color: 'var(--muted)' }}
                    >
                      各模型呼叫明細
                    </p>
                    <ul className="space-y-1.5">
                      {aiUsage.byModel.map((m) => (
                        <li
                          key={m.model}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs"
                          style={{
                            background: 'var(--card)',
                            border: '1px solid var(--border)',
                          }}
                        >
                          <span className="font-semibold">
                            {getModelDisplayName(m.model)}
                          </span>
                          <span
                            className="text-[11px] tabular-nums shrink-0"
                            style={{ color: 'var(--muted)' }}
                          >
                            {m.calls} 次 · 入 {formatTokens(m.promptTokens)} · 出{' '}
                            {formatTokens(m.outputTokens)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p
                    className="rounded-2xl px-3.5 py-4 text-center text-xs"
                    style={{
                      background: 'var(--subtle)',
                      color: 'var(--muted)',
                    }}
                  >
                    本趟尚未產生 AI 呼叫紀錄
                  </p>
                )}

                <p
                  className="px-0.5 text-[11px] leading-relaxed"
                  style={{ color: 'var(--muted)' }}
                >
                  思考量越低越省費用且回覆越快。
                </p>
              </div>,
            ]}
          />
        </FamilySettingSheet>
      )}

      {/* Unified Modal Sheet 4: 資料與危險操作 (Owner Only) */}
      {isOwner && activeSheet === 'danger' && (
        <FamilySettingSheet
          title="資料與危險操作"
          subtitle={`${trip.name} · 高風險操作皆需 Passkey 驗證`}
          icon={<Trash2 className="h-4 w-4" />}
          iconTone="danger"
          dismissHandleRef={activeSheetDismissRef}
          onClose={() => {
            setActiveSheet(null);
            setDeleteTripOpen(false);
            setDeleteTripConfirmName('');
          }}
        >
          <div className="space-y-3 text-xs">
            {/* Action 1: 清空收據原圖 */}
            {onPurgeReceipts && (
              <div
                className="flex items-center justify-between gap-3 rounded-2xl px-4 py-3.5"
                style={{
                  background: 'var(--card)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <ImageOff
                    className="mt-0.5 h-4 w-4 shrink-0"
                    style={{ color: 'var(--warn)' }}
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">清空收據原圖</p>
                    <p
                      className="mt-0.5 text-xs leading-snug"
                      style={{ color: 'var(--muted)' }}
                    >
                      刪除本帳本所有收據圖片，保留消費金額與分帳
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    setConfirmState({
                      title: `清空「${trip.name}」的所有收據原圖？`,
                      description:
                        '此操作會永久刪除本帳本所有已上傳的收據原圖，消費金額與分帳明細不受影響。確認後需驗證 Passkey。',
                      confirmLabel: '確認清空收據',
                      confirmTone: 'danger',
                      onConfirm: onPurgeReceipts,
                    })
                  }
                  className="relative inline-flex h-8 shrink-0 items-center rounded-full px-3.5 text-xs font-semibold transition active:scale-95 cursor-pointer disabled:opacity-50 before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                  style={{
                    background: 'var(--warn-soft)',
                    color: 'var(--warn)',
                  }}
                >
                  清空
                </button>
              </div>
            )}

            {/* Action 2: 完全刪除此帳本 */}
            <div
              className="rounded-2xl overflow-hidden"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
              }}
            >
              <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <Trash2
                    className="mt-0.5 h-4 w-4 shrink-0"
                    style={{ color: 'var(--danger)' }}
                  />
                  <div className="min-w-0">
                    <p
                      className="text-sm font-semibold"
                      style={{ color: 'var(--danger)' }}
                    >
                      完全刪除此帳本
                    </p>
                    <p
                      className="mt-0.5 text-xs leading-snug"
                      style={{ color: 'var(--muted)' }}
                    >
                      永久刪除所有消費、分帳與收據，無法復原
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy || deletingTrip}
                  aria-expanded={deleteTripOpen}
                  onClick={() => {
                    setDeleteTripOpen((v) => {
                      if (v) setDeleteTripConfirmName('');
                      return !v;
                    });
                  }}
                  className="relative inline-flex h-8 shrink-0 items-center rounded-full px-3.5 text-xs font-semibold transition active:scale-95 cursor-pointer disabled:opacity-50 before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                  style={
                    deleteTripOpen
                      ? { background: 'var(--subtle)', color: 'var(--ink)' }
                      : {
                          background: 'var(--danger-soft)',
                          color: 'var(--danger)',
                        }
                  }
                >
                  {deleteTripOpen ? '取消' : '刪除'}
                </button>
              </div>

              <AnimatePresence initial={false}>
                {deleteTripOpen && (
                  <motion.div
                    initial={
                      reducedMotion ? { opacity: 0 } : { height: 0, opacity: 0 }
                    }
                    animate={
                      reducedMotion
                        ? { opacity: 1 }
                        : { height: 'auto', opacity: 1 }
                    }
                    exit={
                      reducedMotion ? { opacity: 0 } : { height: 0, opacity: 0 }
                    }
                    transition={{
                      duration: reducedMotion ? 0.01 : 0.22,
                      ease: APPLE_EASE,
                    }}
                    className="overflow-hidden"
                  >
                    <div className="px-4 pb-4">
                      <div
                        className="rounded-2xl p-3.5 space-y-2.5 ring-1 ring-[var(--danger)]/35"
                        style={{
                          background: 'var(--subtle)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        <label
                          htmlFor={deleteTripInputId}
                          className="block text-xs font-semibold leading-relaxed"
                          style={{ color: 'var(--danger)' }}
                        >
                          請輸入帳本名稱「{trip.name}」並驗證 Passkey 以確認永久刪除：
                        </label>
                        <input
                          id={deleteTripInputId}
                          type="text"
                          value={deleteTripConfirmName}
                          onChange={(e) =>
                            setDeleteTripConfirmName(e.target.value)
                          }
                          placeholder={trip.name}
                          className="min-h-[44px] w-full rounded-xl px-3.5 py-2 text-xs font-medium focus:outline-none"
                          style={{
                            background: 'var(--card)',
                            border: '1px solid var(--border)',
                            color: 'var(--ink)',
                          }}
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={deletingTrip}
                            onClick={() => {
                              setDeleteTripOpen(false);
                              setDeleteTripConfirmName('');
                            }}
                            className="min-h-[42px] flex-1 rounded-xl px-4 py-2 font-semibold transition cursor-pointer disabled:opacity-50"
                            style={{
                              background: 'var(--card)',
                              color: 'var(--ink)',
                              border: '1px solid var(--border)',
                            }}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            disabled={
                              deletingTrip ||
                              deleteTripConfirmName.trim() !== trip.name.trim()
                            }
                            onClick={async () => {
                              setDeletingTrip(true);
                              try {
                                const ok = await onEnsureStepUp();
                                if (!ok) return;
                                const res = await fetch(
                                  `/api/trips/${encodeURIComponent(trip.id)}`,
                                  { method: 'DELETE' }
                                );
                                const data = (await res.json()) as {
                                  ok?: boolean;
                                  error?: string;
                                };
                                if (!res.ok || !data.ok) {
                                  throw new Error(
                                    data.error || '刪除帳本失敗'
                                  );
                                }
                                setDeleteTripOpen(false);
                                setDeleteTripConfirmName('');
                                setActiveSheet(null);
                                await onTripDeleted(trip.id);
                              } catch (err) {
                                onNotify(
                                  err instanceof Error
                                    ? err.message
                                    : '刪除帳本失敗'
                                );
                              } finally {
                                setDeletingTrip(false);
                              }
                            }}
                            className="btn-soft-danger min-h-[42px] flex-1 rounded-xl px-4 py-2 font-semibold transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            {deletingTrip ? '驗證並刪除中…' : '確認永久刪除'}
                          </button>
                        </div>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </FamilySettingSheet>
      )}

            {/* Focused 6-Page Dot-Paginated Spotlight Sheet for Trip Creator Settings */}
      {isAdmin && spotlightState && (
        <TripSettingsSpotlightSheet
          key={`${trip.id}-${spotlightState.page}-${spotlightState.focusField ?? ''}`}
          trip={trip}
          initialPage={spotlightState.page}
          focusField={spotlightState.focusField}
          onTripUpdated={onTripUpdated}
          onNotify={onNotify}
          onClose={() => setSpotlightState(null)}
        />
      )}

      {/* QR Invite Sheet (Portal — keeps member list height clean!) */}
      {isAdmin && inviteSheetOpen && (
        <InviteQrSheet
          tripJoinPaused={tripJoinPaused}
          inviteSeconds={inviteSeconds}
          onChangeInviteSeconds={setInviteSeconds}
          inviteMaxUses={inviteMaxUses}
          onChangeInviteMaxUses={setInviteMaxUses}
          autoRefreshQr={autoRefreshQr}
          onChangeAutoRefreshQr={setAutoRefreshQr}
          latestInvite={latestInvite}
          inviteQrDataUrl={inviteQrDataUrl}
          inviteRemainingSec={inviteRemainingSec}
          busy={busy}
          dismissHandleRef={inviteSheetDismissRef}
          onGenerateInvite={() =>
            void onCreateInvite('join_trip', undefined, inviteSeconds, {
              maxUses: inviteMaxUses,
            })
          }
          onCopyInviteUrl={() => {
            if (!latestInvite) return;
            void navigator.clipboard.writeText(latestInvite.url);
            onNotify('已複製限時帳本邀請連結');
          }}
          onClearInvite={() => onClearInvite()}
          onClose={() => setInviteSheetOpen(false)}
        />
      )}

      {/* Member Overflow Action Sheet (⋯ menu with real useSheetSwipeDismiss!) */}
      {actionMenuMember && (
        <MemberMenuSheet
          member={actionMenuMember}
          isGlobalOwner={isGlobalOwner}
          busy={busy}
          deviceBindPaused={deviceBindPaused}
          forceLogoutBusy={forceLogoutBusyId === actionMenuMember.user_id}
          onRebindPasskey={(target) => {
            void onCreateInvite(
              'rebind_passkey',
              target.user_id,
              inviteSeconds
            );
          }}
          onForceLogout={(target) => {
            setConfirmState({
              title: `強制登出「${target.display_name}」的所有裝置？`,
              description:
                '將立即登出該成員目前所有已登入裝置，適合手機遺失時立即鎖定。確認後需驗證 Passkey。',
              confirmLabel: '確認強制登出',
              confirmTone: 'danger',
              onConfirm: () =>
                executeForceLogoutMember(target.user_id, target.display_name),
            });
          }}
          onRevokeMember={(target) => {
            setConfirmState({
              title: `撤銷「${target.display_name}」的帳本權限？`,
              description: isGlobalOwner
                ? '撤銷後該成員將無法再檢視或編輯此帳本，並同步登出其裝置。既有消費與分帳紀錄仍會保留。'
                : '撤銷後該成員將無法再檢視或編輯此帳本。既有消費與分帳紀錄仍會保留。',
              confirmLabel: '確認撤銷權限',
              confirmTone: 'danger',
              onConfirm: () => onMemberAction(target.user_id, 'revoke'),
            });
          }}
          onClose={() => setActionMenuMember(null)}
        />
      )}

      {/* Full Audit Log Sheet (Portal — spacious scrollable log viewer!) */}
      {isAdmin && auditModalOpen && (
        <AuditLogModal
          tripName={trip.name}
          logs={auditLogs}
          loading={auditLoading}
          onRefresh={() => void loadAuditLogs()}
          onClose={() => setAuditModalOpen(false)}
        />
      )}

      {/* Unified ConfirmDialog for all destructive/security actions */}
      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title ?? ''}
        description={confirmState?.description}
        confirmLabel={confirmState?.confirmLabel ?? '確認'}
        confirmTone={confirmState?.confirmTone ?? 'danger'}
        busy={confirmBusy || busy}
        onConfirm={() => void runConfirmedAction()}
        onCancel={() => {
          if (!confirmBusy) setConfirmState(null);
        }}
      />
    </div>
  );
}
