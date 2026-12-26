import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  Loader2,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { APPLE_EASE, TAP_SPRING } from '../lib/motion';
import { useSheetSwipeDismiss } from '../lib/useSheetSwipeDismiss';
import {
  formatForeign,
  formatMemberLabel,
  formatTwd,
  type ExpenseRecord,
  type ProposedExpenseEdit,
  type TripMember,
} from '../types';
import { MemberAvatar } from './MemberAvatar';

interface Props {
  proposal: ProposedExpenseEdit;
  members: TripMember[];
  currentUserId: string;
  onClose: () => void;
  onDismissStart?: () => void;
  onConfirmApply: (proposal: ProposedExpenseEdit) => Promise<void>;
  onOpenFullEditor: (proposal: ProposedExpenseEdit) => void;
}

interface ScalarDiffItem {
  key: string;
  label: string;
  beforeNode: ReactNode;
  afterNode: ReactNode;
}

interface ItemDiffEntry {
  id: string;
  kind: 'added' | 'removed' | 'modified';
  label: string;
  beforeSummary?: string;
  afterSummary?: string;
}

interface MemberImpactEntry {
  userId: string;
  name: string;
  avatar: string;
  beforeTwd: number;
  afterTwd: number;
  deltaTwd: number;
}

function formatSpentAtDisplay(raw: string): string {
  const cleaned = (raw || '').trim().replace('T', ' ');
  const m = cleaned.match(/^(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{2}:\d{2}))?/);
  if (!m) return cleaned || '未設定';
  const [, yyyy, mm, dd, hhmm] = m;
  return hhmm ? `${yyyy}/${mm}/${dd} ${hhmm}` : `${yyyy}/${mm}/${dd}`;
}

function formatStatusLabel(exp: ExpenseRecord): string {
  if (exp.status === 'personal' || exp.visibility === 'private') {
    return '個人私帳';
  }
  if (exp.status === 'pending_split') {
    return '待分帳';
  }
  return '群組已分帳';
}

function formatSplitModeSummary(
  exp: ExpenseRecord,
  currentUserId: string,
  memberNameMap: Map<string, string>
): string {
  if (exp.status === 'personal' || exp.visibility === 'private') {
    return '僅算個人 · 不列入公帳';
  }
  if (exp.status === 'pending_split') {
    return '先記金額 · 稍後再分攤';
  }
  const labelOf = (uid: string) =>
    formatMemberLabel(uid, currentUserId, memberNameMap);

  if (exp.splitMode === 'itemized') {
    const union = new Set<string>();
    for (const it of exp.items) {
      for (const uid of it.participantIds) union.add(uid);
    }
    const names = Array.from(union).map(labelOf);
    return `逐項分帳${names.length > 0 ? ` · ${names.join('、')}` : ''}`;
  }
  if (exp.splitMode === 'shares') {
    const parts = Object.entries(exp.shares || {})
      .filter(([, w]) => Number(w) > 0)
      .map(([uid, w]) => `${labelOf(uid)} ${w}份`);
    return `比例份數${parts.length > 0 ? ` · ${parts.join('、')}` : ''}`;
  }
  if (exp.splitMode === 'exact') {
    const parts = Object.entries(exp.exactForeignAmounts || {})
      .filter(([, amt]) => Number(amt) > 0)
      .map(([uid, amt]) => `${labelOf(uid)} ${formatForeign(exp.currency, amt)}`);
    return `指定金額${parts.length > 0 ? ` · ${parts.join('、')}` : ''}`;
  }
  const names = (exp.participantIds || []).map(labelOf);
  return `平均分攤${names.length > 0 ? ` · ${names.join('、')}` : ''}`;
}

function computeNetForeign(exp: ExpenseRecord): number {
  if (exp.breakdown) return exp.breakdown.netForeignMinor;
  return Math.max(
    0,
    exp.subtotalMinor +
      exp.taxMinor +
      exp.tipMinor -
      exp.discountMinor -
      exp.taxRefundMinor
  );
}

