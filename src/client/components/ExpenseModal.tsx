import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Coins,
  Lock,
  Plus,
  Receipt,
  RefreshCw,
  SlidersHorizontal,
  Store,
  Trash2,
  Users,
} from 'lucide-react';
import { DESKTOP_LAYOUT_MEDIA_QUERY } from '../lib/env-detect';
import { APPLE_EASE, RAIL_SPRING, TAP_SPRING } from '../lib/motion';
import { useEdgeSwipeBack } from '../lib/useEdgeSwipeBack';
import {
  resolveThreeTierSheetHeight,
  useSheetSwipeDismiss,
  type SheetDetent,
} from '../lib/useSheetSwipeDismiss';
import {
  allocateByWeights,
  calculateExpenseBreakdown,
  type ExpenseLineItem,
  type SplitMode,
} from '../../shared/ledger-math';
import { type ExpenseSaveJobInput } from '../lib/expense-save-queue';
import { fetchLatestFxRate } from '../lib/fx-client';
import { AiSplitAssistant, type AiSplitAssignment } from './AiSplitAssistant';
import { AppleSwitch } from './AppleSwitch';
import { ConfirmDialog } from './ConfirmDialog';
import { MemberAvatar } from './MemberAvatar';
import { PhotoLightbox } from './PhotoLightbox';
import {
  BoundedPageDeck,
  ResponsiveSectionRail,
  type RailSection,
} from './ResponsiveSectionRail';
import { SwipeableEditItemRow } from './SwipeableEditItemRow';
import {
  formatForeign,
  formatMemberLabel,
  formatTimezoneLabel,
  formatTrimmedDecimal,
  formatTwd,
  getDeviceTimezone,
  inferTimezoneFromCurrency,
  normalizeDateTimeInput,
  normalizeTrimmedNumericText,
  receiptKeyToUrl,
  type ExpenseDraftPrefill,
  type ExpenseRecord,
  type TripDetail,
  type TripMember,
} from '../types';

export type ExpenseModalInitialSection = 'overview' | 'split' | 'items';
type ExpenseRailSectionId = 'amount' | 'store' | 'items' | 'split' | 'adjust';
type AdjustTabId = 'billing' | 'refund' | 'fee' | 'cashback' | 'fx';

type EditRowEntry =
  | { kind: 'item'; item: ExpenseLineItem; idx: number; key: string }
  | { kind: 'tax'; key: 'tax' }
  | { kind: 'includedTax'; key: 'includedTax' }
  | { kind: 'discount'; key: 'discount' };

interface AiSplitSnapshot {
  paymentMethod: 'card' | 'cash';
  fxFeePct: number;
  cashbackPct: number;
  fxRate: number;
  fxSource: 'auto' | 'cash_avg' | 'manual';
  actualBillTwd: string;
  actualFeeTwd: string;
  actualCashbackTwd: string;
  paidBy: string;
  deferSplit: boolean;
  singlePersonMode: boolean;
  splitMode: SplitMode;
  hidePrivate: boolean;
  participantIds: string[];
  shares: Record<string, number>;
  exactForeignAmounts: Record<string, number>;
  items: ExpenseLineItem[];
}

interface PendingDeleteItem {
  kind: 'item' | 'tax' | 'includedTax' | 'discount';
  id?: string;
  label: string;
}

function currencyZhName(cur: string): string {
  if (cur === 'KRW') return '韓元';
  if (cur === 'JPY') return '日圓';
  if (cur === 'TWD') return '新台幣';
  if (cur === 'USD') return '美元';
  return cur;
}

function currencySymbolBadge(cur: string): string {
  if (cur === 'TWD') return 'NT$';
  if (cur === 'JPY') return '¥';
  if (cur === 'KRW') return '₩';
  return cur;
}

function mapInitialSection(
  initialSection?: ExpenseModalInitialSection
): ExpenseRailSectionId {
  if (initialSection === 'items') return 'items';
  if (initialSection === 'split') return 'split';
  return 'amount';
}

function isBlankDraftItem(item: ExpenseLineItem): boolean {
  return (
    !item.label.trim() &&
    !(item.translatedLabel || '').trim() &&
    Math.round(item.amountMinor || 0) <= 0
  );
}

function normalizeNonNegInt(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
}

function normalizeDecimal(value: number, decimals: number): number {
  if (!Number.isFinite(value)) return 0;
  return Number(Math.max(0, value).toFixed(decimals));
}

export interface CanonicalExpenseSnapshotInput {
  title: string;
  spentAt: string;
  spentTimezone: string;
  isPreTrip: boolean;
  category: string;
  note: string;
  currency: string;
  subtotalMinor: number;
  taxMinor: number;
  includedTaxMinor: number;
  discountMinor: number;
  taxRefundMinor: number;
  taxRefundBaseMinor: number;
  fxRate: number;
  fxSource: 'auto' | 'cash_avg' | 'manual';
  fxFeePct: number;
  cashbackPct: number;
  cashbackShared: boolean;
  actualBillTwd: string;
  actualFeeTwd: string;
  actualCashbackTwd: string;
  hidePrivate: boolean;
  paidBy: string;
  deferSplit: boolean;
  splitMode: SplitMode;
  participantIds: string[];
  items: ExpenseLineItem[];
  shares: Record<string, number>;
  exactForeignAmounts: Record<string, number>;
  receiptR2Keys: string[];
}

export function buildCanonicalExpenseSnapshot(
  input: CanonicalExpenseSnapshotInput
): string {
  const normalizedItems = input.items
    .filter((item) => !isBlankDraftItem(item))
    .map((item) => ({
      id: item.id,
      label: item.label.trim(),
      translatedLabel: (item.translatedLabel || '').trim() || null,
      amountMinor: normalizeNonNegInt(item.amountMinor || 0),
      participantIds: Array.from(new Set(item.participantIds)).sort(),
    }));

  const normalizedShares =
    input.splitMode === 'shares'
      ? Object.entries(input.shares)
          .map(
            ([uid, weight]) =>
              [uid, normalizeDecimal(Number(weight) || 0, 4)] as const
          )
          .filter(([, weight]) => weight > 0)
          .sort(([a], [b]) => a.localeCompare(b))
      : [];

  const normalizedExactForeignAmounts =
    input.splitMode === 'exact'
      ? Object.entries(input.exactForeignAmounts)
          .map(
            ([uid, amt]) =>
              [uid, normalizeNonNegInt(Number(amt) || 0)] as const
          )
          .filter(([, amt]) => amt > 0)
          .sort(([a], [b]) => a.localeCompare(b))
      : [];

  return JSON.stringify({
    title: input.title.trim(),
    spentAt: input.spentAt.trim(),
    spentTimezone: (input.spentTimezone || '').trim(),
    isPreTrip: Boolean(input.isPreTrip),
    category: input.category.trim(),
    note: input.note.trim(),
    currency: input.currency.trim().toUpperCase(),
    subtotalMinor: normalizeNonNegInt(input.subtotalMinor),
    taxMinor: normalizeNonNegInt(input.taxMinor),
    includedTaxMinor: normalizeNonNegInt(input.includedTaxMinor),
    discountMinor: normalizeNonNegInt(input.discountMinor),
    taxRefundMinor: normalizeNonNegInt(input.taxRefundMinor),
    taxRefundBaseMinor: normalizeNonNegInt(input.taxRefundBaseMinor),
    fxRate: normalizeDecimal(input.fxRate, 6),
    fxSource: input.fxSource,
    fxFeePct: normalizeDecimal(input.fxFeePct, 2),
    cashbackPct: normalizeDecimal(input.cashbackPct, 2),
    cashbackShared: Boolean(input.cashbackShared),
    actualBillTwd: input.actualBillTwd.trim(),
    actualFeeTwd: input.actualFeeTwd.trim(),
    actualCashbackTwd: input.actualCashbackTwd.trim(),
    hidePrivate: Boolean(input.hidePrivate),
    paidBy: input.paidBy || '',
    deferSplit: Boolean(input.deferSplit),
    splitMode: input.splitMode,
    participantIds: Array.from(new Set(input.participantIds)).sort(),
    items: normalizedItems,
    shares: normalizedShares,
    exactForeignAmounts: normalizedExactForeignAmounts,
    receiptR2Keys: [...input.receiptR2Keys],
  });
}

function useIsLargeFont(): boolean {
  const [isLarge, setIsLarge] = useState<boolean>(() => {
    if (typeof document === 'undefined') return false;
    return document.documentElement.dataset.fontScale === 'large';
  });

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const el = document.documentElement;
    const sync = () => setIsLarge(el.dataset.fontScale === 'large');
    sync();
    if (typeof MutationObserver === 'undefined') return;
    const mo = new MutationObserver(sync);
    mo.observe(el, { attributes: true, attributeFilter: ['data-font-scale'] });
    return () => mo.disconnect();
  }, []);

  return isLarge;
}

interface Props {
  trip: TripDetail;
  members: TripMember[];
  currentUserId: string;
  personalFxFeeBps?: number | null;
  personalCashbackBps?: number | null;
  personalDefaultCurrency?: string | null;
  personalCashFxRate?: number | null;
  editingExpense: ExpenseRecord | null;
  prefillDraft?: ExpenseDraftPrefill | null;
  initialSection?: ExpenseModalInitialSection;
  initialDetent?: SheetDetent;
  fromHandoff?: boolean;
  forceDirty?: boolean;
  onDismissStart?: () => void;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onDeleted?: () => Promise<void> | void;
  onQueueSave?: (job: ExpenseSaveJobInput) => void;
  onEnqueueSave?: (job: ExpenseSaveJobInput) => void;
  onNotify?: (message: string) => void;
}

