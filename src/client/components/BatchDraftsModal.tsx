import { useMemo, useState } from 'react';
import { Check, Edit3, Sparkles, Trash2, X } from 'lucide-react';
import {
  formatForeign,
  formatMemberLabel,
  normalizeDateTimeInput,
  receiptKeyToUrl,
  type ExpenseDraftPrefill,
  type TripDetail,
  type TripMember,
} from '../types';
import { PhotoLightbox } from './PhotoLightbox';

interface Props {
  trip: TripDetail;
  members: TripMember[];
  currentUserId: string;
  drafts: ExpenseDraftPrefill[];
  sourceLabel?: string;
  onClose: () => void;
  onEditOne: (draft: ExpenseDraftPrefill, index: number) => void;
  onRemoveOne: (index: number) => void;
  onSavedAll: (savedCount: number) => Promise<void>;
}

export function BatchDraftsModal({
  trip,
  members,
  currentUserId,
  drafts,
  sourceLabel,
  onClose,
  onEditOne,
  onRemoveOne,
  onSavedAll,
}: Props) {
  const [savingAll, setSavingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{
    images: string[];
    index: number;
  } | null>(null);

  const activeMembers = useMemo(
    () => members.filter((m) => m.status === 'active'),
    [members]
  );
  const memberNameMap = useMemo(
    () => new Map(activeMembers.map((m) => [m.user_id, m.display_name])),
    [activeMembers]
  );

  async function handleSaveAll() {
    if (drafts.length === 0 || savingAll) return;
    setSavingAll(true);
    setError(null);
    let saved = 0;
    try {
      for (const draft of drafts) {
        const cur = draft.currency || trip.defaultForeignCurrency;
        const fxRate =
          cur === 'TWD'
            ? 1
            : cur === trip.defaultForeignCurrency
              ? trip.defaultFxRate
              : cur === 'KRW'
                ? 0.0235
                : 0.215;

        const paidBy =
          draft.paidBy === undefined ? currentUserId : draft.paidBy;
        const splitMode = draft.splitMode ?? 'equal';
        const items = draft.items ?? [];
        const participantIds =
          draft.status === 'personal'
            ? [currentUserId]
            : draft.participantIds && draft.participantIds.length > 0
              ? draft.participantIds
              : activeMembers.map((m) => m.user_id);

        const subtotalMinor =
          splitMode === 'itemized' && items.length > 0
            ? items.reduce((acc, i) => acc + i.amountMinor, 0)
            : Math.max(0, Math.round(draft.subtotalMinor ?? 0));

        const missingRequired =
          subtotalMinor <= 0 ||
          !paidBy ||
          (splitMode === 'equal' && participantIds.length === 0) ||
          (splitMode === 'itemized' &&
            (items.length === 0 ||
              items.some((i) => i.participantIds.length === 0)));

        const isSelfOnly =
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
            discountMinor: draft.discountMinor ?? 0,
            taxRefundMinor: draft.taxRefundMinor ?? 0,
            fxRate,
            fxSource: 'auto',
            fxFeeBps: draft.isCash || cur === 'TWD' ? 0 : trip.defaultFxFeeBps,
            cashbackBps:
              draft.isCash || cur === 'TWD' ? 0 : trip.defaultCashbackBps,
            cashbackShared: trip.defaultCashbackShared,
            paidBy,
            spentAt: normalizeDateTimeInput(draft.spentAt),
            note: draft.note ?? '',
            participantIds,
            items,
            receiptR2Keys: draft.receiptR2Keys ?? [],
          }),
        });
        if (!res.ok) {
          const err = (await res.json()) as { error?: string };
          throw new Error(
            err.error || `儲存「${draft.title || '消費'}」時失敗`
          );
        }
        saved += 1;
      }
      await onSavedAll(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : '批次入帳失敗');
    } finally {
      setSavingAll(false);
    }
  }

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
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5" style={{ color: 'var(--brand)' }} />
            <div>
              <h2 className="text-base font-bold">
                偵測到 {drafts.length} 筆消費草稿
              </h2>
              <p className="text-xs" style={{ color: 'var(--muted)' }}>
                {sourceLabel || '可逐筆微調，或直接一鍵全部入帳'}
              </p>
            </div>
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

        {error && (
          <div
            className="rounded-xl px-3.5 py-2.5 text-xs font-medium"
            style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
          >
            {error}
          </div>
        )}

        <div className="space-y-2.5">
          {drafts.map((d, idx) => {
            const cur = d.currency || trip.defaultForeignCurrency;
            const payerText =
              d.paidBy === undefined
                ? '我先付'
                : d.paidBy
                  ? `${formatMemberLabel(d.paidBy, currentUserId, memberNameMap)}先付`
                  : '付款人待填';
            const receiptUrls = (d.receiptR2Keys ?? []).map((k) =>
              receiptKeyToUrl(trip.id, k)
            );
            return (
              <div
                key={idx}
                className="rounded-2xl p-3.5 space-y-2.5"
                style={{
                  background: 'var(--subtle)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold">
                      {d.title || `第 ${idx + 1} 筆消費`}
                    </p>
                    <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
                      {[
                        d.category || trip.customCategories[0] || '餐飲',
                        payerText,
                        d.status === 'personal'
                          ? '私帳'
                          : d.splitMode === 'itemized'
                            ? `按項目 · ${d.items?.length ?? 0} 項`
                            : '平均分攤',
                      ].join(' · ')}
                    </p>
                  </div>
                  <p className="shrink-0 text-sm font-bold tabular-nums">
                    {formatForeign(cur, Math.round(d.subtotalMinor ?? 0))}
                  </p>
                </div>

                {receiptUrls.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto">
                    {receiptUrls.map((url, imgIdx) => (
                      <button
                        key={url}
                        type="button"
                        onClick={() =>
                          setLightbox({ images: receiptUrls, index: imgIdx })
                        }
                        className="shrink-0 overflow-hidden rounded-lg"
                        style={{ border: '1px solid var(--border)' }}
                      >
                        <img
                          src={url}
                          alt={`收據 ${imgIdx + 1}`}
                          className="h-12 w-10 object-cover"
                        />
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={savingAll}
                    onClick={() => onRemoveOne(idx)}
                    className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium"
                    style={{
                      background: 'var(--card)',
                      color: 'var(--danger)',
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    移除
                  </button>
                  <button
                    type="button"
                    disabled={savingAll}
                    onClick={() => onEditOne(d, idx)}
                    className="inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold"
                    style={{
                      background: 'var(--card)',
                      color: 'var(--brand)',
                    }}
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    細調這筆
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <button
          type="button"
          disabled={savingAll || drafts.length === 0}
          onClick={() => void handleSaveAll()}
          className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl text-sm font-semibold text-white disabled:opacity-45"
          style={{ background: 'var(--brand)' }}
        >
          <Check className="h-4 w-4" />
          {savingAll ? '批次入帳中…' : `一鍵全部入帳 · 共 ${drafts.length} 筆`}
        </button>
      </div>

      {lightbox && (
        <PhotoLightbox
          images={lightbox.images}
          initialIndex={lightbox.index}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}
