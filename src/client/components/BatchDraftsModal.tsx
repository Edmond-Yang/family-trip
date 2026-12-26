import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  Check,
  Edit3,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { fetchLatestFxRate } from '../lib/fx-client';
import { APPLE_EASE } from '../lib/motion';
import { useSheetSwipeDismiss } from '../lib/useSheetSwipeDismiss';
import {
  formatForeign,
  formatMemberLabel,
  formatTwd,
  inferTimezoneFromCurrency,
  normalizeDateTimeInput,
  receiptKeyToUrl,
  type ExpenseDraftPrefill,
  type TripDetail,
  type TripMember,
} from '../types';
import { AiProviderBadge } from './AiProviderBadge';
import { ConfirmDialog } from './ConfirmDialog';
import { PhotoLightbox } from './PhotoLightbox';

interface Props {
  trip: TripDetail;
  members: TripMember[];
  currentUserId: string;
  personalCashFxRate?: number | null;
  drafts: ExpenseDraftPrefill[];
  sourceLabel?: string;
  onClose: () => void;
  onDismissStart?: () => void;
  onEditOne: (draft: ExpenseDraftPrefill, index: number) => void;
  onRemoveOne: (index: number) => void;
  onSavedAll: (savedCount: number) => Promise<void>;
}

const FALLBACK_FX_TO_TWD: Record<string, number> = {
  TWD: 1,
  JPY: 0.215,
  KRW: 0.0235,
  USD: 32.5,
  EUR: 35.0,
  GBP: 41.0,
  HKD: 4.18,
  SGD: 24.2,
  THB: 0.95,
  CNY: 4.48,
  AUD: 21.2,
  CAD: 23.2,
  CHF: 36.8,
  NZD: 19.3,
  MYR: 7.3,
  VND: 0.0013,
  PHP: 0.56,
};

function computeDraftSubtotal(draft: ExpenseDraftPrefill): number {
  const splitMode = draft.splitMode ?? 'equal';
  const items = draft.items ?? [];
  if (splitMode === 'itemized' && items.length > 0) {
    return items.reduce((acc, it) => acc + Math.round(it.amountMinor || 0), 0);
  }
  return Math.max(0, Math.round(draft.subtotalMinor ?? 0));
}

function computeDraftNetMinor(draft: ExpenseDraftPrefill): number {
  const subtotal = computeDraftSubtotal(draft);
  return Math.max(
    0,
    Math.round(
      subtotal +
        (draft.taxMinor ?? 0) -
        (draft.discountMinor ?? 0) -
        (draft.taxRefundMinor ?? 0)
    )
  );
}