function computeFinalTwd(exp: ExpenseRecord): number {
  if (exp.breakdown) return exp.breakdown.finalBaseTotalMinor;
  const net = computeNetForeign(exp);
  if (exp.overrideBaseTotalMinor !== null) return exp.overrideBaseTotalMinor;
  if (exp.actualBaseBeforeFeeMinor !== null) return exp.actualBaseBeforeFeeMinor;
  return exp.currency === 'TWD' ? net : Math.round(net * exp.fxRate);
}

export function AiExpenseEditConfirmModal({
  proposal,
  members,
  currentUserId,
  onClose,
  onDismissStart,
  onConfirmApply,
  onOpenFullEditor,
}: Props) {
  const titleId = useId();
  const reducedMotion = Boolean(useReducedMotion());
  const [isDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 640px)').matches;
  });
  const [waapiDismissed, setWaapiDismissed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const pendingPostCloseRef = useRef<(() => void) | null>(null);

  const { sheetRef, backdropRef, dismiss, handleTouchProps } =
    useSheetSwipeDismiss({
      onClose: () => {
        onClose();
        const post = pendingPostCloseRef.current;
        pendingPostCloseRef.current = null;
        post?.();
      },
      onDismissStart: () => {
        setWaapiDismissed(true);
        if (!pendingPostCloseRef.current) {
          onDismissStart?.();
        }
      },
    });

  const savingRef = useRef(saving);
  savingRef.current = saving;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (!savingRef.current) dismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [dismiss]);

  const memberNameMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.display_name])),
    [members]
  );
  const memberAvatarMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.avatar ?? ''])),
    [members]
  );

  const { before, after } = proposal;

  const renderPayerBadge = (exp: ExpenseRecord) => {
    const uid =
      exp.status === 'personal' || exp.visibility === 'private'
        ? exp.createdBy
        : exp.paidBy;
    if (!uid) {
      return <span className="font-semibold">待確認</span>;
    }
    const label = formatMemberLabel(uid, currentUserId, memberNameMap);
    const rawName = memberNameMap.get(uid) ?? label;
    const avatar = memberAvatarMap.get(uid) ?? '';
    return (
      <span className="inline-flex items-center gap-1.5 font-semibold">
        <MemberAvatar name={rawName} avatar={avatar} size="xs" />
        <span>{label}</span>
      </span>
    );
  };

  const scalarDiffs = useMemo<ScalarDiffItem[]>(() => {
    const diffs: ScalarDiffItem[] = [];

    if (before.title.trim() !== after.title.trim()) {
      diffs.push({
        key: 'title',
        label: '店名／消費標題',
        beforeNode: before.title,
        afterNode: after.title,
      });
    }

    if (before.category !== after.category) {
      diffs.push({
        key: 'category',
        label: '消費分類',
        beforeNode: before.category,
        afterNode: after.category,
      });
    }

    if (before.spentAt !== after.spentAt) {
      diffs.push({
        key: 'spentAt',
        label: '消費時間',
        beforeNode: formatSpentAtDisplay(before.spentAt),
        afterNode: formatSpentAtDisplay(after.spentAt),
      });
    }

    const beforeStatusLabel = formatStatusLabel(before);
    const afterStatusLabel = formatStatusLabel(after);
    if (beforeStatusLabel !== afterStatusLabel) {
      diffs.push({
        key: 'status',
        label: '帳目類型',
        beforeNode: beforeStatusLabel,
        afterNode: afterStatusLabel,
      });
    }

    const beforeEffectivePayer =
      before.status === 'personal' || before.visibility === 'private'
        ? before.createdBy
        : before.paidBy;
    const afterEffectivePayer =
      after.status === 'personal' || after.visibility === 'private'
        ? after.createdBy
        : after.paidBy;
    if (beforeEffectivePayer !== afterEffectivePayer) {
      diffs.push({
        key: 'paidBy',
        label: '先付款人',
        beforeNode: renderPayerBadge(before),
        afterNode: renderPayerBadge(after),
      });
    }

    const beforeNet = computeNetForeign(before);
    const afterNet = computeNetForeign(after);
    const beforeTwd = computeFinalTwd(before);
    const afterTwd = computeFinalTwd(after);
    if (
      before.currency !== after.currency ||
      beforeNet !== afterNet ||
      beforeTwd !== afterTwd
    ) {
      const fmtAmt = (exp: ExpenseRecord, net: number, twd: number) =>
        exp.currency === 'TWD'
          ? formatTwd(twd)
          : `${formatForeign(exp.currency, net)} · ${formatTwd(twd)}`;
      diffs.push({
        key: 'amount',
        label: '消費淨額',
        beforeNode: fmtAmt(before, beforeNet, beforeTwd),
        afterNode: fmtAmt(after, afterNet, afterTwd),
      });
    }

    if (before.taxMinor !== after.taxMinor) {
      diffs.push({
        key: 'tax',
        label: '外加稅額',
        beforeNode: formatForeign(before.currency, before.taxMinor),
        afterNode: formatForeign(after.currency, after.taxMinor),
      });
    }

    if (before.discountMinor !== after.discountMinor) {
      diffs.push({
        key: 'discount',
        label: '折扣折抵',
        beforeNode: formatForeign(before.currency, before.discountMinor),
        afterNode: formatForeign(after.currency, after.discountMinor),
      });
    }

    if (before.taxRefundMinor !== after.taxRefundMinor) {
      diffs.push({
        key: 'taxRefund',
        label: '免稅／退稅',
        beforeNode: formatForeign(before.currency, before.taxRefundMinor),
        afterNode: formatForeign(after.currency, after.taxRefundMinor),
      });
    }

    if (
      Math.abs(before.fxRate - after.fxRate) > 1e-6 &&
      after.currency !== 'TWD'
    ) {
      diffs.push({
        key: 'fxRate',
        label: '換算匯率',
        beforeNode: `1 ${before.currency} = NT$${before.fxRate}`,
        afterNode: `1 ${after.currency} = NT$${after.fxRate}`,
      });
    }

    if (before.actualBaseBeforeFeeMinor !== after.actualBaseBeforeFeeMinor) {
      diffs.push({
        key: 'actualBillTwd',
        label: '實刷台幣金額',
        beforeNode:
          before.actualBaseBeforeFeeMinor !== null
            ? formatTwd(before.actualBaseBeforeFeeMinor)
            : '依匯率試算',
        afterNode:
          after.actualBaseBeforeFeeMinor !== null
            ? formatTwd(after.actualBaseBeforeFeeMinor)
            : '依匯率試算',
      });
    }

    const beforeSplitText = formatSplitModeSummary(
      before,
      currentUserId,
      memberNameMap
    );
    const afterSplitText = formatSplitModeSummary(
      after,
      currentUserId,
      memberNameMap
    );
    if (beforeSplitText !== afterSplitText) {
      diffs.push({
        key: 'split',
        label: '分攤規則與對象',
        beforeNode: beforeSplitText,
        afterNode: afterSplitText,
      });
    }

    return diffs;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [before, after, currentUserId, memberNameMap, memberAvatarMap]);

  const itemDiffs = useMemo<ItemDiffEntry[]>(() => {
    const beforeMap = new Map(before.items.map((it) => [it.id, it]));
    const afterMap = new Map(after.items.map((it) => [it.id, it]));
    const out: ItemDiffEntry[] = [];

    const fmtItemSummary = (
      exp: ExpenseRecord,
      item: ExpenseRecord['items'][number]
    ) => {
      const price = formatForeign(exp.currency, item.amountMinor);
      if (exp.splitMode !== 'itemized' || item.participantIds.length === 0) {
        return price;
      }
      const names = item.participantIds.map((uid) =>
        formatMemberLabel(uid, currentUserId, memberNameMap)
      );
      return `${price} · ${names.join('、')}`;
    };

    for (const bItem of before.items) {
      const aItem = afterMap.get(bItem.id);
      const bTitle = (bItem.translatedLabel || bItem.label || '品項').trim();
      if (!aItem) {
        out.push({
          id: bItem.id,
          kind: 'removed',
          label: bTitle,
          beforeSummary: fmtItemSummary(before, bItem),
        });
        continue;
      }
      const aTitle = (aItem.translatedLabel || aItem.label || '品項').trim();
      const bPids = [...bItem.participantIds].sort().join(',');
      const aPids = [...aItem.participantIds].sort().join(',');
      const needShowAssign =
        before.splitMode === 'itemized' || after.splitMode === 'itemized';
      if (
        bTitle !== aTitle ||
        bItem.amountMinor !== aItem.amountMinor ||
        (needShowAssign && bPids !== aPids)
      ) {
        out.push({
          id: bItem.id,
          kind: 'modified',
          label: bTitle === aTitle ? aTitle : `${bTitle} → ${aTitle}`,
          beforeSummary: fmtItemSummary(before, bItem),
          afterSummary: fmtItemSummary(after, aItem),
        });
      }
    }

    for (const aItem of after.items) {
      if (!beforeMap.has(aItem.id)) {
        const aTitle = (aItem.translatedLabel || aItem.label || '新品項').trim();
        out.push({
          id: aItem.id,
          kind: 'added',
          label: aTitle,
          afterSummary: fmtItemSummary(after, aItem),
        });
      }
    }

    return out;
  }, [before, after, currentUserId, memberNameMap]);

  const memberImpacts = useMemo<MemberImpactEntry[]>(() => {
    const bSplits = new Map(
      (before.breakdown?.splits ?? []).map((s) => [
        s.userId,
        s.owedBaseMinor,
      ])
    );
    const aSplits = new Map(
      (after.breakdown?.splits ?? []).map((s) => [
        s.userId,
        s.owedBaseMinor,
      ])
    );
    const allIds = Array.from(
      new Set([...bSplits.keys(), ...aSplits.keys()])
    );
    const entries: MemberImpactEntry[] = [];
    for (const uid of allIds) {
      const bVal = bSplits.get(uid) ?? 0;
      const aVal = aSplits.get(uid) ?? 0;
      if (bVal === aVal) continue;
      const rawName = memberNameMap.get(uid) ?? '成員';
      entries.push({
        userId: uid,
        name: formatMemberLabel(uid, currentUserId, memberNameMap),
        avatar: memberAvatarMap.get(uid) ?? '',
        beforeTwd: bVal,
        afterTwd: aVal,
        deltaTwd: aVal - bVal,
      });
      void rawName;
    }
    return entries;
  }, [before, after, currentUserId, memberNameMap, memberAvatarMap]);

  async function handleConfirm() {
    if (saving) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await onConfirmApply(proposal);
      dismiss();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : '套用修改失敗，請稍後再試'
      );
      setSaving(false);
    }
  }

  function handleOpenEditor() {
    if (saving) return;
    pendingPostCloseRef.current = () => onOpenFullEditor(proposal);
    dismiss();
  }

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[75] flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
      onClick={(e) => e.stopPropagation()}
    >
      <div
        ref={backdropRef}
        className="absolute inset-x-0 -inset-y-24"
        onClick={() => {
          if (!saving) dismiss();
        }}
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
          transition={{ duration: reducedMotion ? 0.01 : 0.2, ease: APPLE_EASE }}
          className="h-full w-full apple-sheet-scrim"
        />
      </div>

      <div
        ref={sheetRef}
        className="relative z-10 flex w-full justify-center will-change-transform sm:max-w-lg"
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
            duration: reducedMotion ? 0.01 : 0.26,
            ease: APPLE_EASE,
          }}
          className="apple-sheet-elevated apple-bottom-sheet flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-[28px] border border-b-0 sm:rounded-3xl sm:border-b"
          style={{
            background: 'var(--sheet-surface)',
            color: 'var(--ink)',
            borderColor: 'var(--border)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Grabber & Header */}
          <div
            {...handleTouchProps}
            className="shrink-0 touch-none px-5 pt-2.5 pb-2.5 sm:pt-4"
          >
            <div
              className="flex justify-center pb-2.5 sm:hidden"
              aria-hidden="true"
            >
              <div className="apple-sheet-grabber" />
            </div>
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex min-w-0 items-start gap-2.5">
                <span
                  className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                  style={{
                    background: 'var(--brand-soft)',
                    color: 'var(--brand-text)',
                  }}
                >
                  <Sparkles className="h-4 w-4" />
                </span>
                <div className="min-w-0 space-y-0.5">
                  <h2 id={titleId} className="text-base font-bold tracking-tight">
                    確認修改內容
                  </h2>
                  <p
                    className="text-xs leading-snug"
                    style={{ color: 'var(--muted)' }}
                  >
                    核對下方「修改前 → 修改後」差異，按確認後才會寫入帳本
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="關閉預覽"
                disabled={saving}
                onClick={dismiss}
                className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full disabled:opacity-45 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Scrollable Before / After Comparison Body */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-2 space-y-3">
            {/* Target Expense Summary Pill */}
            <div
              className="rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2"
              style={{
                background: 'var(--subtle)',
                border: '1px solid var(--border)',
              }}
            >
              <div className="min-w-0">
                <p
                  className="text-[11px] font-semibold tabular-nums"
                  style={{ color: 'var(--muted)' }}
                >
                  {formatSpentAtDisplay(before.spentAt)} · {before.category}
                </p>
                <p className="truncate text-sm font-bold">{before.title}</p>
              </div>
              <span
                className="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold"
                style={{
                  background: 'var(--brand-soft)',
                  color: 'var(--brand-text)',
                }}
              >
                {proposal.summary}
              </span>
            </div>

            {/* Changed Scalar Fields: Explicit Before -> After Cards */}
            {scalarDiffs.length > 0 && (
              <div className="space-y-2">
                {scalarDiffs.map((diff) => (
                  <div
                    key={diff.key}
                    className="rounded-2xl p-3 space-y-1.5"
                    style={{
                      background: 'var(--card)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <p
                      className="text-[11px] font-bold tracking-wide"
                      style={{ color: 'var(--muted)' }}
                    >
                      {diff.label}
                    </p>
                    <div className="grid grid-cols-[1fr_auto_1fr] items-stretch gap-2">
                      <div
                        className="rounded-xl px-2.5 py-2 space-y-0.5 min-w-0"
                        style={{ background: 'var(--subtle)' }}
                      >
                        <span
                          className="block text-[10px] font-bold"
                          style={{ color: 'var(--muted)' }}
                        >
                          修改前
                        </span>
                        <div
                          className="text-xs leading-snug break-words"
                          style={{ color: 'var(--muted)' }}
                        >
                          {typeof diff.beforeNode === 'string' ? (
                            <span className="line-through">{diff.beforeNode}</span>
                          ) : (
                            diff.beforeNode
                          )}
                        </div>
                      </div>

                      <div
                        className="flex items-center justify-center"
                        style={{ color: 'var(--brand-text)' }}
                        aria-hidden="true"
                      >
                        <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                      </div>

                      <div
                        className="rounded-xl px-2.5 py-2 space-y-0.5 min-w-0"
                        style={{
                          background: 'var(--brand-soft)',
                          border:
                            '1px solid color-mix(in srgb, var(--brand) 30%, var(--border))',
                        }}
                      >
                        <span
                          className="block text-[10px] font-bold"
                          style={{ color: 'var(--brand-text)' }}
                        >
                          修改後
                        </span>
                        <div
                          className="text-xs font-bold leading-snug break-words"
                          style={{ color: 'var(--ink)' }}
                        >
                          {diff.afterNode}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Line Item Changes */}
            {itemDiffs.length > 0 && (
              <div
                className="rounded-2xl p-3 space-y-2"
                style={{
                  background: 'var(--card)',
                  border: '1px solid var(--border)',
                }}
              >
                <p
                  className="text-[11px] font-bold tracking-wide"
                  style={{ color: 'var(--muted)' }}
                >
                  品項明細變更 · {itemDiffs.length} 項
                </p>
                <div className="space-y-1.5">
                  {itemDiffs.map((it) => (
                    <div
                      key={it.id}
                      className="rounded-xl px-2.5 py-2 space-y-1 text-xs"
                      style={{ background: 'var(--subtle)' }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold truncate">{it.label}</span>
                        <span
                          className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold"
                          style={
                            it.kind === 'added'
                              ? {
                                  background: 'var(--brand-soft)',
                                  color: 'var(--brand-text)',
                                }
                              : it.kind === 'removed'
                                ? {
                                    background: 'var(--danger-soft)',
                                    color: 'var(--danger)',
                                  }
                                : {
                                    background: 'var(--card)',
                                    color: 'var(--brand-text)',
                                  }
                          }
                        >
                          {it.kind === 'added'
                            ? '+ 新增品項'
                            : it.kind === 'removed'
                              ? '− 移除品項'
                              : '修改品項'}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
                        {it.beforeSummary && (
                          <span
                            className="line-through"
                            style={{ color: 'var(--muted)' }}
                          >
                            修改前：{it.beforeSummary}
                          </span>
                        )}
                        {it.beforeSummary && it.afterSummary && (
                          <ArrowRight
                            className="h-3 w-3 shrink-0"
                            style={{ color: 'var(--brand-text)' }}
                          />
                        )}
                        {it.afterSummary && (
                          <span
                            className="font-bold"
                            style={{ color: 'var(--brand-text)' }}
                          >
                            修改後：{it.afterSummary}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Per-Member Split Impact (Before vs After TWD Share) */}
            {memberImpacts.length > 0 && (
              <div
                className="rounded-2xl p-3 space-y-2"
                style={{
                  background: 'var(--card)',
                  border: '1px solid var(--border)',
                }}
              >
                <p
                  className="text-[11px] font-bold tracking-wide"
                  style={{ color: 'var(--muted)' }}
                >
                  每人分攤金額變化
                </p>
                <div className="divide-y divide-[var(--border)]">
                  {memberImpacts.map((imp) => {
                    const rawMemberName =
                      memberNameMap.get(imp.userId) ?? imp.name;
                    return (
                      <div
                        key={imp.userId}
                        className="flex items-center justify-between gap-2 py-1.5 first:pt-0 last:pb-0 text-xs tabular-nums"
                      >
                        <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold">
                          <MemberAvatar
                            name={rawMemberName}
                            avatar={imp.avatar}
                            size="xs"
                          />
                          <span className="truncate">{imp.name}</span>
                        </span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <span
                            className="line-through"
                            style={{ color: 'var(--muted)' }}
                          >
                            {formatTwd(imp.beforeTwd)}
                          </span>
                          <ArrowRight
                            className="h-3 w-3 shrink-0"
                            style={{ color: 'var(--brand-text)' }}
                          />
                          <span className="font-bold">
                            {formatTwd(imp.afterTwd)}
                          </span>
                          <span
                            className="rounded-full px-1.5 py-0.5 text-[10px] font-bold"
                            style={
                              imp.deltaTwd > 0
                                ? {
                                    background: 'var(--brand-soft)',
                                    color: 'var(--brand-text)',
                                  }
                                : {
                                    background: 'var(--subtle)',
                                    color: 'var(--muted)',
                                  }
                            }
                          >
                            {imp.deltaTwd > 0
                              ? `+${formatTwd(imp.deltaTwd)}`
                              : `−${formatTwd(Math.abs(imp.deltaTwd))}`}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Inline Error Alert */}
            <AnimatePresence>
              {errorMsg && (
                <motion.div
                  role="alert"
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="flex items-start gap-2 rounded-2xl px-3.5 py-2.5 text-xs"
                  style={{
                    background: 'var(--danger-soft)',
                    border: '1px solid var(--danger)',
                    color: 'var(--danger)',
                  }}
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="leading-snug font-medium">{errorMsg}</span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Sticky Confirmation Footer */}
          <div
            className="shrink-0 border-t px-5 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.9rem)] sm:pb-4 space-y-2"
            style={{ borderColor: 'var(--border)' }}
          >
            <motion.button
              type="button"
              whileTap={TAP_SPRING}
              disabled={saving}
              onClick={() => void handleConfirm()}
              className="btn-soft-brand flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl text-sm font-semibold transition disabled:opacity-50 cursor-pointer"
            >
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>正在套用修改…</span>
                </>
              ) : (
                <>
                  <Check className="h-4 w-4" />
                  <span>確認套用修改</span>
                </>
              )}
            </motion.button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={dismiss}
                className="min-h-[40px] rounded-xl px-3 text-xs font-semibold transition hover:opacity-85 disabled:opacity-45 cursor-pointer"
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
                disabled={saving}
                onClick={handleOpenEditor}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition hover:opacity-85 disabled:opacity-45 cursor-pointer"
                style={{
                  background: 'var(--card)',
                  color: 'var(--brand-text)',
                  border: '1px solid var(--border)',
                }}
              >
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                <span>進階編輯微調</span>
              </button>
            </div>
          </div>
        </motion.div>
      </div>
    </div>,
    document.body
  );
}
