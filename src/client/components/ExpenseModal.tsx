import { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Lock,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  calculateExpenseBreakdown,
  type ExpenseLineItem,
  type SplitMode,
} from '../../shared/ledger-math';
import { fetchLatestFxRate } from '../lib/fx-client';
import { MemberAvatar } from './MemberAvatar';
import { PhotoLightbox } from './PhotoLightbox';
import {
  formatForeign,
  formatMemberLabel,
  formatTwd,
  normalizeDateTimeInput,
  receiptKeyToUrl,
  type ExpenseDraftPrefill,
  type ExpenseRecord,
  type TripDetail,
  type TripMember,
} from '../types';

interface Props {
  trip: TripDetail;
  members: TripMember[];
  currentUserId: string;
  editingExpense: ExpenseRecord | null;
  prefillDraft?: ExpenseDraftPrefill | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function ExpenseModal({
  trip,
  members,
  currentUserId,
  editingExpense,
  prefillDraft,
  onClose,
  onSaved,
}: Props) {
  const activeMembers = useMemo(() => {
    const list = members.filter((m) => m.status === 'active');
    return [...list].sort((a, b) =>
      a.user_id === currentUserId ? -1 : b.user_id === currentUserId ? 1 : 0
    );
  }, [members, currentUserId]);

  const memberAvatarMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.avatar ?? ''])),
    [members]
  );

  const initialItems = useMemo<ExpenseLineItem[]>(() => {
    if (editingExpense?.items && editingExpense.items.length > 0) {
      return editingExpense.items;
    }
    if (prefillDraft?.items && prefillDraft.items.length > 0) {
      const allIds = activeMembers.map((m) => m.user_id);
      return prefillDraft.items.map((item) => ({
        ...item,
        participantIds:
          item.participantIds.length > 0 ? item.participantIds : allIds,
      }));
    }
    return [];
  }, [editingExpense, prefillDraft, activeMembers]);

  const [title, setTitle] = useState(
    editingExpense?.title ?? prefillDraft?.title ?? ''
  );
  const [spentAt, setSpentAt] = useState(
    normalizeDateTimeInput(editingExpense?.spentAt ?? prefillDraft?.spentAt)
  );
  const [category, setCategory] = useState(
    editingExpense?.category ??
      prefillDraft?.category ??
      trip.customCategories[0] ??
      '餐飲'
  );
  const [currency, setCurrency] = useState(
    editingExpense?.currency ??
      prefillDraft?.currency ??
      trip.defaultForeignCurrency
  );
  const [subtotalMinor, setSubtotalMinor] = useState(
    editingExpense?.subtotalMinor ?? prefillDraft?.subtotalMinor ?? 0
  );
  const [taxMinor, setTaxMinor] = useState(
    editingExpense?.taxMinor ?? prefillDraft?.taxMinor ?? 0
  );
  const [discountMinor, setDiscountMinor] = useState(
    editingExpense?.discountMinor ?? prefillDraft?.discountMinor ?? 0
  );
  const [taxRefundMinor, setTaxRefundMinor] = useState(
    editingExpense?.taxRefundMinor ?? prefillDraft?.taxRefundMinor ?? 0
  );
  const [fxRate, setFxRate] = useState(
    editingExpense?.fxRate ??
      (prefillDraft?.currency === 'KRW' && trip.defaultForeignCurrency !== 'KRW'
        ? 0.0235
        : prefillDraft?.currency === 'JPY' &&
            trip.defaultForeignCurrency !== 'JPY'
          ? 0.215
          : trip.defaultFxRate)
  );
  const [fxFeePct, setFxFeePct] = useState(
    prefillDraft?.isCash
      ? 0
      : Number(
          ((editingExpense?.fxFeeBps ?? trip.defaultFxFeeBps) / 100).toFixed(2)
        )
  );
  const [cashbackPct, setCashbackPct] = useState(
    prefillDraft?.isCash
      ? 0
      : Number(
          (
            (editingExpense?.cashbackBps ?? trip.defaultCashbackBps) / 100
          ).toFixed(2)
        )
  );
  const [cashbackShared, setCashbackShared] = useState(
    editingExpense?.cashbackShared ?? trip.defaultCashbackShared
  );
  const [billingMode, setBillingMode] = useState<'estimate' | 'bill_twd'>(
    editingExpense?.actualBaseBeforeFeeMinor !== null &&
      editingExpense?.actualBaseBeforeFeeMinor !== undefined
      ? 'bill_twd'
      : 'estimate'
  );
  const [actualBillTwd, setActualBillTwd] = useState<string>(
    editingExpense?.actualBaseBeforeFeeMinor !== null &&
      editingExpense?.actualBaseBeforeFeeMinor !== undefined
      ? String(editingExpense.actualBaseBeforeFeeMinor)
      : ''
  );
  const [actualFeeTwd, setActualFeeTwd] = useState<string>(
    editingExpense?.actualFxFeeBaseMinor !== null &&
      editingExpense?.actualFxFeeBaseMinor !== undefined
      ? String(editingExpense.actualFxFeeBaseMinor)
      : ''
  );
  const [actualCashbackTwd, setActualCashbackTwd] = useState<string>(
    editingExpense?.cashbackFixedBase
      ? String(editingExpense.cashbackFixedBase)
      : ''
  );
  const initialIsPersonalPrivate =
    editingExpense?.status === 'personal' ||
    editingExpense?.visibility === 'private' ||
    prefillDraft?.status === 'personal';

  const [hidePrivate, setHidePrivate] = useState<boolean>(
    initialIsPersonalPrivate
  );
  const [paidBy, setPaidBy] = useState<string>(
    initialIsPersonalPrivate
      ? currentUserId
      : editingExpense
        ? (editingExpense.paidBy ?? '')
        : prefillDraft?.paidBy !== undefined
          ? (prefillDraft.paidBy ?? '')
          : prefillDraft?.status === 'pending_split'
            ? ''
            : currentUserId
  );
  const [splitMode, setSplitMode] = useState<SplitMode>(
    editingExpense?.splitMode ??
      prefillDraft?.splitMode ??
      (initialItems.length > 0 ? 'itemized' : 'equal')
  );
  const [participantIds, setParticipantIds] = useState<string[]>(
    initialIsPersonalPrivate
      ? [currentUserId]
      : editingExpense?.participantIds
        ? editingExpense.participantIds
        : prefillDraft?.participantIds
          ? prefillDraft.participantIds
          : prefillDraft?.status === 'pending_split'
            ? []
            : activeMembers.map((m) => m.user_id)
  );
  const [items, setItems] = useState<ExpenseLineItem[]>(initialItems);
  const [shares, setShares] = useState<Record<string, number>>(() => {
    if (
      editingExpense?.shares &&
      Object.keys(editingExpense.shares).length > 0
    ) {
      return editingExpense.shares;
    }
    return Object.fromEntries(activeMembers.map((m) => [m.user_id, 1]));
  });
  const [exactForeignAmounts, setExactForeignAmounts] = useState<
    Record<string, number>
  >(() => {
    if (
      editingExpense?.exactForeignAmounts &&
      Object.keys(editingExpense.exactForeignAmounts).length > 0
    ) {
      return editingExpense.exactForeignAmounts;
    }
    return {};
  });
  const [fetchingFx, setFetchingFx] = useState(false);
  const [fxLiveDate, setFxLiveDate] = useState<string | null>(null);
  const [receiptR2Keys] = useState<string[]>(
    editingExpense?.receiptR2Keys ?? prefillDraft?.receiptR2Keys ?? []
  );
  const [note, setNote] = useState(
    editingExpense?.note ?? prefillDraft?.note ?? ''
  );
  // Progressive disclosure: collapsed by default for clean, uncluttered quick entry
  const [showMore, setShowMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const memberNameMap = useMemo(
    () => new Map(activeMembers.map((m) => [m.user_id, m.display_name])),
    [activeMembers]
  );

  async function handleFetchLiveFx(curOverride?: string) {
    const cur = curOverride ?? currency;
    if (cur === 'TWD') {
      setFxRate(1);
      setFxLiveDate(null);
      return;
    }
    setFetchingFx(true);
    try {
      const quote = await fetchLatestFxRate(cur, 'TWD');
      setFxRate(quote.rate);
      setFxLiveDate(quote.date);
    } catch {
      // Keep current fallback rate silently if offline
    } finally {
      setFetchingFx(false);
    }
  }

  function handleCurrencySwitch(nextCur: string) {
    setCurrency(nextCur);
    setFxLiveDate(null);
    if (nextCur === 'TWD') {
      setFxRate(1);
      setFxFeePct(0);
    } else if (nextCur === 'JPY') {
      setFxRate(
        trip.defaultForeignCurrency === 'JPY' ? trip.defaultFxRate : 0.215
      );
      void handleFetchLiveFx('JPY');
    } else if (nextCur === 'KRW') {
      setFxRate(
        trip.defaultForeignCurrency === 'KRW' ? trip.defaultFxRate : 0.0235
      );
      void handleFetchLiveFx('KRW');
    }
  }

  function applyDefaultTaxRefund() {
    const gross = effectiveSubtotal + taxMinor - discountMinor;
    if (gross <= 0 || trip.defaultTaxRefundBps <= 0) return;
    const rate = trip.defaultTaxRefundBps / 10000;
    setTaxRefundMinor(Math.round((gross * rate) / (1 + rate)));
  }

  function toggleParticipant(uid: string) {
    setParticipantIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  }

  function addItemRow() {
    setItems((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        label: '',
        translatedLabel: null,
        amountMinor: 0,
        participantIds: [currentUserId],
      },
    ]);
  }

  const effectiveSubtotal =
    splitMode === 'itemized' && items.length > 0
      ? items.reduce(
          (acc, i) => acc + Math.max(0, Math.round(i.amountMinor || 0)),
          0
        )
      : Math.max(0, Math.round(subtotalMinor || 0));

  const netForeignTarget = Math.max(
    0,
    effectiveSubtotal +
      Math.max(0, Math.round(taxMinor || 0)) -
      Math.max(0, Math.round(discountMinor || 0)) -
      Math.max(0, Math.round(taxRefundMinor || 0))
  );

  const totalSharesWeight = useMemo(
    () =>
      activeMembers.reduce(
        (sum, m) => sum + Math.max(0, Number(shares[m.user_id] ?? 0)),
        0
      ),
    [activeMembers, shares]
  );

  const exactAssignedSum = useMemo(
    () =>
      activeMembers.reduce(
        (sum, m) => sum + Math.max(0, Math.round(exactForeignAmounts[m.user_id] ?? 0)),
        0
      ),
    [activeMembers, exactForeignAmounts]
  );

  const exactDiff = netForeignTarget - exactAssignedSum;

  const isSelfOnly = useMemo(() => {
    if (paidBy !== currentUserId) return false;
    if (splitMode === 'equal') {
      return (
        participantIds.length === 1 && participantIds[0] === currentUserId
      );
    }
    if (splitMode === 'shares') {
      const positive = activeMembers.filter((m) => (shares[m.user_id] ?? 0) > 0);
      return positive.length === 1 && positive[0]!.user_id === currentUserId;
    }
    if (splitMode === 'exact') {
      const positive = activeMembers.filter(
        (m) => Math.round(exactForeignAmounts[m.user_id] ?? 0) > 0
      );
      return positive.length === 1 && positive[0]!.user_id === currentUserId;
    }
    return (
      items.length > 0 &&
      items.every(
        (i) =>
          i.participantIds.length === 1 &&
          i.participantIds[0] === currentUserId
      )
    );
  }, [
    paidBy,
    currentUserId,
    splitMode,
    participantIds,
    activeMembers,
    shares,
    exactForeignAmounts,
    items,
  ]);

  // Effective privacy: only allowed when self-paid & self-only!
  const isPrivate = isSelfOnly && hidePrivate;

  const itemCompletion = useMemo(() => {
    const completed = items.filter(
      (i) =>
        i.label.trim().length > 0 &&
        Math.round(i.amountMinor || 0) > 0 &&
        i.participantIds.length > 0
    ).length;
    return {
      completed,
      total: items.length,
      incomplete: items.length - completed,
    };
  }, [items]);

  const missingReasons = useMemo(() => {
    const reasons: string[] = [];
    if (effectiveSubtotal <= 0) reasons.push('金額');
    if (!paidBy) reasons.push('誰先付');
    if (splitMode === 'equal') {
      if (participantIds.length === 0) reasons.push('分攤成員');
    } else if (splitMode === 'shares') {
      if (totalSharesWeight <= 0) reasons.push('份數比例');
    } else if (splitMode === 'exact') {
      if (exactAssignedSum <= 0 || exactDiff !== 0) {
        reasons.push(
          exactDiff === 0
            ? '指定各人金額'
            : `指定金額差 ${formatForeign(currency, Math.abs(exactDiff))}`
        );
      }
    } else if (items.length === 0) {
      reasons.push('至少 1 個項目');
    } else if (itemCompletion.incomplete > 0) {
      reasons.push(`${itemCompletion.incomplete} 個項目未填完`);
    }
    return reasons;
  }, [
    effectiveSubtotal,
    paidBy,
    splitMode,
    participantIds.length,
    totalSharesWeight,
    exactAssignedSum,
    exactDiff,
    currency,
    items.length,
    itemCompletion.incomplete,
  ]);

  // Automatically classify incomplete group expenses to pin at top ("待補齊")
  const derivedStatus: 'pending_split' | 'settled_split' | 'personal' =
    useMemo(() => {
      if (isPrivate) return 'personal';
      return missingReasons.length > 0 ? 'pending_split' : 'settled_split';
    }, [isPrivate, missingReasons.length]);

  const livePreview = useMemo(() => {
    try {
      const useBillTwd = billingMode === 'bill_twd';
      const parsedActualBase =
        useBillTwd && actualBillTwd.trim() !== ''
          ? Math.max(0, Math.round(Number(actualBillTwd)))
          : null;
      const parsedActualFee =
        useBillTwd && actualFeeTwd.trim() !== ''
          ? Math.max(0, Math.round(Number(actualFeeTwd)))
          : null;
      const parsedCashbackFixed =
        useBillTwd && actualCashbackTwd.trim() !== ''
          ? Math.max(0, Math.round(Number(actualCashbackTwd)))
          : 0;
      return calculateExpenseBreakdown({
        id: 'preview',
        title: title || '試算',
        spentAt,
        status: derivedStatus === 'pending_split' ? 'settled_split' : derivedStatus,
        createdBy: currentUserId,
        paidBy,
        currency,
        subtotalMinor: effectiveSubtotal,
        taxMinor: Math.max(0, Math.round(taxMinor || 0)),
        discountMinor: Math.max(0, Math.round(discountMinor || 0)),
        taxRefundMinor: Math.max(0, Math.round(taxRefundMinor || 0)),
        fxRate: fxRate > 0 ? fxRate : 0.215,
        fxFeeBps: useBillTwd
          ? 0
          : Math.max(0, Math.round((fxFeePct || 0) * 100)),
        cashbackBps: useBillTwd
          ? 0
          : Math.max(0, Math.round((cashbackPct || 0) * 100)),
        cashbackFixedBase: parsedCashbackFixed,
        cashbackShared,
        actualBaseBeforeFeeMinor: parsedActualBase,
        actualFxFeeBaseMinor: parsedActualFee,
        splitMode: isPrivate ? 'equal' : splitMode,
        participantIds: isPrivate
          ? [currentUserId]
          : participantIds.length > 0
            ? participantIds
            : activeMembers.map((m) => m.user_id),
        shares: splitMode === 'shares' && !isPrivate ? shares : undefined,
        exactForeignAmounts:
          splitMode === 'exact' && !isPrivate ? exactForeignAmounts : undefined,
        items:
          splitMode === 'itemized' && !isPrivate && items.length > 0
            ? items
            : undefined,
      });
    } catch {
      return null;
    }
  }, [
    title,
    spentAt,
    derivedStatus,
    isPrivate,
    currentUserId,
    paidBy,
    currency,
    effectiveSubtotal,
    taxMinor,
    discountMinor,
    taxRefundMinor,
    fxRate,
    fxFeePct,
    cashbackPct,
    cashbackShared,
    billingMode,
    actualBillTwd,
    actualFeeTwd,
    actualCashbackTwd,
    splitMode,
    participantIds,
    shares,
    exactForeignAmounts,
    activeMembers,
    items,
  ]);

  async function handleSave() {
    if (!title.trim()) {
      setError('請輸入消費名稱');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const useBillTwd = billingMode === 'bill_twd';
      const parsedActualBase =
        useBillTwd && actualBillTwd.trim() !== ''
          ? Math.max(0, Math.round(Number(actualBillTwd)))
          : null;
      const parsedActualFee =
        useBillTwd && actualFeeTwd.trim() !== ''
          ? Math.max(0, Math.round(Number(actualFeeTwd)))
          : null;
      const parsedCashbackFixed =
        useBillTwd && actualCashbackTwd.trim() !== ''
          ? Math.max(0, Math.round(Number(actualCashbackTwd)))
          : 0;

      const payload = {
        title: title.trim(),
        spentAt,
        category,
        note,
        status: derivedStatus,
        visibility: isPrivate ? 'private' : 'trip',
        paidBy: paidBy || null,
        splitMode: isPrivate ? 'equal' : splitMode,
        currency,
        subtotalMinor: effectiveSubtotal,
        taxMinor: Math.max(0, Math.round(taxMinor || 0)),
        discountMinor: Math.max(0, Math.round(discountMinor || 0)),
        taxRefundMinor: Math.max(0, Math.round(taxRefundMinor || 0)),
        fxRate:
          livePreview?.effectiveFxRate && livePreview.effectiveFxRate > 0
            ? livePreview.effectiveFxRate
            : fxRate,
        fxSource: editingExpense || useBillTwd ? 'manual' : 'auto',
        fxFeeBps: useBillTwd
          ? 0
          : Math.max(0, Math.round((fxFeePct || 0) * 100)),
        cashbackBps: useBillTwd
          ? 0
          : Math.max(0, Math.round((cashbackPct || 0) * 100)),
        cashbackFixedBase: parsedCashbackFixed,
        cashbackShared,
        actualBaseBeforeFeeMinor: parsedActualBase,
        actualFxFeeBaseMinor: parsedActualFee,
        overrideBaseTotalMinor: null,
        participantIds: isPrivate ? [currentUserId] : participantIds,
        shares:
          splitMode === 'shares' && !isPrivate
            ? Object.fromEntries(
                activeMembers
                  .map((m) => [m.user_id, Math.max(0, Number(shares[m.user_id] ?? 0))])
                  .filter(([, w]) => Number(w) > 0)
              )
            : undefined,
        exactForeignAmounts:
          splitMode === 'exact' && !isPrivate
            ? Object.fromEntries(
                activeMembers.map((m) => [
                  m.user_id,
                  Math.max(0, Math.round(exactForeignAmounts[m.user_id] ?? 0)),
                ])
              )
            : undefined,
        items: splitMode === 'itemized' && !isPrivate ? items : [],
        receiptR2Keys,
        idempotencyKey: editingExpense ? undefined : crypto.randomUUID(),
      };

      const url = editingExpense
        ? `/api/trips/${trip.id}/expenses/${editingExpense.id}`
        : `/api/trips/${trip.id}/expenses`;
      const method = editingExpense ? 'PATCH' : 'POST';

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || '儲存失敗');
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '儲存發生錯誤');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!editingExpense) return;
    setSaving(true);
    try {
      const res = await fetch(
        `/api/trips/${trip.id}/expenses/${editingExpense.id}`,
        { method: 'DELETE' }
      );
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error || '刪除失敗');
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '刪除發生錯誤');
    } finally {
      setSaving(false);
    }
  }

  const availableCurrencies = useMemo(() => {
    const primary = trip.defaultForeignCurrency || 'JPY';
    const list: string[] = [];
    if (primary !== 'TWD') list.push(primary);
    list.push('TWD');
    if (currency && !list.includes(currency)) {
      list.unshift(currency);
    }
    return list;
  }, [trip.defaultForeignCurrency, currency]);

  const summaryPill =
    billingMode === 'bill_twd' && actualBillTwd.trim() !== ''
      ? `帳單實刷 NT$${actualBillTwd}`
      : `匯率 ${fxRate} · 費 ${fxFeePct}%`;

  const receiptUrls = receiptR2Keys.map((key) => receiptKeyToUrl(trip.id, key));

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[92vh] w-full max-w-lg md:max-w-xl overflow-y-auto rounded-t-3xl p-5 md:p-6 shadow-2xl space-y-4 sm:rounded-3xl"
        style={{
          background: 'var(--card)',
          color: 'var(--ink)',
          border: '1px solid var(--border)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Minimal Header */}
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">
            {editingExpense
              ? '編輯消費'
              : prefillDraft
                ? '確認草稿'
                : '記一筆'}
          </h2>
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
            className="rounded-xl px-3.5 py-2.5 text-sm"
            style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
          >
            {error}
          </div>
        )}

        {/* 1. Hero Amount + Currency Input */}
        <div
          className="rounded-2xl p-4 space-y-3"
          style={{ background: 'var(--subtle)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex gap-1">
              {availableCurrencies.map((cur) => (
                <button
                  key={cur}
                  type="button"
                  onClick={() => handleCurrencySwitch(cur)}
                  className="rounded-lg px-2.5 py-1 text-xs font-semibold transition"
                  style={
                    currency === cur
                      ? { background: 'var(--brand)', color: '#ffffff' }
                      : { background: 'var(--card)', color: 'var(--muted)' }
                  }
                >
                  {cur}
                </button>
              ))}
            </div>
            {livePreview && (
              <span
                className="text-xs font-semibold tabular-nums"
                style={{ color: 'var(--brand)' }}
              >
                全部總價 {formatTwd(livePreview.finalBaseTotalMinor)}
              </span>
            )}
          </div>

          <input
            type="number"
            min={0}
            disabled={splitMode === 'itemized' && items.length > 0}
            value={effectiveSubtotal || ''}
            onChange={(e) => setSubtotalMinor(Number(e.target.value))}
            placeholder={`輸入 ${currency} 金額`}
            className="w-full bg-transparent text-3xl font-bold tabular-nums focus:outline-none"
            style={{ color: 'var(--ink)' }}
          />
        </div>

        {/* 3. Title + Category on One Clean Row */}
        <div className="grid grid-cols-12 gap-2.5">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="店名或品項 · 例如 一蘭拉麵"
            className="col-span-8 rounded-xl px-3.5 py-2.5 text-sm font-medium focus:outline-none"
            style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
          />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="col-span-4 rounded-xl px-2.5 py-2.5 text-sm font-medium"
            style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
          >
            {trip.customCategories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        {/* 3. Payer & Split (Unified: self-only automatically reveals optional Private Lock) */}
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            <div className="relative">
              {paidBy && (
                <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2">
                  <MemberAvatar
                    name={memberNameMap.get(paidBy) || '我'}
                    avatar={memberAvatarMap.get(paidBy)}
                    userId={paidBy}
                    size="sm"
                  />
                </span>
              )}
              <select
                value={paidBy}
                onChange={(e) => {
                  const nextPayer = e.target.value;
                  setPaidBy(nextPayer);
                  if (nextPayer !== currentUserId) setHidePrivate(false);
                }}
                className={`h-full w-full appearance-none rounded-xl ${
                  paidBy ? 'pl-9' : 'pl-3'
                } pr-16 py-2.5 text-sm font-medium cursor-pointer focus:outline-none`}
                style={{
                  background: 'var(--subtle)',
                  color: 'var(--ink)',
                  border: !paidBy
                    ? '1px solid var(--warn)'
                    : '1px solid transparent',
                }}
              >
                <option value="">稍後再填</option>
                {activeMembers.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.user_id === currentUserId ? '我' : m.display_name}
                  </option>
                ))}
              </select>
              <span
                className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 text-xs"
                style={{ color: 'var(--muted)' }}
              >
                <span>先付</span>
                <ChevronDown className="h-4 w-4" />
              </span>
            </div>

            <div className="relative">
              <select
                value={splitMode}
                onChange={(e) => {
                  const next = e.target.value as SplitMode;
                  setSplitMode(next);
                  if (next === 'itemized' && items.length === 0) {
                    addItemRow();
                  } else if (
                    next === 'shares' &&
                    Object.keys(shares).length === 0
                  ) {
                    setShares(
                      Object.fromEntries(activeMembers.map((m) => [m.user_id, 1]))
                    );
                  }
                }}
                className="h-full w-full appearance-none rounded-xl px-3 pr-8 py-2.5 text-sm font-medium cursor-pointer focus:outline-none"
                style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
              >
                <option value="equal">平均分攤</option>
                <option value="itemized">按項目分開</option>
                <option value="shares">按份數比例</option>
                <option value="exact">指定各人金額</option>
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2"
                style={{ color: 'var(--muted)' }}
              />
            </div>
          </div>

          {splitMode === 'equal' ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span
                  className="font-semibold"
                  style={{
                    color:
                      participantIds.length === 0
                        ? 'var(--warn)'
                        : isSelfOnly
                          ? 'var(--brand)'
                          : 'var(--pos-text)',
                  }}
                >
                  {participantIds.length === 0
                    ? '尚未選分攤人 · 存後置頂待補齊'
                    : isSelfOnly
                      ? '只算自己 · 不影響全團結算'
                      : `已選 ${participantIds.length} / ${activeMembers.length} 人平分`}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setParticipantIds(activeMembers.map((m) => m.user_id));
                      setHidePrivate(false);
                    }}
                    className="rounded-lg px-2 py-1 font-medium"
                    style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                  >
                    全選
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPaidBy(currentUserId);
                      setParticipantIds([currentUserId]);
                    }}
                    className="rounded-lg px-2 py-1 font-medium"
                    style={{
                      background: isSelfOnly
                        ? 'var(--brand-soft)'
                        : 'var(--subtle)',
                      color: isSelfOnly ? 'var(--brand)' : 'var(--ink)',
                    }}
                  >
                    只算我
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setParticipantIds([]);
                      setHidePrivate(false);
                    }}
                    className="rounded-lg px-2 py-1 font-medium"
                    style={{
                      background:
                        participantIds.length === 0
                          ? 'var(--warn-soft)'
                          : 'var(--subtle)',
                      color:
                        participantIds.length === 0
                          ? 'var(--warn)'
                          : 'var(--muted)',
                    }}
                  >
                    稍後再分
                  </button>
                </div>
              </div>

              <div
                className="flex flex-wrap gap-1.5 rounded-2xl p-2"
                style={{
                  border:
                    participantIds.length === 0
                      ? '1px dashed var(--warn)'
                      : '1px solid transparent',
                  background:
                    participantIds.length === 0
                      ? 'var(--warn-soft)'
                      : 'transparent',
                }}
              >
                {activeMembers.map((m) => {
                  const active = participantIds.includes(m.user_id);
                  return (
                    <button
                      key={m.user_id}
                      type="button"
                      onClick={() => toggleParticipant(m.user_id)}
                      className="inline-flex items-center gap-1.5 rounded-full pl-1.5 pr-3 py-1 text-xs font-semibold transition"
                      style={
                        active
                          ? { background: 'var(--brand)', color: '#ffffff' }
                          : { background: 'var(--subtle)', color: 'var(--muted)' }
                      }
                    >
                      <MemberAvatar
                        name={m.display_name}
                        avatar={m.avatar}
                        userId={m.user_id}
                        size="sm"
                        ring={active}
                      />
                      <span>
                        {m.user_id === currentUserId ? '我' : m.display_name}
                      </span>
                      {active && <Check className="h-3 w-3 opacity-90" />}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : splitMode === 'shares' ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span
                  className="font-semibold"
                  style={{
                    color:
                      totalSharesWeight <= 0
                        ? 'var(--warn)'
                        : 'var(--pos-text)',
                  }}
                >
                  {totalSharesWeight <= 0
                    ? '尚未分配份數 · 存後置頂待補齊'
                    : `共 ${Number(totalSharesWeight.toFixed(2))} 份 · 可填小數如 0.5`}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setShares(
                        Object.fromEntries(activeMembers.map((m) => [m.user_id, 1]))
                      )
                    }
                    className="rounded-lg px-2 py-1 font-medium"
                    style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                  >
                    全設 1 份
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setShares(
                        Object.fromEntries(activeMembers.map((m) => [m.user_id, 0]))
                      )
                    }
                    className="rounded-lg px-2 py-1 font-medium"
                    style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
                  >
                    清空
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {activeMembers.map((m) => {
                  const weight = shares[m.user_id] ?? 0;
                  return (
                    <div
                      key={m.user_id}
                      className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
                      style={{ background: 'var(--subtle)' }}
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <MemberAvatar
                          name={m.display_name}
                          avatar={m.avatar}
                          userId={m.user_id}
                          size="sm"
                        />
                        <span className="truncate font-semibold">
                          {m.user_id === currentUserId ? '我' : m.display_name}
                        </span>
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {[0, 0.5, 1, 2].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() =>
                              setShares((prev) => ({
                                ...prev,
                                [m.user_id]: preset,
                              }))
                            }
                            className="rounded-lg px-2 py-1 text-[11px] font-semibold tabular-nums"
                            style={
                              weight === preset
                                ? { background: 'var(--brand)', color: '#ffffff' }
                                : { background: 'var(--card)', color: 'var(--muted)' }
                            }
                          >
                            {preset}
                          </button>
                        ))}
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          value={weight}
                          onChange={(e) =>
                            setShares((prev) => ({
                              ...prev,
                              [m.user_id]: Math.max(0, Number(e.target.value)),
                            }))
                          }
                          className="w-12 rounded-lg px-1.5 py-1 text-center font-bold tabular-nums focus:outline-none"
                          style={{ background: 'var(--card)', color: 'var(--ink)' }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : splitMode === 'exact' ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span
                  className="font-semibold tabular-nums"
                  style={{
                    color:
                      exactAssignedSum > 0 && exactDiff === 0
                        ? 'var(--pos-text)'
                        : 'var(--warn)',
                  }}
                >
                  {exactAssignedSum > 0 && exactDiff === 0
                    ? `金額吻合 · 已分配 ${formatForeign(currency, exactAssignedSum)}`
                    : exactDiff > 0
                      ? `尚餘 ${formatForeign(currency, exactDiff)} 未分配`
                      : exactDiff < 0
                        ? `超出 ${formatForeign(currency, Math.abs(exactDiff))}`
                        : '請填入各人金額'}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={netForeignTarget <= 0 || activeMembers.length === 0}
                    onClick={() => {
                      const base = Math.floor(
                        netForeignTarget / activeMembers.length
                      );
                      let rem =
                        netForeignTarget - base * activeMembers.length;
                      const filled: Record<string, number> = {};
                      for (const m of activeMembers) {
                        filled[m.user_id] = base + (rem > 0 ? 1 : 0);
                        if (rem > 0) rem -= 1;
                      }
                      setExactForeignAmounts(filled);
                    }}
                    className="rounded-lg px-2 py-1 font-medium disabled:opacity-45"
                    style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                  >
                    均分填入
                  </button>
                  <button
                    type="button"
                    onClick={() => setExactForeignAmounts({})}
                    className="rounded-lg px-2 py-1 font-medium"
                    style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
                  >
                    清空
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {activeMembers.map((m) => (
                  <div
                    key={m.user_id}
                    className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
                    style={{ background: 'var(--subtle)' }}
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <MemberAvatar
                        name={m.display_name}
                        avatar={m.avatar}
                        userId={m.user_id}
                        size="sm"
                      />
                      <span className="truncate font-semibold">
                        {m.user_id === currentUserId ? '我' : m.display_name}
                      </span>
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span style={{ color: 'var(--muted)' }}>{currency}</span>
                      <input
                        type="number"
                        min={0}
                        value={exactForeignAmounts[m.user_id] || ''}
                        onChange={(e) =>
                          setExactForeignAmounts((prev) => ({
                            ...prev,
                            [m.user_id]: Math.max(
                              0,
                              Math.round(Number(e.target.value || 0))
                            ),
                          }))
                        }
                        placeholder="0"
                        className="w-24 rounded-lg px-2 py-1 text-right font-bold tabular-nums focus:outline-none"
                        style={{ background: 'var(--card)', color: 'var(--ink)' }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span
                  className="font-semibold"
                  style={{
                    color:
                      items.length === 0 || itemCompletion.incomplete > 0
                        ? 'var(--warn)'
                        : 'var(--pos-text)',
                  }}
                >
                  {items.length === 0
                    ? '尚未新增分帳項目'
                    : `已完成 ${itemCompletion.completed} / ${itemCompletion.total} 項`}
                </span>
                <button
                  type="button"
                  onClick={addItemRow}
                  className="inline-flex items-center gap-1 font-semibold"
                  style={{ color: 'var(--brand)' }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  新增一項
                </button>
              </div>
              {items.map((item, idx) => {
                const rowMissing: string[] = [];
                if (!item.label.trim()) rowMissing.push('缺品名');
                if (Math.round(item.amountMinor || 0) <= 0)
                  rowMissing.push('缺金額');
                if (item.participantIds.length === 0)
                  rowMissing.push('缺分攤人');
                const rowIncomplete = rowMissing.length > 0;
                return (
                  <div
                    key={item.id}
                    className="rounded-2xl p-3 space-y-2"
                    style={{
                      background: 'var(--subtle)',
                      border: rowIncomplete
                        ? '1px solid var(--warn)'
                        : '1px solid transparent',
                    }}
                  >
                    {rowIncomplete && (
                      <p
                        className="text-[11px] font-semibold"
                        style={{ color: 'var(--warn)' }}
                      >
                        第 {idx + 1} 項 · {rowMissing.join(' · ')}
                      </p>
                    )}
                    <div className="flex gap-2">
                      <div className="flex-1 space-y-1">
                        <input
                          type="text"
                          value={item.label}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, label: e.target.value } : row
                              )
                            )
                          }
                          placeholder="品項名稱"
                          className="w-full rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                          style={{ background: 'var(--card)', color: 'var(--ink)' }}
                        />
                        {item.translatedLabel !== null &&
                          item.translatedLabel !== undefined && (
                            <input
                              type="text"
                              value={item.translatedLabel}
                              onChange={(e) =>
                                setItems((prev) =>
                                  prev.map((row, i) =>
                                    i === idx
                                      ? {
                                          ...row,
                                          translatedLabel: e.target.value || null,
                                        }
                                      : row
                                  )
                                )
                              }
                              placeholder="中文翻譯"
                              className="w-full rounded-lg px-2.5 py-1 text-xs"
                              style={{
                                background: 'var(--card)',
                                color: 'var(--muted)',
                              }}
                            />
                          )}
                      </div>
                      <input
                        type="number"
                        min={0}
                        value={item.amountMinor || ''}
                        onChange={(e) =>
                          setItems((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? { ...row, amountMinor: Number(e.target.value) }
                                : row
                            )
                          )
                        }
                        placeholder="金額"
                        className="w-20 self-start rounded-lg px-2 py-1.5 text-xs font-bold tabular-nums"
                        style={{ background: 'var(--card)', color: 'var(--ink)' }}
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setItems((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="self-start p-1"
                        style={{ color: 'var(--danger)' }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {activeMembers.map((m) => {
                        const selected = item.participantIds.includes(m.user_id);
                        return (
                          <button
                            key={m.user_id}
                            type="button"
                            onClick={() =>
                              setItems((prev) =>
                                prev.map((row, i) => {
                                  if (i !== idx) return row;
                                  const next = selected
                                    ? row.participantIds.filter(
                                        (x) => x !== m.user_id
                                      )
                                    : [...row.participantIds, m.user_id];
                                  return {
                                    ...row,
                                    participantIds: next,
                                  };
                                })
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-full pl-1 pr-2.5 py-0.5 text-[11px] font-semibold transition"
                            style={
                              selected
                                ? { background: 'var(--brand)', color: '#ffffff' }
                                : { background: 'var(--card)', color: 'var(--muted)' }
                            }
                          >
                            <MemberAvatar
                              name={m.display_name}
                              avatar={m.avatar}
                              userId={m.user_id}
                              size="xs"
                              ring={selected}
                            />
                            <span>
                              {m.user_id === currentUserId ? '我' : m.display_name}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Optional Private Lock Row (Appears Automatically Only When Self-Paid & Self-Only) */}
          {isSelfOnly && (
            <label
              className="flex cursor-pointer items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-xs"
              style={{
                background: hidePrivate ? 'var(--brand-soft)' : 'var(--subtle)',
                border: hidePrivate
                  ? '1px solid var(--brand)'
                  : '1px solid transparent',
              }}
            >
              <span className="inline-flex items-center gap-2 font-semibold">
                <Lock
                  className="h-3.5 w-3.5 shrink-0"
                  style={{
                    color: hidePrivate ? 'var(--brand)' : 'var(--muted)',
                  }}
                />
                <span>私帳隱藏 · 連收據也僅自己看得到</span>
              </span>
              <input
                type="checkbox"
                checked={hidePrivate}
                onChange={(e) => setHidePrivate(e.target.checked)}
                className="h-4 w-4 shrink-0 accent-[#2b5cd9]"
              />
            </label>
          )}
        </div>

        {/* 5. Single Collapsible Drawer for All Secondary Details */}
        <div
          className="rounded-2xl overflow-hidden"
          style={{ border: '1px solid var(--border)' }}
        >
          <button
            type="button"
            onClick={() => setShowMore((v) => !v)}
            className="flex w-full items-center justify-between px-3.5 py-3 text-xs"
          >
            <span className="inline-flex items-center gap-2 font-semibold">
              <SlidersHorizontal
                className="h-3.5 w-3.5"
                style={{ color: 'var(--brand)' }}
              />
              匯率、手續費、回饋、免稅與時間
            </span>
            <span
              className="inline-flex items-center gap-1"
              style={{ color: 'var(--muted)' }}
            >
              <span>{summaryPill}</span>
              {showMore ? (
                <ChevronUp className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
            </span>
          </button>

          {showMore && (
            <div
              className="space-y-3 border-t p-3.5 text-xs"
              style={{ borderColor: 'var(--border)' }}
            >
              {/* Quick 1-Tap Presets */}
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setBillingMode('estimate');
                    setFxFeePct(Number((trip.defaultFxFeeBps / 100).toFixed(2)));
                    setCashbackPct(
                      Number((trip.defaultCashbackBps / 100).toFixed(2))
                    );
                  }}
                  className="rounded-lg px-2.5 py-1.5 font-medium"
                  style={{ background: 'var(--subtle)' }}
                >
                  刷卡預設
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBillingMode('estimate');
                    setFxFeePct(0);
                    setCashbackPct(0);
                  }}
                  className="rounded-lg px-2.5 py-1.5 font-medium"
                  style={{ background: 'var(--subtle)' }}
                >
                  現金 0%
                </button>
                <button
                  type="button"
                  onClick={applyDefaultTaxRefund}
                  className="rounded-lg px-2.5 py-1.5 font-medium"
                  style={{
                    background: 'var(--pos-soft)',
                    color: 'var(--pos-text)',
                  }}
                >
                  試算免稅 {(trip.defaultTaxRefundBps / 100).toFixed(0)}%
                </button>
              </div>

              {/* Estimate vs Direct Card Bill TWD */}
              <div
                className="grid grid-cols-2 gap-1 rounded-xl p-1 font-semibold"
                style={{ background: 'var(--subtle)' }}
              >
                <button
                  type="button"
                  onClick={() => setBillingMode('estimate')}
                  className="rounded-lg py-1.5"
                  style={
                    billingMode === 'estimate'
                      ? { background: 'var(--card)', color: 'var(--ink)' }
                      : { color: 'var(--muted)' }
                  }
                >
                  依匯率與 %
                </button>
                <button
                  type="button"
                  onClick={() => setBillingMode('bill_twd')}
                  className="rounded-lg py-1.5"
                  style={
                    billingMode === 'bill_twd'
                      ? { background: 'var(--card)', color: 'var(--ink)' }
                      : { color: 'var(--muted)' }
                  }
                >
                  直接填帳單台幣
                </button>
              </div>

              {billingMode === 'bill_twd' ? (
                <div className="grid grid-cols-2 gap-2.5">
                  <label className="col-span-2 block">
                    <span style={{ color: 'var(--muted)' }}>
                      帳單實刷台幣 · 反推匯率{' '}
                      {livePreview ? livePreview.effectiveFxRate : fxRate}
                    </span>
                    <input
                      type="number"
                      min={0}
                      value={actualBillTwd}
                      onChange={(e) => setActualBillTwd(e.target.value)}
                      placeholder="直接填入銀行簡訊台幣"
                      className="mt-1 w-full rounded-xl px-3 py-2 text-sm font-semibold tabular-nums"
                      style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                    />
                  </label>
                  <label className="block">
                    <span style={{ color: 'var(--muted)' }}>實際手續費台幣</span>
                    <input
                      type="number"
                      min={0}
                      value={actualFeeTwd}
                      onChange={(e) => setActualFeeTwd(e.target.value)}
                      placeholder="0"
                      className="mt-1 w-full rounded-xl px-3 py-2 text-sm tabular-nums"
                      style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                    />
                  </label>
                  <label className="block">
                    <span style={{ color: 'var(--muted)' }}>實際回饋台幣</span>
                    <input
                      type="number"
                      min={0}
                      value={actualCashbackTwd}
                      onChange={(e) => setActualCashbackTwd(e.target.value)}
                      placeholder="0"
                      className="mt-1 w-full rounded-xl px-3 py-2 text-sm tabular-nums"
                      style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                    />
                  </label>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="block">
                    <div className="flex items-center justify-between gap-1">
                      <span style={{ color: 'var(--muted)' }}>
                        匯率{fxLiveDate ? ` · ${fxLiveDate}` : ''}
                      </span>
                      {currency !== 'TWD' && (
                        <button
                          type="button"
                          disabled={fetchingFx}
                          onClick={() => void handleFetchLiveFx()}
                          className="inline-flex items-center gap-1 font-semibold disabled:opacity-50"
                          style={{ color: 'var(--brand)' }}
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${fetchingFx ? 'animate-spin' : ''}`}
                          />
                          {fetchingFx ? '抓取中…' : '抓即時'}
                        </button>
                      )}
                    </div>
                    <input
                      type="number"
                      step="0.0005"
                      min={0.001}
                      value={fxRate}
                      onChange={(e) => {
                        setFxLiveDate(null);
                        setFxRate(Number(e.target.value));
                      }}
                      className="mt-1 w-full rounded-xl px-3 py-2 text-sm tabular-nums"
                      style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                    />
                  </div>
                  <label className="block">
                    <span style={{ color: 'var(--muted)' }}>海外手續費 %</span>
                    <input
                      type="number"
                      step="0.1"
                      min={0}
                      value={fxFeePct}
                      onChange={(e) => setFxFeePct(Number(e.target.value))}
                      className="mt-1 w-full rounded-xl px-3 py-2 text-sm tabular-nums"
                      style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                    />
                  </label>
                  <label className="block">
                    <span style={{ color: 'var(--muted)' }}>刷卡回饋 %</span>
                    <input
                      type="number"
                      step="0.1"
                      min={0}
                      value={cashbackPct}
                      onChange={(e) => setCashbackPct(Number(e.target.value))}
                      className="mt-1 w-full rounded-xl px-3 py-2 text-sm tabular-nums"
                      style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                    />
                  </label>
                  <label className="block">
                    <span style={{ color: 'var(--muted)' }}>
                      免稅退稅 · {currency}
                    </span>
                    <input
                      type="number"
                      min={0}
                      value={taxRefundMinor || ''}
                      onChange={(e) => setTaxRefundMinor(Number(e.target.value))}
                      placeholder="0"
                      className="mt-1 w-full rounded-xl px-3 py-2 text-sm tabular-nums"
                      style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                    />
                  </label>
                </div>
              )}

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="block">
                  <span style={{ color: 'var(--muted)' }}>消費時間</span>
                  <input
                    type="datetime-local"
                    value={spentAt}
                    onChange={(e) => setSpentAt(e.target.value)}
                    className="mt-1 w-full rounded-xl px-2.5 py-2 text-xs tabular-nums"
                    style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                  />
                </label>
                <label className="block">
                  <span style={{ color: 'var(--muted)' }}>外加稅金或折扣</span>
                  <div className="mt-1 flex gap-1">
                    <input
                      type="number"
                      min={0}
                      value={taxMinor || ''}
                      onChange={(e) => setTaxMinor(Number(e.target.value))}
                      placeholder="稅"
                      className="w-1/2 rounded-xl px-2 py-2 text-xs tabular-nums"
                      style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                    />
                    <input
                      type="number"
                      min={0}
                      value={discountMinor || ''}
                      onChange={(e) => setDiscountMinor(Number(e.target.value))}
                      placeholder="折"
                      className="w-1/2 rounded-xl px-2 py-2 text-xs tabular-nums"
                      style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                    />
                  </div>
                </label>
              </div>

              <label
                className="flex items-center justify-between rounded-xl px-3 py-2"
                style={{ background: 'var(--subtle)' }}
              >
                <span>刷卡回饋折抵給全體分攤成員</span>
                <input
                  type="checkbox"
                  checked={cashbackShared}
                  onChange={(e) => setCashbackShared(e.target.checked)}
                  className="h-4 w-4 accent-[#2b5cd9]"
                />
              </label>

              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="備註 · 選填"
                className="w-full rounded-xl px-3 py-2 text-xs"
                style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
              />
            </div>
          )}
        </div>

        {/* Auto-incomplete hint or Live Per-Member Split Chips */}
        {derivedStatus === 'pending_split' ? (
          <div
            className="rounded-xl px-3.5 py-2.5 text-xs font-medium"
            style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
          >
            待補齊 · 還差 {missingReasons.join('、')}，儲存後將自動置頂，補完即納入結算。
          </div>
        ) : (
          livePreview &&
          livePreview.splits.length > 0 && (
            <div className="flex flex-wrap gap-1.5 text-xs tabular-nums">
              {livePreview.splits.map((s) => (
                <span
                  key={s.userId}
                  className="inline-flex items-center gap-1.5 rounded-full pl-1.5 pr-2.5 py-1"
                  style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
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
                  <strong>{formatTwd(s.owedBaseMinor)}</strong>
                </span>
              ))}
            </div>
          )
        )}

        {/* Compact Low-Res Receipt Thumbnails Lined Up at Bottom (Tap to Zoom & Swipe) */}
        {receiptUrls.length > 0 && (
          <div className="space-y-1">
            <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
              收據縮圖 · 共 {receiptUrls.length} 張 · 點擊放大左右滑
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
                    className="h-14 w-12 object-cover"
                  />
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Bottom Actions */}
        <div className="flex gap-2.5 pt-1">
          {editingExpense && (
            <button
              type="button"
              disabled={saving}
              onClick={handleDelete}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-3 text-sm font-semibold"
              style={{
                background: 'var(--danger-soft)',
                color: 'var(--danger)',
              }}
            >
              <Trash2 className="h-4 w-4" />
              刪除
            </button>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="flex-1 rounded-xl py-3 text-sm font-semibold text-white disabled:opacity-50"
            style={{ background: 'var(--brand)' }}
          >
            {saving
              ? '儲存中…'
              : editingExpense
                ? '儲存修改'
                : '儲存這筆消費'}
          </button>
        </div>
      </div>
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