export function BatchDraftsModal({
  trip,
  members,
  currentUserId,
  personalCashFxRate = null,
  drafts,
  sourceLabel,
  onClose,
  onDismissStart,
  onEditOne,
  onRemoveOne,
  onSavedAll,
}: Props) {
  const titleId = useId();
  const reducedMotion = useReducedMotion();
  const [isDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 640px)').matches;
  });
  const [waapiDismissed, setWaapiDismissed] = useState(false);
  const [savingAll, setSavingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [liveFxMap, setLiveFxMap] = useState<Record<string, number>>({});
  const [lightbox, setLightbox] = useState<{
    images: string[];
    index: number;
  } | null>(null);

  const hasUnsaved = drafts.length > 0;
  const draftIdemMapRef = useRef<WeakMap<ExpenseDraftPrefill, string>>(
    new WeakMap()
  );
  function getDraftIdempotencyKey(draft: ExpenseDraftPrefill): string {
    const existing = draftIdemMapRef.current.get(draft);
    if (existing) return existing;
    const next =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `batch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    draftIdemMapRef.current.set(draft, next);
    return next;
  }
  const hasUnsavedRef = useRef(hasUnsaved);
  hasUnsavedRef.current = hasUnsaved;
  const savingAllRef = useRef(savingAll);
  savingAllRef.current = savingAll;

  const { sheetRef, backdropRef, dismiss, handleTouchProps } =
    useSheetSwipeDismiss({
      onClose,
      guarded: hasUnsaved || savingAll,
      onBeforeDismiss: () => {
        if (savingAllRef.current) return false;
        if (hasUnsavedRef.current) {
          setConfirmCloseOpen(true);
          return false;
        }
        return true;
      },
      onDismissStart: () => {
        setWaapiDismissed(true);
        onDismissStart?.();
      },
    });

  const requestCloseRef = useRef<() => void>(() => {});
  requestCloseRef.current = () => {
    if (savingAll) return;
    if (hasUnsaved) {
      setConfirmCloseOpen(true);
    } else {
      dismiss();
    }
  };

  const modalBlockedRef = useRef(false);
  modalBlockedRef.current = Boolean(lightbox) || confirmCloseOpen || savingAll;

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !modalBlockedRef.current) {
        e.preventDefault();
        e.stopPropagation();
        requestCloseRef.current();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Fetch accurate live FX rates for any non-default foreign currencies in the batch
  const nonDefaultCurrenciesKey = useMemo(() => {
    const codes = new Set<string>();
    for (const d of drafts) {
      const cur = (d.currency || trip.defaultForeignCurrency || 'JPY')
        .trim()
        .toUpperCase();
      if (cur && cur !== 'TWD' && cur !== trip.defaultForeignCurrency) {
        codes.add(cur);
      }
    }
    return Array.from(codes).sort().join(',');
  }, [drafts, trip.defaultForeignCurrency]);

  useEffect(() => {
    if (!nonDefaultCurrenciesKey) return;
    let cancelled = false;
    const codes = nonDefaultCurrenciesKey.split(',').filter(Boolean);
    void Promise.all(
      codes.map(async (code) => {
        try {
          const quote = await fetchLatestFxRate(code, 'TWD');
          if (!cancelled && quote.rate > 0) {
            setLiveFxMap((prev) =>
              prev[code] === quote.rate ? prev : { ...prev, [code]: quote.rate }
            );
          }
        } catch {
          // Offline / API error: gracefully use FALLBACK_FX_TO_TWD
        }
      })
    );
    return () => {
      cancelled = true;
    };
  }, [nonDefaultCurrenciesKey]);

  const activeMembers = useMemo(
    () => members.filter((m) => m.status === 'active'),
    [members]
  );
  const memberNameMap = useMemo(
    () => new Map(activeMembers.map((m) => [m.user_id, m.display_name])),
    [activeMembers]
  );

  const unbalancedCount = useMemo(
    () =>
      drafts.filter((d) => {
        if (d.aiMathCheck && !d.aiMathCheck.ok) return true;
        const itemsSum = (d.items ?? []).reduce(
          (acc, it) => acc + Math.round(it.amountMinor || 0),
          0
        );
        return (
          (d.items?.length ?? 0) > 0 &&
          typeof d.subtotalMinor === 'number' &&
          d.subtotalMinor > 0 &&
          Math.abs(itemsSum - Math.round(d.subtotalMinor)) > 0
        );
      }).length,
    [drafts]
  );

  function resolveDraftFxRate(
    draft: ExpenseDraftPrefill,
    overrideFxMap: Record<string, number> = liveFxMap
  ): { fxRate: number; usePersonalCashFx: boolean } {
    const cur = (draft.currency || trip.defaultForeignCurrency || 'JPY')
      .trim()
      .toUpperCase();
    const paidBy = draft.paidBy || null;
    const payerMember = activeMembers.find(
      (m) => m.user_id === (paidBy || currentUserId)
    );
    const payerTripFx =
      !trip.lockFxRate &&
      payerMember?.trip_fx_rate != null &&
      payerMember.trip_fx_rate > 0
        ? payerMember.trip_fx_rate
        : trip.defaultFxRate;

    const usePersonalCashFx =
      Boolean(draft.isCash) &&
      cur === trip.defaultForeignCurrency &&
      cur !== 'TWD' &&
      personalCashFxRate !== null &&
      personalCashFxRate > 0;

    if (usePersonalCashFx) {
      return { fxRate: personalCashFxRate!, usePersonalCashFx: true };
    }
    if (cur === 'TWD') {
      return { fxRate: 1, usePersonalCashFx: false };
    }
    if (cur === trip.defaultForeignCurrency) {
      return { fxRate: payerTripFx, usePersonalCashFx: false };
    }
    const fetched = overrideFxMap[cur];
    if (typeof fetched === 'number' && fetched > 0) {
      return { fxRate: fetched, usePersonalCashFx: false };
    }
    const fallback = FALLBACK_FX_TO_TWD[cur] ?? trip.defaultFxRate;
    return { fxRate: fallback, usePersonalCashFx: false };
  }

  async function handleSaveAll() {
    if (drafts.length === 0 || savingAll) return;
    setSavingAll(true);
    setError(null);

    const queue = [...drafts];
    const resolvedFxMap: Record<string, number> = { ...liveFxMap };
    let saved = 0;

    try {
      for (const draft of queue) {
        const cur = (draft.currency || trip.defaultForeignCurrency || 'JPY')
          .trim()
          .toUpperCase();

        // Ensure non-default foreign currency tries live FX rate before fallback
        if (
          cur !== 'TWD' &&
          cur !== trip.defaultForeignCurrency &&
          !resolvedFxMap[cur]
        ) {
          try {
            const quote = await fetchLatestFxRate(cur, 'TWD');
            if (quote.rate > 0) {
              resolvedFxMap[cur] = quote.rate;
              setLiveFxMap((prev) => ({ ...prev, [cur]: quote.rate }));
            }
          } catch {
            // Fall through to FALLBACK_FX_TO_TWD
          }
        }

        const paidBy = draft.paidBy || null;
        const payerMember = activeMembers.find(
          (m) => m.user_id === (paidBy || currentUserId)
        );
        const payerFxFeeBps =
          payerMember?.effective_fx_fee_bps ?? trip.defaultFxFeeBps;
        const payerCashbackBps =
          payerMember?.effective_cashback_bps ?? trip.defaultCashbackBps;
        const payerCashbackShared =
          payerMember?.effective_cashback_shared ?? trip.defaultCashbackShared;

        const { fxRate, usePersonalCashFx } = resolveDraftFxRate(
          draft,
          resolvedFxMap
        );

        const splitMode = draft.splitMode ?? 'equal';
        const allMemberIds = activeMembers.map((m) => m.user_id);
        const participantIds =
          draft.status === 'personal'
            ? [currentUserId]
            : draft.participantIds && draft.participantIds.length > 0
              ? draft.participantIds
              : allMemberIds;
        const items = (draft.items ?? []).map((it) => ({
          ...it,
          participantIds:
            it.participantIds && it.participantIds.length > 0
              ? it.participantIds
              : participantIds,
        }));

        const subtotalMinor = computeDraftSubtotal({
          ...draft,
          splitMode,
          items,
        });

        const missingRequired =
          subtotalMinor <= 0 ||
          !paidBy ||
          (splitMode === 'equal' && participantIds.length === 0) ||
          (splitMode === 'itemized' &&
            (items.length === 0 ||
              items.some((i) => i.participantIds.length === 0)));

        const isSelfOnly =
          activeMembers.length > 1 &&
          paidBy === currentUserId &&
          splitMode === 'equal' &&
          participantIds.length === 1 &&
          participantIds[0] === currentUserId;

        const derivedStatus =
          draft.status === 'personal' || isSelfOnly
            ? 'personal'
            : missingRequired
              ? 'pending_split'
              : 'settled_split';

        const res = await fetch(`/api/trips/${trip.id}/expenses`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: (draft.title || '消費').trim().slice(0, 80),
            merchant: draft.merchant ?? null,
            category: draft.category || trip.customCategories[0] || '餐飲',
            status: derivedStatus,
            visibility: draft.status === 'personal' ? 'private' : 'trip',
            splitMode,
            currency: cur,
            subtotalMinor,
            taxMinor: draft.taxMinor ?? 0,
            includedTaxMinor: draft.includedTaxMinor ?? 0,
            discountMinor: draft.discountMinor ?? 0,
            taxRefundMinor: draft.taxRefundMinor ?? 0,
            fxRate,
            fxSource: usePersonalCashFx ? 'cash_avg' : 'auto',
            fxFeeBps: draft.isCash || cur === 'TWD' ? 0 : payerFxFeeBps,
            cashbackBps:
              draft.isCash || cur === 'TWD' ? 0 : payerCashbackBps,
            cashbackShared: payerCashbackShared,
            paidBy,
            spentAt: normalizeDateTimeInput(draft.spentAt),
            spentTimezone:
              draft.spentTimezone || inferTimezoneFromCurrency(cur),
            note: draft.note ?? '',
            participantIds,
            items,
            receiptR2Keys: draft.receiptR2Keys ?? [],
            idempotencyKey: getDraftIdempotencyKey(draft),
          }),
        });
        if (!res.ok) {
          const errBody = (await res.json()) as { error?: string };
          throw new Error(
            errBody.error || `儲存「${draft.title || '消費'}」時失敗`
          );
        }

        saved += 1;
        // Immediately notify parent as each draft succeeds so a mid-batch failure never duplicates on retry
        onRemoveOne(0);
      }

      await onSavedAll(saved);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '批次入帳失敗';
      setError(
        saved > 0
          ? `已成功入帳 ${saved} 筆，但${msg} · 剩餘 ${queue.length - saved} 筆可重試`
          : msg
      );
    } finally {
      setSavingAll(false);
    }
  }

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Outer non-motion backdrop wrapper owned by useSheetSwipeDismiss */}
        <div
          ref={backdropRef}
          className="absolute inset-x-0 -inset-y-24"
          onClick={() => requestCloseRef.current()}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{
              opacity: 0,
              transition: {
                duration: waapiDismissed || reducedMotion ? 0.01 : 0.18,
                ease: APPLE_EASE,
              },
            }}
            transition={{
              duration: reducedMotion ? 0.01 : 0.2,
              ease: APPLE_EASE,
            }}
            className="apple-sheet-scrim h-full w-full"
          />
        </div>

        {/* Outer non-motion sheet wrapper owned by useSheetSwipeDismiss */}
        <div
          ref={sheetRef}
          className="relative z-10 flex w-full justify-center will-change-transform sm:max-w-lg md:max-w-xl"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            initial={
              reducedMotion
                ? { opacity: 0 }
                : isDesktop
                  ? { opacity: 0, scale: 0.96, y: 8 }
                  : { y: '100%' }
            }
            animate={
              reducedMotion
                ? { opacity: 1 }
                : isDesktop
                  ? { opacity: 1, scale: 1, y: 0 }
                  : { y: 0 }
            }
            exit={
              waapiDismissed || reducedMotion
                ? { opacity: 0, transition: { duration: 0.01 } }
                : isDesktop
                  ? {
                      opacity: 0,
                      scale: 0.96,
                      y: 8,
                      transition: { duration: 0.18, ease: APPLE_EASE },
                    }
                  : {
                      y: '100%',
                      transition: { duration: 0.22, ease: APPLE_EASE },
                    }
            }
            transition={{
              duration: reducedMotion ? 0.01 : 0.24,
              ease: APPLE_EASE,
            }}
            className="apple-sheet-elevated apple-bottom-sheet flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-[28px] border-t sm:max-h-[88dvh] sm:rounded-[28px] sm:border"
            style={{
              background: 'var(--sheet-surface, var(--card))',
              color: 'var(--ink)',
              borderColor: 'var(--border)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Sheet Header (damped rubber-band via useSheetSwipeDismiss when unsaved) */}
            <div
              className="shrink-0 px-5 pt-2.5 pb-2 sm:pt-4"
              {...handleTouchProps}
            >
              <div
                className="apple-sheet-grabber mb-2 sm:hidden"
                aria-hidden="true"
              />
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2">
                    <Sparkles
                      className="h-4 w-4 shrink-0"
                      style={{ color: 'var(--brand-text, var(--brand))' }}
                      aria-hidden="true"
                    />
                    <h2
                      id={titleId}
                      className="truncate text-base font-bold tracking-tight"
                    >
                      偵測到 {drafts.length} 筆消費草稿
                    </h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p
                      className="text-xs leading-snug"
                      style={{ color: 'var(--muted)' }}
                    >
                      {sourceLabel
                        ? `${sourceLabel} · 入帳前請核對金額與付款人`
                        : '入帳前請核對金額與付款人'}
                    </p>
                    <AiProviderBadge aiStatus={trip.aiStatus} />
                  </div>
                </div>
                <button
                  type="button"
                  disabled={savingAll}
                  onClick={() => requestCloseRef.current()}
                  aria-label="關閉批次草稿"
                  className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:scale-95 motion-reduce:transition-none disabled:opacity-45 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                  style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Scrollable Draft Cards */}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-2 space-y-2.5">
              {error && (
                <div
                  className="flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-xs font-medium"
                  style={{
                    background: 'var(--danger-soft)',
                    color: 'var(--danger)',
                  }}
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {unbalancedCount > 0 && (
                <div
                  className="flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-xs leading-relaxed"
                  style={{
                    background: 'var(--warn-soft)',
                    color: 'var(--warn)',
                  }}
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="tabular-nums">
                    有 {unbalancedCount} 筆草稿 AI 辨識未平帳 · 建議先點「細調這筆」核對收據總計與折扣後再入帳
                  </span>
                </div>
              )}

              {drafts.map((d, idx) => {
                const cur = (
                  d.currency ||
                  trip.defaultForeignCurrency ||
                  'JPY'
                )
                  .trim()
                  .toUpperCase();
                const hasPayer = Boolean(d.paidBy);
                const isPersonal = d.status === 'personal';
                const splitLabel = isPersonal
                  ? '私帳'
                  : d.splitMode === 'itemized'
                    ? `逐項分 ${d.items?.length ?? 0} 項`
                    : '平均分攤';
                const summaryParts = [
                  d.category || trip.customCategories[0] || '餐飲',
                  ...(hasPayer
                    ? [
                        `${formatMemberLabel(
                          d.paidBy!,
                          currentUserId,
                          memberNameMap
                        )}先付`,
                      ]
                    : []),
                  splitLabel,
                  d.isCash ? '現金' : '刷卡',
                ];

                const netMinor = computeDraftNetMinor(d);
                const { fxRate } = resolveDraftFxRate(d);
                const twdEst = Math.round(netMinor * fxRate);

                // Inline tax/discount/refund adjustments (muted text, zero badge clutter)
                const adjustParts: string[] = [];
                if ((d.taxMinor ?? 0) > 0) {
                  adjustParts.push(
                    `外加稅 +${formatForeign(cur, d.taxMinor ?? 0)}`
                  );
                }
                if ((d.includedTaxMinor ?? 0) > 0) {
                  adjustParts.push(
                    `內含稅 ${formatForeign(cur, d.includedTaxMinor ?? 0)}`
                  );
                }
                if ((d.discountMinor ?? 0) > 0) {
                  adjustParts.push(
                    `整單折 −${formatForeign(cur, d.discountMinor ?? 0)}`
                  );
                }
                if ((d.taxRefundMinor ?? 0) > 0) {
                  adjustParts.push(
                    `退稅 −${formatForeign(cur, d.taxRefundMinor ?? 0)}`
                  );
                }

                const aiCheck = d.aiMathCheck ?? null;
                const aiUnbalanced = Boolean(aiCheck && !aiCheck.ok);
                const aiMismatchAbs = aiUnbalanced
                  ? Math.abs(aiCheck!.mismatchMinor)
                  : 0;
                const itemsSum = (d.items ?? []).reduce(
                  (acc, it) => acc + Math.round(it.amountMinor || 0),
                  0
                );
                const localMismatchAbs =
                  (d.items?.length ?? 0) > 0 &&
                  typeof d.subtotalMinor === 'number' &&
                  d.subtotalMinor > 0
                    ? Math.abs(itemsSum - Math.round(d.subtotalMinor))
                    : 0;
                const effectiveMismatchAbs =
                  aiMismatchAbs > 0 ? aiMismatchAbs : localMismatchAbs;
                const hasMismatch = aiUnbalanced || localMismatchAbs > 0;
                const warningPill = hasMismatch
                  ? `AI 辨識未平帳 · 差額 ${formatForeign(
                      cur,
                      effectiveMismatchAbs
                    )}${aiCheck?.retried ? ' · 已複驗' : ''}${
                      !hasPayer && !isPersonal ? ' · 待補付款人' : ''
                    }`
                  : !hasPayer && !isPersonal
                    ? '待補付款人'
                    : netMinor <= 0
                      ? '待補金額'
                      : null;
                const warningDetail =
                  aiUnbalanced &&
                  aiCheck &&
                  aiCheck.receiptTotalMinor > 0
                    ? `算得 ${formatForeign(
                        cur,
                        aiCheck.computedNetMinor
                      )} · 收據總計 ${formatForeign(
                        cur,
                        aiCheck.receiptTotalMinor
                      )}`
                    : null;

                const receiptUrls = (d.receiptR2Keys ?? []).map((k) =>
                  receiptKeyToUrl(trip.id, k)
                );

                return (
                  <div
                    key={idx}
                    className="rounded-2xl p-3 space-y-2"
                    style={{
                      background: 'var(--subtle)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="truncate text-sm font-bold">
                          {d.title || `第 ${idx + 1} 筆消費`}
                        </p>
                        <p
                          className="text-xs leading-snug"
                          style={{ color: 'var(--muted)' }}
                        >
                          {summaryParts.join(' · ')}
                        </p>
                        {adjustParts.length > 0 && (
                          <p
                            className="text-[11px] tabular-nums leading-snug"
                            style={{ color: 'var(--muted)' }}
                          >
                            {adjustParts.join(' · ')}
                          </p>
                        )}
                      </div>

                      <div className="shrink-0 text-right tabular-nums">
                        <p className="text-sm font-bold">
                          {formatForeign(cur, netMinor)}
                        </p>
                        {cur !== 'TWD' && (
                          <p
                            className="mt-0.5 text-[11px] font-medium"
                            style={{ color: 'var(--muted)' }}
                          >
                            = {formatTwd(twdEst)}
                          </p>
                        )}
                      </div>
                    </div>

                    {warningPill && (
                      <div
                        className={
                          warningDetail
                            ? 'rounded-xl px-3 py-2 space-y-0.5'
                            : undefined
                        }
                        style={
                          warningDetail
                            ? {
                                background: 'var(--warn-soft)',
                                color: 'var(--warn)',
                              }
                            : undefined
                        }
                      >
                        {warningDetail ? (
                          <>
                            <div className="flex items-center gap-1.5 text-xs font-semibold tabular-nums">
                              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                              <span>{warningPill}</span>
                            </div>
                            <p className="pl-5 text-[11px] tabular-nums opacity-85">
                              {warningDetail}
                            </p>
                          </>
                        ) : (
                          <span
                            className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums"
                            style={{
                              background: 'var(--warn-soft)',
                              color: 'var(--warn)',
                            }}
                          >
                            <AlertCircle className="h-3 w-3 shrink-0" />
                            <span>{warningPill}</span>
                          </span>
                        )}
                      </div>
                    )}

                    {receiptUrls.length > 0 && (
                      <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                        {receiptUrls.map((url, imgIdx) => (
                          <button
                            key={url}
                            type="button"
                            aria-label={`檢視第 ${imgIdx + 1} 張收據`}
                            onClick={() =>
                              setLightbox({
                                images: receiptUrls,
                                index: imgIdx,
                              })
                            }
                            className="shrink-0 overflow-hidden rounded-xl transition hover:opacity-90 cursor-pointer"
                            style={{ border: '1px solid var(--border)' }}
                          >
                            <img
                              src={url}
                              alt={`收據 ${imgIdx + 1}`}
                              className="h-14 w-12 object-cover"
                            />
                          </button>
                        ))}
                      </div>
                    )}

                    <div
                      className="flex items-center justify-between gap-2 border-t pt-2"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      <button
                        type="button"
                        disabled={savingAll}
                        onClick={() => onRemoveOne(idx)}
                        className="relative inline-flex h-7 items-center gap-1 rounded-lg px-1.5 text-xs font-medium transition hover:opacity-80 active:scale-95 motion-reduce:transition-none disabled:opacity-45 cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1.5"
                        style={{ color: 'var(--danger)' }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>移除</span>
                      </button>
                      <button
                        type="button"
                        disabled={savingAll}
                        onClick={() =>
                          onEditOne({ ...d, fxRate }, idx)
                        }
                        className="relative inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-semibold transition hover:opacity-80 active:scale-95 motion-reduce:transition-none disabled:opacity-45 cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1.5"
                        style={{ color: 'var(--brand-text, var(--brand))' }}
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        <span>細調這筆</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Pinned Safe-Area Footer CTA */}
            <div
              className="shrink-0 border-t px-5 pt-2.5 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] sm:pb-5"
              style={{ borderColor: 'var(--border)' }}
            >
              <button
                type="button"
                disabled={savingAll || drafts.length === 0}
                onClick={() => void handleSaveAll()}
                className="btn-soft-brand inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl text-sm font-semibold transition active:scale-[0.98] motion-reduce:transition-none disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
              >
                <Check className="h-4 w-4" />
                <span>
                  {savingAll
                    ? '批次入帳中…'
                    : `一鍵全部入帳 · 共 ${drafts.length} 筆`}
                </span>
              </button>
            </div>
          </motion.div>
        </div>
      </div>

      {/* Sibling Lightbox OUTSIDE Backdrop Click Handler */}
      {lightbox && (
        <PhotoLightbox
          images={lightbox.images}
          initialIndex={lightbox.index}
          onClose={() => setLightbox(null)}
        />
      )}

      {/* Unsaved Drafts Close Guard */}
      <ConfirmDialog
        open={confirmCloseOpen}
        title={`放棄尚未入帳的 ${drafts.length} 筆草稿？`}
        description="關閉後這些收據辨識草稿將會清除，尚未入帳的項目不會保留。"
        confirmLabel="放棄並關閉"
        confirmTone="danger"
        cancelLabel="繼續檢視"
        onConfirm={() => {
          setConfirmCloseOpen(false);
          dismiss();
        }}
        onCancel={() => setConfirmCloseOpen(false)}
      />
    </>
  );
}
