import { useMemo, useState } from 'react';
import { Edit3, Lock, Receipt, X } from 'lucide-react';
import { MemberAvatar } from './MemberAvatar';
import { PhotoLightbox } from './PhotoLightbox';
import {
  formatForeign,
  formatFullDateTime,
  formatMemberLabel,
  formatTwd,
  receiptKeyToUrl,
  type ExpenseRecord,
  type TripMember,
} from '../types';

interface Props {
  expense: ExpenseRecord;
  members: TripMember[];
  currentUserId: string;
  onClose: () => void;
  onEdit: () => void;
}

export function ExpenseDetailModal({
  expense,
  members,
  currentUserId,
  onClose,
  onEdit,
}: Props) {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const memberNameMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.display_name])),
    [members]
  );
  const memberAvatarMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.avatar ?? ''])),
    [members]
  );

  const b = expense.breakdown;
  const payerName = expense.paidBy
    ? `${formatMemberLabel(expense.paidBy, currentUserId, memberNameMap)}付的`
    : '待確認';
  const receiptUrls = (expense.receiptR2Keys ?? []).map((key) =>
    receiptKeyToUrl(expense.tripId, key)
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-lg md:max-w-xl overflow-y-auto rounded-t-3xl p-5 md:p-6 shadow-2xl space-y-4 sm:rounded-3xl"
        style={{
          background: 'var(--card)',
          color: 'var(--ink)',
          border: '1px solid var(--border)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div
              className="flex items-center gap-2 text-xs"
              style={{ color: 'var(--muted)' }}
            >
              <span className="tabular-nums">
                {formatFullDateTime(expense.spentAt)}
              </span>
              <span>·</span>
              <span>{expense.category}</span>
              {expense.visibility === 'private' && (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                  style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
                >
                  <Lock className="h-3 w-3" />
                  私帳
                </span>
              )}
            </div>
            <h2 className="mt-1 text-lg font-bold leading-snug">
              {expense.title}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5"
            style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Original JP/KR + Chinese Itemized Breakdown */}
        {expense.items.length > 0 && (
          <div
            className="rounded-2xl p-4 space-y-2"
            style={{ background: 'var(--subtle)' }}
          >
            <div
              className="flex items-center gap-1.5 text-xs font-semibold"
              style={{ color: 'var(--muted)' }}
            >
              <Receipt className="h-3.5 w-3.5" />
              <span>原始品項與中文對照</span>
            </div>
            <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {expense.items.map((item) => {
                const primaryName = item.translatedLabel || item.label;
                const secondaryOriginal =
                  item.translatedLabel && item.translatedLabel !== item.label
                    ? item.label
                    : null;
                return (
                  <div
                    key={item.id}
                    className="flex items-start justify-between gap-3 py-2.5 text-xs"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-semibold">{primaryName}</p>
                      {secondaryOriginal && (
                        <p
                          className="truncate text-[11px]"
                          style={{ color: 'var(--muted)' }}
                        >
                          {secondaryOriginal}
                        </p>
                      )}
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-semibold tabular-nums">
                        {formatForeign(expense.currency, item.amountMinor)}
                      </p>
                      {item.participantIds.length > 0 && (
                        <div className="mt-1 flex items-center justify-end gap-1">
                          <div className="flex -space-x-1">
                            {item.participantIds.slice(0, 4).map((uid) => (
                              <MemberAvatar
                                key={uid}
                                name={memberNameMap.get(uid) || '員'}
                                avatar={memberAvatarMap.get(uid)}
                                userId={uid}
                                size="xs"
                                ring
                              />
                            ))}
                          </div>
                          <p
                            className="text-[11px]"
                            style={{ color: 'var(--muted)' }}
                          >
                            {item.participantIds
                              .map((uid) =>
                                formatMemberLabel(uid, currentUserId, memberNameMap)
                              )
                              .join('、')}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Combined FX, Fee, Cashback, Tax Refund & Total Card */}
        <div
          className="rounded-2xl p-4 space-y-2 text-xs tabular-nums"
          style={{ background: 'var(--subtle)' }}
        >
          <div className="flex items-baseline justify-between gap-2">
            <span style={{ color: 'var(--muted)' }}>
              {expense.actualBaseBeforeFeeMinor !== null
                ? `帳單實刷 · 反推匯率 ${b?.effectiveFxRate ?? expense.fxRate}`
                : `刷卡原幣 · 匯率 ${expense.fxRate}`}
            </span>
            <span className="font-semibold">
              {formatForeign(
                expense.currency,
                b?.netForeignMinor ?? expense.subtotalMinor
              )}{' '}
              {expense.actualBaseBeforeFeeMinor !== null ? '=' : '≈'}{' '}
              {formatTwd(b?.baseBeforeFeeMinor ?? 0)}
            </span>
          </div>
          {expense.taxMinor > 0 && (
            <div className="flex justify-between">
              <span style={{ color: 'var(--muted)' }}>含外加稅金</span>
              <span>+{formatForeign(expense.currency, expense.taxMinor)}</span>
            </div>
          )}
          {expense.discountMinor > 0 && (
            <div className="flex justify-between">
              <span style={{ color: 'var(--muted)' }}>已扣折扣折讓</span>
              <span>-{formatForeign(expense.currency, expense.discountMinor)}</span>
            </div>
          )}
          {expense.taxRefundMinor > 0 && (
            <div className="flex justify-between" style={{ color: 'var(--pos-text)' }}>
              <span>已扣免稅或事後退稅</span>
              <span>
                -{formatForeign(expense.currency, expense.taxRefundMinor)}
              </span>
            </div>
          )}
          <div className="flex justify-between">
            <span style={{ color: 'var(--muted)' }}>
              {expense.actualFxFeeBaseMinor !== null
                ? '實際海外手續費'
                : `海外手續費 · ${(expense.fxFeeBps / 100).toFixed(1)}%`}
            </span>
            <span>+{formatTwd(b?.fxFeeBaseMinor ?? 0)}</span>
          </div>
          {(b?.cashbackBaseMinor ?? 0) > 0 && (
            <div className="flex justify-between" style={{ color: 'var(--pos-text)' }}>
              <span>
                {expense.cashbackFixedBase > 0 && expense.cashbackBps === 0
                  ? '實際刷卡回饋'
                  : `刷卡回饋 · ${(expense.cashbackBps / 100).toFixed(1)}%`}{' '}
                · {expense.cashbackShared ? '全體折抵' : '付款人自留'}
              </span>
              <span>
                {expense.cashbackShared ? '-' : ''}
                {formatTwd(b?.cashbackBaseMinor ?? 0)}
              </span>
            </div>
          )}
          <div
            className="flex justify-between border-t pt-2.5 text-sm font-bold"
            style={{ borderColor: 'var(--border)' }}
          >
            <span>全部總價</span>
            <span>{formatTwd(b?.finalBaseTotalMinor ?? 0)}</span>
          </div>
        </div>

        {/* Payer & Who Owes What */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span style={{ color: 'var(--muted)' }}>誰先代墊</span>
            <span className="inline-flex items-center gap-1.5 font-semibold">
              {expense.paidBy && (
                <MemberAvatar
                  name={memberNameMap.get(expense.paidBy) || '我'}
                  avatar={memberAvatarMap.get(expense.paidBy)}
                  userId={expense.paidBy}
                  size="xs"
                />
              )}
              <span>
                {payerName} ·{' '}
                {expense.fxFeeBps === 0 && !expense.actualFxFeeBaseMinor
                  ? '現金'
                  : '刷卡'}
              </span>
            </span>
          </div>

          {expense.status === 'pending_split' ? (
            <div
              className="rounded-xl p-3 text-xs"
              style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
            >
              此筆尚有金額、付款人或分攤對象待補齊，點下方編輯補完即自動納入結算。
            </div>
          ) : (
            b &&
            b.splits.length > 0 && (
              <div className="space-y-2">
                <p
                  className="text-xs font-semibold"
                  style={{ color: 'var(--muted)' }}
                >
                  各成員應付明細
                </p>
                <div className="grid grid-cols-2 gap-2 text-xs tabular-nums">
                  {b.splits.map((s) => (
                    <div
                      key={s.userId}
                      className="rounded-xl p-2.5 flex items-center justify-between gap-2"
                      style={{ background: 'var(--subtle)' }}
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <MemberAvatar
                          name={memberNameMap.get(s.userId) || '員'}
                          avatar={memberAvatarMap.get(s.userId)}
                          userId={s.userId}
                          size="sm"
                        />
                        <span className="truncate font-medium">
                          {formatMemberLabel(s.userId, currentUserId, memberNameMap)}
                        </span>
                      </span>
                      <div className="text-right">
                        <p className="font-bold">{formatTwd(s.owedBaseMinor)}</p>
                        <p
                          className="text-[11px]"
                          style={{ color: 'var(--muted)' }}
                        >
                          {formatForeign(expense.currency, s.owedForeignMinor)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          )}

          {expense.note && (
            <p className="text-xs" style={{ color: 'var(--muted)' }}>
              備註 · {expense.note}
            </p>
          )}
        </div>

        {/* Compact Low-Footprint Receipt Thumbnail Strip at Bottom */}
        {receiptUrls.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <p className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
              收據縮圖 · 共 {receiptUrls.length} 張 · 點擊放大
            </p>
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              {receiptUrls.map((url, idx) => (
                <button
                  key={url}
                  type="button"
                  onClick={() => setLightboxIndex(idx)}
                  className="shrink-0 overflow-hidden rounded-xl transition hover:opacity-90"
                  style={{
                    border: '1px solid var(--border)',
                    background: 'var(--subtle)',
                  }}
                >
                  <img
                    src={url}
                    alt={`收據 ${idx + 1}`}
                    loading="lazy"
                    decoding="async"
                    className="h-16 w-14 object-cover"
                  />
                </button>
              ))}
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={onEdit}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold text-white"
          style={{ background: 'var(--brand)' }}
        >
          <Edit3 className="h-4 w-4" />
          編輯匯率、手續費或分帳
        </button>
      </div>

      {/* Swipeable Fullscreen Receipt Lightbox */}
      {lightboxIndex !== null && (
        <PhotoLightbox
          images={receiptUrls}
          initialIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </div>
  );
}
