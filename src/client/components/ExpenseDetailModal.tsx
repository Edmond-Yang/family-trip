import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ChevronLeft,
  ChevronRight,
  Edit3,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  Lock,
  Pin,
  Receipt,
  Sparkles,
  Trash2,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { DESKTOP_LAYOUT_MEDIA_QUERY } from '../lib/env-detect';
import { APPLE_EASE, RAIL_SPRING } from '../lib/motion';
import { useEdgeSwipeBack } from '../lib/useEdgeSwipeBack';
import {
  resolveThreeTierSheetHeight,
  useSheetSwipeDismiss,
  type SheetDetent,
} from '../lib/useSheetSwipeDismiss';
import { MemberAvatar } from './MemberAvatar';
import { MarkdownMessage } from './MarkdownMessage';
import { PhotoLightbox } from './PhotoLightbox';
import {
  BoundedPageDeck,
  ResponsiveSectionRail,
  type RailSection,
} from './ResponsiveSectionRail';
import {
  formatBpsPercent,
  formatForeign,
  formatFullDateTime,
  formatMemberLabel,
  formatTimezoneLabel,
  formatTwd,
  receiptKeyToUrl,
  type ExpenseRecord,
  type TripMember,
} from '../types';
import {
  allocateByWeights,
  type ExpenseLineItem,
} from '../../shared/ledger-math';

export type ExpenseDetailSection = 'overview' | 'split' | 'items' | 'receipts';
export type ExpenseEditInitialSection = 'overview' | 'split' | 'items';

interface Props {
  expense: ExpenseRecord;
  members: TripMember[];
  currentUserId: string;
  canEdit: boolean;
  fromHandoff?: boolean;
  onDismissStart?: () => void;
  onClose: () => void;
  onEdit: (
    initialSection?: ExpenseEditInitialSection,
    currentDetent?: SheetDetent
  ) => void;
  onTogglePin?: () => void;
  onDelete?: () => void;
}

function mapDetailToEditSection(
  section: ExpenseDetailSection,
  opts?: { itemsViewMode?: 'by_member' | 'receipt_order'; isItemized?: boolean }
): ExpenseEditInitialSection {
  if (section === 'split') return 'split';
  if (section === 'items') {
    if (opts?.itemsViewMode === 'by_member' && !opts?.isItemized) {
      return 'split';
    }
    return 'items';
  }
  return 'overview';
}