export function ExpenseModal({
  trip,
  members,
  currentUserId,
  personalFxFeeBps,
  personalCashbackBps,
  personalDefaultCurrency,
  personalCashFxRate = null,
  editingExpense,
  prefillDraft,
  initialSection,
  initialDetent,
  fromHandoff = false,
  forceDirty = false,
  onDismissStart,
  onClose,
  onSaved,
  onDeleted,
  onQueueSave,
  onEnqueueSave,
  onNotify,
}: Props) {
  const reducedMotion = useReducedMotion();
  const isLargeFont = useIsLargeFont();
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(DESKTOP_LAYOUT_MEDIA_QUERY).matches
      : false
  );
  const [isDesktopEnter] = useState<boolean>(isDesktop);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia(DESKTOP_LAYOUT_MEDIA_QUERY);
    const sync = () => setIsDesktop(mql.matches);
    sync();
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', sync);
      return () => mql.removeEventListener('change', sync);
    }
    mql.addListener(sync);
    return () => mql.removeListener(sync);
  }, []);
  const uidPrefix = useId();
  const titleId = `${uidPrefix}-title`;
  const amountInputId = `${uidPrefix}-amount`;
  const storeInputId = `${uidPrefix}-store`;
  const categorySelectId = `${uidPrefix}-category`;
  const spentAtInputId = `${uidPrefix}-spent-at`;
  const preTripSwitchId = `${uidPrefix}-pretrip`;
  const noteInputId = `${uidPrefix}-note`;
  const paidBySelectId = `${uidPrefix}-paid-by`;
  const splitModeSelectId = `${uidPrefix}-split-mode`;
  const privateSwitchId = `${uidPrefix}-private`;
  const billTwdInputId = `${uidPrefix}-bill-twd`;
  const refundForeignInputId = `${uidPrefix}-refund-foreign`;
  const refundTwdInputId = `${uidPrefix}-refund-twd`;
  const feeTwdInputId = `${uidPrefix}-fee-twd`;
  const cashbackPctInputId = `${uidPrefix}-cb-pct`;
  const cashbackTwdInputId = `${uidPrefix}-cb-twd`;
  const cashbackShareSwitchId = `${uidPrefix}-cb-share`;
  const cashFxInputId = `${uidPrefix}-cash-fx`;
  const itemLabelInputId = `${uidPrefix}-item-label`;
  const itemTransInputId = `${uidPrefix}-item-trans`;
  const itemAmountInputId = `${uidPrefix}-item-amount`;
  const taxInputId = `${uidPrefix}-tax`;
  const includedTaxInputId = `${uidPrefix}-included-tax`;
  const discountInputId = `${uidPrefix}-discount`;

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const addedDraftItemIdsRef = useRef<Set<string>>(new Set());
  const liveEditEntriesPerPageRef = useRef<number | null>(null);
  const handleEditItemsPerPageChange = useCallback((count: number) => {
    liveEditEntriesPerPageRef.current = count;
  }, []);

  const activeMembers = useMemo(() => {
    const list = members.filter((m) => m.status === 'active');
    return [...list].sort((a, b) => {
      if (a.user_id === currentUserId) return -1;
      if (b.user_id === currentUserId) return 1;
      const aProxy = Boolean(a.is_proxy) ? 1 : 0;
      const bProxy = Boolean(b.is_proxy) ? 1 : 0;
      return aProxy - bProxy;
    });
  }, [members, currentUserId]);

  const regularMembers = useMemo(() => {
    const list = activeMembers.filter((m) => !m.is_proxy);
    return list.length > 0 ? list : activeMembers;
  }, [activeMembers]);

  const privateProxyMemberIdSet = useMemo(
    () =>
      new Set(
        activeMembers
          .filter((m) => Boolean(m.is_proxy) && !m.proxy_is_public)
          .map((m) => m.user_id)
      ),
    [activeMembers]
  );

  const memberAvatarMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.avatar ?? ''])),
    [members]
  );

  const memberNameMap = useMemo(
    () => new Map(activeMembers.map((m) => [m.user_id, m.display_name])),
    [activeMembers]
  );

  const initialItems = useMemo<ExpenseLineItem[]>(() => {
    if (editingExpense?.items && editingExpense.items.length > 0) {
      return editingExpense.items;
    }
    if (prefillDraft?.items && prefillDraft.items.length > 0) {
      const allIds = regularMembers.map((m) => m.user_id);
      return prefillDraft.items.map((item) => ({
        ...item,
        participantIds:
          item.participantIds.length > 0 ? item.participantIds : allIds,
      }));
    }
    return [];
  }, [editingExpense, prefillDraft, regularMembers]);

  const initialCurrency =
    editingExpense?.currency ??
    prefillDraft?.currency ??
    personalDefaultCurrency ??
    trip.defaultForeignCurrency;

  const [activeSection, setActiveSection] = useState<ExpenseRailSectionId>(() =>
    mapInitialSection(initialSection)
  );
  const [title, setTitle] = useState(
    editingExpense?.title ?? prefillDraft?.title ?? ''
  );
  const [spentAt, setSpentAt] = useState(
    normalizeDateTimeInput(editingExpense?.spentAt ?? prefillDraft?.spentAt)
  );
  const [spentTimezone, setSpentTimezone] = useState<string>(
    () =>
      editingExpense?.spentTimezone ??
      prefillDraft?.spentTimezone ??
      getDeviceTimezone()
  );
  const [isPreTrip, setIsPreTrip] = useState<boolean>(() =>
    Boolean(editingExpense?.isPreTrip ?? prefillDraft?.isPreTrip)
  );
  const [category, setCategory] = useState(
    editingExpense?.category ??
      prefillDraft?.category ??
      trip.customCategories?.[0] ??
      '餐飲'
  );
  const [note, setNote] = useState(
    editingExpense?.note ?? prefillDraft?.note ?? ''
  );
  const [currency, setCurrency] = useState(initialCurrency);
  const [subtotalMinor, setSubtotalMinor] = useState(
    editingExpense?.subtotalMinor ?? prefillDraft?.subtotalMinor ?? 0
  );
  const [taxMinor, setTaxMinor] = useState(
    editingExpense?.taxMinor ?? prefillDraft?.taxMinor ?? 0
  );
  const [includedTaxMinor, setIncludedTaxMinor] = useState(
    editingExpense?.includedTaxMinor ?? prefillDraft?.includedTaxMinor ?? 0
  );
  const [discountMinor, setDiscountMinor] = useState(
    editingExpense?.discountMinor ?? prefillDraft?.discountMinor ?? 0
  );
  const [taxRefundMinor, setTaxRefundMinor] = useState(
    editingExpense?.taxRefundMinor ?? prefillDraft?.taxRefundMinor ?? 0
  );
  const [taxRefundBaseMinor, setTaxRefundBaseMinor] = useState(
    editingExpense?.taxRefundBaseMinor ?? prefillDraft?.taxRefundBaseMinor ?? 0
  );
  const [aiExpectedTotalMinor] = useState<number | null>(() => {
    const check = prefillDraft?.aiMathCheck;
    if (check && !check.ok && check.receiptTotalMinor > 0) {
      return Math.round(check.receiptTotalMinor);
    }
    return null;
  });
  const [taxRefundCurrency, setTaxRefundCurrency] = useState<'foreign' | 'twd'>(
    () =>
      (editingExpense?.taxRefundBaseMinor ??
        prefillDraft?.taxRefundBaseMinor ??
        0) > 0 &&
      !(editingExpense?.taxRefundMinor ?? prefillDraft?.taxRefundMinor)
        ? 'twd'
        : 'foreign'
  );

  const initialPaymentMethod: 'card' | 'cash' = (() => {
    if (prefillDraft?.isCash) return 'cash';
    if (editingExpense) {
      return editingExpense.fxFeeBps === 0 &&
        editingExpense.cashbackBps === 0 &&
        !editingExpense.actualFxFeeBaseMinor &&
        !editingExpense.cashbackFixedBase
        ? 'cash'
        : 'card';
    }
    return 'card';
  })();

  const canUsePersonalCashFx = (cur: string) =>
    cur !== 'TWD' &&
    cur === trip.defaultForeignCurrency &&
    personalCashFxRate !== null &&
    personalCashFxRate > 0;

  const useInitialCashFx =
    !editingExpense &&
    initialPaymentMethod === 'cash' &&
    canUsePersonalCashFx(initialCurrency);

  function resolvePayerDefaults(payerId: string) {
    const payer = members.find((m) => m.user_id === payerId);
    const payerFxRate = trip.lockFxRate
      ? trip.defaultFxRate
      : (payer?.trip_fx_rate ??
          (payerId === currentUserId ? trip.myFxRate : null) ??
          trip.defaultFxRate);
    const payerFeeBps =
      payer?.effective_fx_fee_bps ??
      (payerId === currentUserId ? personalFxFeeBps : null) ??
      trip.defaultFxFeeBps;
    const payerCashbackBps =
      payer?.effective_cashback_bps ??
      (payerId === currentUserId ? personalCashbackBps : null) ??
      trip.defaultCashbackBps;
    const payerCashbackShared =
      payer?.effective_cashback_shared ??
      (payerId === currentUserId ? trip.myCashbackShared : null) ??
      trip.defaultCashbackShared;
    return {
      fxRate: payerFxRate,
      feePct: Number((payerFeeBps / 100).toFixed(2)),
      cashbackPct: Number((payerCashbackBps / 100).toFixed(2)),
      cashbackShared: Boolean(payerCashbackShared),
    };
  }

  const initPayerId = editingExpense
    ? (editingExpense.paidBy ?? '')
    : prefillDraft?.paidBy !== undefined
      ? (prefillDraft.paidBy ?? '')
      : currentUserId;
  const initialPayerDefaults = resolvePayerDefaults(initPayerId || currentUserId);

  const [fxRate, setFxRate] = useState(
    editingExpense?.fxRate ??
      (prefillDraft?.fxRate && prefillDraft.fxRate > 0
        ? prefillDraft.fxRate
        : useInitialCashFx
          ? personalCashFxRate!
          : initialCurrency === 'TWD'
            ? 1
            : initialCurrency === 'KRW' && trip.defaultForeignCurrency !== 'KRW'
              ? 0.0235
              : initialCurrency === 'JPY' && trip.defaultForeignCurrency !== 'JPY'
                ? 0.215
                : initialPayerDefaults.fxRate)
  );
  const [fxSource, setFxSource] = useState<'auto' | 'cash_avg' | 'manual'>(
    editingExpense?.fxSource ?? (useInitialCashFx ? 'cash_avg' : 'auto')
  );
  const myDefaultFeeBps = Math.round(initialPayerDefaults.feePct * 100);
  const myDefaultCashbackBps = Math.round(initialPayerDefaults.cashbackPct * 100);
  const myDefaultFeePct = initialPayerDefaults.feePct;
  const myDefaultCashbackPct = initialPayerDefaults.cashbackPct;

  const [paymentMethod, setPaymentMethod] = useState<'card' | 'cash'>(
    initialPaymentMethod
  );
  const [fxFeePct, setFxFeePct] = useState(
    prefillDraft?.isCash || (!editingExpense && initialCurrency === 'TWD')
      ? 0
      : Number(((editingExpense?.fxFeeBps ?? myDefaultFeeBps) / 100).toFixed(2))
  );
  const [cashbackPct, setCashbackPct] = useState(
    prefillDraft?.isCash
      ? 0
      : Number(
          ((editingExpense?.cashbackBps ?? myDefaultCashbackBps) / 100).toFixed(
            2
          )
        )
  );
  const [cashbackPctText, setCashbackPctText] = useState<string>(() =>
    formatTrimmedDecimal(
      prefillDraft?.isCash
        ? 0
        : Number(
            (
              (editingExpense?.cashbackBps ?? myDefaultCashbackBps) /
              100
            ).toFixed(2)
          )
    )
  );
  const cashbackPctFocusedRef = useRef(false);
  useEffect(() => {
    if (!cashbackPctFocusedRef.current) {
      setCashbackPctText(formatTrimmedDecimal(cashbackPct));
    }
  }, [cashbackPct]);
  const [editingItemKey, setEditingItemKey] = useState<string | null>(null);
  const [editPageIndex, setEditPageIndex] = useState(0);
  const [editDeckTotalPages, setEditDeckTotalPages] = useState(1);
  const [sharesPageIndex, setSharesPageIndex] = useState(0);
  const [exactPageIndex, setExactPageIndex] = useState(0);
  const [taxDraft, setTaxDraft] = useState<string>('');
  const [includedTaxDraft, setIncludedTaxDraft] = useState<string>('');
  const [discountDraft, setDiscountDraft] = useState<string>('');
  const [cashbackShared, setCashbackShared] = useState(
    editingExpense?.cashbackShared ?? initialPayerDefaults.cashbackShared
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
  const [deferSplit, setDeferSplit] = useState<boolean>(
    () =>
      editingExpense?.status === 'pending_split' ||
      prefillDraft?.status === 'pending_split'
  );
  const [singlePersonMode, setSinglePersonMode] = useState<boolean>(() => {
    if (initialIsPersonalPrivate) return true;
    const initMode =
      editingExpense?.splitMode ?? prefillDraft?.splitMode ?? 'equal';
    const initParts =
      editingExpense?.participantIds ?? prefillDraft?.participantIds ?? [];
    return initMode === 'equal' && initParts.length === 1;
  });
  const [itemSingleSelect, setItemSingleSelect] = useState<boolean>(true);
  const [splitMode, setSplitMode] = useState<SplitMode>(
    initialIsPersonalPrivate
      ? 'equal'
      : (editingExpense?.splitMode ?? prefillDraft?.splitMode ?? 'equal')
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
            : regularMembers.map((m) => m.user_id)
  );
  const [items, setItems] = useState<ExpenseLineItem[]>(initialItems);
  const [shares, setShares] = useState<Record<string, number>>(() => {
    if (
      editingExpense?.shares &&
      Object.keys(editingExpense.shares).length > 0
    ) {
      return editingExpense.shares;
    }
    return Object.fromEntries(
      activeMembers.map((m) => [m.user_id, m.is_proxy ? 0 : 1])
    );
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
  const [fxOfflineFallback, setFxOfflineFallback] = useState(false);
  const [receiptR2Keys] = useState<string[]>(
    editingExpense?.receiptR2Keys ?? prefillDraft?.receiptR2Keys ?? []
  );
  const [adjustTab, setAdjustTab] = useState<AdjustTabId>(
    initialPaymentMethod === 'cash' ? 'refund' : 'billing'
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  // Confirmation dialog states
  const [showUnsavedConfirm, setShowUnsavedConfirm] = useState(false);
  const [showDeleteExpenseConfirm, setShowDeleteExpenseConfirm] =
    useState(false);
  const [pendingDeleteItem, setPendingDeleteItem] =
    useState<PendingDeleteItem | null>(null);

  // AI Split Undo Snapshot
  const [aiUndoSnapshot, setAiUndoSnapshot] = useState<AiSplitSnapshot | null>(
    null
  );

  const canDelete = Boolean(
    editingExpense &&
      (trip.role === 'owner' ||
        trip.role === 'admin' ||
        editingExpense.createdBy === currentUserId ||
        editingExpense.paidBy === currentUserId)
  );

  const queueSave = onQueueSave ?? onEnqueueSave;

  async function handleFetchLiveFx(curOverride?: string) {
    const cur = curOverride ?? currency;
    if (cur === 'TWD') {
      setFxRate(1);
      setFxSource('auto');
      setFxLiveDate(null);
      setFxOfflineFallback(false);
      return;
    }
    setFetchingFx(true);
    try {
      const quote = await fetchLatestFxRate(cur, 'TWD');
      setFxRate(quote.rate);
      setFxSource('auto');
      setFxLiveDate(quote.date);
      setFxOfflineFallback(false);
    } catch {
      setFxOfflineFallback(true);
    } finally {
      setFetchingFx(false);
    }
  }

  // Automatically fetch live FX rate when opening a new draft in a foreign currency different from the trip's default currency
  useEffect(() => {
    if (
      !editingExpense &&
      !(prefillDraft?.fxRate && prefillDraft.fxRate > 0) &&
      !useInitialCashFx &&
      initialCurrency !== 'TWD' &&
      initialCurrency !== trip.defaultForeignCurrency
    ) {
      void handleFetchLiveFx(initialCurrency);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handlePaymentMethodSwitch(next: 'card' | 'cash') {
    setPaymentMethod(next);
    if (next === 'cash') {
      setFxFeePct(0);
      setCashbackPct(0);
      setActualBillTwd('');
      setActualFeeTwd('');
      setActualCashbackTwd('');
      setAdjustTab('refund');
      if (canUsePersonalCashFx(currency)) {
        setFxRate(personalCashFxRate!);
        setFxSource('cash_avg');
        setFxLiveDate(null);
      }
    } else {
      setFxFeePct(currency === 'TWD' ? 0 : myDefaultFeePct);
      setCashbackPct(myDefaultCashbackPct);
      setActualFeeTwd('');
      setActualCashbackTwd('');
      if (adjustTab === 'fx') setAdjustTab('billing');
      if (currency !== 'TWD' && fxSource === 'cash_avg') {
        setFxRate(
          currency === trip.defaultForeignCurrency
            ? trip.defaultFxRate
            : currency === 'KRW'
              ? 0.0235
              : 0.215
        );
        setFxSource('auto');
        void handleFetchLiveFx(currency);
      }
    }
  }

  function handleCurrencySwitch(nextCur: string) {
    setCurrency(nextCur);
    setFxLiveDate(null);
    setFxOfflineFallback(false);
    if (nextCur === 'TWD') {
      setFxRate(1);
      setFxSource('auto');
      setFxFeePct(0);
      setActualBillTwd('');
      setActualFeeTwd('');
      setTaxRefundMinor(0);
      setTaxRefundCurrency('twd');
    } else if (paymentMethod === 'cash' && canUsePersonalCashFx(nextCur)) {
      setFxRate(personalCashFxRate!);
      setFxSource('cash_avg');
    } else {
      const fallbackRate =
        nextCur === trip.defaultForeignCurrency
          ? trip.defaultFxRate
          : nextCur === 'KRW'
            ? 0.0235
            : nextCur === 'JPY'
              ? 0.215
              : fxRate;
      setFxRate(fallbackRate);
      setFxSource('auto');
      if (paymentMethod === 'card') setFxFeePct(myDefaultFeePct);
      void handleFetchLiveFx(nextCur);
    }
  }

  const nonBlankItems = useMemo(
    () => items.filter((item) => !isBlankDraftItem(item)),
    [items]
  );

  const itemsSum = useMemo(
    () =>
      nonBlankItems.reduce(
        (acc, i) => acc + Math.max(0, Math.round(i.amountMinor || 0)),
        0
      ),
    [nonBlankItems]
  );

  const effectiveSubtotal =
    splitMode === 'itemized' && nonBlankItems.length > 0
      ? itemsSum
      : Math.max(0, Math.round(subtotalMinor || 0));

  const foreignAfterTaxDiscount = Math.max(
    0,
    effectiveSubtotal +
      Math.max(0, Math.round(taxMinor || 0)) -
      Math.max(0, Math.round(discountMinor || 0))
  );

  const netForeignTarget = Math.max(
    0,
    foreignAfterTaxDiscount - Math.max(0, Math.round(taxRefundMinor || 0))
  );

  const liveReceiptMismatch =
    aiExpectedTotalMinor !== null
      ? aiExpectedTotalMinor - netForeignTarget
      : 0;

  const hasActualBillTwd = currency !== 'TWD' && actualBillTwd.trim() !== '';
  const hasActualFeeTwd = actualFeeTwd.trim() !== '';
  const hasActualCashbackTwd = actualCashbackTwd.trim() !== '';
  const isPayerCurrentUser = paidBy === currentUserId;

  function applyDefaultTaxRefund() {
    const gross = effectiveSubtotal + taxMinor - discountMinor;
    if (trip.defaultTaxRefundBps <= 0) return;
    const rate = trip.defaultTaxRefundBps / 10000;
    if (taxRefundCurrency === 'twd' || currency === 'TWD') {
      const baseGross =
        actualBillTwd.trim() !== '' && Number(actualBillTwd) > 0
          ? Math.round(Number(actualBillTwd))
          : Math.round(gross * (fxRate > 0 ? fxRate : 0.215));
      if (baseGross <= 0) return;
      setTaxRefundMinor(0);
      setTaxRefundBaseMinor(Math.round((baseGross * rate) / (1 + rate)));
    } else {
      if (gross <= 0) return;
      setTaxRefundBaseMinor(0);
      setTaxRefundMinor(Math.round((gross * rate) / (1 + rate)));
    }
  }

  function toggleParticipant(uid: string) {
    setParticipantIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  }

  function closeInlineItemEditor(nextKey: string | null = null) {
    const closingKey = editingItemKeyRef.current;
    if (
      closingKey &&
      closingKey !== 'tax' &&
      closingKey !== 'includedTax' &&
      closingKey !== 'discount' &&
      addedDraftItemIdsRef.current.has(closingKey)
    ) {
      setItems((prev) =>
        prev.filter((row) => row.id !== closingKey || !isBlankDraftItem(row))
      );
    }
    setEditingItemKey(nextKey);
  }

  function addItemRow() {
    const activeKey = editingItemKeyRef.current;
    if (
      activeKey &&
      activeKey !== 'tax' &&
      activeKey !== 'includedTax' &&
      activeKey !== 'discount' &&
      addedDraftItemIdsRef.current.has(activeKey)
    ) {
      const existingBlank = items.find(
        (row) => row.id === activeKey && isBlankDraftItem(row)
      );
      if (existingBlank) {
        return;
      }
    }
    const newId = crypto.randomUUID();
    addedDraftItemIdsRef.current.add(newId);
    const newIndex = items.length;
    setItems((prev) => [
      ...prev,
      {
        id: newId,
        label: '',
        translatedLabel: null,
        amountMinor: 0,
        participantIds: [currentUserId],
      },
    ]);
    // Jump directly to the trailing page containing the newly appended item (BoundedPageDeck clamps cleanly)
    setEditPageIndex(newIndex + 1);
    setEditingItemKey(newId);
  }

  function requestDeleteEntry(entry: PendingDeleteItem) {
    if (entry.kind === 'item' && entry.id) {
      const target = items.find((i) => i.id === entry.id);
      if (target && isBlankDraftItem(target)) {
        // Delete blank unsaved row immediately without friction
        addedDraftItemIdsRef.current.delete(entry.id);
        setItems((prev) => prev.filter((row) => row.id !== entry.id));
        if (editingItemKey === entry.id) setEditingItemKey(null);
        return;
      }
    }
    setPendingDeleteItem(entry);
  }

  function confirmDeleteEntry() {
    if (!pendingDeleteItem) return;
    if (pendingDeleteItem.kind === 'item' && pendingDeleteItem.id) {
      const targetId = pendingDeleteItem.id;
      const target = items.find((row) => row.id === targetId);
      const deletedAmount = Math.max(0, Math.round(target?.amountMinor || 0));
      addedDraftItemIdsRef.current.delete(targetId);
      const remainingItems = items.filter((row) => row.id !== targetId);
      setItems(remainingItems);

      const baseSub =
        splitMode === 'itemized' && nonBlankItems.length > 0
          ? itemsSum
          : Math.max(0, Math.round(subtotalMinor || 0));
      const nextSub = Math.max(0, baseSub - deletedAmount);
      setSubtotalMinor(nextSub);

      const remainingNonBlank = remainingItems.filter(
        (row) => !isBlankDraftItem(row)
      );
      const nextEffectiveSub =
        splitMode === 'itemized' && remainingNonBlank.length > 0
          ? remainingNonBlank.reduce(
              (acc, row) => acc + Math.max(0, Math.round(row.amountMinor || 0)),
              0
            )
          : nextSub;
      const curTax = Math.max(0, Math.round(taxMinor || 0));
      const curDiscount = Math.max(0, Math.round(discountMinor || 0));
      const nextSubPlusTax = nextEffectiveSub + curTax;
      const nextDiscount = Math.min(curDiscount, nextSubPlusTax);
      if (nextDiscount !== curDiscount) {
        setDiscountMinor(nextDiscount);
        setDiscountDraft(nextDiscount > 0 ? String(nextDiscount) : '');
      }
      const nextGross = Math.max(0, nextSubPlusTax - nextDiscount);
      const curRefund = Math.max(0, Math.round(taxRefundMinor || 0));
      if (curRefund > nextGross) {
        setTaxRefundMinor(nextGross);
      }

      if (editingItemKey === targetId) setEditingItemKey(null);
    } else if (pendingDeleteItem.kind === 'tax') {
      setTaxMinor(0);
      setTaxDraft('');
      const curDiscount = Math.max(0, Math.round(discountMinor || 0));
      const nextDiscount = Math.min(curDiscount, effectiveSubtotal);
      if (nextDiscount !== curDiscount) {
        setDiscountMinor(nextDiscount);
        setDiscountDraft(nextDiscount > 0 ? String(nextDiscount) : '');
      }
      const nextGross = Math.max(0, effectiveSubtotal - nextDiscount);
      const curRefund = Math.max(0, Math.round(taxRefundMinor || 0));
      if (curRefund > nextGross) {
        setTaxRefundMinor(nextGross);
      }
      if (editingItemKey === 'tax') setEditingItemKey(null);
    } else if (pendingDeleteItem.kind === 'includedTax') {
      setIncludedTaxMinor(0);
      setIncludedTaxDraft('');
      const curRefund = Math.max(0, Math.round(taxRefundMinor || 0));
      if (curRefund > foreignAfterTaxDiscount) {
        setTaxRefundMinor(foreignAfterTaxDiscount);
      }
      if (editingItemKey === 'includedTax') setEditingItemKey(null);
    } else if (pendingDeleteItem.kind === 'discount') {
      setDiscountMinor(0);
      setDiscountDraft('');
      const nextGross = Math.max(
        0,
        effectiveSubtotal + Math.max(0, Math.round(taxMinor || 0))
      );
      const curRefund = Math.max(0, Math.round(taxRefundMinor || 0));
      if (curRefund > nextGross) {
        setTaxRefundMinor(nextGross);
      }
      if (editingItemKey === 'discount') setEditingItemKey(null);
    }
    setPendingDeleteItem(null);
  }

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
        (sum, m) =>
          sum + Math.max(0, Math.round(exactForeignAmounts[m.user_id] ?? 0)),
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
      const positive = activeMembers.filter(
        (m) => (shares[m.user_id] ?? 0) > 0
      );
      return positive.length === 1 && positive[0]!.user_id === currentUserId;
    }
    if (splitMode === 'exact') {
      const positive = activeMembers.filter(
        (m) => Math.round(exactForeignAmounts[m.user_id] ?? 0) > 0
      );
      return positive.length === 1 && positive[0]!.user_id === currentUserId;
    }
    return (
      nonBlankItems.length > 0 &&
      nonBlankItems.every(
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
    nonBlankItems,
  ]);

  const isPrivate = isSelfOnly && hidePrivate;

  const isPureProxyOnly = useMemo(() => {
    if (paidBy && paidBy !== currentUserId) return false;
    let involved: string[] = [];
    if (splitMode === 'equal') {
      involved = participantIds;
    } else if (splitMode === 'shares') {
      involved = activeMembers
        .filter((m) => (shares[m.user_id] ?? 0) > 0)
        .map((m) => m.user_id);
    } else if (splitMode === 'exact') {
      involved = activeMembers
        .filter((m) => Math.round(exactForeignAmounts[m.user_id] ?? 0) > 0)
        .map((m) => m.user_id);
    } else {
      involved = Array.from(
        new Set(nonBlankItems.flatMap((i) => i.participantIds))
      );
    }
    const hasProxy = involved.some((id) => privateProxyMemberIdSet.has(id));
    if (!hasProxy) return false;
    const hasOtherRegular = involved.some(
      (id) => id !== currentUserId && !privateProxyMemberIdSet.has(id)
    );
    return !hasOtherRegular;
  }, [
    paidBy,
    currentUserId,
    splitMode,
    participantIds,
    activeMembers,
    shares,
    exactForeignAmounts,
    nonBlankItems,
    privateProxyMemberIdSet,
  ]);

  const itemCompletion = useMemo(() => {
    const completed = nonBlankItems.filter(
      (i) =>
        i.label.trim().length > 0 &&
        Math.round(i.amountMinor || 0) > 0 &&
        i.participantIds.length > 0
    ).length;
    return {
      completed,
      total: nonBlankItems.length,
      incomplete: nonBlankItems.length - completed,
    };
  }, [nonBlankItems]);

  const missingReasons = useMemo(() => {
    const reasons: string[] = [];
    if (effectiveSubtotal <= 0) reasons.push('金額');
    if (!paidBy) reasons.push('付款人');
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
    } else if (nonBlankItems.length === 0) {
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
    nonBlankItems.length,
    itemCompletion.incomplete,
  ]);

  const derivedStatus: 'pending_split' | 'settled_split' | 'personal' =
    useMemo(() => {
      if (deferSplit) return 'pending_split';
      if (isPrivate) return 'personal';
      return missingReasons.length > 0 ? 'pending_split' : 'settled_split';
    }, [deferSplit, isPrivate, missingReasons.length]);

  const livePreview = useMemo(() => {
    try {
      const parsedActualBase = hasActualBillTwd
        ? Math.max(0, Math.round(Number(actualBillTwd)))
        : null;
      const parsedActualFee = hasActualFeeTwd
        ? Math.max(0, Math.round(Number(actualFeeTwd)))
        : null;
      const parsedCashbackFixed = hasActualCashbackTwd
        ? Math.max(0, Math.round(Number(actualCashbackTwd)))
        : 0;
      return calculateExpenseBreakdown({
        id: 'preview',
        title: title || '試算',
        spentAt,
        status:
          derivedStatus === 'pending_split' ? 'settled_split' : derivedStatus,
        createdBy: currentUserId,
        paidBy,
        currency,
        subtotalMinor: effectiveSubtotal,
        taxMinor: Math.max(0, Math.round(taxMinor || 0)),
        includedTaxMinor: Math.max(0, Math.round(includedTaxMinor || 0)),
        discountMinor: Math.max(0, Math.round(discountMinor || 0)),
        taxRefundMinor: Math.max(0, Math.round(taxRefundMinor || 0)),
        taxRefundBaseMinor: Math.max(0, Math.round(taxRefundBaseMinor || 0)),
        fxRate: fxRate > 0 ? fxRate : 0.215,
        fxFeeBps: Math.max(0, Math.round((fxFeePct || 0) * 100)),
        cashbackBps: hasActualCashbackTwd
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
            : regularMembers.map((m) => m.user_id),
        shares: splitMode === 'shares' && !isPrivate ? shares : undefined,
        exactForeignAmounts:
          splitMode === 'exact' && !isPrivate ? exactForeignAmounts : undefined,
        items:
          splitMode === 'itemized' && !isPrivate && nonBlankItems.length > 0
            ? nonBlankItems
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
    includedTaxMinor,
    discountMinor,
    taxRefundMinor,
    taxRefundBaseMinor,
    fxRate,
    fxFeePct,
    cashbackPct,
    cashbackShared,
    hasActualBillTwd,
    hasActualFeeTwd,
    hasActualCashbackTwd,
    actualBillTwd,
    actualFeeTwd,
    actualCashbackTwd,
    splitMode,
    participantIds,
    regularMembers,
    shares,
    exactForeignAmounts,
    nonBlankItems,
  ]);

  const estimatedBaseTwd = livePreview?.baseBeforeFeeMinor ?? 0;
  const inferredFeePct =
    hasActualFeeTwd && estimatedBaseTwd > 0
      ? Number(
          ((Math.max(0, Number(actualFeeTwd)) / estimatedBaseTwd) * 100).toFixed(
            2
          )
        )
      : null;
  const inferredCashbackPct =
    hasActualCashbackTwd && estimatedBaseTwd > 0
      ? Number(
          (
            (Math.max(0, Number(actualCashbackTwd)) / estimatedBaseTwd) *
            100
          ).toFixed(2)
        )
      : null;

  const currentFormSnapshot = useMemo(
    () =>
      buildCanonicalExpenseSnapshot({
        title,
        spentAt,
        spentTimezone,
        isPreTrip,
        category,
        note,
        currency,
        subtotalMinor,
        taxMinor,
        includedTaxMinor,
        discountMinor,
        taxRefundMinor,
        taxRefundBaseMinor,
        fxRate,
        fxSource,
        fxFeePct,
        cashbackPct,
        cashbackShared,
        actualBillTwd,
        actualFeeTwd,
        actualCashbackTwd,
        hidePrivate: isPrivate,
        paidBy,
        deferSplit,
        splitMode,
        participantIds,
        items,
        shares,
        exactForeignAmounts,
        receiptR2Keys,
      }),
    [
      title,
      spentAt,
      spentTimezone,
      isPreTrip,
      category,
      note,
      currency,
      subtotalMinor,
      taxMinor,
      includedTaxMinor,
      discountMinor,
      taxRefundMinor,
      taxRefundBaseMinor,
      fxRate,
      fxSource,
      fxFeePct,
      cashbackPct,
      cashbackShared,
      actualBillTwd,
      actualFeeTwd,
      actualCashbackTwd,
      isPrivate,
      paidBy,
      deferSplit,
      splitMode,
      participantIds,
      items,
      shares,
      exactForeignAmounts,
      receiptR2Keys,
    ]
  );

  const initialSnapshotRef = useRef<string | null>(null);
  if (initialSnapshotRef.current === null) {
    initialSnapshotRef.current = currentFormSnapshot;
  }

  const hasFormChanged =
    Boolean(forceDirty) || currentFormSnapshot !== initialSnapshotRef.current;
  const hasMeaningfulNewContent =
    effectiveSubtotal > 0 ||
    title.trim().length > 0 ||
    note.trim().length > 0 ||
    normalizeNonNegInt(taxMinor) > 0 ||
    normalizeNonNegInt(includedTaxMinor) > 0 ||
    normalizeNonNegInt(discountMinor) > 0 ||
    normalizeNonNegInt(taxRefundMinor) > 0 ||
    normalizeNonNegInt(taxRefundBaseMinor) > 0 ||
    actualBillTwd.trim().length > 0 ||
    actualFeeTwd.trim().length > 0 ||
    actualCashbackTwd.trim().length > 0 ||
    receiptR2Keys.length > 0 ||
    nonBlankItems.length > 0;

  const isDirty = editingExpense
    ? hasFormChanged
    : prefillDraft
      ? true
      : hasFormChanged && hasMeaningfulNewContent;

  const unsavedConfirmTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (unsavedConfirmTimerRef.current !== null) {
        window.clearTimeout(unsavedConfirmTimerRef.current);
      }
    };
  }, []);

  const [sectionHeights, setSectionHeights] = useState<Record<string, number>>(
    {}
  );
  const [chromeHeightPx, setChromeHeightPx] = useState(154);
  const [viewportHeightPx, setViewportHeightPx] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerHeight : 844
  );
  const [measuredItemsDeckSheetH, setMeasuredItemsDeckSheetH] = useState<
    number | null
  >(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncVh = () => setViewportHeightPx(window.innerHeight);
    window.addEventListener('resize', syncVh);
    return () => window.removeEventListener('resize', syncVh);
  }, []);

  const handleEditDeckIdealHeight = useCallback((idealSheetH: number) => {
    setMeasuredItemsDeckSheetH((prev) =>
      prev !== null && Math.abs(prev - idealSheetH) < 4 ? prev : idealSheetH
    );
  }, []);

  const editMaxSheetHeightPx = Math.max(
    470,
    Math.round(viewportHeightPx * 0.88)
  );

  const handleActiveContentHeight = useCallback(
    (sectionId: string, heightPx: number) => {
      setSectionHeights((prev) =>
        prev[sectionId] !== undefined && Math.abs(prev[sectionId] - heightPx) < 2
          ? prev
          : { ...prev, [sectionId]: heightPx }
      );
    },
    []
  );

  const isSplitDeckMode =
    !deferSplit && (splitMode === 'shares' || splitMode === 'exact');

  const editFillSectionIds = useMemo(() => {
    const ids: string[] = [];
    if (editingItemKey === null) ids.push('items');
    if (isSplitDeckMode) ids.push('split');
    return ids;
  }, [editingItemKey, isSplitDeckMode]);

  const editEntryCount =
    items.length +
    (taxMinor > 0 ? 1 : 0) +
    (includedTaxMinor > 0 ? 1 : 0) +
    (discountMinor > 0 ? 1 : 0);

  // Content-fitted mobile sheet height (exact measured packed deck height on 明細, 3-tier on form tabs)
  const preferredSheetHeightPx = useMemo(() => {
    const vh = viewportHeightPx;
    const fontScale = isLargeFont ? 1.18 : 1;

    if (activeSection === 'items' && editingItemKey === null) {
      if (measuredItemsDeckSheetH !== null) {
        return Math.max(350, Math.min(editMaxSheetHeightPx, measuredItemsDeckSheetH));
      }
      const overhead = Math.round(
        (splitMode === 'itemized' ? 156 : 148) * fontScale
      );
      const rowEst = Math.round(
        (splitMode === 'itemized'
          ? activeMembers.length > 5
            ? 94
            : 68
          : 50) * fontScale
      );
      const deckH =
        editEntryCount === 0
          ? 80
          : editEntryCount * rowEst + Math.max(0, editEntryCount - 1) * 6 + 10;
      return resolveThreeTierSheetHeight({
        vh,
        neededPx: chromeHeightPx + overhead + deckH,
        largeRatio: 0.88,
      });
    }

    if (activeSection === 'split' && isSplitDeckMode) {
      const overhead = Math.round(isLargeFont ? 206 : 148);
      const rowEst = Math.round(
        (splitMode === 'shares' ? 62 : 58) * fontScale
      );
      const count = activeMembers.length;
      const deckH =
        count === 0 ? 80 : count * rowEst + Math.max(0, count - 1) * 8 + 14;
      return resolveThreeTierSheetHeight({
        vh,
        neededPx: chromeHeightPx + overhead + deckH,
        largeRatio: 0.88,
      });
    }

    const measured = sectionHeights[activeSection];
    if (measured !== undefined) {
      return resolveThreeTierSheetHeight({
        vh,
        neededPx: chromeHeightPx + measured + 6,
        largeRatio: 0.88,
      });
    }

    const fallbackContentH =
      activeSection === 'store'
        ? 374
        : activeSection === 'amount'
          ? 352
          : activeSection === 'split'
            ? 330
            : activeSection === 'adjust'
              ? 280
              : 336;
    return resolveThreeTierSheetHeight({
      vh,
      neededPx: chromeHeightPx + Math.round(fallbackContentH * fontScale) + 6,
      largeRatio: 0.88,
    });
  }, [
    activeMembers.length,
    activeSection,
    chromeHeightPx,
    editEntryCount,
    editMaxSheetHeightPx,
    editingItemKey,
    isLargeFont,
    isSplitDeckMode,
    measuredItemsDeckSheetH,
    sectionHeights,
    splitMode,
    viewportHeightPx,
  ]);

  const {
    sheetRef,
    backdropRef,
    detentRef,
    detent,
    setDetent,
    dismiss,
    handleTouchProps,
    grabberButtonProps,
  } = useSheetSwipeDismiss({
    onClose,
    onDismissStart,
    guarded: isDirty || saving,
    detents: {
      initial: 'medium',
      mediumRatio: 0.63,
      largeRatio: 0.88,
      minMediumPx: 350,
      preferredHeightPx: preferredSheetHeightPx,
    },
    onBeforeDismiss: () => {
      if (saving) return false;
      if (isDirty) {
        if (unsavedConfirmTimerRef.current !== null) {
          window.clearTimeout(unsavedConfirmTimerRef.current);
        }
        unsavedConfirmTimerRef.current = window.setTimeout(
          () => {
            unsavedConfirmTimerRef.current = null;
            setShowUnsavedConfirm(true);
          },
          reducedMotion ? 0 : 140
        );
        return false;
      }
      return true;
    },
  });

  const setDialogNode = useCallback(
    (el: HTMLDivElement | null) => {
      dialogRef.current = el;
      detentRef.current = el;
    },
    [detentRef]
  );

  // Measure actual top chrome (grabber + header + borders + margins + error/AI banners) + bottom rail height
  useLayoutEffect(() => {
    if (isDesktop) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const railBar = dialog.querySelector(
      '[data-section-rail-bar="true"]'
    ) as HTMLElement | null;
    const railRoot = railBar?.parentElement ?? null;
    const measureChrome = () => {
      const railH = railBar ? railBar.offsetHeight : 76;
      const topOffset = railRoot ? railRoot.offsetTop : 74;
      const borderH = dialog.clientTop || 1;
      const next = Math.ceil(topOffset + borderH + railH);
      setChromeHeightPx((prev) => (Math.abs(prev - next) >= 2 ? next : prev));
    };
    measureChrome();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measureChrome);
    if (railBar) ro.observe(railBar);
    for (const child of Array.from(dialog.children)) {
      if (child === railRoot) break;
      if (child instanceof HTMLElement) ro.observe(child);
    }
    return () => ro.disconnect();
  }, [
    isDesktop,
    isLargeFont,
    error,
    aiExpectedTotalMinor,
    liveReceiptMismatch,
    activeSection,
  ]);

  // Reset manual grabber expansion when switching sections so each tab hugs its content tightly
  const prevEditSectionRef = useRef<ExpenseRailSectionId>(activeSection);
  useEffect(() => {
    if (prevEditSectionRef.current !== activeSection) {
      prevEditSectionRef.current = activeSection;
      if (!isDesktop && detent === 'large') {
        setDetent('medium');
      }
    }
  }, [activeSection, detent, isDesktop, setDetent]);

  function requestClose() {
    if (saving) return;
    if (isDirty) {
      setShowUnsavedConfirm(true);
      return;
    }
    dismiss();
  }

  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;
  const closeInlineItemEditorRef = useRef(closeInlineItemEditor);
  closeInlineItemEditorRef.current = closeInlineItemEditor;
  const editingItemKeyRef = useRef<string | null>(null);
  editingItemKeyRef.current = editingItemKey;
  const subOverlayOpenRef = useRef(false);
  subOverlayOpenRef.current =
    lightboxIndex !== null ||
    showUnsavedConfirm ||
    showDeleteExpenseConfirm ||
    pendingDeleteItem !== null;

  const inlineEditorSwipePoppedRef = useRef(false);
  useEffect(() => {
    if (editingItemKey !== null) {
      inlineEditorSwipePoppedRef.current = false;
    }
  }, [editingItemKey]);
  const {
    swipeRef: inlineEditorSwipeRef,
    swipeBackTouchProps: inlineEditorSwipeBackProps,
  } = useEdgeSwipeBack({
    enabled: editingItemKey !== null && activeSection === 'items',
    onBack: () => {
      inlineEditorSwipePoppedRef.current = true;
      closeInlineItemEditorRef.current();
    },
    edgeWidthPx: 48,
    allowSurfaceSwipe: true,
  });

  // Focus dialog on open, restore on close, Escape closes inline editor first or calls requestClose
  useEffect(() => {
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const frame = window.requestAnimationFrame(() => {
      dialogRef.current?.focus({ preventScroll: true });
    });

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !subOverlayOpenRef.current) {
        e.preventDefault();
        if (editingItemKeyRef.current !== null) {
          closeInlineItemEditorRef.current();
          return;
        }
        requestCloseRef.current();
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKeyDown);
      previousFocusRef.current?.focus?.({ preventScroll: true });
    };
  }, []);

  async function handleSave() {
    if (saving) return;
    if (editingExpense && !isDirty) {
      dismiss();
      return;
    }
    const resolvedTitle = title.trim() || `${category}消費`;
    setSaving(true);
    setError(null);
    try {
      const parsedActualBase = hasActualBillTwd
        ? Math.max(0, Math.round(Number(actualBillTwd)))
        : null;
      const parsedActualFee = hasActualFeeTwd
        ? Math.max(0, Math.round(Number(actualFeeTwd)))
        : null;
      const parsedCashbackFixed = hasActualCashbackTwd
        ? Math.max(0, Math.round(Number(actualCashbackTwd)))
        : 0;

      const nextFxFeeBps = Math.max(0, Math.round((fxFeePct || 0) * 100));
      const nextCashbackBps = hasActualCashbackTwd
        ? 0
        : Math.max(0, Math.round((cashbackPct || 0) * 100));
      const resolvedFxRate =
        livePreview?.effectiveFxRate && livePreview.effectiveFxRate > 0
          ? livePreview.effectiveFxRate
          : fxRate;
      const preserveOverrideBaseTotal =
        editingExpense &&
        editingExpense.overrideBaseTotalMinor !== null &&
        editingExpense.overrideBaseTotalMinor !== undefined &&
        editingExpense.currency === currency &&
        editingExpense.subtotalMinor === effectiveSubtotal &&
        editingExpense.taxMinor === Math.max(0, Math.round(taxMinor || 0)) &&
        editingExpense.discountMinor === Math.max(0, Math.round(discountMinor || 0)) &&
        editingExpense.taxRefundMinor === Math.max(0, Math.round(taxRefundMinor || 0)) &&
        (editingExpense.taxRefundBaseMinor ?? 0) ===
          Math.max(0, Math.round(taxRefundBaseMinor || 0)) &&
        Math.abs(editingExpense.fxRate - resolvedFxRate) < 1e-6 &&
        editingExpense.fxFeeBps === nextFxFeeBps &&
        editingExpense.cashbackBps === nextCashbackBps &&
        editingExpense.cashbackFixedBase === parsedCashbackFixed &&
        editingExpense.cashbackShared === cashbackShared &&
        (editingExpense.actualBaseBeforeFeeMinor ?? null) === parsedActualBase &&
        (editingExpense.actualFxFeeBaseMinor ?? null) === parsedActualFee;

      const payload = {
        title: resolvedTitle,
        spentAt,
        spentTimezone,
        isPreTrip,
        category,
        note: note.trim(),
        status: derivedStatus,
        visibility: isPrivate || isPureProxyOnly ? 'private' : 'trip',
        paidBy: paidBy || null,
        splitMode: isPrivate ? 'equal' : splitMode,
        currency,
        subtotalMinor: effectiveSubtotal,
        taxMinor: Math.max(0, Math.round(taxMinor || 0)),
        includedTaxMinor: Math.max(0, Math.round(includedTaxMinor || 0)),
        discountMinor: Math.max(0, Math.round(discountMinor || 0)),
        taxRefundMinor: Math.max(0, Math.round(taxRefundMinor || 0)),
        taxRefundBaseMinor: Math.max(0, Math.round(taxRefundBaseMinor || 0)),
        fxRate: resolvedFxRate,
        fxSource: hasActualBillTwd ? 'manual' : fxSource,
        fxFeeBps: nextFxFeeBps,
        cashbackBps: nextCashbackBps,
        cashbackFixedBase: parsedCashbackFixed,
        cashbackShared,
        actualBaseBeforeFeeMinor: parsedActualBase,
        actualFxFeeBaseMinor: parsedActualFee,
        overrideBaseTotalMinor: preserveOverrideBaseTotal
          ? editingExpense!.overrideBaseTotalMinor
          : null,
        participantIds: isPrivate ? [currentUserId] : participantIds,
        shares:
          splitMode === 'shares' && !isPrivate
            ? Object.fromEntries(
                activeMembers
                  .map((m) => [
                    m.user_id,
                    Math.max(0, Number(shares[m.user_id] ?? 0)),
                  ])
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
        items: nonBlankItems,
        receiptR2Keys,
        idempotencyKey: editingExpense ? undefined : crypto.randomUUID(),
        expectedUpdatedAt: editingExpense?.updatedAt || undefined,
      };

      const url = editingExpense
        ? `/api/trips/${trip.id}/expenses/${editingExpense.id}`
        : `/api/trips/${trip.id}/expenses`;
      const method = editingExpense ? 'PATCH' : 'POST';

      if (queueSave) {
        queueSave({
          tripId: trip.id,
          url,
          method,
          title: resolvedTitle,
          currency,
          amountForeignMinor: netForeignTarget,
          payload,
          isEdit: Boolean(editingExpense),
        });
        dismiss();
        return;
      }

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        error?: string;
        unchanged?: boolean;
      };
      if (!res.ok) {
        throw new Error(data.error || '儲存失敗');
      }
      if (data.unchanged) {
        dismiss();
        return;
      }
      await onSaved();
      onNotify?.(editingExpense ? '已更新帳目' : '已新增消費紀錄');
      dismiss();
    } catch (err) {
      setError(err instanceof Error ? err.message : '儲存發生錯誤');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!editingExpense || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/trips/${trip.id}/expenses/${editingExpense.id}`,
        { method: 'DELETE' }
      );
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error || '刪除失敗');
      }
      if (onDeleted) {
        await onDeleted();
      } else {
        await onSaved();
      }
      onNotify?.('已刪除此筆消費');
      dismiss();
    } catch (err) {
      setError(err instanceof Error ? err.message : '刪除發生錯誤');
    } finally {
      setSaving(false);
    }
  }

  function handleApplyAiSplit(res: AiSplitAssignment) {
    // Capture undo snapshot before mutating state
    setAiUndoSnapshot({
      paymentMethod,
      fxFeePct,
      cashbackPct,
      fxRate,
      fxSource,
      actualBillTwd,
      actualFeeTwd,
      actualCashbackTwd,
      paidBy,
      deferSplit,
      singlePersonMode,
      splitMode,
      hidePrivate,
      participantIds: [...participantIds],
      shares: { ...shares },
      exactForeignAmounts: { ...exactForeignAmounts },
      items: items.map((it) => ({
        ...it,
        participantIds: [...it.participantIds],
      })),
    });

    if (res.paymentMethod) {
      handlePaymentMethodSwitch(res.paymentMethod);
    }
    if (res.isPersonal) {
      setDeferSplit(false);
      setSinglePersonMode(true);
      setSplitMode('equal');
      setPaidBy(currentUserId);
      setParticipantIds([currentUserId]);
      return;
    }
    if (res.paidByUserId) {
      setPaidBy(res.paidByUserId);
      if (res.paidByUserId !== currentUserId) {
        setHidePrivate(false);
      }
    }
    if (res.deferSplit) {
      setDeferSplit(true);
      setSinglePersonMode(false);
      setHidePrivate(false);
      return;
    }
    if (res.splitMode) {
      setDeferSplit(false);
      setSinglePersonMode(
        res.splitMode === 'equal' &&
          Array.isArray(res.participantIds) &&
          res.participantIds.length === 1
      );
      setSplitMode(res.splitMode);
      setHidePrivate(false);
    }
    if (
      res.splitMode === 'itemized' ||
      (res.itemAssignments && res.itemAssignments.length > 0)
    ) {
      if (res.itemAssignments && res.itemAssignments.length > 0) {
        const map = new Map(
          res.itemAssignments.map((a) => [a.itemId, a.participantIds])
        );
        setItems((prev) =>
          prev.map((it) =>
            map.has(it.id) ? { ...it, participantIds: map.get(it.id)! } : it
          )
        );
      }
    }
    if (res.shares && Object.keys(res.shares).length > 0) {
      setShares(
        Object.fromEntries(
          activeMembers.map((m) => [m.user_id, res.shares?.[m.user_id] ?? 0])
        )
      );
    }
    if (
      res.exactForeignAmounts &&
      Object.keys(res.exactForeignAmounts).length > 0
    ) {
      setExactForeignAmounts(res.exactForeignAmounts);
    }
    if (res.participantIds && res.participantIds.length > 0) {
      setParticipantIds(res.participantIds);
    }
  }

  function handleUndoAiSplit() {
    if (!aiUndoSnapshot) return;
    setPaymentMethod(aiUndoSnapshot.paymentMethod);
    setFxFeePct(aiUndoSnapshot.fxFeePct);
    setCashbackPct(aiUndoSnapshot.cashbackPct);
    setFxRate(aiUndoSnapshot.fxRate);
    setFxSource(aiUndoSnapshot.fxSource);
    setActualBillTwd(aiUndoSnapshot.actualBillTwd);
    setActualFeeTwd(aiUndoSnapshot.actualFeeTwd);
    setActualCashbackTwd(aiUndoSnapshot.actualCashbackTwd);
    setPaidBy(aiUndoSnapshot.paidBy);
    setDeferSplit(aiUndoSnapshot.deferSplit);
    setSinglePersonMode(aiUndoSnapshot.singlePersonMode);
    setSplitMode(aiUndoSnapshot.splitMode);
    setHidePrivate(aiUndoSnapshot.hidePrivate);
    setParticipantIds(aiUndoSnapshot.participantIds);
    setShares(aiUndoSnapshot.shares);
    setExactForeignAmounts(aiUndoSnapshot.exactForeignAmounts);
    setItems(aiUndoSnapshot.items);
    setAiUndoSnapshot(null);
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

  const fxLabelPrefix =
    fxOfflineFallback && fxSource === 'auto' ? '離線預設匯' : '匯';
  const summaryPill = hasActualBillTwd
    ? `實刷 NT$${actualBillTwd} · 匯 ${livePreview ? livePreview.effectiveFxRate : fxRate}`
    : paymentMethod === 'cash'
      ? `${fxSource === 'cash_avg' ? '換匯' : fxLabelPrefix} ${fxRate} · 現金免手續費`
      : `${fxLabelPrefix} ${fxRate} · 費 ${hasActualFeeTwd ? `NT$${actualFeeTwd}` : `${fxFeePct}%`}`;

  const detailBadgeParts: string[] = [];
  if (nonBlankItems.length > 0)
    detailBadgeParts.push(`${nonBlankItems.length} 項`);
  if (taxMinor > 0)
    detailBadgeParts.push(`外稅 +${formatForeign(currency, taxMinor)}`);
  if (includedTaxMinor > 0)
    detailBadgeParts.push(`含稅 ${formatForeign(currency, includedTaxMinor)}`);
  if (discountMinor > 0)
    detailBadgeParts.push(`折 −${formatForeign(currency, discountMinor)}`);

  const receiptUrls = useMemo(
    () => receiptR2Keys.map((key) => receiptKeyToUrl(trip.id, key)),
    [receiptR2Keys, trip.id]
  );

  const editEntries = useMemo<EditRowEntry[]>(() => {
    const list: EditRowEntry[] = items.map((item, idx) => ({
      kind: 'item',
      item,
      idx,
      key: item.id,
    }));
    if (taxMinor > 0) {
      list.push({ kind: 'tax', key: 'tax' });
    }
    if (includedTaxMinor > 0) {
      list.push({ kind: 'includedTax', key: 'includedTax' });
    }
    if (discountMinor > 0) {
      list.push({ kind: 'discount', key: 'discount' });
    }
    return list;
  }, [items, taxMinor, includedTaxMinor, discountMinor]);

  const activeEditingItem = useMemo(() => {
    if (
      !editingItemKey ||
      editingItemKey === 'tax' ||
      editingItemKey === 'includedTax' ||
      editingItemKey === 'discount'
    ) {
      return null;
    }
    const idx = items.findIndex((i) => i.id === editingItemKey);
    if (idx < 0) return null;
    return { item: items[idx]!, idx };
  }, [editingItemKey, items]);

  /* ============================================================================
   * Section 1: 金額 (Amount + Currency + Payment Method + AI Split)
   * ========================================================================== */
  const amountSectionContent = (
    <div className="flex w-full flex-col gap-2.5 px-4 pt-2.5 pb-2 md:px-5">
      <div
        className="rounded-2xl px-3.5 py-3 space-y-2.5"
        style={{
          background: 'var(--subtle)',
          border: '1px solid var(--border)',
        }}
      >
        {/* Row 1: Currency + Card/Cash Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="inline-flex flex-wrap rounded-full p-0.5 text-xs font-semibold"
            style={{ background: 'var(--card)' }}
            role="group"
            aria-label="消費幣別"
          >
            {availableCurrencies.map((cur) => {
              const active = currency === cur;
              return (
                <button
                  key={cur}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleCurrencySwitch(cur)}
                  className="relative inline-flex h-7 items-center justify-center rounded-full px-3 transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
                  style={
                    active
                      ? {
                          background: 'var(--brand-soft)',
                          color: 'var(--brand-text, var(--brand))',
                        }
                      : { color: 'var(--muted)' }
                  }
                >
                  {cur}
                </button>
              );
            })}
          </div>

          <div
            className="inline-flex rounded-full p-0.5 text-xs font-semibold"
            style={{ background: 'var(--card)' }}
            role="group"
            aria-label="付款方式"
          >
            <button
              type="button"
              aria-pressed={paymentMethod === 'card'}
              onClick={() => handlePaymentMethodSwitch('card')}
              className="relative inline-flex h-7 items-center justify-center rounded-full px-3 transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
              style={
                paymentMethod === 'card'
                  ? {
                      background: 'var(--brand-soft)',
                      color: 'var(--brand-text, var(--brand))',
                    }
                  : { color: 'var(--muted)' }
              }
            >
              刷卡
            </button>
            <button
              type="button"
              aria-pressed={paymentMethod === 'cash'}
              onClick={() => handlePaymentMethodSwitch('cash')}
              className="relative inline-flex h-7 items-center justify-center rounded-full px-3 transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
              style={
                paymentMethod === 'cash'
                  ? {
                      background: 'var(--brand-soft)',
                      color: 'var(--brand-text, var(--brand))',
                    }
                  : { color: 'var(--muted)' }
              }
            >
              現金
            </button>
          </div>
        </div>

        {/* Row 2: Top-Anchored Hero Amount Input (or Tappable Itemized Readout Card) */}
        <div className="py-1.5 space-y-2">
          {splitMode === 'itemized' && nonBlankItems.length > 0 ? (
            <button
              type="button"
              onClick={() => setActiveSection('items')}
              className="flex w-full flex-col items-center justify-center gap-2 rounded-2xl px-4 py-3 text-center transition active:scale-[0.99] motion-reduce:transition-none cursor-pointer"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
              }}
            >
              <span className="text-3xl sm:text-4xl font-bold tracking-tight tabular-nums">
                {formatForeign(currency, effectiveSubtotal)}
              </span>
              <span
                className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold"
                style={{
                  background: 'var(--brand-soft)',
                  color: 'var(--brand-text, var(--brand))',
                }}
              >
                <span>由細項加總 · 點此編輯明細</span>
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </button>
          ) : (
            <div className="flex items-baseline justify-center gap-2 px-2">
              <label htmlFor={amountInputId} className="sr-only">
                消費金額 {currencyZhName(currency)}
              </label>
              <span
                className="shrink-0 text-lg font-bold select-none"
                style={{ color: 'var(--muted)' }}
                aria-hidden="true"
              >
                {currencySymbolBadge(currency)}
              </span>
              <input
                id={amountInputId}
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                value={effectiveSubtotal || ''}
                onChange={(e) => {
                  const raw = e.target.value;
                  setSubtotalMinor(
                    raw === '' ? 0 : Math.max(0, Math.round(Number(raw) || 0))
                  );
                }}
                placeholder="0"
                className="min-w-0 w-full max-w-[240px] bg-transparent text-center text-4xl font-bold tracking-tight tabular-nums focus:outline-none"
                style={{ color: 'var(--ink)' }}
              />
            </div>
          )}

          {currency !== 'TWD' && (
            <p
              className="text-center text-sm font-semibold tabular-nums"
              style={{ color: 'var(--brand-text, var(--brand))' }}
            >
              約{' '}
              {formatTwd(
                livePreview?.finalBaseTotalMinor ??
                  (() => {
                    const effRate = fxRate > 0 ? fxRate : 0.215;
                    const baseBeforeFee = hasActualBillTwd
                      ? Math.max(0, Math.round(Number(actualBillTwd)))
                      : Math.round(netForeignTarget * effRate);
                    const foreignRefundBase =
                      hasActualBillTwd &&
                      foreignAfterTaxDiscount > 0 &&
                      taxRefundMinor > 0
                        ? Math.round(
                            (baseBeforeFee *
                              Math.max(0, Math.round(taxRefundMinor))) /
                              foreignAfterTaxDiscount
                          )
                        : 0;
                    const feeBase = hasActualFeeTwd
                      ? Math.max(0, Math.round(Number(actualFeeTwd)))
                      : Math.round(
                          (baseBeforeFee *
                            Math.max(0, Math.round((fxFeePct || 0) * 100))) /
                            10000
                        );
                    const cashbackBase = hasActualCashbackTwd
                      ? Math.max(0, Math.round(Number(actualCashbackTwd)))
                      : Math.round(
                          (baseBeforeFee *
                            Math.max(0, Math.round((cashbackPct || 0) * 100))) /
                            10000
                        );
                    return Math.max(
                      0,
                      baseBeforeFee +
                        feeBase -
                        (cashbackShared ? cashbackBase : 0) -
                        foreignRefundBase -
                        Math.max(0, Math.round(taxRefundBaseMinor || 0))
                    );
                  })()
              )}
            </p>
          )}
        </div>

        {/* Row 3: Quick Jumps to 帳務 / 明細 */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs"
          style={{ borderColor: 'var(--border)' }}
        >
          <button
            type="button"
            onClick={() => setActiveSection('adjust')}
            className="relative inline-flex h-8 items-center gap-1 rounded-xl px-2.5 text-left font-medium tabular-nums transition active:opacity-75 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
            style={{ background: 'var(--card)', color: 'var(--muted)' }}
          >
            <span>{summaryPill}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSection('items')}
            className="relative inline-flex h-8 shrink-0 items-center gap-1 rounded-xl px-2.5 font-semibold transition active:opacity-75 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
            style={{ background: 'var(--card)', color: 'var(--ink)' }}
          >
            <Receipt
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: 'var(--brand-text, var(--brand))' }}
              aria-hidden="true"
            />
            <span>
              {detailBadgeParts.length > 0
                ? `明細 · ${detailBadgeParts.join(' ')}`
                : '拆細項 / 稅折'}
            </span>
            <ChevronRight
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: 'var(--muted)' }}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {/* Compact Collapsed AI Split Assistant */}
      <AiSplitAssistant
        tripId={trip.id}
        title={title}
        currency={currency}
        totalForeignMinor={netForeignTarget}
        paidBy={paidBy}
        splitMode={splitMode}
        items={nonBlankItems}
        aiStatus={trip.aiStatus}
        canUndo={Boolean(aiUndoSnapshot)}
        onUndo={handleUndoAiSplit}
        onApply={handleApplyAiSplit}
      />

      {derivedStatus === 'pending_split' && missingReasons.length > 0 && (
        <div
          className="rounded-2xl px-3.5 py-2.5 text-xs font-medium"
          style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
        >
          待補齊 · 還差 {missingReasons.join('、')}，儲存後將置頂提醒。
        </div>
      )}
    </div>
  );

  /* ============================================================================
   * Section 2: 店家 (Title + Category + Date/TZ + Pre-Trip Switch + Editable Note)
   * ========================================================================== */
  const destTz = inferTimezoneFromCurrency(trip.defaultForeignCurrency);
  const tzOptions = Array.from(
    new Set(['Asia/Taipei', destTz, spentTimezone || ''].filter(Boolean))
  );

  const storeSectionContent = (
    <div className="flex w-full flex-col gap-2 px-4 pt-2 pb-1.5 md:px-5">
      <div className="space-y-1">
        <label
          htmlFor={storeInputId}
          className="block text-xs font-semibold"
          style={{ color: 'var(--muted)' }}
        >
          店家或消費名稱
        </label>
        <input
          id={storeInputId}
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="例如 一蘭拉麵、Olive Young、超商，可留空"
          className="min-h-[42px] w-full rounded-2xl px-3.5 py-2 text-sm font-medium focus:outline-none"
          style={{
            background: 'var(--subtle)',
            color: 'var(--ink)',
            border: '1px solid var(--border)',
          }}
        />
      </div>

      <div className="space-y-1">
        <label
          htmlFor={categorySelectId}
          className="block text-xs font-semibold"
          style={{ color: 'var(--muted)' }}
        >
          分類
        </label>
        <div className="relative">
          <select
            id={categorySelectId}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="min-h-[42px] w-full appearance-none rounded-2xl px-3.5 pr-10 py-2 text-sm font-medium cursor-pointer focus:outline-none"
            style={{
              background: 'var(--subtle)',
              color: 'var(--ink)',
              border: '1px solid var(--border)',
            }}
          >
            {Array.from(
              new Set([
                ...(trip.customCategories ?? []),
                ...(category.trim() ? [category.trim()] : []),
              ])
            ).map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
          <ChevronDown
            className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2"
            style={{ color: 'var(--muted)' }}
            aria-hidden="true"
          />
        </div>
      </div>

      <div className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor={spentAtInputId}
            className="block text-xs font-semibold"
            style={{ color: 'var(--muted)' }}
          >
            消費時間
          </label>
          <div
            className="inline-flex items-center gap-0.5 rounded-full p-0.5"
            style={{ background: 'var(--subtle)' }}
            role="group"
            aria-label="消費時區"
          >
            {tzOptions.map((tz) => {
              const active = spentTimezone === tz;
              return (
                <button
                  key={tz}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSpentTimezone(tz)}
                  className="relative inline-flex h-[26px] items-center justify-center rounded-full px-2.5 text-[11px] font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:inset-x-0"
                  style={
                    active
                      ? {
                          background: 'var(--card)',
                          color: 'var(--brand-text, var(--brand))',
                          boxShadow: '0 1px 2px rgba(15, 23, 42, 0.06)',
                        }
                      : {
                          background: 'transparent',
                          color: 'var(--muted)',
                        }
                  }
                >
                  {formatTimezoneLabel(tz)}
                </button>
              );
            })}
          </div>
        </div>
        <div
          className="overflow-hidden rounded-2xl px-3.5 py-1.5"
          style={{
            background: 'var(--subtle)',
            border: '1px solid var(--border)',
          }}
        >
          <input
            id={spentAtInputId}
            type="datetime-local"
            value={spentAt}
            onChange={(e) => setSpentAt(e.target.value)}
            className="block min-h-[30px] w-full min-w-0 max-w-full box-border bg-transparent text-sm font-medium tabular-nums focus:outline-none"
            style={{ color: 'var(--ink)' }}
          />
        </div>
      </div>

      {/* Pre-Trip AppleSwitch */}
      <div
        className="flex min-h-[42px] items-center justify-between gap-3 rounded-2xl px-3.5 py-1.5"
        style={{
          background: 'var(--subtle)',
          border: '1px solid var(--border)',
        }}
      >
        <div className="min-w-0">
          <label
            htmlFor={preTripSwitchId}
            className="block text-xs font-semibold cursor-pointer"
          >
            標記為行前消費
          </label>
          <p
            className="mt-0.5 text-[11px]"
            style={{
              color:
                trip.startDate && spentAt.slice(0, 10) < trip.startDate
                  ? 'var(--brand-text, var(--brand))'
                  : 'var(--muted)',
            }}
          >
            {trip.startDate && spentAt.slice(0, 10) < trip.startDate
              ? `早於出發日 ${trip.startDate}，將自動歸類為行前`
              : '不計入 Day 1 行程天數'}
          </p>
        </div>
        <AppleSwitch
          id={preTripSwitchId}
          checked={isPreTrip}
          onChange={setIsPreTrip}
        />
      </div>

      {/* Editable Note Input */}
      <div className="space-y-1">
        <label
          htmlFor={noteInputId}
          className="block text-xs font-semibold"
          style={{ color: 'var(--muted)' }}
        >
          備註
        </label>
        <input
          id={noteInputId}
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="選填：付款說明、刷哪張卡或補充紀錄"
          className="min-h-[42px] w-full rounded-2xl px-3.5 py-2 text-sm font-medium focus:outline-none"
          style={{
            background: 'var(--subtle)',
            color: 'var(--ink)',
            border: '1px solid var(--border)',
          }}
        />
      </div>
    </div>
  );

  /* ============================================================================
   * Section 3: 明細 (BoundedPageDeck + SwipeableEditItemRow + Focused Inline Editor)
   * ========================================================================== */
  function renderFocusedEntryEditor(): ReactNode {
    if (activeEditingItem) {
      const { item, idx } = activeEditingItem;
      const itemTitle = item.translatedLabel || item.label || `第 ${idx + 1} 項`;
      return (
        <div
          className="flex w-full flex-col gap-2.5 rounded-2xl px-3.5 py-3"
          style={{
            background: 'var(--subtle)',
            border: '1px solid var(--border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => closeInlineItemEditor()}
              className="relative inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
              style={{
                background: 'var(--card)',
                color: 'var(--brand-text, var(--brand))',
              }}
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>返回明細列表</span>
            </button>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  requestDeleteEntry({
                    kind: 'item',
                    id: item.id,
                    label: itemTitle,
                  })
                }
                className="relative inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                style={{
                  background: 'var(--danger-soft)',
                  color: 'var(--danger)',
                }}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>刪除</span>
              </button>
              <button
                type="button"
                onClick={() => closeInlineItemEditor()}
                className="btn-soft-brand relative inline-flex h-8 items-center justify-center rounded-full px-3 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
              >
                完成
              </button>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="space-y-1">
              <label
                htmlFor={itemLabelInputId}
                className="block text-xs font-semibold"
                style={{ color: 'var(--muted)' }}
              >
                品項名稱
              </label>
              <input
                id={itemLabelInputId}
                type="text"
                value={item.label}
                onChange={(e) =>
                  setItems((prev) =>
                    prev.map((row, i) =>
                      i === idx ? { ...row, label: e.target.value } : row
                    )
                  )
                }
                placeholder="買了什麼"
                className="min-h-[44px] w-full rounded-xl px-3.5 py-2 text-sm font-semibold focus:outline-none"
                style={{ background: 'var(--card)', color: 'var(--ink)' }}
              />
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="space-y-1">
                <label
                  htmlFor={itemTransInputId}
                  className="block text-xs font-semibold"
                  style={{ color: 'var(--muted)' }}
                >
                  中文翻譯
                </label>
                <input
                  id={itemTransInputId}
                  type="text"
                  value={item.translatedLabel ?? ''}
                  onChange={(e) =>
                    setItems((prev) =>
                      prev.map((row, i) =>
                        i === idx
                          ? { ...row, translatedLabel: e.target.value || null }
                          : row
                      )
                    )
                  }
                  placeholder="選填"
                  className="min-h-[44px] w-full rounded-xl px-3.5 py-2 text-sm focus:outline-none"
                  style={{ background: 'var(--card)', color: 'var(--ink)' }}
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor={itemAmountInputId}
                  className="block text-xs font-semibold"
                  style={{ color: 'var(--muted)' }}
                >
                  品項金額
                </label>
                <div
                  className="flex min-h-[44px] items-center gap-2 rounded-xl px-3.5"
                  style={{ background: 'var(--card)' }}
                >
                  <span
                    className="shrink-0 text-xs font-semibold"
                    style={{ color: 'var(--muted)' }}
                  >
                    {currency}
                  </span>
                  <input
                    id={itemAmountInputId}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    value={item.amountMinor || ''}
                    onChange={(e) => {
                      const rawVal = e.target.value;
                      const nextAmount =
                        rawVal === '' ? 0 : Math.max(0, Number(rawVal) || 0);
                      const wasSynced =
                        splitMode !== 'itemized' &&
                        items.length > 0 &&
                        itemsSum === Math.max(0, Math.round(subtotalMinor || 0));
                      const nextItems = items.map((row, i) =>
                        i === idx ? { ...row, amountMinor: nextAmount } : row
                      );
                      setItems(nextItems);
                      if (wasSynced) {
                        const nextSum = nextItems
                          .filter((row) => !isBlankDraftItem(row))
                          .reduce(
                            (acc, row) =>
                              acc + Math.max(0, Math.round(row.amountMinor || 0)),
                            0
                          );
                        setSubtotalMinor(nextSum);
                      }
                    }}
                    placeholder="0"
                    className="min-w-0 w-full bg-transparent text-right text-sm font-bold tabular-nums focus:outline-none"
                    style={{ color: 'var(--ink)' }}
                  />
                </div>
              </div>
            </div>

            {splitMode === 'itemized' && (
              <div className="space-y-1.5 pt-1">
                <span
                  className="block text-xs font-semibold"
                  style={{ color: 'var(--muted)' }}
                >
                  誰分攤這項
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {activeMembers.map((m) => {
                    const selected = item.participantIds.includes(m.user_id);
                    return (
                      <button
                        key={m.user_id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() =>
                          setItems((prev) =>
                            prev.map((row, i) => {
                              if (i !== idx) return row;
                              const next = itemSingleSelect
                                ? [m.user_id]
                                : selected
                                  ? row.participantIds.filter(
                                      (x) => x !== m.user_id
                                    )
                                  : [...row.participantIds, m.user_id];
                              return { ...row, participantIds: next };
                            })
                          )
                        }
                        className="relative inline-flex h-8 items-center gap-1.5 rounded-full pl-1 pr-2.5 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
                        style={
                          selected
                            ? {
                                background: 'var(--brand-soft)',
                                color: 'var(--brand-text, var(--brand))',
                              }
                            : {
                                background: 'var(--card)',
                                color: 'var(--muted)',
                              }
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
            )}
          </div>
        </div>
      );
    }

    if (editingItemKey === 'tax') {
      return (
        <div
          className="rounded-2xl px-3.5 py-3 space-y-2.5"
          style={{
            background: 'var(--subtle)',
            border: '1px solid var(--border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={taxInputId} className="text-sm font-bold">
              外加稅金
            </label>
            <div className="flex items-center gap-1.5">
              {taxMinor > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    requestDeleteEntry({ kind: 'tax', label: '外加稅金' })
                  }
                  className="relative inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                  style={{
                    background: 'var(--danger-soft)',
                    color: 'var(--danger)',
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>刪除</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => closeInlineItemEditor()}
                className="btn-soft-brand relative inline-flex h-8 items-center justify-center rounded-full px-3 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
              >
                完成
              </button>
            </div>
          </div>
          <div
            className="flex min-h-[44px] items-center gap-2 rounded-xl px-3.5"
            style={{ background: 'var(--card)' }}
          >
            <span
              className="shrink-0 text-xs font-semibold"
              style={{ color: 'var(--muted)' }}
            >
              {currency}
            </span>
            <input
              id={taxInputId}
              type="number"
              inputMode="decimal"
              min={0}
              value={taxDraft}
              onChange={(e) => {
                setTaxDraft(e.target.value);
                setTaxMinor(Math.max(0, Number(e.target.value || 0)));
              }}
              placeholder="0"
              className="min-w-0 w-full bg-transparent text-right text-base font-bold tabular-nums focus:outline-none"
              style={{ color: 'var(--ink)' }}
            />
          </div>
          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            會累加到本筆實付總額，並依各人比例分攤。
          </p>
        </div>
      );
    }

    if (editingItemKey === 'includedTax') {
      return (
        <div
          className="rounded-2xl px-3.5 py-3 space-y-2.5"
          style={{
            background: 'var(--subtle)',
            border: '1px solid var(--border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={includedTaxInputId} className="text-sm font-bold">
              內含稅金
            </label>
            <div className="flex items-center gap-1.5">
              {includedTaxMinor > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    requestDeleteEntry({
                      kind: 'includedTax',
                      label: '內含稅金',
                    })
                  }
                  className="relative inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                  style={{
                    background: 'var(--danger-soft)',
                    color: 'var(--danger)',
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>刪除</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => closeInlineItemEditor()}
                className="btn-soft-brand relative inline-flex h-8 items-center justify-center rounded-full px-3 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
              >
                完成
              </button>
            </div>
          </div>
          <div
            className="flex min-h-[44px] items-center gap-2 rounded-xl px-3.5"
            style={{ background: 'var(--card)' }}
          >
            <span
              className="shrink-0 text-xs font-semibold"
              style={{ color: 'var(--muted)' }}
            >
              {currency}
            </span>
            <input
              id={includedTaxInputId}
              type="number"
              inputMode="decimal"
              min={0}
              value={includedTaxDraft}
              onChange={(e) => {
                setIncludedTaxDraft(e.target.value);
                setIncludedTaxMinor(Math.max(0, Number(e.target.value || 0)));
              }}
              placeholder="0"
              className="min-w-0 w-full bg-transparent text-right text-base font-bold tabular-nums focus:outline-none"
              style={{ color: 'var(--ink)' }}
            />
          </div>
          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            僅供紀錄收據上已含稅額，不會重複加到總金額。
          </p>
        </div>
      );
    }

    if (editingItemKey === 'discount') {
      return (
        <div
          className="rounded-2xl px-3.5 py-3 space-y-2.5"
          style={{
            background: 'var(--subtle)',
            border: '1px solid var(--border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={discountInputId}
              className="text-sm font-bold"
              style={{ color: 'var(--pos-text)' }}
            >
              結帳折扣
            </label>
            <div className="flex items-center gap-1.5">
              {discountMinor > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    requestDeleteEntry({ kind: 'discount', label: '結帳折扣' })
                  }
                  className="relative inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                  style={{
                    background: 'var(--danger-soft)',
                    color: 'var(--danger)',
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>刪除</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => closeInlineItemEditor()}
                className="btn-soft-brand relative inline-flex h-8 items-center justify-center rounded-full px-3 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
              >
                完成
              </button>
            </div>
          </div>
          <div
            className="flex min-h-[44px] items-center gap-2 rounded-xl px-3.5"
            style={{ background: 'var(--card)' }}
          >
            <span
              className="shrink-0 text-xs font-semibold"
              style={{ color: 'var(--pos-text)' }}
            >
              − {currency}
            </span>
            <input
              id={discountInputId}
              type="number"
              inputMode="decimal"
              min={0}
              value={discountDraft}
              onChange={(e) => {
                setDiscountDraft(e.target.value);
                setDiscountMinor(Math.max(0, Number(e.target.value || 0)));
              }}
              placeholder="0"
              className="min-w-0 w-full bg-transparent text-right text-base font-bold tabular-nums focus:outline-none"
              style={{ color: 'var(--ink)' }}
            />
          </div>
          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            將從本筆總額中扣除，並按比例折抵各人分攤。
          </p>
        </div>
      );
    }

    return null;
  }

  function renderDeckEntryRow(entry: EditRowEntry): ReactNode {
    if (entry.kind === 'item') {
      const { item, idx } = entry;
      const primary = item.translatedLabel || item.label || `第 ${idx + 1} 項`;
      const secondary =
        item.translatedLabel && item.translatedLabel !== item.label
          ? item.label
          : null;

      return (
        <SwipeableEditItemRow
          itemLabel={primary}
          swipeDisabled={editDeckTotalPages > 1}
          compact={splitMode === 'itemized'}
          onEdit={() => setEditingItemKey(item.id)}
          onDelete={() =>
            requestDeleteEntry({
              kind: 'item',
              id: item.id,
              label: primary,
            })
          }
        >
          <div className={splitMode === 'itemized' ? 'space-y-1' : 'space-y-1.5'}>
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 flex-1 text-left">
                <p className="truncate text-[13px] font-semibold leading-snug">
                  {primary}
                </p>
                {secondary && (
                  <p
                    className="truncate text-[11px] leading-tight"
                    style={{ color: 'var(--muted)' }}
                  >
                    {secondary}
                  </p>
                )}
              </div>
              <span className="shrink-0 text-[13px] font-bold tabular-nums">
                {formatForeign(currency, item.amountMinor)}
              </span>
            </div>

            {splitMode === 'itemized' && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {activeMembers.map((m) => {
                  const selected = item.participantIds.includes(m.user_id);
                  return (
                    <button
                      key={m.user_id}
                      type="button"
                      data-chip-btn="true"
                      aria-pressed={selected}
                      onClick={(e) => {
                        e.stopPropagation();
                        setItems((prev) =>
                          prev.map((row, i) => {
                            if (i !== idx) return row;
                            const next = itemSingleSelect
                              ? [m.user_id]
                              : selected
                                ? row.participantIds.filter(
                                    (x) => x !== m.user_id
                                  )
                                : [...row.participantIds, m.user_id];
                            return { ...row, participantIds: next };
                          })
                        );
                      }}
                      className="relative inline-flex h-[26px] items-center gap-1 rounded-full pl-0.5 pr-2 text-[11px] font-semibold leading-none transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
                      style={
                        selected
                          ? {
                              background: 'var(--brand-soft)',
                              color: 'var(--brand-text, var(--brand))',
                            }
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
            )}
          </div>
        </SwipeableEditItemRow>
      );
    }

    if (entry.kind === 'tax') {
      return (
        <SwipeableEditItemRow
          itemLabel="外加稅金"
          swipeDisabled={editDeckTotalPages > 1}
          onEdit={() => {
            setTaxDraft(String(taxMinor));
            setEditingItemKey('tax');
          }}
          onDelete={() =>
            requestDeleteEntry({ kind: 'tax', label: '外加稅金' })
          }
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold">
              <span
                className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold"
                style={{ background: 'var(--card)', color: 'var(--muted)' }}
              >
                稅金
              </span>
              <span>外加稅金</span>
            </span>
            <span className="text-[13px] font-bold tabular-nums">
              +{formatForeign(currency, taxMinor)}
            </span>
          </div>
        </SwipeableEditItemRow>
      );
    }

    if (entry.kind === 'includedTax') {
      return (
        <SwipeableEditItemRow
          itemLabel="內含稅金"
          swipeDisabled={editDeckTotalPages > 1}
          onEdit={() => {
            setIncludedTaxDraft(String(includedTaxMinor));
            setEditingItemKey('includedTax');
          }}
          onDelete={() =>
            requestDeleteEntry({ kind: 'includedTax', label: '內含稅金' })
          }
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold">
              <span
                className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold"
                style={{ background: 'var(--card)', color: 'var(--muted)' }}
              >
                內含稅
              </span>
              <span>已含稅 · 不重加</span>
            </span>
            <span
              className="text-[13px] font-bold tabular-nums"
              style={{ color: 'var(--muted)' }}
            >
              {formatForeign(currency, includedTaxMinor)}
            </span>
          </div>
        </SwipeableEditItemRow>
      );
    }

    return (
      <SwipeableEditItemRow
        itemLabel="結帳折扣"
        swipeDisabled={editDeckTotalPages > 1}
        onEdit={() => {
          setDiscountDraft(String(discountMinor));
          setEditingItemKey('discount');
        }}
        onDelete={() =>
          requestDeleteEntry({ kind: 'discount', label: '結帳折扣' })
        }
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-[13px] font-semibold">
            <span
              className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold"
              style={{ background: 'var(--pos-soft)', color: 'var(--pos-text)' }}
            >
              折扣
            </span>
            <span>結帳折扣</span>
          </span>
          <span
            className="text-[13px] font-bold tabular-nums"
            style={{ color: 'var(--pos-text)' }}
          >
            −{formatForeign(currency, discountMinor)}
          </span>
        </div>
      </SwipeableEditItemRow>
    );
  }

  const editDeckContentSignature = `${splitMode}:${activeMembers.length}:${items
    .map((it) =>
      it.translatedLabel && it.translatedLabel !== it.label ? '1' : '0'
    )
    .join('')}`;

  const itemsSectionContent = (
    <div
      className={`flex w-full flex-col gap-1.5 px-4 pt-2 pb-1.5 md:px-5 ${
        isDesktop || editingItemKey !== null ? '' : 'h-full min-h-0'
      }`}
    >
      {/* Top Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-medium" style={{ color: 'var(--muted)' }}>
          {editingItemKey
            ? '編輯細項內容'
            : editDeckTotalPages > 1
              ? '左右滑換頁 · 首末頁可滑切分區'
              : '點項目編輯 · 左滑可刪除'}
        </span>
        {splitMode === 'itemized' && (
          <button
            type="button"
            aria-pressed={itemSingleSelect}
            onClick={() => setItemSingleSelect((v) => !v)}
            className="relative inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:inset-x-0"
            style={
              itemSingleSelect
                ? {
                    background: 'var(--brand-soft)',
                    color: 'var(--brand-text, var(--brand))',
                  }
                : {
                    background: 'var(--subtle)',
                    color: 'var(--ink)',
                    border: '1px solid var(--border)',
                  }
            }
          >
            {itemSingleSelect && (
              <Check className="h-3 w-3" strokeWidth={2.5} aria-hidden="true" />
            )}
            <span>{itemSingleSelect ? '單選中' : '單選分配'}</span>
          </button>
        )}
      </div>

      {/* Compact Top Equation Summary Strip (keeps items & pagination tight with zero hollow void) */}
      <div
        className="shrink-0 rounded-2xl px-3 py-1.5 space-y-0.5 text-xs tabular-nums"
        style={{ background: 'var(--subtle)', border: '1px solid var(--border)' }}
      >
        <div className="flex items-baseline justify-between gap-2">
          <span style={{ color: 'var(--muted)' }}>
            實付總額 · {currencyZhName(currency)}
          </span>
          <span className="text-sm font-bold">
            {formatForeign(currency, foreignAfterTaxDiscount)}
          </span>
        </div>
        <div
          className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
          style={{ color: 'var(--muted)' }}
        >
          <span>
            小計 {formatForeign(currency, effectiveSubtotal)}
            {taxMinor > 0
              ? ` + 外加稅 ${formatForeign(currency, taxMinor)}`
              : ''}
            {discountMinor > 0
              ? ` − 折扣 ${formatForeign(currency, discountMinor)}`
              : ''}
            {includedTaxMinor > 0
              ? ` · 內含稅 ${formatForeign(currency, includedTaxMinor)} 不重加`
              : ''}
          </span>
          {splitMode !== 'itemized' &&
            itemsSum > 0 &&
            itemsSum !== Math.round(subtotalMinor || 0) && (
              <button
                type="button"
                onClick={() => setSubtotalMinor(itemsSum)}
                className="relative inline-flex h-7 items-center rounded-full px-2.5 text-[11px] font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
                style={{
                  background: 'var(--brand-soft)',
                  color: 'var(--brand-text, var(--brand))',
                }}
              >
                套用小計 {formatForeign(currency, itemsSum)}
              </button>
            )}
        </div>
      </div>

      {/* Main Deck OR Focused Inline Entry Editor (iOS push/pop transition) */}
      <div
        className={`relative w-full min-w-0 overflow-hidden ${
          isDesktop || editingItemKey !== null
            ? ''
            : 'flex flex-1 min-h-0 flex-col'
        }`}
      >
        <AnimatePresence mode="popLayout" initial={false}>
          {editingItemKey !== null ? (
            <motion.div
              key={`editor-${editingItemKey}`}
              variants={{
                initial: reducedMotion ? { opacity: 0 } : { opacity: 0, x: 18 },
                animate: reducedMotion ? { opacity: 1 } : { opacity: 1, x: 0 },
                exit: () => {
                  const popped = inlineEditorSwipePoppedRef.current;
                  inlineEditorSwipePoppedRef.current = false;
                  if (popped) {
                    return { opacity: 0, transition: { duration: 0.01 } };
                  }
                  return reducedMotion ? { opacity: 0 } : { opacity: 0, x: 18 };
                },
              }}
              initial="initial"
              animate="animate"
              exit="exit"
              transition={{
                duration: reducedMotion ? 0.01 : 0.18,
                ease: APPLE_EASE,
              }}
              className="w-full min-w-0"
            >
              <div
                ref={inlineEditorSwipeRef}
                {...inlineEditorSwipeBackProps}
                className="w-full min-w-0"
              >
                {renderFocusedEntryEditor()}
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="entries-deck"
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, x: -18 }}
              animate={reducedMotion ? { opacity: 1 } : { opacity: 1, x: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, x: -18 }}
              transition={{
                duration: reducedMotion ? 0.01 : 0.18,
                ease: APPLE_EASE,
              }}
              className={`w-full min-w-0 ${isDesktop ? '' : 'flex flex-1 min-h-0 flex-col'}`}
            >
              <BoundedPageDeck<EditRowEntry>
                items={editEntries}
                getKey={(entry) => entry.key}
                ariaLabel="編輯消費明細"
                allowHorizontalSwipe={true}
                freezeOnFocus={true}
                itemGapClassName="gap-1.5"
                maxItemsPerPage={
                  isDesktop ? (splitMode === 'itemized' ? 5 : 7) : 20
                }
                largeFontMaxItemsPerPage={
                  isDesktop ? (splitMode === 'itemized' ? 4 : 6) : 14
                }
                estimatedItemHeight={
                  splitMode === 'itemized'
                    ? activeMembers.length > 5
                      ? 94
                      : 68
                    : 50
                }
                sheetMaxHeightPx={isDesktop ? undefined : editMaxSheetHeightPx}
                onIdealSheetHeightChange={
                  isDesktop ? undefined : handleEditDeckIdealHeight
                }
                contentSignature={editDeckContentSignature}
                pageIndex={editPageIndex}
                onPageIndexChange={setEditPageIndex}
                onTotalPagesChange={setEditDeckTotalPages}
                onItemsPerPageChange={handleEditItemsPerPageChange}
                emptyState={
                  <div
                    className="rounded-2xl px-4 py-5 text-center text-xs leading-relaxed"
                    style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
                  >
                    尚無細項，可點下方「+ 品項」、「+ 外加稅」、「+ 內含稅」或「− 折扣」新增。
                  </div>
                }
                renderItem={(entry) => renderDeckEntryRow(entry)}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Pinned Compact Quick-Add Strip */}
      <div
        className="shrink-0 border-t pt-2"
        style={{ borderColor: 'var(--border)' }}
      >
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <motion.button
            type="button"
            whileTap={reducedMotion ? undefined : TAP_SPRING}
            onClick={addItemRow}
            className="relative inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-bold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
            style={{
              background: 'var(--brand-soft)',
              color: 'var(--brand-text, var(--brand))',
            }}
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
            <span>品項</span>
          </motion.button>
          {taxMinor <= 0 && editingItemKey !== 'tax' && (
            <button
              type="button"
              onClick={() => {
                setTaxDraft('');
                setEditPageIndex(editEntries.length + 1);
                closeInlineItemEditor('tax');
              }}
              className="relative inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
              style={{
                background: 'var(--subtle)',
                color: 'var(--ink)',
                border: '1px solid var(--border)',
              }}
            >
              + 外加稅
            </button>
          )}
          {includedTaxMinor <= 0 && editingItemKey !== 'includedTax' && (
            <button
              type="button"
              onClick={() => {
                setIncludedTaxDraft('');
                setEditPageIndex(editEntries.length + 1);
                closeInlineItemEditor('includedTax');
              }}
              className="relative inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
              style={{
                background: 'var(--subtle)',
                color: 'var(--ink)',
                border: '1px solid var(--border)',
              }}
            >
              + 內含稅
            </button>
          )}
          {discountMinor <= 0 && editingItemKey !== 'discount' && (
            <button
              type="button"
              onClick={() => {
                setDiscountDraft('');
                setEditPageIndex(editEntries.length + 1);
                closeInlineItemEditor('discount');
              }}
              className="relative inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
              style={{
                background: 'var(--subtle)',
                color: 'var(--pos-text)',
                border: '1px solid var(--border)',
              }}
            >
              − 折扣
            </button>
          )}
        </div>
      </div>
    </div>
  );

  /* ============================================================================
   * Section 4: 分攤 (Payer + Split Mode + Participants/Shares/Exact + Private)
   * ========================================================================== */
  const splitViewKey = deferSplit
    ? 'defer'
    : splitMode === 'equal' && singlePersonMode
      ? 'single'
      : splitMode;

  const splitSectionContent = (
    <div className="flex w-full flex-col gap-2.5 px-4 pt-2.5 pb-2 md:px-5">
      {/* Payer & Split Mode Selects (stacks cleanly in Large Font Mode) */}
      <div
        className={`grid shrink-0 gap-2.5 ${isLargeFont ? 'grid-cols-1' : 'grid-cols-2'}`}
      >
        <div className="space-y-1">
          <label
            htmlFor={paidBySelectId}
            className="block text-xs font-semibold"
            style={{ color: 'var(--muted)' }}
          >
            付款人
          </label>
          <div className="relative">
            {paidBy && (
              <span
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              >
                <MemberAvatar
                  name={memberNameMap.get(paidBy) || '我'}
                  avatar={memberAvatarMap.get(paidBy)}
                  userId={paidBy}
                  size="xs"
                />
              </span>
            )}
            <select
              id={paidBySelectId}
              value={paidBy}
              onChange={(e) => {
                const nextPayer = e.target.value;
                setPaidBy(nextPayer);
                if (nextPayer !== currentUserId) setHidePrivate(false);
                if (!editingExpense && nextPayer) {
                  const nextDef = resolvePayerDefaults(nextPayer);
                  if (
                    currency === trip.defaultForeignCurrency &&
                    fxSource === 'auto'
                  ) {
                    setFxRate(nextDef.fxRate);
                  }
                  if (paymentMethod === 'card') {
                    setFxFeePct(currency === 'TWD' ? 0 : nextDef.feePct);
                    setCashbackPct(nextDef.cashbackPct);
                    setCashbackShared(nextDef.cashbackShared);
                  }
                }
              }}
              className={`min-h-[44px] w-full appearance-none rounded-xl ${
                paidBy ? 'pl-9' : 'pl-3.5'
              } pr-9 py-2.5 text-sm font-medium cursor-pointer focus:outline-none`}
              style={{
                background: 'var(--subtle)',
                color: 'var(--ink)',
                border: !paidBy
                  ? '1px solid var(--warn)'
                  : '1px solid var(--border)',
              }}
            >
              <option value="">待確認</option>
              {regularMembers.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.user_id === currentUserId ? '我' : m.display_name}
                </option>
              ))}
            </select>
            <ChevronDown
              className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2"
              style={{ color: 'var(--muted)' }}
              aria-hidden="true"
            />
          </div>
        </div>

        <div className="space-y-1">
          <label
            htmlFor={splitModeSelectId}
            className="block text-xs font-semibold"
            style={{ color: 'var(--muted)' }}
          >
            分攤方式
          </label>
          <div className="relative">
            <select
              id={splitModeSelectId}
              value={
                deferSplit
                  ? 'defer'
                  : splitMode === 'equal' && singlePersonMode
                    ? 'single'
                    : splitMode
              }
              onChange={(e) => {
                const val = e.target.value;
                if (val === 'defer') {
                  setDeferSplit(true);
                  setSinglePersonMode(false);
                  setHidePrivate(false);
                  return;
                }
                setDeferSplit(false);
                if (val === 'single') {
                  setSinglePersonMode(true);
                  setSplitMode('equal');
                  setParticipantIds((prev) =>
                    prev.length === 1 ? prev : [paidBy || currentUserId]
                  );
                  return;
                }
                setSinglePersonMode(false);
                const next = val as SplitMode;
                setSplitMode(next);
                setHidePrivate(false);
                if (next === 'equal' && participantIds.length <= 1) {
                  setParticipantIds(regularMembers.map((m) => m.user_id));
                } else if (next === 'itemized' && items.length === 0) {
                  addItemRow();
                  setActiveSection('items');
                } else if (
                  next === 'shares' &&
                  Object.keys(shares).length === 0
                ) {
                  setShares(
                    Object.fromEntries(
                      activeMembers.map((m) => [m.user_id, m.is_proxy ? 0 : 1])
                    )
                  );
                }
              }}
              className="min-h-[44px] w-full appearance-none rounded-xl px-3.5 pr-9 py-2.5 text-sm font-medium cursor-pointer focus:outline-none"
              style={{
                background: 'var(--subtle)',
                color: 'var(--ink)',
                border: '1px solid var(--border)',
              }}
            >
              <option value="equal">平均分攤</option>
              <option value="defer">暫緩分攤</option>
              <option value="single">單人負擔</option>
              <option value="itemized">依品項分攤</option>
              <option value="shares">依份數比例</option>
              <option value="exact">指定金額</option>
            </select>
            <ChevronDown
              className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2"
              style={{ color: 'var(--muted)' }}
              aria-hidden="true"
            />
          </div>
        </div>
      </div>

      {/* Mode-Specific Controls (150ms crossfade on split-mode switch) */}
      <div className="relative w-full min-w-0">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={splitViewKey}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{
              duration: reducedMotion ? 0.01 : 0.15,
              ease: APPLE_EASE,
            }}
          >
            {deferSplit ? (
              <div
                className="rounded-2xl px-3.5 py-3 text-xs font-semibold"
                style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
              >
                暫列為待分帳項目 · 可隨時補齊分攤設定
              </div>
            ) : splitMode === 'equal' && singlePersonMode ? (
              <div className="space-y-2">
                <p
                  className="text-xs font-semibold"
                  style={{ color: 'var(--brand-text, var(--brand))' }}
                >
                  {isSelfOnly
                    ? '單人消費 · 我 · 不影響全團結算'
                    : (() => {
                        const target = activeMembers.find(
                          (m) => m.user_id === participantIds[0]
                        );
                        const targetName = target
                          ? target.user_id === currentUserId
                            ? '我'
                            : target.display_name
                          : '尚未指定';
                        return paidBy && paidBy === participantIds[0]
                          ? `單人消費 · ${targetName} 自付 · 不影響全團結算`
                          : `單人消費 · 由 ${targetName} 負擔全額`;
                      })()}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {activeMembers.map((m) => {
                    const active = participantIds[0] === m.user_id;
                    return (
                      <button
                        key={m.user_id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          setParticipantIds([m.user_id]);
                          if (m.user_id !== currentUserId) setHidePrivate(false);
                        }}
                        className="relative inline-flex h-8 items-center gap-1.5 rounded-full pl-1 pr-2.5 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
                        style={
                          active
                            ? {
                                background: 'var(--brand-soft)',
                                color: 'var(--brand-text, var(--brand))',
                              }
                            : { background: 'var(--subtle)', color: 'var(--ink)' }
                        }
                      >
                        <MemberAvatar
                          name={m.display_name}
                          avatar={m.avatar}
                          userId={m.user_id}
                          size="xs"
                          ring={active}
                        />
                        <span>
                          {m.user_id === currentUserId ? '我' : m.display_name}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : splitMode === 'equal' ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span
                    className="font-semibold"
                    style={{
                      color:
                        participantIds.length === 0
                          ? 'var(--warn)'
                          : 'var(--pos-text)',
                    }}
                  >
                    {participantIds.length === 0
                      ? '尚未選分攤人 · 存後置頂待補齊'
                      : `已選 ${participantIds.length} / ${activeMembers.length} 人平均分攤`}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setParticipantIds(regularMembers.map((m) => m.user_id));
                        setHidePrivate(false);
                      }}
                      className="relative inline-flex h-7 items-center rounded-full px-2.5 text-[11px] font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:inset-x-0"
                      style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                    >
                      全選同行
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setParticipantIds([]);
                        setHidePrivate(false);
                      }}
                      className="relative inline-flex h-7 items-center rounded-full px-2.5 text-[11px] font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:inset-x-0"
                      style={
                        participantIds.length === 0
                          ? {
                              background: 'var(--warn-soft)',
                              color: 'var(--warn)',
                            }
                          : {
                              background: 'var(--subtle)',
                              color: 'var(--muted)',
                            }
                      }
                    >
                      稍後再分
                    </button>
                  </div>
                </div>

                <div
                  className={`flex flex-wrap gap-1.5 rounded-2xl ${
                    participantIds.length === 0 ? 'p-2' : ''
                  }`}
                  style={{
                    border:
                      participantIds.length === 0
                        ? '1px dashed var(--warn)'
                        : 'none',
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
                        aria-pressed={active}
                        onClick={() => toggleParticipant(m.user_id)}
                        className="relative inline-flex h-8 items-center gap-1.5 rounded-full pl-1 pr-2.5 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
                        style={
                          active
                            ? {
                                background: 'var(--brand-soft)',
                                color: 'var(--brand-text, var(--brand))',
                              }
                            : { background: 'var(--subtle)', color: 'var(--muted)' }
                        }
                      >
                        <MemberAvatar
                          name={m.display_name}
                          avatar={m.avatar}
                          userId={m.user_id}
                          size="xs"
                          ring={active}
                        />
                        <span>
                          {m.user_id === currentUserId ? '我' : m.display_name}
                        </span>
                        {Boolean(m.is_proxy) && (
                          <span
                            className="rounded-full px-1.5 py-0.5 text-[11px] font-semibold"
                            style={
                              active
                                ? {
                                    background: 'rgba(255,255,255,0.22)',
                                    color: '#ffffff',
                                  }
                                : {
                                    background: 'var(--warn-soft)',
                                    color: 'var(--warn)',
                                  }
                            }
                          >
                            代購
                          </span>
                        )}
                        {active && (
                          <Check
                            className="h-3.5 w-3.5 opacity-95"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : splitMode === 'shares' ? (
              <div className="flex w-full flex-col gap-2">
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 text-xs">
                  <span
                    className="font-semibold"
                    style={{
                      color:
                        totalSharesWeight <= 0 ? 'var(--warn)' : 'var(--pos-text)',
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
                          Object.fromEntries(
                            activeMembers.map((m) => [m.user_id, m.is_proxy ? 0 : 1])
                          )
                        )
                      }
                      className="relative inline-flex h-7 items-center rounded-full px-2.5 text-[11px] font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:inset-x-0"
                      style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                    >
                      同行設 1 份
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setShares(
                          Object.fromEntries(
                            activeMembers.map((m) => [m.user_id, 0])
                          )
                        )
                      }
                      className="relative inline-flex h-7 items-center rounded-full px-2.5 text-[11px] font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:inset-x-0"
                      style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
                    >
                      清空
                    </button>
                  </div>
                </div>

                <div className="w-full min-w-0">
                  <BoundedPageDeck<TripMember>
                    items={activeMembers}
                    getKey={(m) => m.user_id}
                    ariaLabel="成員份數設定"
                    allowHorizontalSwipe={true}
                    freezeOnFocus={true}
                    useViewportBudget={true}
                    maxItemsPerPage={isDesktop ? 5 : 10}
                    largeFontMaxItemsPerPage={isDesktop ? 4 : 8}
                    estimatedItemHeight={62}
                    pageIndex={sharesPageIndex}
                    onPageIndexChange={setSharesPageIndex}
                    renderItem={(m) => {
                      const weight = shares[m.user_id] ?? 0;
                      const displayName =
                        m.user_id === currentUserId ? '我' : m.display_name;
                      return (
                        <div
                          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3 py-2 text-xs"
                          style={{
                            background: 'var(--subtle)',
                            border: '1px solid var(--border)',
                          }}
                        >
                          <span className="inline-flex min-w-0 items-center gap-2">
                            <MemberAvatar
                              name={m.display_name}
                              avatar={m.avatar}
                              userId={m.user_id}
                              size="sm"
                            />
                            <span className="truncate font-semibold">
                              {displayName}
                            </span>
                          </span>
                          <div className="flex items-center gap-1">
                            {[0, 0.5, 1, 2].map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                aria-pressed={weight === preset}
                                onClick={() =>
                                  setShares((prev) => ({
                                    ...prev,
                                    [m.user_id]: preset,
                                  }))
                                }
                                className="relative inline-flex h-7 min-w-[30px] items-center justify-center rounded-lg px-2 text-[11px] font-semibold tabular-nums cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
                                style={
                                  weight === preset
                                    ? {
                                        background: 'var(--brand-soft)',
                                        color: 'var(--brand-text, var(--brand))',
                                      }
                                    : {
                                        background: 'var(--card)',
                                        color: 'var(--muted)',
                                      }
                                }
                              >
                                {preset}
                              </button>
                            ))}
                            <input
                              type="number"
                              inputMode="decimal"
                              step="0.5"
                              min={0}
                              aria-label={`${displayName}的份數`}
                              value={weight}
                              onChange={(e) =>
                                setShares((prev) => ({
                                  ...prev,
                                  [m.user_id]: Math.max(0, Number(e.target.value)),
                                }))
                              }
                              className="h-7 w-14 min-w-[3.5rem] rounded-lg px-1.5 text-center text-xs font-bold tabular-nums focus:outline-none"
                              style={{
                                background: 'var(--card)',
                                color: 'var(--ink)',
                              }}
                            />
                          </div>
                        </div>
                      );
                    }}
                  />
                </div>
              </div>
            ) : splitMode === 'exact' ? (
              <div className="flex w-full flex-col gap-2">
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 text-xs">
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
                      disabled={netForeignTarget <= 0 || regularMembers.length === 0}
                      onClick={() => {
                        const base = Math.floor(
                          netForeignTarget / regularMembers.length
                        );
                        let rem = netForeignTarget - base * regularMembers.length;
                        const filled: Record<string, number> = {};
                        for (const m of regularMembers) {
                          filled[m.user_id] = base + (rem > 0 ? 1 : 0);
                          if (rem > 0) rem -= 1;
                        }
                        setExactForeignAmounts(filled);
                      }}
                      className="relative inline-flex h-7 items-center rounded-full px-2.5 text-[11px] font-semibold disabled:opacity-45 cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:inset-x-0"
                      style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                    >
                      同行均分填入
                    </button>
                    <button
                      type="button"
                      onClick={() => setExactForeignAmounts({})}
                      className="relative inline-flex h-7 items-center rounded-full px-2.5 text-[11px] font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:inset-x-0"
                      style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
                    >
                      清空
                    </button>
                  </div>
                </div>

                <div className="w-full min-w-0">
                  <BoundedPageDeck<TripMember>
                    items={activeMembers}
                    getKey={(m) => m.user_id}
                    ariaLabel="成員指定金額設定"
                    allowHorizontalSwipe={true}
                    freezeOnFocus={true}
                    useViewportBudget={true}
                    maxItemsPerPage={isDesktop ? 5 : 10}
                    largeFontMaxItemsPerPage={isDesktop ? 4 : 8}
                    estimatedItemHeight={58}
                    pageIndex={exactPageIndex}
                    onPageIndexChange={setExactPageIndex}
                    renderItem={(m) => {
                      const displayName =
                        m.user_id === currentUserId ? '我' : m.display_name;
                      return (
                        <div
                          className="flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2 text-xs"
                          style={{
                            background: 'var(--subtle)',
                            border: '1px solid var(--border)',
                          }}
                        >
                          <span className="inline-flex min-w-0 items-center gap-2">
                            <MemberAvatar
                              name={m.display_name}
                              avatar={m.avatar}
                              userId={m.user_id}
                              size="sm"
                            />
                            <span className="truncate font-semibold">
                              {displayName}
                            </span>
                          </span>
                          <div
                            className="flex h-8 shrink-0 items-center gap-1.5 rounded-xl px-2.5"
                            style={{ background: 'var(--card)' }}
                          >
                            <span
                              className="text-[11px] font-semibold"
                              style={{ color: 'var(--muted)' }}
                            >
                              {currency}
                            </span>
                            <input
                              type="number"
                              inputMode="decimal"
                              min={0}
                              aria-label={`${displayName}的指定金額`}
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
                              className="w-24 bg-transparent text-right text-sm font-bold tabular-nums focus:outline-none"
                              style={{ color: 'var(--ink)' }}
                            />
                          </div>
                        </div>
                      );
                    }}
                  />
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setActiveSection('items')}
                className="flex min-h-[52px] w-full items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 text-left transition active:opacity-80 cursor-pointer"
                style={{
                  background: 'var(--subtle)',
                  border:
                    nonBlankItems.length === 0 || itemCompletion.incomplete > 0
                      ? '1px dashed var(--warn)'
                      : '1px solid var(--border)',
                }}
              >
                <div className="min-w-0">
                  <p
                    className="text-xs font-semibold"
                    style={{
                      color:
                        nonBlankItems.length === 0 ||
                        itemCompletion.incomplete > 0
                          ? 'var(--warn)'
                          : 'var(--pos-text)',
                    }}
                  >
                    {nonBlankItems.length === 0
                      ? '尚未新增分帳項目'
                      : `依品項分攤 · 已完成 ${itemCompletion.completed} / ${itemCompletion.total} 項`}
                  </p>
                  <p
                    className="mt-0.5 text-[11px]"
                    style={{ color: 'var(--muted)' }}
                  >
                    前往「明細」直接點擊頭像分配每項成員
                  </p>
                </div>
                <span
                  className="inline-flex h-7 shrink-0 items-center gap-0.5 rounded-full px-2.5 text-[11px] font-semibold whitespace-nowrap"
                  style={{
                    background: 'var(--brand-soft)',
                    color: 'var(--brand-text, var(--brand))',
                  }}
                >
                  <span>前往明細</span>
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              </button>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Auto-Private Proxy Notice */}
      {isPureProxyOnly && !isSelfOnly && (
        <div
          className="flex shrink-0 items-center gap-2 rounded-2xl px-3.5 py-2.5 text-xs font-medium"
          style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
        >
          <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            僅自己可見 · 純代購消費不會公布到全團帳本，若包含其他同行成員才會公開
          </span>
        </div>
      )}

      {/* Private Lock Row (AppleSwitch) */}
      {isSelfOnly && (
        <div
          className="flex min-h-[44px] shrink-0 items-center justify-between gap-3 rounded-2xl px-3.5 py-2 text-xs"
          style={{
            background: hidePrivate ? 'var(--brand-soft)' : 'var(--subtle)',
            border: hidePrivate
              ? '1px solid var(--brand-fill, var(--brand))'
              : '1px solid var(--border)',
          }}
        >
          <label
            htmlFor={privateSwitchId}
            className="inline-flex min-w-0 cursor-pointer items-center gap-2 font-semibold"
          >
            <Lock
              className="h-3.5 w-3.5 shrink-0"
              style={{
                color: hidePrivate
                  ? 'var(--brand-text, var(--brand))'
                  : 'var(--muted)',
              }}
              aria-hidden="true"
            />
            <span>私帳隱藏 · 連收據也僅自己看得到</span>
          </label>
          <AppleSwitch
            id={privateSwitchId}
            checked={hidePrivate}
            onChange={setHidePrivate}
          />
        </div>
      )}

      {/* Live Split Preview: grouped per-person items when itemized, compact chips otherwise */}
      {derivedStatus === 'pending_split' ? (
        <div
          className="shrink-0 rounded-2xl px-3.5 py-2.5 text-xs font-medium"
          style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
        >
          待補齊 · 還差 {missingReasons.join('、')}，儲存後將自動置頂。
        </div>
      ) : splitMode === 'itemized' &&
        livePreview &&
        livePreview.splits.length > 0 ? (
        <div className="space-y-1.5 tabular-nums">
          {livePreview.splits.map((s) => {
            const memberAssigned = nonBlankItems.filter((it) =>
              it.participantIds.includes(s.userId)
            );
            const shown = memberAssigned.slice(0, 3);
            const extraCount = Math.max(0, memberAssigned.length - shown.length);
            return (
              <div
                key={s.userId}
                className="rounded-2xl px-3 py-2 space-y-1.5 text-xs"
                style={{
                  background: 'var(--subtle)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex min-w-0 items-center gap-2 font-semibold">
                    <MemberAvatar
                      name={memberNameMap.get(s.userId) || '員'}
                      avatar={memberAvatarMap.get(s.userId)}
                      userId={s.userId}
                      size="xs"
                    />
                    <span className="truncate">
                      {formatMemberLabel(s.userId, currentUserId, memberNameMap)}
                    </span>
                    <span
                      className="shrink-0 text-[11px] font-medium"
                      style={{ color: 'var(--muted)' }}
                    >
                      {memberAssigned.length} 項
                    </span>
                  </span>
                  <strong className="shrink-0">
                    {formatTwd(s.owedBaseMinor)}
                  </strong>
                </div>
                {shown.length > 0 && (
                  <div
                    className="space-y-0.5 border-t pt-1.5"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    {shown.map((it) => {
                      const uniqueIds = Array.from(new Set(it.participantIds));
                      const shareCount = Math.max(1, uniqueIds.length);
                      const allocated =
                        uniqueIds.length > 0
                          ? allocateByWeights(
                              it.amountMinor,
                              uniqueIds.map((uid) => ({ id: uid, weight: 1 }))
                            )
                          : {};
                      const shareForeign = allocated[s.userId] ?? 0;
                      return (
                        <div
                          key={it.id}
                          className="flex items-center justify-between gap-2 text-[11px]"
                        >
                          <span className="min-w-0 truncate">
                            {it.translatedLabel || it.label}
                            {shareCount > 1 ? ` · ${shareCount}人分` : ''}
                          </span>
                          <span
                            className="shrink-0 font-semibold"
                            style={{ color: 'var(--muted)' }}
                          >
                            {formatForeign(currency, shareForeign)}
                          </span>
                        </div>
                      );
                    })}
                    {extraCount > 0 && (
                      <p
                        className="text-[11px] font-medium"
                        style={{ color: 'var(--muted)' }}
                      >
                        另有 {extraCount} 項細項
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        livePreview &&
        livePreview.splits.length > 0 && (
          <div className="flex shrink-0 flex-wrap gap-1.5 text-xs tabular-nums">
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
    </div>
  );

  /* ============================================================================
   * Section 5: 帳務 (Single-Select Pills with layoutId — ZERO Nested Carousel!)
   * ========================================================================== */
  const adjustPills: Array<{
    id: AdjustTabId;
    label: string;
    hasValue: boolean;
  }> =
    paymentMethod === 'cash'
      ? [
          {
            id: 'refund',
            label: '退稅',
            hasValue: taxRefundMinor > 0 || taxRefundBaseMinor > 0,
          },
          {
            id: 'fx',
            label: '匯率',
            hasValue: Boolean(fxLiveDate) || fxSource === 'manual',
          },
        ]
      : [
          {
            id: 'billing',
            label: '實刷',
            hasValue: hasActualBillTwd || Boolean(fxLiveDate),
          },
          {
            id: 'refund',
            label: '退稅',
            hasValue: taxRefundMinor > 0 || taxRefundBaseMinor > 0,
          },
          {
            id: 'fee',
            label: '手續費',
            hasValue: hasActualFeeTwd || fxFeePct > 0,
          },
          {
            id: 'cashback',
            label: '回饋',
            hasValue: hasActualCashbackTwd || cashbackPct > 0 || cashbackShared,
          },
        ];

  const validAdjustTab: AdjustTabId = adjustPills.some(
    (p) => p.id === adjustTab
  )
    ? adjustTab
    : adjustPills[0]!.id;

  const validAdjustIndex = Math.max(
    0,
    adjustPills.findIndex((p) => p.id === validAdjustTab)
  );
  const prevAdjustIndexRef = useRef(validAdjustIndex);
  const adjustDirRef = useRef<1 | -1>(1);
  if (validAdjustIndex !== prevAdjustIndexRef.current) {
    adjustDirRef.current = validAdjustIndex > prevAdjustIndexRef.current ? 1 : -1;
    prevAdjustIndexRef.current = validAdjustIndex;
  }
  const adjustDir = adjustDirRef.current;

  const billingCard = (
    <div
      className="rounded-2xl px-3.5 py-3 space-y-2.5 text-xs"
      style={{
        background: 'var(--subtle)',
        border: '1px solid var(--border)',
      }}
    >
      {currency !== 'TWD' ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={billTwdInputId} className="font-semibold">
              實刷台幣
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className="text-[11px] font-semibold tabular-nums"
                style={{
                  color: hasActualBillTwd ? 'var(--pos-text)' : 'var(--muted)',
                }}
              >
                {hasActualBillTwd && livePreview
                  ? `反推匯率 ${livePreview.effectiveFxRate}`
                  : `匯率 ${fxRate}${fxLiveDate ? ` · ${fxLiveDate}` : ''}`}
              </span>
              {!hasActualBillTwd && (
                <button
                  type="button"
                  disabled={fetchingFx}
                  aria-pressed={Boolean(fxLiveDate)}
                  onClick={() => {
                    if (fxLiveDate) {
                      setFxLiveDate(null);
                      setFxRate(
                        currency === 'KRW' &&
                          trip.defaultForeignCurrency !== 'KRW'
                          ? 0.0235
                          : currency === 'JPY' &&
                              trip.defaultForeignCurrency !== 'JPY'
                            ? 0.215
                            : trip.defaultFxRate
                      );
                    } else {
                      void handleFetchLiveFx();
                    }
                  }}
                  className="relative inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold transition active:scale-95 motion-reduce:transition-none disabled:opacity-50 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                  style={
                    fxLiveDate
                      ? {
                          background: 'var(--brand-soft)',
                          color: 'var(--brand-text, var(--brand))',
                        }
                      : {
                          background: 'var(--card)',
                          color: 'var(--ink)',
                          border: '1px solid var(--border)',
                        }
                  }
                >
                  <RefreshCw
                    className={`h-3 w-3 shrink-0 ${fetchingFx ? 'animate-spin motion-reduce:animate-none' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{fetchingFx ? '抓取中…' : '即時匯率'}</span>
                </button>
              )}
            </div>
          </div>

          <div
            className="flex min-h-[44px] items-center gap-2 rounded-xl px-3.5 py-1.5 transition focus-within:ring-2 focus-within:ring-[var(--brand)]/35"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <span className="font-semibold" style={{ color: 'var(--muted)' }}>
              NT$
            </span>
            <input
              id={billTwdInputId}
              type="number"
              inputMode="decimal"
              min={0}
              value={actualBillTwd}
              onChange={(e) => setActualBillTwd(e.target.value)}
              onBlur={() =>
                setActualBillTwd((v) => normalizeTrimmedNumericText(v, 2))
              }
              placeholder={String(estimatedBaseTwd)}
              className="min-w-0 w-full bg-transparent text-base font-bold tabular-nums focus:outline-none"
              style={{ color: 'var(--ink)' }}
            />
            {hasActualBillTwd && (
              <button
                type="button"
                onClick={() => setActualBillTwd('')}
                className="relative inline-flex h-7 shrink-0 items-center rounded-full px-2 text-[11px] font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                style={{ color: 'var(--muted)' }}
              >
                清除
              </button>
            )}
          </div>

          <p className="text-[11px] leading-snug" style={{ color: 'var(--muted)' }}>
            收到帳單後填入實刷台幣，系統將自動反推實際匯率。
          </p>
        </>
      ) : (
        <p className="py-4 text-center text-xs" style={{ color: 'var(--muted)' }}>
          新台幣消費無須換算外幣匯率。
        </p>
      )}
    </div>
  );

  const cashFxCard = (
    <div
      className="rounded-2xl px-3.5 py-3 space-y-2.5 text-xs"
      style={{
        background: 'var(--subtle)',
        border: '1px solid var(--border)',
      }}
    >
      {currency !== 'TWD' ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={cashFxInputId} className="font-semibold">
              現金換算匯率
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              {canUsePersonalCashFx(currency) && (
                <button
                  type="button"
                  aria-pressed={fxSource === 'cash_avg'}
                  onClick={() => {
                    setFxRate(personalCashFxRate!);
                    setFxSource('cash_avg');
                    setFxLiveDate(null);
                  }}
                  className="relative inline-flex h-7 items-center rounded-full px-2.5 text-[11px] font-semibold tabular-nums transition active:scale-95 motion-reduce:transition-none cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                  style={
                    fxSource === 'cash_avg'
                      ? {
                          background: 'var(--brand-soft)',
                          color: 'var(--brand-text, var(--brand))',
                        }
                      : {
                          background: 'var(--card)',
                          color: 'var(--muted)',
                          border: '1px solid var(--border)',
                        }
                  }
                >
                  均價 {personalCashFxRate}
                </button>
              )}
              <button
                type="button"
                disabled={fetchingFx}
                aria-pressed={Boolean(fxLiveDate)}
                onClick={() => void handleFetchLiveFx()}
                className="relative inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold transition active:scale-95 motion-reduce:transition-none disabled:opacity-50 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                style={
                  fxLiveDate
                    ? {
                        background: 'var(--brand-soft)',
                        color: 'var(--brand-text, var(--brand))',
                      }
                    : {
                        background: 'var(--card)',
                        color: 'var(--ink)',
                        border: '1px solid var(--border)',
                      }
                }
              >
                <RefreshCw
                  className={`h-3 w-3 shrink-0 ${fetchingFx ? 'animate-spin motion-reduce:animate-none' : ''}`}
                  aria-hidden="true"
                />
                <span>{fetchingFx ? '抓取中…' : '即時匯率'}</span>
              </button>
            </div>
          </div>

          <div
            className="flex min-h-[44px] items-center gap-2 rounded-xl px-3.5 py-1.5 transition focus-within:ring-2 focus-within:ring-[var(--brand)]/35"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <span
              className="shrink-0 font-semibold tabular-nums"
              style={{ color: 'var(--muted)' }}
            >
              1 {currency} = NT$
            </span>
            <input
              id={cashFxInputId}
              type="number"
              inputMode="decimal"
              step="0.0001"
              min={0}
              value={fxRate || ''}
              onChange={(e) => {
                setFxRate(Math.max(0, Number(e.target.value)));
                setFxSource('manual');
                setFxLiveDate(null);
              }}
              className="min-w-0 w-full bg-transparent text-right text-base font-bold tabular-nums focus:outline-none"
              style={{ color: 'var(--ink)' }}
            />
          </div>

          <p
            className="text-[11px] leading-snug tabular-nums"
            style={{
              color:
                fxLiveDate || fxSource === 'cash_avg'
                  ? 'var(--brand-text, var(--brand))'
                  : 'var(--muted)',
            }}
          >
            {fxLiveDate
              ? `已套用即時匯率 · ${fxLiveDate}`
              : fxSource === 'cash_avg'
                ? `已套用個人換匯均價 · ${fxRate}`
                : fxSource === 'manual'
                  ? `已自訂現金匯率 · 1 ${currency} = NT$ ${fxRate}`
                  : `使用帳本預設匯率 · 1 ${currency} = NT$ ${fxRate}`}
          </p>
        </>
      ) : (
        <p className="py-4 text-center text-xs" style={{ color: 'var(--muted)' }}>
          新台幣現金無須換算匯率。
        </p>
      )}
    </div>
  );

  const isRefundTwd = taxRefundCurrency === 'twd' || currency === 'TWD';
  const refundRateForReadout =
    livePreview?.effectiveFxRate && livePreview.effectiveFxRate > 0
      ? livePreview.effectiveFxRate
      : fxRate > 0
        ? fxRate
        : 0.215;
  const refundDisplayTwd = isRefundTwd
    ? Math.max(0, Math.round(taxRefundBaseMinor || 0))
    : Math.round(Math.max(0, taxRefundMinor || 0) * refundRateForReadout);
  const hasRefundAmount = isRefundTwd
    ? Math.max(0, Math.round(taxRefundBaseMinor || 0)) > 0
    : Math.max(0, Math.round(taxRefundMinor || 0)) > 0;

  const refundCard = (
    <div
      className="rounded-2xl px-3.5 py-3 space-y-2.5 text-xs"
      style={{
        background: 'var(--subtle)',
        border: '1px solid var(--border)',
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label
          htmlFor={isRefundTwd ? refundTwdInputId : refundForeignInputId}
          className="font-semibold"
        >
          退稅折抵
        </label>

        <div
          className="inline-flex rounded-full p-0.5 font-semibold"
          style={{
            background: 'var(--card)',
            border: '1px solid var(--border)',
          }}
          role="group"
          aria-label="退稅幣別"
        >
          {currency !== 'TWD' && (
            <button
              type="button"
              aria-pressed={!isRefundTwd}
              onClick={() => {
                setTaxRefundCurrency('foreign');
                setTaxRefundBaseMinor(0);
              }}
              className="relative inline-flex h-7 items-center rounded-full px-2.5 text-[11px] transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
              style={
                !isRefundTwd
                  ? {
                      background: 'var(--brand-soft)',
                      color: 'var(--brand-text, var(--brand))',
                    }
                  : { color: 'var(--muted)' }
              }
            >
              {currencyZhName(currency)}
            </button>
          )}
          <button
            type="button"
            aria-pressed={isRefundTwd}
            onClick={() => {
              setTaxRefundCurrency('twd');
              setTaxRefundMinor(0);
            }}
            className="relative inline-flex h-7 items-center rounded-full px-2.5 text-[11px] transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
            style={
              isRefundTwd
                ? {
                    background: 'var(--brand-soft)',
                    color: 'var(--brand-text, var(--brand))',
                  }
                : { color: 'var(--muted)' }
            }
          >
            新台幣
          </button>
        </div>
      </div>

      <div
        className="flex min-h-[44px] items-center gap-2 rounded-xl pl-3.5 pr-2 py-1.5 transition focus-within:ring-2 focus-within:ring-[var(--brand)]/35"
        style={{
          background: 'var(--card)',
          border: '1px solid var(--border)',
        }}
      >
        <span
          className="shrink-0 font-semibold"
          style={{ color: 'var(--muted)' }}
        >
          {isRefundTwd ? 'NT$' : currency}
        </span>
        <input
          id={isRefundTwd ? refundTwdInputId : refundForeignInputId}
          type="number"
          inputMode="decimal"
          min={0}
          value={isRefundTwd ? taxRefundBaseMinor || '' : taxRefundMinor || ''}
          onChange={(e) => {
            const val = Math.max(0, Number(e.target.value || 0));
            if (isRefundTwd) {
              setTaxRefundMinor(0);
              setTaxRefundBaseMinor(val);
            } else {
              setTaxRefundBaseMinor(0);
              setTaxRefundMinor(val);
            }
          }}
          placeholder="0"
          className="min-w-0 w-full bg-transparent text-right text-base font-bold tabular-nums focus:outline-none"
          style={{ color: 'var(--ink)' }}
        />
        {trip.defaultTaxRefundBps > 0 && (
          <button
            type="button"
            onClick={applyDefaultTaxRefund}
            className="relative inline-flex h-7 shrink-0 items-center rounded-full px-2.5 text-[11px] font-semibold whitespace-nowrap transition active:scale-95 motion-reduce:transition-none cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
            style={{
              background: 'var(--pos-soft)',
              color: 'var(--pos-text)',
            }}
          >
            估 ~{(trip.defaultTaxRefundBps / 100).toFixed(0)}%
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] tabular-nums">
        <span
          className="font-semibold"
          style={{
            color: hasRefundAmount ? 'var(--pos-text)' : 'var(--muted)',
          }}
        >
          折抵台幣 −{formatTwd(refundDisplayTwd)}
        </span>
        <span className="font-semibold" style={{ color: 'var(--muted)' }}>
          淨額{' '}
          <span style={{ color: 'var(--ink)' }}>
            {currency !== 'TWD'
              ? `${formatForeign(currency, netForeignTarget)} · ${formatTwd(livePreview?.finalBaseTotalMinor ?? 0)}`
              : formatTwd(livePreview?.finalBaseTotalMinor ?? 0)}
          </span>
        </span>
      </div>
    </div>
  );

  const feeCard = (
    <div
      className="rounded-2xl px-3.5 py-3 space-y-2.5 text-xs"
      style={{
        background: 'var(--subtle)',
        border: '1px solid var(--border)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={feeTwdInputId} className="font-semibold">
          海外刷卡手續費
        </label>
        <span
          className="font-semibold tabular-nums"
          style={{
            color: hasActualFeeTwd ? 'var(--pos-text)' : 'var(--muted)',
          }}
        >
          {hasActualFeeTwd
            ? inferredFeePct !== null
              ? `約 ${formatTrimmedDecimal(inferredFeePct)}%`
              : '實填'
            : `${formatTrimmedDecimal(fxFeePct)}%`}
        </span>
      </div>

      <div
        className="flex min-h-[42px] items-center gap-1.5 rounded-xl pl-3.5 pr-2 py-1.5"
        style={{ background: 'var(--card)' }}
      >
        <span className="font-semibold" style={{ color: 'var(--muted)' }}>
          NT$
        </span>
        <input
          id={feeTwdInputId}
          type="number"
          inputMode="decimal"
          min={0}
          value={actualFeeTwd}
          onChange={(e) => setActualFeeTwd(e.target.value)}
          onBlur={() =>
            setActualFeeTwd((v) => normalizeTrimmedNumericText(v, 2))
          }
          placeholder={String(livePreview?.fxFeeBaseMinor ?? 0)}
          className="min-w-0 w-full bg-transparent text-base font-bold tabular-nums focus:outline-none"
          style={{ color: 'var(--ink)' }}
        />
        {hasActualFeeTwd && (
          <button
            type="button"
            onClick={() => setActualFeeTwd('')}
            className="relative inline-flex h-7 shrink-0 items-center rounded-full px-2 text-[11px] font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
            style={{ color: 'var(--muted)' }}
          >
            清除
          </button>
        )}
        <button
          type="button"
          disabled={(livePreview?.fxFeeBaseMinor ?? 0) === 0 && fxFeePct === 0}
          onClick={() => {
            setFxFeePct(0);
            setActualFeeTwd('');
          }}
          className="relative inline-flex h-8 shrink-0 items-center rounded-full px-2.5 text-xs font-semibold transition disabled:opacity-40 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
          style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
        >
          清零
        </button>
      </div>

      <p className="text-[11px] leading-relaxed" style={{ color: 'var(--muted)' }}>
        可直接輸入帳單實際手續費，或一鍵清零，適合免海外手續費卡別。
      </p>
    </div>
  );

  const cashbackCard = (
    <div
      className="rounded-2xl px-3.5 py-3 space-y-2.5 text-xs"
      style={{
        background: 'var(--subtle)',
        border: '1px solid var(--border)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">刷卡回饋</span>
        <span
          className="font-semibold tabular-nums"
          style={{
            color: hasActualCashbackTwd ? 'var(--pos-text)' : 'var(--muted)',
          }}
        >
          {hasActualCashbackTwd
            ? inferredCashbackPct !== null
              ? `約 ${formatTrimmedDecimal(inferredCashbackPct)}%`
              : '實填'
            : `${formatTrimmedDecimal(cashbackPct)}% · ${formatTwd(livePreview?.cashbackBaseMinor ?? 0)}`}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div
          className="flex min-h-[42px] w-24 shrink-0 items-center gap-1 rounded-xl px-3 py-1.5"
          style={{ background: 'var(--card)' }}
        >
          <label htmlFor={cashbackPctInputId} className="sr-only">
            回饋百分比
          </label>
          <input
            id={cashbackPctInputId}
            type="number"
            inputMode="decimal"
            step="0.1"
            min={0}
            value={cashbackPctText}
            onFocus={() => {
              cashbackPctFocusedRef.current = true;
            }}
            onChange={(e) => {
              const raw = e.target.value;
              setCashbackPctText(raw);
              const parsed = raw.trim() === '' ? 0 : Number(raw);
              if (Number.isFinite(parsed)) {
                setCashbackPct(Math.max(0, parsed));
              }
              if (actualCashbackTwd) setActualCashbackTwd('');
            }}
            onBlur={() => {
              cashbackPctFocusedRef.current = false;
              const cleanedText =
                normalizeTrimmedNumericText(cashbackPctText) || '0';
              const cleanedNum = Number(cleanedText);
              setCashbackPctText(cleanedText);
              setCashbackPct(Number.isFinite(cleanedNum) ? cleanedNum : 0);
            }}
            className="min-w-0 w-full bg-transparent text-right text-sm font-bold tabular-nums focus:outline-none"
            style={{ color: 'var(--ink)' }}
          />
          <span className="font-semibold" style={{ color: 'var(--muted)' }}>
            %
          </span>
        </div>

        <div
          className="flex min-h-[42px] min-w-[140px] flex-1 items-center gap-1.5 rounded-xl px-3.5 py-1.5"
          style={{ background: 'var(--card)' }}
        >
          <label htmlFor={cashbackTwdInputId} className="sr-only">
            實際回饋新台幣金額
          </label>
          <span className="font-semibold" style={{ color: 'var(--muted)' }}>
            NT$
          </span>
          <input
            id={cashbackTwdInputId}
            type="number"
            inputMode="decimal"
            min={0}
            value={actualCashbackTwd}
            onChange={(e) => setActualCashbackTwd(e.target.value)}
            onBlur={() =>
              setActualCashbackTwd((v) => normalizeTrimmedNumericText(v, 2))
            }
            placeholder={String(livePreview?.cashbackBaseMinor ?? 0)}
            className="min-w-0 w-full bg-transparent text-sm font-bold tabular-nums focus:outline-none"
            style={{ color: 'var(--ink)' }}
          />
          {hasActualCashbackTwd && (
            <button
              type="button"
              onClick={() => setActualCashbackTwd('')}
              className="relative inline-flex h-7 shrink-0 items-center rounded-full px-2 text-[11px] font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
              style={{ color: 'var(--muted)' }}
            >
              清除
            </button>
          )}
        </div>
      </div>

      <div
        className="flex min-h-[42px] items-center justify-between gap-3 rounded-xl px-3.5 py-2"
        style={{ background: 'var(--card)' }}
      >
        <div className="min-w-0">
          <label
            htmlFor={cashbackShareSwitchId}
            className="block font-semibold cursor-pointer"
          >
            回饋折抵全體
          </label>
          <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
            {!isPayerCurrentUser
              ? '僅付款人可調整'
              : cashbackShared
                ? '依比例扣減全體應付'
                : '由付款人自行保留'}
          </p>
        </div>
        <AppleSwitch
          id={cashbackShareSwitchId}
          checked={cashbackShared}
          disabled={!isPayerCurrentUser}
          onChange={setCashbackShared}
        />
      </div>
    </div>
  );

  const adjustCardVariants = {
    enter: (dir: number) =>
      reducedMotion ? { opacity: 0 } : { opacity: 0, x: dir * 18 },
    center: reducedMotion ? { opacity: 1 } : { opacity: 1, x: 0 },
    exit: (dir: number) =>
      reducedMotion ? { opacity: 0 } : { opacity: 0, x: dir * -18 },
  };

  const adjustSectionContent = (
    <div className="flex w-full flex-col px-4 pt-2.5 pb-2 md:px-5">
      <div className="space-y-2.5">
        {/* Crisp Single-Select Segmented Pills with layoutId Highlight (36px total) */}
        <div
          role="tablist"
          aria-label="帳務調整項目"
          data-no-swipe="true"
          className="flex items-center gap-0.5 rounded-xl p-0.5"
          style={{
            background: 'var(--subtle)',
            border: '1px solid var(--border)',
          }}
        >
          {adjustPills.map((pill) => {
            const active = pill.id === validAdjustTab;
            return (
              <button
                key={pill.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setAdjustTab(pill.id)}
                className="relative flex h-8 flex-1 items-center justify-center gap-1 rounded-[10px] px-2 text-xs font-semibold transition-colors motion-reduce:transition-none cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
                style={{
                  color: active
                    ? 'var(--brand-text, var(--brand))'
                    : 'var(--muted)',
                }}
              >
                {active && (
                  <motion.span
                    layoutId="expense-adjust-pill"
                    transition={reducedMotion ? { duration: 0.01 } : RAIL_SPRING}
                    className="pointer-events-none absolute inset-0 rounded-[10px] shadow-xs"
                    style={{
                      background: 'var(--card)',
                      border: '1px solid var(--border)',
                    }}
                  />
                )}
                <span className="relative z-10">{pill.label}</span>
                {pill.hasValue && (
                  <span
                    className="relative z-10 h-1.5 w-1.5 rounded-full"
                    style={{ background: 'var(--pos-fill, var(--pos))' }}
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Single Focused Adjustment Card (Horizontal directional glide matching pill) */}
        <div className="relative overflow-hidden">
          <AnimatePresence mode="popLayout" initial={false} custom={adjustDir}>
            <motion.div
              key={validAdjustTab}
              custom={adjustDir}
              variants={adjustCardVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{
                duration: reducedMotion ? 0.01 : 0.18,
                ease: APPLE_EASE,
              }}
            >
              {validAdjustTab === 'billing'
                ? billingCard
                : validAdjustTab === 'refund'
                  ? refundCard
                  : validAdjustTab === 'fee'
                    ? feeCard
                    : validAdjustTab === 'cashback'
                      ? cashbackCard
                      : cashFxCard}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* Calm Destructive Footer placed directly below adjustment card (Edit Mode + Permission Only) */}
      {editingExpense && canDelete && (
        <div
          className="mt-3 shrink-0 border-t pt-3"
          style={{ borderColor: 'var(--border)' }}
        >
          <button
            type="button"
            disabled={saving}
            onClick={() => setShowDeleteExpenseConfirm(true)}
            className="relative inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-2xl px-4 text-[13px] font-semibold transition active:scale-[0.98] motion-reduce:transition-none disabled:opacity-50 cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
            style={{
              background: 'var(--danger-soft)',
              color: 'var(--danger)',
            }}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            <span>刪除此筆消費</span>
          </button>
        </div>
      )}
    </div>
  );

  const sections: RailSection[] = [
    {
      id: 'amount',
      label: '金額',
      icon: <Coins className="h-4 w-4" />,
      dot: effectiveSubtotal <= 0 ? 'warn' : undefined,
      content: amountSectionContent,
    },
    {
      id: 'store',
      label: '店家',
      icon: <Store className="h-4 w-4" />,
      dot: title.trim() ? 'brand' : undefined,
      content: storeSectionContent,
    },
    {
      id: 'items',
      label: '明細',
      icon: <Receipt className="h-4 w-4" />,
      badge: editEntries.length > 0 ? editEntries.length : undefined,
      dot:
        (splitMode === 'itemized' &&
          (nonBlankItems.length === 0 || itemCompletion.incomplete > 0)) ||
        (aiExpectedTotalMinor !== null && liveReceiptMismatch !== 0)
          ? 'warn'
          : undefined,
      content: itemsSectionContent,
    },
    {
      id: 'split',
      label: '分攤',
      icon: <Users className="h-4 w-4" />,
      dot: derivedStatus === 'pending_split' ? 'warn' : undefined,
      content: splitSectionContent,
    },
    {
      id: 'adjust',
      label: '帳務',
      icon: <SlidersHorizontal className="h-4 w-4" />,
      dot:
        hasActualBillTwd ||
        taxRefundMinor > 0 ||
        taxRefundBaseMinor > 0 ||
        hasActualFeeTwd ||
        hasActualCashbackTwd
          ? 'pos'
          : undefined,
      content: adjustSectionContent,
    },
  ];

  const hasConfirmOpen =
    showUnsavedConfirm ||
    showDeleteExpenseConfirm ||
    pendingDeleteItem !== null;

  const sheetInitial = reducedMotion
    ? { opacity: 0 }
    : fromHandoff
      ? { opacity: 0, scale: 0.985, y: 8 }
      : isDesktopEnter
        ? { opacity: 0, scale: 0.96, y: 12 }
        : { y: '100%' };
  const sheetAnimate = reducedMotion
    ? { opacity: 1 }
    : fromHandoff || isDesktopEnter
      ? { opacity: 1, scale: 1, y: 0 }
      : { y: 0 };
  const sheetExit = reducedMotion
    ? { opacity: 0 }
    : fromHandoff
      ? { opacity: 0, scale: 0.985, y: 8 }
      : isDesktopEnter
        ? { opacity: 0, scale: 0.96, y: 12 }
        : { y: '100%' };
  const sheetTransition = {
    duration: reducedMotion
      ? 0.01
      : fromHandoff
        ? 0.2
        : isDesktopEnter
          ? 0.22
          : 0.3,
    ease: APPLE_EASE,
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <>
      <div
        className={`fixed inset-0 z-50 flex justify-center overscroll-contain ${
          isDesktop ? 'items-center p-4' : 'items-end sm:px-4 sm:pb-3'
        }`}
      >
        <div
          ref={backdropRef}
          className="absolute inset-x-0 -inset-y-24"
          onClick={requestClose}
        >
          <motion.div
            initial={fromHandoff ? { opacity: 1 } : { opacity: 0 }}
            animate={{ opacity: hasConfirmOpen ? 0.25 : 1 }}
            exit={{ opacity: 0 }}
            transition={{
              duration: reducedMotion ? 0.01 : 0.2,
              ease: APPLE_EASE,
            }}
            className="apple-sheet-scrim h-full w-full"
          />
        </div>

        <div
          ref={sheetRef}
          className={`relative z-10 flex w-full justify-center will-change-transform ${
            isDesktop ? 'max-w-3xl' : 'sm:max-w-xl md:max-w-2xl'
          }`}
        >
          <motion.div
            ref={setDialogNode}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            initial={sheetInitial}
            animate={sheetAnimate}
            exit={sheetExit}
            transition={sheetTransition}
            className="apple-sheet-elevated apple-bottom-sheet flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-[28px] border border-b-0 outline-none sm:max-h-[86dvh] sm:rounded-3xl sm:border-b"
            style={{
              background: 'var(--sheet-surface, var(--card))',
              color: 'var(--ink)',
              borderColor: 'var(--border)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Mobile & Tablet Dual-Detent Sheet Grabber (Drag up/down or tap to toggle medium <-> large) */}
            <button
              type="button"
              {...handleTouchProps}
              {...grabberButtonProps}
              className={`flex min-h-[24px] w-full shrink-0 items-center justify-center px-4 pt-2 pb-1.5 touch-none cursor-pointer ${
                isDesktop ? 'hidden' : ''
              }`}
            >
              <span className="apple-sheet-grabber" aria-hidden="true" />
            </button>

            {/* Clean iOS Sheet Header: Leading 取消 / Centered Title (+ Receipt badge) / Single Primary 儲存 */}
            <div
              {...handleTouchProps}
              className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 border-b px-4 py-2 touch-none md:px-5"
              style={{ borderColor: 'var(--border)' }}
            >
              <div className="flex justify-start">
                <button
                  type="button"
                  disabled={saving}
                  onClick={requestClose}
                  className="relative inline-flex h-8 items-center justify-center rounded-full px-3 text-[13px] font-semibold transition active:opacity-70 disabled:opacity-50 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                  style={{ color: 'var(--muted)' }}
                >
                  取消
                </button>
              </div>

              <div className="flex min-w-0 items-center justify-center gap-2">
                <h2
                  id={titleId}
                  className="truncate text-[15px] font-bold tracking-tight"
                >
                  {editingExpense
                    ? '編輯消費'
                    : prefillDraft
                      ? '確認草稿'
                      : '記一筆'}
                </h2>
                {receiptUrls.length > 0 && (
                  <button
                    type="button"
                    aria-label={`檢視收據照片，共 ${receiptUrls.length} 張`}
                    onClick={() => setLightboxIndex(0)}
                    className="relative inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full pl-1 pr-2.5 text-xs font-semibold transition active:opacity-80 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                    style={{
                      background: 'var(--subtle)',
                      color: 'var(--ink)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <img
                      src={receiptUrls[0]}
                      alt="收據縮圖"
                      loading="lazy"
                      decoding="async"
                      className="h-5 w-5 rounded-full object-cover"
                    />
                    <span>
                      收據{receiptUrls.length > 1 ? ` · ${receiptUrls.length}` : ''}
                    </span>
                  </button>
                )}
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave()}
                  className="btn-soft-brand relative inline-flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-full px-3.5 text-[13px] font-semibold transition active:scale-[0.97] motion-reduce:transition-none disabled:opacity-50 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                >
                  {saving
                    ? '儲存中…'
                    : editingExpense
                      ? isDirty
                        ? '儲存變更'
                        : '完成'
                      : '完成'}
                </button>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="mx-4 mt-2 shrink-0 rounded-xl px-3.5 py-2 text-xs font-semibold md:mx-5"
                style={{
                  background: 'var(--danger-soft)',
                  color: 'var(--danger)',
                }}
              >
                {error}
              </div>
            )}

            {/* Persistent AI Receipt Reconciliation Banner (pinned across all modal sections) */}
            {aiExpectedTotalMinor !== null && (
              <div
                role="status"
                aria-live="polite"
                className="relative mx-4 mt-2 shrink-0 overflow-hidden rounded-2xl md:mx-5"
              >
                <AnimatePresence mode="popLayout" initial={false}>
                  {liveReceiptMismatch !== 0 ? (
                    <motion.div
                      key="ai-mismatch-banner"
                      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                      transition={{
                        duration: reducedMotion ? 0.01 : 0.18,
                        ease: APPLE_EASE,
                      }}
                      className="rounded-2xl px-3.5 py-2.5 space-y-1"
                      style={{
                        background: 'var(--danger-soft)',
                        border:
                          '1px solid color-mix(in srgb, var(--danger) 28%, var(--border))',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div
                          className="flex min-w-0 items-center gap-1.5 text-xs font-bold"
                          style={{ color: 'var(--danger)' }}
                        >
                          <AlertTriangle
                            className="h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          <span className="truncate">
                            AI 辨識失敗 · 金額尚未平帳
                          </span>
                        </div>
                        {activeSection !== 'items' && (
                          <button
                            type="button"
                            onClick={() => {
                              closeInlineItemEditor();
                              setActiveSection('items');
                            }}
                            className="relative inline-flex h-7 shrink-0 items-center rounded-full px-2.5 text-[11px] font-semibold transition active:scale-95 motion-reduce:transition-none cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                            style={{
                              background: 'var(--card)',
                              color: 'var(--danger)',
                              border:
                                '1px solid color-mix(in srgb, var(--danger) 26%, var(--border))',
                            }}
                          >
                            核對明細
                          </button>
                        )}
                      </div>
                      <p
                        className="text-[11px] font-semibold tabular-nums leading-snug"
                        style={{ color: 'var(--ink)' }}
                      >
                        收據總計 {formatForeign(currency, aiExpectedTotalMinor)}{' '}
                        · 目前 {formatForeign(currency, netForeignTarget)} ·{' '}
                        <span style={{ color: 'var(--danger)' }}>
                          差額 {liveReceiptMismatch > 0 ? '+' : '−'}
                          {formatForeign(currency, Math.abs(liveReceiptMismatch))}
                        </span>
                      </p>
                      <p
                        className="text-[11px] leading-snug"
                        style={{ color: 'var(--muted)' }}
                      >
                        請核對單品折扣、稅率或漏列項目，調整至平帳即解除警告
                      </p>
                    </motion.div>
                  ) : (
                    <motion.div
                      key="ai-balanced-pill"
                      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                      transition={{
                        duration: reducedMotion ? 0.01 : 0.18,
                        ease: APPLE_EASE,
                      }}
                      className="flex items-center justify-between gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold"
                      style={{
                        background: 'var(--pos-soft)',
                        color: 'var(--pos-text)',
                        border:
                          '1px solid color-mix(in srgb, var(--pos) 28%, var(--border))',
                      }}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <CheckCircle2
                          className="h-3.5 w-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        <span>已平帳 · 與收據總計相符</span>
                      </span>
                      <span className="text-[11px] font-bold tabular-nums">
                        {formatForeign(currency, aiExpectedTotalMinor)}
                      </span>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* ResponsiveSectionRail: Desktop Left Vertical Rail / Mobile Bottom Floating Liquid Glass Thumb Rail */}
            <ResponsiveSectionRail
              sections={sections}
              activeId={activeSection}
              onChange={(nextId) => {
                closeInlineItemEditor();
                setActiveSection(nextId as ExpenseRailSectionId);
              }}
              ariaLabel="編輯消費分區導覽"
              layoutIdPrefix="expense-edit"
              enableStageSwipe={true}
              disableStageSwipeIds={editingItemKey !== null ? ['items'] : undefined}
              adaptiveHeight={isDesktop}
              scrollPanels={!isDesktop}
              onActiveContentHeight={handleActiveContentHeight}
              fillSectionIds={editFillSectionIds}
            />
          </motion.div>
        </div>
      </div>

      {/* Sibling Receipt Lightbox */}
      {lightboxIndex !== null && (
        <PhotoLightbox
          images={receiptUrls}
          initialIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}

      {/* Unsaved Changes Confirmation Dialog (3 clear choices — zero silent auto-save!) */}
      <ConfirmDialog
        open={showUnsavedConfirm}
        title={editingExpense ? '要儲存變更嗎？' : '要儲存這筆消費嗎？'}
        description="你有尚未儲存的修改，離開前請選擇要儲存或放棄。"
        confirmLabel={editingExpense ? '儲存變更' : '儲存消費'}
        confirmTone="primary"
        secondaryLabel="放棄修改"
        secondaryTone="danger"
        cancelLabel="繼續編輯"
        busy={saving}
        onConfirm={async () => {
          setShowUnsavedConfirm(false);
          await handleSave();
        }}
        onSecondary={() => {
          setShowUnsavedConfirm(false);
          dismiss();
        }}
        onCancel={() => setShowUnsavedConfirm(false)}
      />

      {/* Delete Expense Confirmation Dialog */}
      <ConfirmDialog
        open={showDeleteExpenseConfirm}
        title="確定要刪除此筆消費？"
        description={`刪除後將從「${trip.name}」移除「${
          title.trim() || editingExpense?.title || category
        }」並重新計算結算，此操作無法復原。`}
        confirmLabel="確定刪除"
        confirmTone="danger"
        cancelLabel="取消"
        busy={saving}
        onConfirm={async () => {
          setShowDeleteExpenseConfirm(false);
          await handleDelete();
        }}
        onCancel={() => setShowDeleteExpenseConfirm(false)}
      />

      {/* Delete Line Item Confirmation Dialog */}
      <ConfirmDialog
        open={pendingDeleteItem !== null}
        title="確定要刪除此細項？"
        description={
          pendingDeleteItem
            ? `刪除「${pendingDeleteItem.label}」後會立即更新消費明細與總額。`
            : undefined
        }
        confirmLabel="確定刪除"
        confirmTone="danger"
        cancelLabel="取消"
        onConfirm={confirmDeleteEntry}
        onCancel={() => setPendingDeleteItem(null)}
      />
    </>,
    document.body
  );
}
