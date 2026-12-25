import { useEffect, useId, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowUpRight,
  Clock,
  Image as ImageIcon,
  Lock,
  Pencil,
  Pin,
  PinOff,
  Trash2,
} from 'lucide-react';
import { APPLE_EASE } from '../lib/motion';
import {
  formatForeign,
  formatFullDateTime,
  formatMemberLabel,
  formatTimezoneLabel,
  formatTwd,
  type ExpenseRecord,
  type TripMember,
} from '../types';
import { MemberAvatar } from './MemberAvatar';

interface ExpenseQuickPeekProps {
  expense: ExpenseRecord;
  members: TripMember[];
  currentUserId: string;
  canEdit: boolean;
  onClose: () => void;
  onOpenDetail: () => void;
  onEdit: () => void;
  onTogglePin: () => void;
  onDelete: () => void;
}

function getSplitModeLabel(expense: ExpenseRecord): string {
  if (expense.status === 'pending_split') return '暫緩分攤';
  if (expense.status === 'personal' || expense.visibility === 'private') {
    return '個人私帳';
  }
  if (expense.splitMode === 'itemized') return '依品項分攤';
  if (expense.splitMode === 'shares') return '依份數比例';
  if (expense.splitMode === 'exact') return '指定金額';
  if ((expense.breakdown?.splits.length ?? 0) === 1) return '單人負擔';
  return '平均分攤';
}

