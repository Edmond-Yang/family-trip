import { useRef, useState } from 'react';
import {
  ChevronRight,
  Image as ImageIcon,
  Lock,
  Pin,
  PinOff,
  Trash2,
} from 'lucide-react';
import {
  formatForeign,
  formatMemberLabel,
  formatShortDateTime,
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
  onOpen: () => void;
  onTogglePin: () => void;
  onDelete: () => void;
}

const ACTION_WIDTH = 84;
const SNAP_THRESHOLD = 42;
const FULL_PIN_THRESHOLD = 80;

export function SwipeableExpenseRow({
  expense,
  currentUserId,
  memberNameMap,
  memberAvatarMap,
  elderFont,
  variant,
  onOpen,
  onTogglePin,
  onDelete,
}: Props) {
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);

  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const startOffsetRef = useRef(0);
  const axisRef = useRef<'none' | 'x' | 'y'>('none');
  const didSwipeRef = useRef(false);

  function clampOffset(val: number) {
    return Math.max(-ACTION_WIDTH - 12, Math.min(ACTION_WIDTH + 12, val));
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    // Only handle primary button or touch
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // Ignore clicks starting on desktop inline action buttons
    if ((e.target as HTMLElement).closest('button[data-row-action="true"]')) {
      return;
    }
    startXRef.current = e.clientX;
    startYRef.current = e.clientY;
    startOffsetRef.current = offsetX;
    axisRef.current = 'none';
    didSwipeRef.current = false;
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'mouse' && e.buttons !== 1) return;
    const dx = e.clientX - startXRef.current;
    const dy = e.clientY - startYRef.current;

    if (axisRef.current === 'none') {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.15) {
        axisRef.current = 'x';
        didSwipeRef.current = true;
        setDragging(true);
      } else {
        axisRef.current = 'y';
        return;
      }
    }

    if (axisRef.current === 'x') {
      setOffsetX(clampOffset(startOffsetRef.current + dx));
    }
  }

  function finishDrag() {
    if (axisRef.current !== 'x') {
      axisRef.current = 'none';
      return;
    }
    axisRef.current = 'none';
    setDragging(false);

    if (offsetX >= FULL_PIN_THRESHOLD) {
      setOffsetX(0);
      onTogglePin();
      return;
    }
    if (offsetX >= SNAP_THRESHOLD) {
      setOffsetX(ACTION_WIDTH);
      return;
    }
    if (offsetX <= -SNAP_THRESHOLD) {
      setOffsetX(-ACTION_WIDTH);
      return;
    }
    setOffsetX(0);
  }

  function handleRowClick() {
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

  const textMain = elderFont ? 'text-base' : 'text-sm';
  const payerText = expense.paidBy
    ? `${formatMemberLabel(expense.paidBy, currentUserId, memberNameMap)}付的`
    : '待確認';
  const isPending = variant === 'pending';

  const pendingReason = (() => {
    if (!isPending) return null;
    const missing: string[] = [];
    if (expense.subtotalMinor <= 0) missing.push('缺金額');
    if (!expense.paidBy) missing.push('缺誰付');
    if (expense.splitMode === 'equal') {
      if (expense.participantIds.length === 0) missing.push('未選分攤人');
    } else if (expense.splitMode === 'shares') {
      const sumW = Object.values(expense.shares ?? {}).reduce((a, b) => a + b, 0);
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

  const splitSummaryTag =
    expense.status === 'personal'
      ? null
      : expense.splitMode === 'itemized'
        ? `按項目 ${expense.items.length} 項`
        : expense.splitMode === 'shares'
          ? '按份數分攤'
          : expense.splitMode === 'exact'
            ? '指定金額'
            : expense.participantIds.length === 1 &&
                expense.participantIds[0] === expense.paidBy
              ? '個人'
              : expense.participantIds.length > 0
                ? `${expense.participantIds.length} 人平分`
                : null;

  const dateTimeLabel = formatShortDateTime(expense.spentAt);

  return (
    <div
      className={`group relative overflow-hidden select-none ${
        isPending ? 'rounded-2xl' : ''
      }`}
      style={
        isPending
          ? { border: '1px solid var(--border)' }
          : { borderColor: 'var(--border)' }
      }
    >
      {/* Left Revealed Action: Swipe Right -> Pin / Unpin */}
      <button
        type="button"
        onClick={() => {
          setOffsetX(0);
          onTogglePin();
        }}
        className="absolute inset-y-0 left-0 flex flex-col items-center justify-center gap-1 text-[11px] font-semibold text-white"
        style={{
          width: `${ACTION_WIDTH}px`,
          background: 'var(--brand)',
          opacity: offsetX > 6 ? 1 : 0,
          pointerEvents: offsetX > 20 ? 'auto' : 'none',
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

      {/* Right Revealed Action: Swipe Left -> Delete */}
      <button
        type="button"
        onClick={() => {
          setOffsetX(0);
          onDelete();
        }}
        className="absolute inset-y-0 right-0 flex flex-col items-center justify-center gap-1 text-[11px] font-semibold text-white"
        style={{
          width: `${ACTION_WIDTH}px`,
          background: 'var(--danger)',
          opacity: offsetX < -6 ? 1 : 0,
          pointerEvents: offsetX < -20 ? 'auto' : 'none',
        }}
      >
        <Trash2 className="h-4 w-4" />
        <span>刪除</span>
      </button>

      {/* Foreground Swipeable Content */}
      <div
        role="button"
        tabIndex={0}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onClick={handleRowClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpen();
          }
        }}
        className="relative flex w-full items-center justify-between gap-3 p-4 text-left touch-pan-y cursor-pointer"
        style={{
          background: isPending ? 'var(--warn-soft)' : 'var(--card)',
          transform: `translateX(${offsetX}px)`,
          transition: dragging ? 'none' : 'transform 180ms ease-out',
        }}
      >
        <div className="flex items-center gap-3 min-w-0">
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
              style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
            >
              ?
            </span>
          )}
          <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5">
            {expense.isPinned && (
              <Pin
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: 'var(--brand)' }}
              />
            )}
            <p className={`truncate font-semibold ${textMain}`}>
              {expense.title}
            </p>
            {expense.visibility === 'private' && (
              <span
                className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                style={{
                  background: 'var(--subtle)',
                  color: 'var(--muted)',
                }}
              >
                <Lock className="h-3 w-3" />
                私帳
              </span>
            )}
            {expense.receiptR2Keys.length > 0 && (
              <ImageIcon
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: isPending ? 'var(--warn)' : 'var(--brand)' }}
              />
            )}
          </div>
          <p className="text-xs tabular-nums" style={{ color: 'var(--muted)' }}>
            {dateTimeLabel ? `${dateTimeLabel} · ` : ''}
            {expense.category}
            {expense.status !== 'personal' ? ` · ${payerText}` : ''}
            {!isPending && splitSummaryTag ? ` · ${splitSummaryTag}` : ''}
            {expense.taxRefundMinor > 0 ? ' · 已退稅' : ''}
            {pendingReason ? (
              <span
                className="ml-1.5 font-semibold"
                style={{ color: 'var(--warn)' }}
              >
                · {pendingReason}
              </span>
            ) : null}
          </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="text-right tabular-nums">
            <p className={`font-bold ${textMain}`}>
              {formatForeign(
                expense.currency,
                isPending
                  ? expense.subtotalMinor
                  : (expense.breakdown?.netForeignMinor ?? expense.subtotalMinor)
              )}
            </p>
            <p className="text-xs" style={{ color: 'var(--muted)' }}>
              {formatTwd(expense.breakdown?.finalBaseTotalMinor ?? 0)}
            </p>
          </div>

          {!isPending && (
            <ChevronRight
              className="h-4 w-4"
              style={{ color: 'var(--muted)' }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