export function ExpenseDetailModal({
  expense,
  members,
  currentUserId,
  canEdit,
  fromHandoff = false,
  onDismissStart,
  onClose,
  onEdit,
  onTogglePin,
  onDelete,
}: Props) {
  const titleId = useId();
  const reducedMotion = useReducedMotion();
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

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const [activeSection, setActiveSection] =
    useState<ExpenseDetailSection>('overview');
  const [itemsViewMode, setItemsViewMode] = useState<
    'by_member' | 'receipt_order'
  >('receipt_order');
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [inspectedItem, setInspectedItem] = useState<{
    id: string;
    primaryName: string;
    originalLabel: string;
    amountMinor: number;
  } | null>(null);
  const [itemExplainMap, setItemExplainMap] = useState<Record<string, string>>(
    {}
  );
  const [itemExplainBusy, setItemExplainBusy] = useState(false);
  const [itemExplainError, setItemExplainError] = useState<string | null>(null);
  const itemExplainAbortRef = useRef<AbortController | null>(null);
  const [activeReceiptIdx, setActiveReceiptIdx] = useState(0);
  const [brokenReceipts, setBrokenReceipts] = useState<Record<string, boolean>>(
    {}
  );
  const [itemPageIndex, setItemPageIndex] = useState(0);
  const [splitMemberFilter, setSplitMemberFilter] = useState<string>('all');
  const [splitPageIndex, setSplitPageIndex] = useState(0);
  const [splitMemberItemsPageIndex, setSplitMemberItemsPageIndex] = useState(0);
  const [sectionHeights, setSectionHeights] = useState<Record<string, number>>(
    {}
  );
  const [measuredDeckSheetHeights, setMeasuredDeckSheetHeights] = useState<
    Record<string, number>
  >({});
  const [viewportHeightPx, setViewportHeightPx] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerHeight : 844
  );
  const [chromeHeightPx, setChromeHeightPx] = useState(158);
  const [isLargeFont, setIsLargeFont] = useState<boolean>(() => {
    if (typeof document === 'undefined') return false;
    return document.documentElement.dataset.fontScale === 'large';
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncVh = () => setViewportHeightPx(window.innerHeight);
    window.addEventListener('resize', syncVh);
    return () => window.removeEventListener('resize', syncVh);
  }, []);

  const detailMaxSheetHeightPx = Math.max(
    470,
    Math.round(viewportHeightPx * 0.86)
  );

  const reportDeckSheetHeight = useCallback(
    (deckKey: string, idealSheetH: number) => {
      setMeasuredDeckSheetHeights((prev) =>
        prev[deckKey] !== undefined && Math.abs(prev[deckKey]! - idealSheetH) < 4
          ? prev
          : { ...prev, [deckKey]: idealSheetH }
      );
    },
    []
  );

  const handleReceiptOrderDeckHeight = useCallback(
    (h: number) => reportDeckSheetHeight('receipt_order', h),
    [reportDeckSheetHeight]
  );

  const handleByMemberDeckHeight = useCallback(
    (h: number) => reportDeckSheetHeight('by_member', h),
    [reportDeckSheetHeight]
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const el = document.documentElement;
    const sync = () => setIsLargeFont(el.dataset.fontScale === 'large');
    sync();
    if (typeof MutationObserver === 'undefined') return;
    const mo = new MutationObserver(sync);
    mo.observe(el, { attributes: true, attributeFilter: ['data-font-scale'] });
    return () => mo.disconnect();
  }, []);

  const prevExpenseResetKeyRef = useRef(`${expense.id}:${expense.status}`);
  useEffect(() => {
    const nextKey = `${expense.id}:${expense.status}`;
    if (prevExpenseResetKeyRef.current === nextKey) return;
    prevExpenseResetKeyRef.current = nextKey;
    setActiveSection('overview');
    setItemsViewMode('receipt_order');
    setActiveReceiptIdx(0);
    setItemPageIndex(0);
    setSplitMemberFilter('all');
    setSplitPageIndex(0);
    setSplitMemberItemsPageIndex(0);
    setSectionHeights({});
    setMeasuredDeckSheetHeights({});
    setInspectedItem(null);
    setItemExplainError(null);
  }, [expense.id, expense.status]);

  useEffect(() => {
    return () => {
      itemExplainAbortRef.current?.abort();
      itemExplainAbortRef.current = null;
    };
  }, []);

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

  const detailFillSectionIds = useMemo(
    () => ['split', 'items', 'receipts'],
    []
  );

  const memberNameMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.display_name])),
    [members]
  );
  const memberAvatarMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.avatar ?? ''])),
    [members]
  );
  const memberProxyMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, Boolean(m.is_proxy)])),
    [members]
  );

  const b = expense.breakdown;
  const payerName = expense.paidBy
    ? `${formatMemberLabel(expense.paidBy, currentUserId, memberNameMap)} 付款`
    : '待確認';
  const receiptUrls = useMemo(
    () =>
      (expense.receiptR2Keys ?? []).map((key) =>
        receiptKeyToUrl(expense.tripId, key)
      ),
    [expense.receiptR2Keys, expense.tripId]
  );

  const effectiveRate = b?.effectiveFxRate ?? expense.fxRate;
  const showEstimatedItemTwd =
    expense.currency !== 'TWD' &&
    expense.actualBaseBeforeFeeMinor === null &&
    effectiveRate > 0;
  const includedTaxMinor = expense.includedTaxMinor ?? 0;
  const isGroupExpense = expense.status !== 'personal';
  const hasLineItems = expense.items.length > 0;
  const isItemized =
    isGroupExpense && expense.splitMode === 'itemized' && hasLineItems;
  // Merge 分攤 + 明細 into one clean 明細 tab with a 2-way toggle whenever a group expense has line items
  const useUnifiedItemsTab = isGroupExpense && hasLineItems;
  const effectiveItemsViewMode: 'by_member' | 'receipt_order' =
    useUnifiedItemsTab ? itemsViewMode : 'receipt_order';

  const grossForeign =
    b?.grossForeignMinor ??
    Math.max(
      0,
      expense.subtotalMinor +
        expense.taxMinor +
        expense.tipMinor -
        expense.discountMinor
    );
  const netForeign =
    b?.netForeignMinor ?? Math.max(0, grossForeign - expense.taxRefundMinor);
  const grossTwd =
    expense.actualBaseBeforeFeeMinor !== null
      ? expense.actualBaseBeforeFeeMinor
      : expense.currency === 'TWD'
        ? grossForeign
        : Math.round(grossForeign * effectiveRate);
  const foreignTaxRefundTwd = Math.round(
    expense.taxRefundMinor * effectiveRate
  );

  // Group itemized line items by member using exact Largest-Remainder allocation matching ledger-math
  const memberItemsMap = useMemo(() => {
    const map = new Map<
      string,
      Array<{
        id: string;
        primaryName: string;
        secondaryOriginal: string | null;
        shareForeignMinor: number;
        totalForeignMinor: number;
        splitCount: number;
      }>
    >();
    if (!isItemized) return map;
    for (const item of expense.items) {
      const uniqueIds = Array.from(new Set(item.participantIds));
      if (uniqueIds.length === 0) continue;
      const splitCount = uniqueIds.length;
      const allocated = allocateByWeights(
        item.amountMinor,
        uniqueIds.map((uid) => ({ id: uid, weight: 1 }))
      );
      const primaryName = item.translatedLabel || item.label;
      const secondaryOriginal =
        item.translatedLabel && item.translatedLabel !== item.label
          ? item.label
          : null;
      for (const uid of uniqueIds) {
        const list = map.get(uid) ?? [];
        list.push({
          id: item.id,
          primaryName,
          secondaryOriginal,
          shareForeignMinor: allocated[uid] ?? 0,
          totalForeignMinor: item.amountMinor,
          splitCount,
        });
        map.set(uid, list);
      }
    }
    return map;
  }, [isItemized, expense.items]);

  const activeSplitEntry = useMemo(() => {
    if (!isItemized) return null;
    if ((b?.splits.length ?? 0) === 1) {
      return b?.splits[0] ?? null;
    }
    if (splitMemberFilter === 'all') return null;
    return b?.splits.find((s) => s.userId === splitMemberFilter) ?? null;
  }, [b?.splits, isItemized, splitMemberFilter]);

  const activeSingleMemberKey = activeSplitEntry
    ? `member:${activeSplitEntry.userId}`
    : '';
  const handleSingleMemberDeckHeight = useCallback(
    (h: number) => {
      if (activeSingleMemberKey) {
        reportDeckSheetHeight(activeSingleMemberKey, h);
      }
    },
    [activeSingleMemberKey, reportDeckSheetHeight]
  );

  const activeSplitMemberItems = useMemo(() => {
    if (!activeSplitEntry) return [];
    return memberItemsMap.get(activeSplitEntry.userId) ?? [];
  }, [activeSplitEntry, memberItemsMap]);

  const activeSplitMemberItemsSubtotal = useMemo(
    () =>
      activeSplitMemberItems.reduce((sum, it) => sum + it.shareForeignMinor, 0),
    [activeSplitMemberItems]
  );

  const validActiveSection: ExpenseDetailSection = useMemo(() => {
    if (activeSection === 'items' && hasLineItems) return 'items';
    if (activeSection === 'split' && !hasLineItems && isGroupExpense) {
      return 'split';
    }
    if (activeSection === 'receipts' && receiptUrls.length > 0) {
      return 'receipts';
    }
    return 'overview';
  }, [activeSection, hasLineItems, isGroupExpense, receiptUrls.length]);

  const estimatedMemberCardHeight = useMemo(() => {
    if (!isItemized) return 58;
    const splits = b?.splits ?? [];
    if (splits.length === 0) return 96;
    const sumH = splits.reduce((sum, s) => {
      const itemCount = memberItemsMap.get(s.userId)?.length ?? 0;
      const hasMore = splits.length > 1 && itemCount > 3;
      const previewCount = hasMore ? 2 : itemCount;
      const cardH =
        60 +
        (previewCount > 0 ? 10 + previewCount * 21 : 0) +
        (hasMore ? 22 : 0);
      return sum + cardH;
    }, 0);
    return Math.max(82, Math.min(124, Math.ceil(sumH / splits.length)));
  }, [b?.splits, isItemized, memberItemsMap]);

  const canDrillBackToAllMembers = Boolean(
    activeSplitEntry && (b?.splits.length ?? 0) > 1
  );
  const {
    swipeRef: memberDrillSwipeRef,
    swipeBackTouchProps: memberDrillSwipeBackProps,
  } = useEdgeSwipeBack({
    enabled:
      canDrillBackToAllMembers &&
      ((useUnifiedItemsTab &&
        validActiveSection === 'items' &&
        effectiveItemsViewMode === 'by_member') ||
        (!useUnifiedItemsTab && validActiveSection === 'split')),
    onBack: () => {
      setSplitMemberFilter('all');
      setSplitPageIndex(0);
    },
    edgeWidthPx: 44,
    allowSurfaceSwipe: false,
  });

  // Content-fitted mobile sheet height (exact measured packed deck height on 明細/分攤, 3-tier on 總覽/收據)
  const preferredSheetHeightPx = useMemo(() => {
    const vh = viewportHeightPx;
    const fontScale = isLargeFont ? 1.18 : 1;

    if (validActiveSection === 'overview') {
      const measured = sectionHeights.overview;
      if (measured !== undefined) {
        return Math.max(
          260,
          Math.min(detailMaxSheetHeightPx, chromeHeightPx + measured)
        );
      }
      const contentH = Math.round(
        (256 + (expense.note?.trim() ? 54 : 0)) * fontScale
      );
      return resolveThreeTierSheetHeight({
        vh,
        neededPx: chromeHeightPx + contentH,
        minCompactPx: 260,
      });
    }

    if (validActiveSection === 'receipts') {
      return resolveThreeTierSheetHeight({
        vh,
        neededPx: Math.round(vh * (vh >= 900 ? 0.76 : 0.68)),
      });
    }

    const showingReceiptOrder =
      validActiveSection === 'items' &&
      effectiveItemsViewMode === 'receipt_order';
    if (showingReceiptOrder) {
      const measuredDeckH = measuredDeckSheetHeights.receipt_order;
      if (measuredDeckH !== undefined) {
        return Math.max(260, Math.min(detailMaxSheetHeightPx, measuredDeckH));
      }
      const modeSwitchH = useUnifiedItemsTab ? 44 : 0;
      const overhead = Math.round((modeSwitchH + 54) * fontScale);
      const rowEst = Math.round((isItemized ? 58 : 36) * fontScale);
      const count = expense.items.length;
      const deckH =
        count === 0 ? 64 : count * rowEst + Math.max(0, count - 1) * 6;
      return Math.max(
        260,
        Math.min(detailMaxSheetHeightPx, chromeHeightPx + overhead + deckH)
      );
    }

    // Grouped by member (either inside unified `items` tab or standalone `split` tab)
    const modeSwitchH = useUnifiedItemsTab ? 44 : 0;
    if (expense.status === 'pending_split') {
      return resolveThreeTierSheetHeight({
        vh,
        neededPx: chromeHeightPx + Math.round((modeSwitchH + 120) * fontScale),
        minCompactPx: 260,
      });
    }

    if (activeSplitEntry) {
      const measuredDeckH =
        measuredDeckSheetHeights[`member:${activeSplitEntry.userId}`];
      if (measuredDeckH !== undefined) {
        return Math.max(260, Math.min(detailMaxSheetHeightPx, measuredDeckH));
      }
      const hasStrip = isItemized && (b?.splits.length ?? 0) > 1;
      const overhead = Math.round(
        (modeSwitchH + (hasStrip ? 142 : 106)) * fontScale
      );
      const rowEst = Math.round(48 * fontScale);
      const count = activeSplitMemberItems.length;
      const deckH =
        count === 0 ? 64 : count * rowEst + Math.max(0, count - 1) * 6;
      return Math.max(
        260,
        Math.min(detailMaxSheetHeightPx, chromeHeightPx + overhead + deckH)
      );
    }

    const measuredByMemberH = measuredDeckSheetHeights.by_member;
    if (measuredByMemberH !== undefined) {
      return Math.max(260, Math.min(detailMaxSheetHeightPx, measuredByMemberH));
    }

    const splits = b?.splits ?? [];
    const hasStrip = isItemized && splits.length > 1;
    const overhead = Math.round(
      (modeSwitchH + (hasStrip ? 72 : 42)) * fontScale
    );
    if (splits.length === 0) {
      return resolveThreeTierSheetHeight({
        vh,
        neededPx: chromeHeightPx + overhead + 78,
      });
    }
    const cardsH = splits.reduce((sum, s) => {
      if (!isItemized) return sum + Math.round(56 * fontScale);
      const itemCount = memberItemsMap.get(s.userId)?.length ?? 0;
      const hasMore = splits.length > 1 && itemCount > 3;
      const previewCount = hasMore ? 2 : itemCount;
      const cardH =
        54 +
        (previewCount > 0 ? 8 + previewCount * 20 : 0) +
        (hasMore ? 22 : 0);
      return sum + Math.round(cardH * fontScale);
    }, 0);
    return resolveThreeTierSheetHeight({
      vh,
      neededPx:
        chromeHeightPx +
        overhead +
        cardsH +
        Math.max(0, splits.length - 1) * 6 +
        12,
    });
  }, [
    activeSplitEntry,
    activeSplitMemberItems.length,
    b?.splits,
    chromeHeightPx,
    detailMaxSheetHeightPx,
    effectiveItemsViewMode,
    expense.items.length,
    expense.note,
    expense.status,
    isItemized,
    isLargeFont,
    measuredDeckSheetHeights,
    memberItemsMap,
    sectionHeights.overview,
    useUnifiedItemsTab,
    validActiveSection,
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
    detents: {
      initial: 'medium',
      mediumRatio: 0.63,
      largeRatio: 0.86,
      minMediumPx: 260,
      preferredHeightPx: preferredSheetHeightPx,
    },
  });

  const setDialogNode = useCallback(
    (el: HTMLDivElement | null) => {
      dialogRef.current = el;
      detentRef.current = el;
    },
    [detentRef]
  );

  // Measure actual grabber + header + border + bottom rail chrome height cleanly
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
      const topOffset = railRoot ? railRoot.offsetTop : 82;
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
  }, [isDesktop, isLargeFont, expense.id, expense.isPinned]);

  // Reset manual grabber expansion when switching sections or sub-views so each view fits its content cleanly
  const activeSizingViewKey = `${validActiveSection}:${effectiveItemsViewMode}:${splitMemberFilter}`;
  const prevDetailViewKeyRef = useRef<string>(activeSizingViewKey);
  useEffect(() => {
    if (prevDetailViewKeyRef.current !== activeSizingViewKey) {
      prevDetailViewKeyRef.current = activeSizingViewKey;
      if (!isDesktop && detent === 'large') {
        setDetent('medium');
      }
    }
  }, [activeSizingViewKey, detent, isDesktop, setDetent]);

  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;
  const lightboxOpenRef = useRef(false);
  lightboxOpenRef.current = lightboxIndex !== null;
  const inspectedItemOpenRef = useRef(false);
  inspectedItemOpenRef.current = inspectedItem !== null;

  const openInspectedItem = useCallback(
    (entry: {
      id: string;
      primaryName: string;
      originalLabel: string;
      amountMinor: number;
    }) => {
      itemExplainAbortRef.current?.abort();
      itemExplainAbortRef.current = null;
      setItemExplainBusy(false);
      setItemExplainError(null);
      setInspectedItem(entry);
    },
    []
  );

  const closeInspectedItem = useCallback(() => {
    itemExplainAbortRef.current?.abort();
    itemExplainAbortRef.current = null;
    setItemExplainBusy(false);
    setItemExplainError(null);
    setInspectedItem(null);
  }, []);

  const inspectedCacheKey = inspectedItem
    ? `${inspectedItem.originalLabel}|${inspectedItem.primaryName}|${inspectedItem.amountMinor}`
    : '';
  const activeItemExplanation = inspectedCacheKey
    ? itemExplainMap[inspectedCacheKey] ?? null
    : null;

  const handleExplainInspectedItem = useCallback(async () => {
    if (!inspectedItem || itemExplainBusy) return;
    const cacheKey = `${inspectedItem.originalLabel}|${inspectedItem.primaryName}|${inspectedItem.amountMinor}`;
    if (itemExplainMap[cacheKey]) return;

    itemExplainAbortRef.current?.abort();
    const ac = new AbortController();
    itemExplainAbortRef.current = ac;
    setItemExplainBusy(true);
    setItemExplainError(null);

    try {
      const res = await fetch(
        `/api/trips/${encodeURIComponent(expense.tripId)}/ai/explain-item`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ac.signal,
          body: JSON.stringify({
            storeName: (expense.merchant || expense.title || '').trim(),
            originalLabel: inspectedItem.originalLabel,
            translatedLabel: inspectedItem.primaryName,
            currency: expense.currency,
            amountMinor: inspectedItem.amountMinor,
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        explanation?: string;
        error?: string;
      };
      if (ac.signal.aborted) return;
      if (!res.ok || !data.explanation) {
        setItemExplainError(
          data.error || '目前無法取得 AI 解說，請稍後再試'
        );
        return;
      }
      setItemExplainMap((prev) => ({
        ...prev,
        [cacheKey]: data.explanation!,
      }));
    } catch (err) {
      if (ac.signal.aborted) return;
      setItemExplainError(
        err instanceof Error ? err.message : '網路連線失敗，請稍後再試'
      );
    } finally {
      if (itemExplainAbortRef.current === ac) {
        itemExplainAbortRef.current = null;
        setItemExplainBusy(false);
      }
    }
  }, [
    expense.currency,
    expense.merchant,
    expense.title,
    expense.tripId,
    inspectedItem,
    itemExplainBusy,
    itemExplainMap,
  ]);

  const inspectedGoogleImageUrl = useMemo(() => {
    if (!inspectedItem) return '';
    const cleanReceiptLabel = (raw: string) =>
      raw
        .normalize('NFKC')
        .replace(/^[※*＊#＃軽軽減]+\s*/u, '')
        .replace(/\s*[※*＊軽]+$/u, '')
        .replace(/^\d{5,}\s+/u, '')
        .trim();

    const origClean = cleanReceiptLabel(inspectedItem.originalLabel || '');
    const primaryClean = cleanReceiptLabel(inspectedItem.primaryName || '');
    const itemQuery =
      origClean.length >= 2 && !/^\d+$/.test(origClean)
        ? origClean
        : primaryClean || origClean;

    // Strip trailing branch/mall location tokens (e.g. "無印良品 博多運河城店" -> "無印良品")
    // and skip generic multi-brand drugstores/convenience stores so Google Images returns the product, not the storefront.
    const storeRaw = (expense.merchant || expense.title || '')
      .normalize('NFKC')
      .trim();
    const storeBrand = storeRaw
      .replace(
        /\s+[^\s]*(?:店|支店|本店|分店|門市|空港|機場|駅|站|百貨|丸井|運河城|商場)[^\s]*$/u,
        ''
      )
      .trim();
    const isGenericMultiBrandStore =
      /藥局|薬局|藥妝|ドラッグ|drug|pharmacy|松本清|マツモトキヨシ|大國|ダイコク|sugi|スギ|ツルハ|tsuruha|ウエルシア|welcia|サンドラッグ|sundrug|唐吉訶德|驚安|ドン・?キホーテ|don\s*quijote|bic\s*camera|ビックカメラ|yodobashi|ヨドバシ|7-?eleven|セブン|familymart|ファミマ|全家|lawson|ローソン|超商|超市|aeon|イオン|loPIA|ロピア/iu.test(
        storeBrand
      );

    const combined =
      storeBrand &&
      !isGenericMultiBrandStore &&
      !itemQuery.toLowerCase().includes(storeBrand.toLowerCase())
        ? `${itemQuery} ${storeBrand}`
        : itemQuery;
    return `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(combined)}`;
  }, [expense.merchant, expense.title, inspectedItem]);

  // Focus dialog on open, restore previous focus on close, handle Escape cleanly
  useEffect(() => {
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const frame = window.requestAnimationFrame(() => {
      dialogRef.current?.focus({ preventScroll: true });
    });

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !lightboxOpenRef.current) {
        e.preventDefault();
        if (inspectedItemOpenRef.current) {
          closeInspectedItem();
          return;
        }
        dismissRef.current();
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKeyDown);
      previousFocusRef.current?.focus?.({ preventScroll: true });
    };
  }, []);

  const hasForeignAdjustments =
    expense.taxMinor > 0 ||
    expense.tipMinor > 0 ||
    expense.discountMinor > 0 ||
    expense.taxRefundMinor > 0;

  const splitModeLabel =
    expense.status === 'personal'
      ? '個人私帳'
      : expense.splitMode === 'itemized'
        ? '依品項分攤'
        : expense.splitMode === 'shares'
          ? '依份數比例'
          : expense.splitMode === 'exact'
            ? '指定金額'
            : '平均分攤';

  const payMethodLabel =
    expense.fxFeeBps === 0 && !expense.actualFxFeeBaseMinor ? '現金' : '刷卡';

  const hasOverviewAdjustRows =
    expense.taxMinor > 0 ||
    includedTaxMinor > 0 ||
    expense.discountMinor > 0 ||
    expense.taxRefundMinor > 0 ||
    (expense.taxRefundBaseMinor ?? 0) > 0 ||
    (b?.fxFeeBaseMinor ?? 0) > 0 ||
    expense.fxFeeBps > 0 ||
    expense.actualFxFeeBaseMinor !== null ||
    (b?.cashbackBaseMinor ?? 0) > 0;

  const safeReceiptIdx = Math.min(
    activeReceiptIdx,
    Math.max(0, receiptUrls.length - 1)
  );

  const overviewContent = (
    <div className="flex w-full flex-col px-4 pt-2.5 pb-2 md:px-5 space-y-2.5">
      {/* Hero實付總額卡 */}
      <div
        className="rounded-2xl px-3.5 py-3 space-y-2.5 tabular-nums"
        style={{
          background: 'var(--subtle)',
          border: '1px solid var(--border)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            className="text-xs font-semibold"
            style={{ color: 'var(--muted)' }}
          >
            實付總額
          </span>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
            <span
              className="inline-flex items-center gap-1.5 rounded-full pl-1 pr-2.5 py-0.5"
              style={{ background: 'var(--card)', color: 'var(--ink)' }}
            >
              {expense.paidBy && (
                <MemberAvatar
                  name={memberNameMap.get(expense.paidBy) || '我'}
                  avatar={memberAvatarMap.get(expense.paidBy)}
                  userId={expense.paidBy}
                  size="xs"
                />
              )}
              <span>{payerName}</span>
            </span>
            <span
              className="rounded-full px-2.5 py-0.5"
              style={{ background: 'var(--card)', color: 'var(--muted)' }}
            >
              {payMethodLabel}
            </span>
            <span
              className="rounded-full px-2.5 py-0.5"
              style={{ background: 'var(--card)', color: 'var(--muted)' }}
            >
              {splitModeLabel}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          {expense.currency !== 'TWD' ? (
            <>
              <p className="text-3xl font-bold tracking-tight">
                {formatForeign(expense.currency, netForeign)}
              </p>
              <p
                className="text-base font-bold"
                style={{ color: 'var(--brand-text, var(--brand))' }}
              >
                {formatTwd(b?.finalBaseTotalMinor ?? 0)}
              </p>
            </>
          ) : (
            <p className="text-3xl font-bold tracking-tight">
              {formatTwd(b?.finalBaseTotalMinor ?? 0)}
            </p>
          )}
        </div>

        {expense.currency !== 'TWD' && (
          <div
            className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs"
            style={{ borderColor: 'var(--border)' }}
          >
            <div className="min-w-0">
              <span className="font-medium" style={{ color: 'var(--muted)' }}>
                {expense.actualBaseBeforeFeeMinor !== null
                  ? '實刷帳單'
                  : '當地原額'}
              </span>
              <span
                className="ml-2 text-[11px]"
                style={{ color: 'var(--muted)' }}
              >
                {expense.actualBaseBeforeFeeMinor !== null
                  ? `反推匯率 ${effectiveRate}`
                  : expense.fxSource === 'cash_avg'
                    ? `換匯匯率 ${expense.fxRate}`
                    : `估算匯率 ${expense.fxRate}`}
              </span>
            </div>
            <div className="shrink-0 text-right font-semibold">
              <span>{formatForeign(expense.currency, grossForeign)}</span>
              <span
                className="ml-2 text-[11px] font-medium"
                style={{ color: 'var(--muted)' }}
              >
                {formatTwd(grossTwd)}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Tax / Refund / Fee / Cashback Breakdown */}
      {hasOverviewAdjustRows && (
        <div
          className="rounded-2xl px-3.5 py-2.5 space-y-2 text-xs tabular-nums"
          style={{
            background: 'var(--subtle)',
            border: '1px solid var(--border)',
          }}
        >
          {expense.taxMinor > 0 && (
            <div className="flex items-center justify-between gap-2">
              <span style={{ color: 'var(--muted)' }}>外加稅金</span>
              <span className="font-semibold">
                +{formatForeign(expense.currency, expense.taxMinor)}
              </span>
            </div>
          )}

          {includedTaxMinor > 0 && (
            <div className="flex items-center justify-between gap-2">
              <span style={{ color: 'var(--muted)' }}>內含稅金 · 不重加</span>
              <span className="font-medium" style={{ color: 'var(--muted)' }}>
                {formatForeign(expense.currency, includedTaxMinor)}
              </span>
            </div>
          )}

          {expense.discountMinor > 0 && (
            <div
              className="flex items-center justify-between gap-2"
              style={{ color: 'var(--pos-text)' }}
            >
              <span>結帳折扣</span>
              <span className="font-semibold">
                −{formatForeign(expense.currency, expense.discountMinor)}
              </span>
            </div>
          )}

          {expense.taxRefundMinor > 0 && (
            <div
              className="flex items-start justify-between gap-2"
              style={{ color: 'var(--pos-text)' }}
            >
              <span>免稅／退稅</span>
              <div className="shrink-0 text-right leading-tight">
                <p className="font-semibold">
                  −{formatForeign(expense.currency, expense.taxRefundMinor)}
                </p>
                {expense.currency !== 'TWD' && (
                  <p className="mt-0.5 text-[11px] opacity-85">
                    −{formatTwd(foreignTaxRefundTwd)}
                  </p>
                )}
              </div>
            </div>
          )}

          {(expense.taxRefundBaseMinor ?? 0) > 0 && (
            <div
              className="flex items-center justify-between gap-2"
              style={{ color: 'var(--pos-text)' }}
            >
              <span>退稅 · 新台幣</span>
              <span className="font-semibold">
                −{formatTwd(expense.taxRefundBaseMinor!)}
              </span>
            </div>
          )}

          {((b?.fxFeeBaseMinor ?? 0) > 0 ||
            expense.fxFeeBps > 0 ||
            expense.actualFxFeeBaseMinor !== null) && (
            <div className="flex items-center justify-between gap-2">
              <span style={{ color: 'var(--muted)' }}>
                {expense.actualFxFeeBaseMinor !== null
                  ? '實際海外手續費'
                  : `海外手續費 · ${formatBpsPercent(expense.fxFeeBps)}%`}
              </span>
              <span className="font-semibold">
                +{formatTwd(b?.fxFeeBaseMinor ?? 0)}
              </span>
            </div>
          )}

          {(b?.cashbackBaseMinor ?? 0) > 0 && (
            <div
              className="flex items-center justify-between gap-2"
              style={{ color: 'var(--pos-text)' }}
            >
              <span>
                {expense.cashbackFixedBase > 0 && expense.cashbackBps === 0
                  ? '實際刷卡回饋'
                  : `刷卡回饋 · ${formatBpsPercent(expense.cashbackBps)}%`}{' '}
                · {expense.cashbackShared ? '全體折抵' : '付款人自留'}
              </span>
              <span className="font-semibold">
                {expense.cashbackShared ? '−' : ''}
                {formatTwd(b?.cashbackBaseMinor ?? 0)}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Pending Split Notice */}
      {expense.status === 'pending_split' && (
        <div
          className="rounded-2xl px-3.5 py-2.5 text-xs font-medium leading-relaxed"
          style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
        >
          此筆尚有金額、付款人或分攤對象待補齊，編輯補完後會自動納入結算。
        </div>
      )}

      {/* Note (shown ONLY in Overview, never duplicated in Split) */}
      {expense.note && (
        <div
          className="rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed"
          style={{
            background: 'var(--subtle)',
            border: '1px solid var(--border)',
          }}
        >
          <p
            className="mb-1 text-[11px] font-semibold"
            style={{ color: 'var(--muted)' }}
          >
            備註
          </p>
          <p style={{ color: 'var(--ink)' }}>{expense.note}</p>
        </div>
      )}

      {!canEdit && (
        <p
          className="flex items-center justify-center gap-1.5 rounded-2xl px-3 py-2.5 text-xs font-medium"
          style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
        >
          <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>僅限付款人、建立者或管理員可編輯</span>
        </p>
      )}
    </div>
  );

  // Grouped-by-Member Body (used inside unified 明細 tab when `by_member` OR standalone 分攤 tab when no line items)
  const memberBreakdownBody = (
    <div
      key="detail-by-member"
      className={`flex w-full flex-col gap-2 ${
        isDesktop ? '' : 'flex-1 min-h-0'
      }`}
    >
      {!useUnifiedItemsTab && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold" style={{ color: 'var(--muted)' }}>
            各成員應付明細
          </span>
          <span
            className="font-semibold tabular-nums"
            style={{ color: 'var(--ink)' }}
          >
            {splitModeLabel} · {formatTwd(b?.finalBaseTotalMinor ?? 0)}
          </span>
        </div>
      )}

      {/* Itemized Member Quick-Switch Strip: jump between all-members grouped view and a single person's full items (strictly 1D horizontal scroll) */}
      {isItemized &&
        (b?.splits.length ?? 0) > 1 &&
        expense.status !== 'pending_split' && (
          <div
            data-no-swipe="true"
            onWheel={(e) => {
              if (
                Math.abs(e.deltaY) > Math.abs(e.deltaX) &&
                e.currentTarget.scrollWidth > e.currentTarget.clientWidth
              ) {
                e.currentTarget.scrollLeft += e.deltaY;
              }
            }}
            className="select-none -my-1 flex shrink-0 items-center gap-1.5 overflow-x-auto overflow-y-hidden overscroll-x-contain touch-pan-x py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            style={{ touchAction: 'pan-x' }}
            role="group"
            aria-label="切換查看成員分攤細項"
          >
            <button
              type="button"
              aria-pressed={splitMemberFilter === 'all' || !activeSplitEntry}
              onClick={() => {
                setSplitMemberFilter('all');
                setSplitPageIndex(0);
              }}
              className="relative inline-flex h-7 shrink-0 items-center justify-center rounded-full px-2.5 text-[11px] font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
              style={
                splitMemberFilter === 'all' || !activeSplitEntry
                  ? {
                      background: 'var(--brand-soft)',
                      color: 'var(--brand-text, var(--brand))',
                    }
                  : { background: 'var(--subtle)', color: 'var(--muted)' }
              }
            >
              全部成員 {b?.splits.length ?? 0}
            </button>
            {(b?.splits ?? []).map((s) => {
              const active = splitMemberFilter === s.userId;
              const count = memberItemsMap.get(s.userId)?.length ?? 0;
              return (
                <button
                  key={s.userId}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setSplitMemberFilter(s.userId);
                    setSplitMemberItemsPageIndex(0);
                  }}
                  className="relative inline-flex h-7 shrink-0 items-center gap-1 rounded-full pl-1 pr-2.5 text-[11px] font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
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
                    name={memberNameMap.get(s.userId) || '員'}
                    avatar={memberAvatarMap.get(s.userId)}
                    userId={s.userId}
                    size="xs"
                    ring={active}
                  />
                  <span>
                    {formatMemberLabel(s.userId, currentUserId, memberNameMap)}
                  </span>
                  {count > 0 && (
                    <span className="opacity-80 tabular-nums">{count}</span>
                  )}
                </button>
              );
            })}
          </div>
        )}

      {expense.status === 'pending_split' ? (
        <div
          className="rounded-2xl px-3.5 py-3 text-xs font-medium leading-relaxed"
          style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
        >
          此筆尚有金額、付款人或分攤對象待補齊，點下方「編輯」補完即自動納入結算。
        </div>
      ) : activeSplitEntry ? (
        /* Focused Single-Member Grouped Items View (supports left-edge swipe back to 全部成員) */
        <div
          ref={memberDrillSwipeRef}
          {...memberDrillSwipeBackProps}
          className={`flex w-full min-w-0 flex-col gap-2 ${
            isDesktop ? '' : 'flex-1 min-h-0'
          }`}
        >
          <div
            className="flex shrink-0 items-center justify-between gap-2.5 rounded-2xl px-3 py-2 tabular-nums"
            style={{
              background: 'var(--subtle)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="flex min-w-0 items-center gap-2">
              {canDrillBackToAllMembers && (
                <button
                  type="button"
                  aria-label="返回全部成員"
                  onClick={() => {
                    setSplitMemberFilter('all');
                    setSplitPageIndex(0);
                  }}
                  className="relative -ml-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                  style={{
                    background: 'var(--card)',
                    color: 'var(--brand-text, var(--brand))',
                  }}
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
              <MemberAvatar
                name={memberNameMap.get(activeSplitEntry.userId) || '員'}
                avatar={memberAvatarMap.get(activeSplitEntry.userId)}
                userId={activeSplitEntry.userId}
                size="sm"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="truncate text-[13px] font-bold">
                    {formatMemberLabel(
                      activeSplitEntry.userId,
                      currentUserId,
                      memberNameMap
                    )}
                  </p>
                  {memberProxyMap.get(activeSplitEntry.userId) && (
                    <span
                      className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold"
                      style={{
                        background: 'var(--warn-soft)',
                        color: 'var(--warn)',
                      }}
                    >
                      代購
                    </span>
                  )}
                </div>
                <p
                  className="mt-0.5 text-[11px]"
                  style={{ color: 'var(--muted)' }}
                >
                  共 {activeSplitMemberItems.length} 項 · 小計{' '}
                  {formatForeign(expense.currency, activeSplitMemberItemsSubtotal)}
                </p>
              </div>
            </div>
            <div className="shrink-0 text-right leading-tight">
              <p
                className="text-sm font-bold"
                style={{ color: 'var(--brand-text, var(--brand))' }}
              >
                {formatTwd(activeSplitEntry.owedBaseMinor)}
              </p>
              {expense.currency !== 'TWD' && (
                <p
                  className="mt-0.5 text-[11px]"
                  style={{ color: 'var(--muted)' }}
                >
                  {hasForeignAdjustments ? '含稅折 ' : ''}
                  {formatForeign(expense.currency, activeSplitEntry.owedForeignMinor)}
                </p>
              )}
            </div>
          </div>

          <div
            className={`w-full min-w-0 ${isDesktop ? '' : 'flex flex-1 min-h-0 flex-col'}`}
          >
            <BoundedPageDeck
              key={activeSplitEntry.userId}
              items={activeSplitMemberItems}
              getKey={(it) => it.id}
              ariaLabel="個人分攤細項清單"
              allowHorizontalSwipe={true}
              freezeOnFocus={false}
              itemGapClassName="gap-1.5"
              maxItemsPerPage={isDesktop ? 6 : 20}
              largeFontMaxItemsPerPage={isDesktop ? 5 : 14}
              estimatedItemHeight={52}
              sheetMaxHeightPx={isDesktop ? undefined : detailMaxSheetHeightPx}
              onIdealSheetHeightChange={
                isDesktop ? undefined : handleSingleMemberDeckHeight
              }
              contentSignature={`${activeSplitEntry.userId}:${activeSplitMemberItems
                .map(
                  (it) =>
                    `${it.splitCount > 1 ? '1' : '0'}${it.secondaryOriginal ? '1' : '0'}`
                )
                .join('')}`}
              pageIndex={splitMemberItemsPageIndex}
              onPageIndexChange={setSplitMemberItemsPageIndex}
              emptyState={
                <div
                  className="rounded-2xl px-4 py-5 text-center text-xs"
                  style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
                >
                  尚未分配任何細項給此成員
                </div>
              }
              renderItem={(it) => (
                <button
                  type="button"
                  onClick={() =>
                    openInspectedItem({
                      id: it.id,
                      primaryName: it.primaryName,
                      originalLabel: it.secondaryOriginal || it.primaryName,
                      amountMinor: it.totalForeignMinor,
                    })
                  }
                  className="flex w-full items-center justify-between gap-3 rounded-2xl px-3 py-2 text-left text-xs tabular-nums transition active:scale-[0.99] [@media(hover:hover)_and_(pointer:fine)]:hover:border-[var(--brand)]/35 cursor-pointer"
                  style={{
                    background: 'var(--subtle)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <p className="truncate text-[13px] font-semibold leading-snug">
                        {it.primaryName}
                      </p>
                      {it.splitCount > 1 && (
                        <span
                          className="shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-semibold"
                          style={{
                            background: 'var(--card)',
                            color: 'var(--muted)',
                          }}
                        >
                          {it.splitCount}人分
                        </span>
                      )}
                    </div>
                    {it.secondaryOriginal && (
                      <p
                        className="truncate text-[11px]"
                        style={{ color: 'var(--muted)' }}
                      >
                        {it.secondaryOriginal}
                      </p>
                    )}
                  </div>
                  <div className="shrink-0 text-right leading-tight">
                    <p className="text-[13px] font-bold">
                      {formatForeign(expense.currency, it.shareForeignMinor)}
                    </p>
                    {showEstimatedItemTwd && (
                      <p
                        className="mt-0.5 text-[11px]"
                        style={{ color: 'var(--muted)' }}
                      >
                        {formatTwd(Math.round(it.shareForeignMinor * effectiveRate))}
                      </p>
                    )}
                  </div>
                </button>
              )}
            />
          </div>
        </div>
      ) : (
        <div
          className={`w-full min-w-0 ${isDesktop ? '' : 'flex flex-1 min-h-0 flex-col'}`}
        >
          <BoundedPageDeck
            key="by-member-deck"
            items={b?.splits ?? []}
            getKey={(s) => s.userId}
            ariaLabel="成員分攤明細"
            allowHorizontalSwipe={true}
            freezeOnFocus={false}
            itemGapClassName="gap-1.5"
            maxItemsPerPage={
              isDesktop ? (isItemized ? 4 : 6) : isItemized ? 12 : 16
            }
            largeFontMaxItemsPerPage={
              isDesktop ? (isItemized ? 3 : 5) : isItemized ? 8 : 12
            }
            estimatedItemHeight={estimatedMemberCardHeight}
            sheetMaxHeightPx={isDesktop ? undefined : detailMaxSheetHeightPx}
            onIdealSheetHeightChange={
              isDesktop ? undefined : handleByMemberDeckHeight
            }
            contentSignature={`${isItemized ? 1 : 0}:${(b?.splits ?? [])
              .map(
                (s) =>
                  `${s.userId}:${memberItemsMap.get(s.userId)?.length ?? 0}`
              )
              .join('|')}`}
            pageIndex={splitPageIndex}
            onPageIndexChange={setSplitPageIndex}
            emptyState={
              <div
                className="rounded-2xl px-4 py-6 text-center text-xs"
                style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
              >
                尚未指定分攤成員
              </div>
            }
            renderItem={(s) => {
              const totalBase = b?.finalBaseTotalMinor || 0;
              const sharePct =
                totalBase > 0
                  ? Math.round((s.owedBaseMinor / totalBase) * 100)
                  : 0;
              const assignedItems = isItemized
                ? (memberItemsMap.get(s.userId) ?? [])
                : [];
              const canDrillDownMember = (b?.splits.length ?? 0) > 1;
              const hasMoreItems = canDrillDownMember && assignedItems.length > 3;
              const previewItems = hasMoreItems
                ? assignedItems.slice(0, 2)
                : assignedItems;
              return (
                <div
                  className="rounded-2xl px-3 py-2 tabular-nums space-y-1.5"
                  style={{
                    background: 'var(--subtle)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <MemberAvatar
                        name={memberNameMap.get(s.userId) || '員'}
                        avatar={memberAvatarMap.get(s.userId)}
                        userId={s.userId}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="truncate text-[13px] font-semibold">
                            {formatMemberLabel(
                              s.userId,
                              currentUserId,
                              memberNameMap
                            )}
                          </p>
                          {memberProxyMap.get(s.userId) && (
                            <span
                              className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold"
                              style={{
                                background: 'var(--warn-soft)',
                                color: 'var(--warn)',
                              }}
                            >
                              代購
                            </span>
                          )}
                        </div>
                        <p
                          className="mt-0.5 text-[11px]"
                          style={{ color: 'var(--muted)' }}
                        >
                          {isItemized && assignedItems.length > 0
                            ? `${assignedItems.length} 項 · 佔比 ${sharePct}%`
                            : `佔比 ${sharePct}%`}
                        </p>
                      </div>
                    </div>
                    <div className="shrink-0 text-right leading-tight">
                      <p className="text-sm font-bold">
                        {formatTwd(s.owedBaseMinor)}
                      </p>
                      {expense.currency !== 'TWD' && (
                        <p
                          className="mt-0.5 text-xs"
                          style={{ color: 'var(--muted)' }}
                        >
                          {formatForeign(expense.currency, s.owedForeignMinor)}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Per-person grouped line items directly inside this member's card */}
                  {isItemized && previewItems.length > 0 && (
                    <div
                      className="space-y-0.5 border-t pt-1.5"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      {previewItems.map((it) => (
                        <button
                          key={it.id}
                          type="button"
                          onClick={() =>
                            openInspectedItem({
                              id: it.id,
                              primaryName: it.primaryName,
                              originalLabel:
                                it.secondaryOriginal || it.primaryName,
                              amountMinor: it.totalForeignMinor,
                            })
                          }
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-1 -mx-1 py-0.5 text-left text-xs transition hover:bg-black/[0.03] dark:hover:bg-white/[0.04] cursor-pointer"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-1.5">
                            <span
                              className="h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{
                                background: 'var(--brand-fill, var(--brand))',
                              }}
                              aria-hidden="true"
                            />
                            <span className="truncate font-medium">
                              {it.primaryName}
                            </span>
                            {it.splitCount > 1 && (
                              <span
                                className="shrink-0 rounded-full px-1.5 py-0.5 text-[11px] leading-none font-medium"
                                style={{
                                  background: 'var(--card)',
                                  color: 'var(--muted)',
                                }}
                              >
                                {it.splitCount}人分
                              </span>
                            )}
                          </div>
                          <span
                            className="shrink-0 font-semibold tabular-nums"
                            style={{ color: 'var(--muted)' }}
                          >
                            {formatForeign(
                              expense.currency,
                              it.shareForeignMinor
                            )}
                          </span>
                        </button>
                      ))}
                      {hasMoreItems && (
                        <button
                          type="button"
                          onClick={() => {
                            setSplitMemberFilter(s.userId);
                            setSplitMemberItemsPageIndex(0);
                          }}
                          className="relative mt-0.5 inline-flex h-6 items-center gap-0.5 text-[11px] font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1"
                          style={{ color: 'var(--brand-text, var(--brand))' }}
                        >
                          <span>查看全部 {assignedItems.length} 項細項</span>
                          <ChevronRight
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            }}
          />
        </div>
      )}
    </div>
  );

  // Standalone 分攤 tab (only when group expense has NO line items)
  const splitContent = (
    <div
      className={`flex w-full flex-col gap-2 px-4 pt-2.5 pb-2 md:px-5 ${
        isDesktop ? '' : 'h-full min-h-0'
      }`}
    >
      {memberBreakdownBody}
    </div>
  );

  // Original Receipt-Order Body (exact photo/receipt sequence + equation strip)
  const receiptOrderBody = (
    <div
      key="detail-receipt-order"
      className={`flex w-full flex-col gap-2 ${
        isDesktop ? '' : 'flex-1 min-h-0'
      }`}
    >
      {/* Compact Top Subtotal / Tax / Discount Summary Strip */}
      <div
        className="shrink-0 rounded-2xl px-3 py-2 text-xs tabular-nums"
        style={{
          background: 'var(--subtle)',
          border: '1px solid var(--border)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px]"
            style={{ color: 'var(--muted)' }}
          >
            <span>
              小計 {formatForeign(expense.currency, expense.subtotalMinor)}
            </span>
            {expense.taxMinor > 0 && (
              <span>
                外加稅 +{formatForeign(expense.currency, expense.taxMinor)}
              </span>
            )}
            {includedTaxMinor > 0 && (
              <span>
                內含稅 {formatForeign(expense.currency, includedTaxMinor)}
              </span>
            )}
            {expense.discountMinor > 0 && (
              <span style={{ color: 'var(--pos-text)' }}>
                折扣 −{formatForeign(expense.currency, expense.discountMinor)}
              </span>
            )}
          </div>
          <span className="text-[13px] font-bold">
            實付 {formatForeign(expense.currency, grossForeign)}
          </span>
        </div>
      </div>

      {/* Height-Aware BoundedPageDeck in exact receipt order */}
      <div
        className={`w-full min-w-0 ${isDesktop ? '' : 'flex flex-1 min-h-0 flex-col'}`}
      >
        <BoundedPageDeck<ExpenseLineItem>
          key="receipt-order-deck"
          items={expense.items}
          getKey={(item) => item.id}
          ariaLabel="收據順序消費細項"
          allowHorizontalSwipe={true}
          freezeOnFocus={false}
          itemGapClassName="gap-1.5"
          maxItemsPerPage={isDesktop ? (isItemized ? 5 : 7) : 20}
          largeFontMaxItemsPerPage={isDesktop ? (isItemized ? 4 : 6) : 14}
          estimatedItemHeight={isItemized ? 66 : 48}
          sheetMaxHeightPx={isDesktop ? undefined : detailMaxSheetHeightPx}
          onIdealSheetHeightChange={
            isDesktop ? undefined : handleReceiptOrderDeckHeight
          }
          contentSignature={`${isItemized ? 1 : 0}:${expense.currency}:${expense.items
            .map(
              (item) =>
                `${item.participantIds.length}:${
                  item.translatedLabel && item.translatedLabel !== item.label
                    ? 1
                    : 0
                }`
            )
            .join('|')}`}
          pageIndex={itemPageIndex}
          onPageIndexChange={setItemPageIndex}
          emptyState={
            <div
              className="rounded-2xl px-4 py-5 text-center text-xs"
              style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
            >
              此筆無個別細項
            </div>
          }
          renderItem={(item) => {
            const primaryName = item.translatedLabel || item.label;
            const secondaryOriginal =
              item.translatedLabel && item.translatedLabel !== item.label
                ? item.label
                : null;
            const splitCount = Math.max(1, item.participantIds.length);
            const perPersonMinor = Math.round(item.amountMinor / splitCount);
            const itemEstTwd = Math.round(item.amountMinor * effectiveRate);
            return (
              <button
                type="button"
                onClick={() =>
                  openInspectedItem({
                    id: item.id,
                    primaryName,
                    originalLabel: item.label || primaryName,
                    amountMinor: item.amountMinor,
                  })
                }
                className="flex w-full items-start justify-between gap-2.5 rounded-2xl px-3 py-1.5 text-left text-xs transition active:scale-[0.99] [@media(hover:hover)_and_(pointer:fine)]:hover:border-[var(--brand)]/35 cursor-pointer"
                style={{
                  background: 'var(--subtle)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="space-y-0.5">
                    <p className="truncate text-[13px] font-semibold leading-snug">
                      {primaryName}
                    </p>
                    {secondaryOriginal && (
                      <p
                        className="truncate text-[11px] leading-tight"
                        style={{ color: 'var(--muted)' }}
                      >
                        {secondaryOriginal}
                      </p>
                    )}
                  </div>
                  {isItemized && item.participantIds.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      {item.participantIds.map((uid) => (
                        <span
                          key={uid}
                          className="inline-flex h-[22px] items-center gap-1 rounded-full pl-0.5 pr-1.5 text-[11px] font-semibold leading-none"
                          style={{
                            background: 'var(--card)',
                            color: 'var(--ink)',
                          }}
                        >
                          <MemberAvatar
                            name={memberNameMap.get(uid) || '員'}
                            avatar={memberAvatarMap.get(uid)}
                            userId={uid}
                            size="xs"
                          />
                          <span>
                            {formatMemberLabel(
                              uid,
                              currentUserId,
                              memberNameMap
                            )}
                          </span>
                        </span>
                      ))}
                      {splitCount > 1 && (
                        <span
                          className="text-[11px] tabular-nums"
                          style={{ color: 'var(--muted)' }}
                        >
                          每人 {formatForeign(expense.currency, perPersonMinor)}
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <div className="shrink-0 text-right tabular-nums leading-tight">
                  <p className="text-[13px] font-bold">
                    {formatForeign(expense.currency, item.amountMinor)}
                  </p>
                  {showEstimatedItemTwd && (
                    <p
                      className="mt-0.5 text-[11px]"
                      style={{ color: 'var(--muted)' }}
                    >
                      {formatTwd(itemEstTwd)}
                    </p>
                  )}
                </div>
              </button>
            );
          }}
        />
      </div>
    </div>
  );

  // Unified 明細 Tab (with clean 2-way Segmented Toggle: 收據順序 | 成員分組)
  const itemsContent = hasLineItems ? (
    <div
      className={`flex w-full flex-col gap-2 px-4 pt-2.5 pb-2 md:px-5 ${
        isDesktop ? '' : 'h-full min-h-0'
      }`}
    >
      {useUnifiedItemsTab && (
        <div
          role="tablist"
          aria-label="明細檢視方式"
          className="grid shrink-0 grid-cols-2 gap-0.5 rounded-[13px] p-[3px] text-xs font-semibold"
          style={{
            background: 'var(--subtle)',
            border: '1px solid var(--border)',
          }}
        >
          {(
            [
              {
                id: 'receipt_order' as const,
                label: '收據順序',
              },
              {
                id: 'by_member' as const,
                label: isItemized ? '成員分組' : '成員分攤',
              },
            ] as const
          ).map((tab) => {
            const active = effectiveItemsViewMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setItemsViewMode(tab.id);
                  if (tab.id === 'by_member') {
                    setSplitPageIndex(0);
                  } else {
                    setItemPageIndex(0);
                  }
                }}
                className="relative flex h-8 items-center justify-center rounded-[10px] px-2.5 transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
                style={{
                  color: active ? 'var(--ink)' : 'var(--muted)',
                }}
              >
                {active && (
                  <motion.span
                    layoutId="expense-detail-items-mode-pill"
                    transition={reducedMotion ? { duration: 0.01 } : RAIL_SPRING}
                    className="pointer-events-none absolute inset-0 rounded-[10px] shadow-xs"
                    style={{ background: 'var(--card)' }}
                  />
                )}
                <span className="relative z-10">{tab.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {effectiveItemsViewMode === 'by_member'
        ? memberBreakdownBody
        : receiptOrderBody}
    </div>
  ) : null;

  const receiptsContent =
    receiptUrls.length > 0 ? (
      <div
        className={`flex w-full flex-col gap-2 px-4 pt-2.5 pb-2 md:px-5 ${
          isDesktop ? '' : 'h-full min-h-0 overflow-hidden'
        }`}
      >
        <div className="flex shrink-0 items-center justify-between gap-2 text-xs">
          <span className="font-semibold" style={{ color: 'var(--ink)' }}>
            收據照片 · 共 {receiptUrls.length} 張
          </span>
          <span className="text-[11px]" style={{ color: 'var(--muted)' }}>
            點擊圖片全螢幕放大
          </span>
        </div>

        <button
          type="button"
          aria-label={`全螢幕檢視第 ${safeReceiptIdx + 1} 張收據`}
          onClick={() => setLightboxIndex(safeReceiptIdx)}
          className={`group relative block w-full overflow-hidden rounded-2xl transition active:scale-[0.99] motion-reduce:transition-none motion-reduce:active:scale-100 cursor-pointer ${
            isDesktop
              ? receiptUrls.length > 1
                ? 'h-[clamp(248px,calc(86dvh-12.5rem),560px)] flex-none'
                : 'h-[clamp(268px,calc(86dvh-9.25rem),580px)] flex-none'
              : 'min-h-[220px] flex-1'
          }`}
          style={{
            background: 'var(--subtle)',
            border: '1px solid var(--border)',
          }}
        >
          {brokenReceipts[receiptUrls[safeReceiptIdx] ?? ''] ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 px-6 text-center">
              <p className="text-xs font-bold" style={{ color: 'var(--ink)' }}>
                收據原圖無法載入
              </p>
              <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                圖片可能已被清除、損毀，或目前處於離線狀態
              </p>
            </div>
          ) : (
            <img
              key={receiptUrls[safeReceiptIdx]}
              src={receiptUrls[safeReceiptIdx]}
              alt={`收據 ${safeReceiptIdx + 1}`}
              loading="lazy"
              decoding="async"
              onError={() => {
                const failedUrl = receiptUrls[safeReceiptIdx];
                if (failedUrl) {
                  setBrokenReceipts((prev) => ({ ...prev, [failedUrl]: true }));
                }
              }}
              className="absolute inset-0 h-full w-full object-contain p-1.5 sm:p-2 transition-opacity duration-150"
            />
          )}
          <span className="pointer-events-none absolute right-2.5 bottom-2.5 z-10 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-semibold text-white">
            {safeReceiptIdx + 1} / {receiptUrls.length} · 放大
          </span>
        </button>

        {receiptUrls.length > 1 && (
          <div
            data-no-swipe="true"
            className="flex shrink-0 items-center gap-2 overflow-x-auto overflow-y-hidden overscroll-x-contain touch-pan-x pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            style={{ touchAction: 'pan-x' }}
          >
            {receiptUrls.map((url, idx) => {
              const isSelected = idx === safeReceiptIdx;
              return (
                <button
                  key={url}
                  type="button"
                  aria-label={`檢視第 ${idx + 1} 張收據縮圖`}
                  aria-current={isSelected ? 'true' : undefined}
                  onClick={() => setActiveReceiptIdx(idx)}
                  className="h-11 w-11 shrink-0 overflow-hidden rounded-xl transition cursor-pointer"
                  style={{
                    border: isSelected
                      ? '2px solid var(--brand-fill, var(--brand))'
                      : '1px solid var(--border)',
                    background: 'var(--card)',
                    opacity: isSelected ? 1 : 0.65,
                  }}
                >
                  <img
                    src={url}
                    alt={`收據縮圖 ${idx + 1}`}
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                </button>
              );
            })}
          </div>
        )}
      </div>
    ) : null;

  const sections: RailSection[] = [
    {
      id: 'overview',
      label: '總覽',
      icon: <Wallet className="h-4 w-4" />,
      content: overviewContent,
    },
    ...(itemsContent
      ? [
          {
            id: 'items',
            label: '明細',
            icon: <Receipt className="h-4 w-4" />,
            badge:
              expense.items.length > 0 &&
              !(useUnifiedItemsTab && expense.status === 'pending_split')
                ? expense.items.length
                : undefined,
            dot:
              useUnifiedItemsTab && expense.status === 'pending_split'
                ? 'warn'
                : undefined,
            content: itemsContent,
          } satisfies RailSection,
        ]
      : isGroupExpense
        ? [
            {
              id: 'split',
              label: '分攤',
              icon: <Users className="h-4 w-4" />,
              badge:
                b && b.splits.length > 0 && expense.status !== 'pending_split'
                  ? b.splits.length
                  : undefined,
              dot: expense.status === 'pending_split' ? 'warn' : undefined,
              content: splitContent,
            } satisfies RailSection,
          ]
        : []),
    ...(receiptsContent
      ? [
          {
            id: 'receipts',
            label: '收據',
            icon: <ImageIcon className="h-4 w-4" />,
            badge: receiptUrls.length > 1 ? receiptUrls.length : undefined,
            content: receiptsContent,
          } satisfies RailSection,
        ]
      : []),
  ];

  const editAction = canEdit ? (
    <button
      type="button"
      onClick={() =>
        onEdit(
          mapDetailToEditSection(validActiveSection, {
            itemsViewMode: effectiveItemsViewMode,
            isItemized,
          }),
          detent
        )
      }
      className={`btn-soft-brand relative inline-flex items-center justify-center gap-1.5 px-3.5 text-xs font-semibold transition active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 cursor-pointer before:content-[''] before:absolute before:-inset-1 ${
        isDesktop ? 'h-9 w-full rounded-xl' : 'h-10 rounded-full'
      }`}
    >
      <Edit3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{isDesktop ? '編輯消費' : '編輯'}</span>
    </button>
  ) : undefined;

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
          onClick={dismiss}
        >
          <motion.div
            initial={fromHandoff ? { opacity: 1 } : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{
              duration: reducedMotion || fromHandoff ? 0.01 : 0.2,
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

            {/* Compact Single-Focus Header */}
            <div
              {...handleTouchProps}
              className="flex shrink-0 items-start justify-between gap-2.5 border-b px-4 py-2.5 touch-none md:px-5"
              style={{ borderColor: 'var(--border)' }}
            >
              <div className="min-w-0 flex-1">
                <div
                  className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs"
                  style={{ color: 'var(--muted)' }}
                >
                  <span className="tabular-nums">
                    {formatFullDateTime(expense.spentAt)}
                  </span>
                  {expense.spentTimezone && (
                    <span
                      className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                      style={{
                        background: 'var(--subtle)',
                        color: 'var(--muted)',
                      }}
                    >
                      {formatTimezoneLabel(expense.spentTimezone)}
                    </span>
                  )}
                  {expense.isPreTrip && (
                    <span
                      className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                      style={{
                        background: 'var(--brand-soft)',
                        color: 'var(--brand-text, var(--brand))',
                      }}
                    >
                      行前
                    </span>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>{expense.category}</span>
                  {expense.visibility === 'private' && (
                    <span
                      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                      style={{
                        background: 'var(--subtle)',
                        color: 'var(--muted)',
                      }}
                    >
                      <Lock className="h-3 w-3" aria-hidden="true" />
                      私帳
                    </span>
                  )}
                  {expense.isPinned && (
                    <span
                      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                      style={{
                        background: 'var(--brand-soft)',
                        color: 'var(--brand-text, var(--brand))',
                      }}
                    >
                      <Pin className="h-3 w-3" aria-hidden="true" />
                      已置頂
                    </span>
                  )}
                </div>
                <h2
                  id={titleId}
                  className="mt-1 truncate text-lg sm:text-xl font-bold leading-snug tracking-tight"
                >
                  {expense.title}
                </h2>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {canEdit && onTogglePin && (
                  <button
                    type="button"
                    aria-label={expense.isPinned ? '取消置頂' : '置頂此筆消費'}
                    aria-pressed={expense.isPinned}
                    onClick={onTogglePin}
                    className="relative flex h-8 w-8 items-center justify-center rounded-full transition active:scale-95 motion-reduce:transition-none cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                    style={
                      expense.isPinned
                        ? {
                            background: 'var(--brand-soft)',
                            color: 'var(--brand-text, var(--brand))',
                          }
                        : {
                            background: 'var(--subtle)',
                            color: 'var(--muted)',
                          }
                    }
                  >
                    <Pin className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
                {canEdit && onDelete && (
                  <button
                    type="button"
                    aria-label="刪除此筆消費"
                    onClick={onDelete}
                    className="relative flex h-8 w-8 items-center justify-center rounded-full transition active:scale-95 motion-reduce:transition-none cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                    style={{
                      background: 'var(--subtle)',
                      color: 'var(--danger)',
                    }}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  aria-label="關閉"
                  onClick={dismiss}
                  className="relative flex h-8 w-8 items-center justify-center rounded-full transition active:scale-95 motion-reduce:transition-none cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                  style={{
                    background: 'var(--subtle)',
                    color: 'var(--muted)',
                  }}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* ResponsiveSectionRail: Desktop Left Rail / Mobile Bottom Floating Liquid Glass Rail */}
            <ResponsiveSectionRail
              sections={sections}
              activeId={validActiveSection}
              onChange={(nextId) => {
                setActiveSection(nextId as ExpenseDetailSection);
              }}
              ariaLabel="消費細節導覽"
              layoutIdPrefix="expense-detail"
              enableStageSwipe={true}
              disableStageSwipeIds={
                canDrillBackToAllMembers &&
                effectiveItemsViewMode === 'by_member'
                  ? ['items', 'split']
                  : undefined
              }
              adaptiveHeight={isDesktop}
              scrollPanels={!isDesktop}
              onActiveContentHeight={handleActiveContentHeight}
              fillSectionIds={detailFillSectionIds}
              railTrailingAction={editAction}
            />
          </motion.div>
        </div>
      </div>

      {/* Tapped Line-Item Quick Card: Full Non-Truncated Names + Anonymous AI Explainer + 0-Token Google Product Image */}
      <AnimatePresence>
        {inspectedItem && (
          <motion.div
            key="inspected-item-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{
              duration: reducedMotion ? 0.01 : 0.15,
              ease: APPLE_EASE,
            }}
            onClick={closeInspectedItem}
            className="fixed inset-0 z-[75] flex items-end justify-center bg-black/45 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-[2px] sm:items-center sm:p-4"
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label={`品項資訊：${inspectedItem.primaryName}`}
              initial={
                reducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, y: 14, scale: 0.97 }
              }
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={
                reducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, y: 10, scale: 0.98 }
              }
              transition={{
                duration: reducedMotion ? 0.01 : 0.18,
                ease: APPLE_EASE,
              }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-3xl p-4 sm:p-5 space-y-3.5 shadow-2xl"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
                color: 'var(--ink)',
              }}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="break-words text-base font-bold leading-snug">
                    {inspectedItem.primaryName}
                  </p>
                  {inspectedItem.originalLabel &&
                    inspectedItem.originalLabel !==
                      inspectedItem.primaryName && (
                      <p
                        className="break-words text-xs font-medium leading-relaxed"
                        style={{ color: 'var(--muted)' }}
                      >
                        收據原文：{inspectedItem.originalLabel}
                      </p>
                    )}
                  <p
                    className="text-xs font-semibold tabular-nums"
                    style={{ color: 'var(--brand-text, var(--brand))' }}
                  >
                    {formatForeign(expense.currency, inspectedItem.amountMinor)}
                    {expense.currency !== 'TWD' && effectiveRate > 0 && (
                      <span
                        className="ml-1.5 font-normal"
                        style={{ color: 'var(--muted)' }}
                      >
                        ≈{' '}
                        {formatTwd(
                          Math.round(inspectedItem.amountMinor * effectiveRate)
                        )}
                      </span>
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="關閉品項小卡"
                  onClick={closeInspectedItem}
                  className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                  style={{
                    background: 'var(--subtle)',
                    color: 'var(--muted)',
                  }}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={itemExplainBusy || Boolean(activeItemExplanation)}
                  onClick={() => void handleExplainInspectedItem()}
                  className="btn-soft-brand inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-2xl px-3 text-xs font-semibold transition active:scale-[0.98] disabled:opacity-65 cursor-pointer"
                >
                  {itemExplainBusy ? (
                    <Loader2
                      className="h-3.5 w-3.5 shrink-0 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate">
                    {itemExplainBusy
                      ? '解說中…'
                      : activeItemExplanation
                        ? '已完成解說'
                        : 'AI 解說用途與外觀'}
                  </span>
                </button>

                <a
                  href={inspectedGoogleImageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-2xl px-3 text-xs font-semibold transition hover:opacity-90 active:scale-[0.98] cursor-pointer"
                  style={{
                    background: 'var(--subtle)',
                    color: 'var(--ink)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <ExternalLink
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: 'var(--brand-text, var(--brand))' }}
                    aria-hidden="true"
                  />
                  <span className="truncate">查看商品實圖</span>
                </a>
              </div>

              {itemExplainError && (
                <div
                  role="alert"
                  className="rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed"
                  style={{
                    background: 'var(--danger-soft)',
                    color: 'var(--danger)',
                  }}
                >
                  {itemExplainError}
                </div>
              )}

              {activeItemExplanation ? (
                <div
                  className="max-h-[38dvh] overflow-y-auto rounded-2xl px-3.5 py-3 text-xs leading-relaxed"
                  style={{
                    background: 'var(--subtle)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <MarkdownMessage text={activeItemExplanation} />
                </div>
              ) : (
                !itemExplainError && (
                  <p
                    className="text-center text-[11px]"
                    style={{ color: 'var(--muted)' }}
                  >
                    僅匿名傳送店名與商品字樣 · 查看實圖不耗額度
                  </p>
                )
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Sibling Lightbox outside backdrop to prevent click/touch bubbling */}
      {lightboxIndex !== null && (
        <PhotoLightbox
          images={receiptUrls}
          initialIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </>,
    document.body
  );
}