export function ExpenseQuickPeek({
  expense,
  members,
  currentUserId,
  canEdit,
  onClose,
  onOpenDetail,
  onEdit,
  onTogglePin,
  onDelete,
}: ExpenseQuickPeekProps) {
  const titleId = useId();
  const reducedMotion = useReducedMotion();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const handedOffRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const frame = window.requestAnimationFrame(() => {
      cardRef.current?.focus({ preventScroll: true });
    });

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    }

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKeyDown, true);
      if (
        !handedOffRef.current &&
        (!document.activeElement ||
          document.activeElement === document.body ||
          cardRef.current?.contains(document.activeElement))
      ) {
        previousFocus?.focus?.({ preventScroll: true });
      }
    };
  }, []);

  function handleOpenDetail() {
    handedOffRef.current = true;
    onOpenDetail();
  }

  function handleEdit() {
    handedOffRef.current = true;
    onEdit();
  }

  function handleDelete() {
    handedOffRef.current = true;
    onDelete();
  }

  const memberNameMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.display_name])),
    [members]
  );
  const memberAvatarMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.avatar ?? ''])),
    [members]
  );

  const b = expense.breakdown;
  const totalBaseMinor = b?.finalBaseTotalMinor ?? 0;
  const netForeignMinor =
    b?.netForeignMinor ??
    Math.max(
      0,
      expense.subtotalMinor +
        expense.taxMinor +
        expense.tipMinor -
        expense.discountMinor -
        expense.taxRefundMinor
    );
  const mySplit = b?.splits.find((s) => s.userId === currentUserId);
  const splitCount = b?.splits.length ?? 0;
  const splitModeLabel = getSplitModeLabel(expense);
  const payerLabel = expense.paidBy
    ? `${formatMemberLabel(expense.paidBy, currentUserId, memberNameMap)} 付款`
    : '付款人待確認';

  const previewItems = expense.items.slice(0, 3);
  const remainingItemsCount = Math.max(0, expense.items.length - previewItems.length);
  const previewSplits = (b?.splits ?? []).slice(0, 4);
  const remainingSplitsCount = Math.max(
    0,
    (b?.splits.length ?? 0) - previewSplits.length
  );

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center px-5 py-6 overscroll-contain"
      onClick={onClose}
    >
      {/* Zero-blur desaturating matte backdrop */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: reducedMotion ? 0.01 : 0.16, ease: APPLE_EASE }}
        className="apple-sheet-scrim absolute inset-x-0 -inset-y-24"
      />

      <div
        ref={cardRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        className="relative z-10 flex w-full max-w-[360px] flex-col items-center outline-none"
      >
        {/* Floating iOS Peek Preview Card — tap to pop open full detail */}
        <motion.button
          type="button"
          onClick={handleOpenDetail}
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.92, y: 10 }}
          animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 6 }}
          transition={{ duration: reducedMotion ? 0.01 : 0.2, ease: APPLE_EASE }}
          className="apple-sheet-elevated w-full overflow-hidden rounded-[26px] border p-4 text-left transition active:scale-[0.99] motion-reduce:active:scale-100 cursor-pointer"
          style={{
            background: 'var(--sheet-surface, var(--card))',
            color: 'var(--ink)',
            borderColor: 'var(--border)',
          }}
        >
          {/* Meta Strip */}
          <div
            className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] font-medium tabular-nums"
            style={{ color: 'var(--muted)' }}
          >
            <span>{formatFullDateTime(expense.spentAt)}</span>
            {expense.spentTimezone && (
              <span
                className="rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none"
                style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
              >
                {formatTimezoneLabel(expense.spentTimezone)}
              </span>
            )}
            <span aria-hidden="true">·</span>
            <span>{expense.category}</span>
            {expense.isPreTrip && (
              <span
                className="rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none"
                style={{
                  background: 'var(--brand-soft)',
                  color: 'var(--brand-text, var(--brand))',
                }}
              >
                行前
              </span>
            )}
            {expense.visibility === 'private' && (
              <span
                className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none"
                style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
              >
                <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                私帳
              </span>
            )}
            {expense.status === 'pending_split' && (
              <span
                className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none"
                style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
              >
                <Clock className="h-2.5 w-2.5" aria-hidden="true" />
                待補齊
              </span>
            )}
          </div>

          {/* Title */}
          <h2
            id={titleId}
            className="mt-1.5 line-clamp-2 text-[17px] font-bold leading-snug tracking-tight"
          >
            {expense.title}
          </h2>

          {/* Hero Amount + Personal Share Band */}
          <div
            className="mt-3 flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 tabular-nums"
            style={{
              background: 'var(--subtle)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="min-w-0">
              {expense.currency === 'TWD' ? (
                <p className="text-xl font-extrabold tracking-tight leading-tight">
                  {formatTwd(totalBaseMinor)}
                </p>
              ) : (
                <>
                  <p className="text-xl font-extrabold tracking-tight leading-tight">
                    {formatForeign(expense.currency, netForeignMinor)}
                  </p>
                  <p
                    className="mt-0.5 text-xs font-semibold"
                    style={{ color: 'var(--muted)' }}
                  >
                    折合 {formatTwd(totalBaseMinor)}
                  </p>
                </>
              )}
            </div>

            {mySplit && expense.status === 'settled_split' ? (
              <div
                className="shrink-0 rounded-xl px-2.5 py-1.5 text-right"
                style={{ background: 'var(--brand-soft)' }}
              >
                <p
                  className="text-[11px] font-semibold leading-none"
                  style={{ color: 'var(--brand-text, var(--brand))' }}
                >
                  你的份額
                </p>
                <p
                  className="mt-1 text-sm font-extrabold leading-none"
                  style={{ color: 'var(--brand-text, var(--brand))' }}
                >
                  {formatTwd(mySplit.owedBaseMinor)}
                </p>
              </div>
            ) : (
              <span
                className="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold"
                style={{
                  background: 'var(--card)',
                  color: 'var(--muted)',
                  border: '1px solid var(--border)',
                }}
              >
                {splitModeLabel}
              </span>
            )}
          </div>

          {/* Payer & Split Summary */}
          <div className="mt-3 flex items-center justify-between gap-2 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              {expense.paidBy ? (
                <MemberAvatar
                  name={memberNameMap.get(expense.paidBy) || '員'}
                  avatar={memberAvatarMap.get(expense.paidBy)}
                  userId={expense.paidBy}
                  size="xs"
                />
              ) : (
                <span
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold"
                  style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
                >
                  ?
                </span>
              )}
              <span className="truncate font-semibold">{payerLabel}</span>
            </div>
            <span
              className="shrink-0 text-[11px] font-semibold tabular-nums"
              style={{ color: 'var(--muted)' }}
            >
              {splitModeLabel}
              {splitCount > 1 ? ` · ${splitCount} 人` : ''}
            </span>
          </div>

          {/* Single Focused Preview Block: Top Line Items OR Member Split Chips */}
          {previewItems.length > 0 ? (
            <div
              className="mt-2.5 space-y-1.5 border-t pt-2.5"
              style={{ borderColor: 'var(--border)' }}
            >
              {previewItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-baseline justify-between gap-2 text-xs tabular-nums"
                >
                  <span
                    className="min-w-0 flex-1 truncate font-medium"
                    style={{ color: 'var(--ink)' }}
                  >
                    {item.translatedLabel || item.label}
                  </span>
                  <span
                    className="shrink-0 font-semibold"
                    style={{ color: 'var(--muted)' }}
                  >
                    {formatForeign(expense.currency, item.amountMinor)}
                  </span>
                </div>
              ))}
              {remainingItemsCount > 0 && (
                <p
                  className="text-[11px] font-semibold"
                  style={{ color: 'var(--brand-text, var(--brand))' }}
                >
                  還有 {remainingItemsCount} 項細項
                </p>
              )}
            </div>
          ) : previewSplits.length > 0 && expense.status === 'settled_split' ? (
            <div
              className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t pt-2.5"
              style={{ borderColor: 'var(--border)' }}
            >
              {previewSplits.map((s) => (
                <span
                  key={s.userId}
                  className="inline-flex items-center gap-1 rounded-full pl-1 pr-2 py-0.5 text-[11px] font-semibold tabular-nums"
                  style={{
                    background: 'var(--subtle)',
                    color: 'var(--ink)',
                  }}
                >
                  <MemberAvatar
                    name={memberNameMap.get(s.userId) || '員'}
                    avatar={memberAvatarMap.get(s.userId)}
                    userId={s.userId}
                    size="xs"
                  />
                  <span>
                    {formatMemberLabel(s.userId, currentUserId, memberNameMap)}
                  </span>
                  <span style={{ color: 'var(--muted)' }}>
                    {formatTwd(s.owedBaseMinor)}
                  </span>
                </span>
              ))}
              {remainingSplitsCount > 0 && (
                <span
                  className="text-[11px] font-semibold"
                  style={{ color: 'var(--muted)' }}
                >
                  +{remainingSplitsCount} 人
                </span>
              )}
            </div>
          ) : null}

          {/* Compact Receipt / Note Footer + Tap to Pop Hint */}
          {(expense.receiptR2Keys.length > 0 || expense.note.trim()) && (
            <div
              className="mt-2.5 flex items-center gap-2 border-t pt-2 text-[11px]"
              style={{
                borderColor: 'var(--border)',
                color: 'var(--muted)',
              }}
            >
              {expense.receiptR2Keys.length > 0 && (
                <span className="inline-flex shrink-0 items-center gap-1 font-semibold">
                  <ImageIcon className="h-3 w-3" aria-hidden="true" />
                  附 {expense.receiptR2Keys.length} 張收據
                </span>
              )}
              {expense.note.trim() && (
                <span className="min-w-0 flex-1 truncate">
                  {expense.receiptR2Keys.length > 0 ? '· ' : ''}
                  {expense.note.trim()}
                </span>
              )}
            </div>
          )}
        </motion.button>

        {/* Detached iOS Context Action Menu */}
        <motion.div
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: -4 }}
          animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: -4 }}
          transition={{
            duration: reducedMotion ? 0.01 : 0.18,
            delay: reducedMotion ? 0 : 0.03,
            ease: APPLE_EASE,
          }}
          className="apple-sheet-elevated mt-2.5 w-[240px] overflow-hidden rounded-[20px] border divide-y divide-[var(--border)]"
          style={{
            background: 'var(--sheet-surface, var(--card))',
            borderColor: 'var(--border)',
          }}
        >
          <button
            type="button"
            onClick={handleOpenDetail}
            className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-[13px] font-semibold transition active:bg-[var(--subtle)] cursor-pointer"
            style={{ color: 'var(--ink)' }}
          >
            <span>查看完整詳情</span>
            <ArrowUpRight className="h-4 w-4 shrink-0" style={{ color: 'var(--muted)' }} />
          </button>

          {canEdit && (
            <>
              <button
                type="button"
                onClick={handleEdit}
                className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-[13px] font-semibold transition active:bg-[var(--subtle)] cursor-pointer"
                style={{ color: 'var(--ink)' }}
              >
                <span>編輯消費</span>
                <Pencil className="h-4 w-4 shrink-0" style={{ color: 'var(--muted)' }} />
              </button>

              <button
                type="button"
                onClick={onTogglePin}
                className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-[13px] font-semibold transition active:bg-[var(--subtle)] cursor-pointer"
                style={{ color: 'var(--ink)' }}
              >
                <span>{expense.isPinned ? '取消置頂' : '置頂消費'}</span>
                {expense.isPinned ? (
                  <PinOff className="h-4 w-4 shrink-0" style={{ color: 'var(--muted)' }} />
                ) : (
                  <Pin className="h-4 w-4 shrink-0" style={{ color: 'var(--muted)' }} />
                )}
              </button>

              <button
                type="button"
                onClick={handleDelete}
                className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-[13px] font-semibold transition active:bg-[var(--danger-soft)] cursor-pointer"
                style={{ color: 'var(--danger)' }}
              >
                <span>刪除消費</span>
                <Trash2 className="h-4 w-4 shrink-0" />
              </button>
            </>
          )}
        </motion.div>
      </div>
    </div>,
    document.body
  );
}
