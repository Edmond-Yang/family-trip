import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  BarChart3,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Crown,
  Flame,
  Loader2,
  Lock,
  Pause,
  PieChart,
  Play,
  Plus,
  Share,
  Sparkles,
  TrendingUp,
  Users,
} from 'lucide-react';
import {
  getAccentChartPalette,
  getAccentPeakReplayPalette,
  getActiveAccentTheme,
  type AccentThemeId,
} from '../lib/accent-theme';
import { APPLE_EASE, RAIL_SPRING, prefersReducedMotion } from '../lib/motion';
import { renderMyExpensesCardImages } from '../lib/my-expenses-share';
import { renderReplaySlideImage } from '../lib/replay-share';
import {
  downloadImagePages,
  shareImagePages,
  type ShareImagePage,
} from '../lib/share-image-utils';
import {
  formatForeign,
  formatMemberLabel,
  formatTimeOnly,
  formatTwd,
  isExpensePreTrip,
  type ExpenseRecord,
  type SettlementResponse,
  type TripMember,
} from '../types';
import { MemberAvatar } from './MemberAvatar';
import { ShareImagePreviewModal } from './ShareImagePreviewModal';

interface Props {
  tripName?: string;
  expenses: ExpenseRecord[];
  members: TripMember[];
  currentUserId: string;
  settlement: SettlementResponse | null;
  tripStartDate?: string | null;
  elderFont: boolean;
  onSelectExpense: (exp: ExpenseRecord) => void;
  onGoToExpenses?: () => void;
  onNotify?: (msg: string) => void;
}

interface DayBucket {
  date: string;
  dayNumber: number;
  isPreTrip?: boolean;
  expenses: ExpenseRecord[];
  totalBase: number;
  pendingCount: number;
  foreignTotals: Array<{ currency: string; amount: number }>;
  memberSpend: Array<{ userId: string; owedBase: number; paidBase: number }>;
  categories: Array<{ category: string; amountBase: number; count: number }>;
}

const REPLAY_THEMES_DARK = [
  {
    bg: 'linear-gradient(155deg, #0b1026 0%, #17153b 48%, #0f172a 100%)',
    orb1: 'radial-gradient(circle, #6366f1 0%, transparent 72%)',
    orb2: 'radial-gradient(circle, #ec4899 0%, transparent 72%)',
    orb3: 'radial-gradient(circle, #38bdf8 0%, transparent 72%)',
    accent: '#a5b4fc',
  },
  {
    bg: 'linear-gradient(155deg, #1f0a1d 0%, #3b0d2c 48%, #180c24 100%)',
    orb1: 'radial-gradient(circle, #f43f5e 0%, transparent 72%)',
    orb2: 'radial-gradient(circle, #fb923c 0%, transparent 72%)',
    orb3: 'radial-gradient(circle, #c084fc 0%, transparent 72%)',
    accent: '#fda4af',
  },
  {
    bg: 'linear-gradient(155deg, #061e24 0%, #0b333c 48%, #091926 100%)',
    orb1: 'radial-gradient(circle, #10b981 0%, transparent 72%)',
    orb2: 'radial-gradient(circle, #0ea5e9 0%, transparent 72%)',
    orb3: 'radial-gradient(circle, #34d399 0%, transparent 72%)',
    accent: '#6ee7b7',
  },
  {
    bg: 'linear-gradient(155deg, #241409 0%, #3c1e0e 48%, #1a0f1f 100%)',
    orb1: 'radial-gradient(circle, #f59e0b 0%, transparent 72%)',
    orb2: 'radial-gradient(circle, #ec4899 0%, transparent 72%)',
    orb3: 'radial-gradient(circle, #fb7185 0%, transparent 72%)',
    accent: '#fcd34d',
  },
  {
    bg: 'linear-gradient(155deg, #0f172a 0%, #1e1b4b 48%, #090d16 100%)',
    orb1: 'radial-gradient(circle, #818cf8 0%, transparent 72%)',
    orb2: 'radial-gradient(circle, #38bdf8 0%, transparent 72%)',
    orb3: 'radial-gradient(circle, #f472b6 0%, transparent 72%)',
    accent: '#93c5fd',
  },
] as const;

const REPLAY_THEMES_LIGHT = [
  {
    bg: 'linear-gradient(155deg, #eef2ff 0%, #e0e7ff 48%, #f0f9ff 100%)',
    orb1: 'radial-gradient(circle, #818cf8 0%, transparent 72%)',
    orb2: 'radial-gradient(circle, #f472b6 0%, transparent 72%)',
    orb3: 'radial-gradient(circle, #38bdf8 0%, transparent 72%)',
    accent: '#3730a3',
  },
  {
    bg: 'linear-gradient(155deg, #fff1f2 0%, #ffe4e6 48%, #fdf2f8 100%)',
    orb1: 'radial-gradient(circle, #fb7185 0%, transparent 72%)',
    orb2: 'radial-gradient(circle, #fdba74 0%, transparent 72%)',
    orb3: 'radial-gradient(circle, #d8b4fe 0%, transparent 72%)',
    accent: '#9f1239',
  },
  {
    bg: 'linear-gradient(155deg, #ecfdf5 0%, #d1fae5 48%, #ecfeff 100%)',
    orb1: 'radial-gradient(circle, #34d399 0%, transparent 72%)',
    orb2: 'radial-gradient(circle, #38bdf8 0%, transparent 72%)',
    orb3: 'radial-gradient(circle, #2dd4bf 0%, transparent 72%)',
    accent: '#065f46',
  },
  {
    bg: 'linear-gradient(155deg, #fffbeb 0%, #fef3c7 48%, #fff1f2 100%)',
    orb1: 'radial-gradient(circle, #fbbf24 0%, transparent 72%)',
    orb2: 'radial-gradient(circle, #f472b6 0%, transparent 72%)',
    orb3: 'radial-gradient(circle, #fb7185 0%, transparent 72%)',
    accent: '#92400e',
  },
  {
    bg: 'linear-gradient(155deg, #f1f5f9 0%, #e0e7ff 48%, #f8fafc 100%)',
    orb1: 'radial-gradient(circle, #818cf8 0%, transparent 72%)',
    orb2: 'radial-gradient(circle, #38bdf8 0%, transparent 72%)',
    orb3: 'radial-gradient(circle, #f472b6 0%, transparent 72%)',
    accent: '#1e40af',
  },
] as const;

const REPLAY_DURATION_OPTIONS = [5, 10, 15, 20] as const;
const REPLAY_AUTOPLAY_STORAGE_KEY = 'kairos_replay_autoplay';
const REPLAY_DURATION_STORAGE_KEY = 'kairos_replay_duration_sec';

function readStoredReplayAutoPlay(): boolean {
  if (typeof window === 'undefined') return false;
  if (prefersReducedMotion()) return false;
  try {
    const raw = window.localStorage.getItem(REPLAY_AUTOPLAY_STORAGE_KEY);
    if (raw === 'false') return false;
    if (raw === 'true') return true;
  } catch {
    // Ignore storage errors
  }
  return true;
}

function readStoredReplayDurationSec(): number {
  if (typeof window === 'undefined') return 10;
  try {
    const raw = Number(
      window.localStorage.getItem(REPLAY_DURATION_STORAGE_KEY)
    );
    if (
      REPLAY_DURATION_OPTIONS.includes(
        raw as (typeof REPLAY_DURATION_OPTIONS)[number]
      )
    ) {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return 10;
}

function shortDateLabel(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length === 3) {
    return `${parts[1]}/${parts[2]}`;
  }
  return isoDate;
}

export function TripReviewPanel({
  tripName,
  expenses,
  members,
  currentUserId,
  settlement,
  tripStartDate = null,
  elderFont,
  onSelectExpense,
  onGoToExpenses,
  onNotify,
}: Props) {
  const reducedMotion = useReducedMotion();

  const [isDark, setIsDark] = useState(() =>
    typeof document !== 'undefined'
      ? document.documentElement.classList.contains('dark')
      : false
  );
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const sync = () => setIsDark(root.classList.contains('dark'));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  const [scope, setScope] = useState<'replay' | 'trip' | 'mine'>(() => {
    const hasGroup = expenses.some((e) => e.visibility !== 'private');
    const hasPersonal = expenses.some(
      (e) => e.status === 'personal' && e.createdBy === currentUserId
    );
    if (!hasGroup && hasPersonal) return 'mine';
    return 'replay';
  });
  const [replaySlide, setReplaySlide] = useState(0);
  const [replayDir, setReplayDir] = useState(1);
  const [replayAutoPlay, setReplayAutoPlay] = useState<boolean>(
    readStoredReplayAutoPlay
  );
  const [replayDurationSec, setReplayDurationSec] = useState<number>(
    readStoredReplayDurationSec
  );
  const [replayProgress, setReplayProgress] = useState(0);
  const [replayDragging, setReplayDragging] = useState(false);

  const suppressStageClickRef = useRef(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        REPLAY_AUTOPLAY_STORAGE_KEY,
        String(replayAutoPlay)
      );
    } catch {
      // Ignore storage errors
    }
  }, [replayAutoPlay]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        REPLAY_DURATION_STORAGE_KEY,
        String(replayDurationSec)
      );
    } catch {
      // Ignore storage errors
    }
  }, [replayDurationSec]);

  const replayElapsedRef = useRef(0);
  const [sharingSlide, setSharingSlide] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [sharingMyExpenses, setSharingMyExpenses] = useState(false);
  const [sharingPreview, setSharingPreview] = useState(false);
  const [imagePreview, setImagePreview] = useState<{
    pages: ShareImagePage[];
    title: string;
    subtitle?: string;
  } | null>(null);
  const [expandedMyExpenseIds, setExpandedMyExpenseIds] = useState<Set<string>>(
    () => new Set()
  );
  const [expandedDayDates, setExpandedDayDates] = useState<Set<string>>(
    () => new Set()
  );

  const [accentTheme, setAccentTheme] = useState<AccentThemeId>(() =>
    getActiveAccentTheme()
  );

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
      return;
    }
    const syncAccent = () => setAccentTheme(getActiveAccentTheme());
    syncAccent();
    const observer = new MutationObserver(syncAccent);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-accent'],
    });
    return () => observer.disconnect();
  }, []);

  async function handleSharePreviewImage() {
    if (!imagePreview || sharingPreview) return;
    setSharingPreview(true);
    try {
      const outcome = await shareImagePages(
        imagePreview.pages,
        imagePreview.title
      );
      if (outcome === 'shared') {
        onNotify?.(
          imagePreview.pages.length > 1
            ? `已開啟系統分享全部 ${imagePreview.pages.length} 張圖片`
            : '已開啟系統分享'
        );
        setImagePreview(null);
      } else if (outcome === 'downloaded') {
        onNotify?.(
          imagePreview.pages.length > 1
            ? `已下載全部 ${imagePreview.pages.length} 張圖片`
            : '已下載圖片'
        );
        setImagePreview(null);
      }
    } finally {
      setSharingPreview(false);
    }
  }

  function handleDownloadPreviewImage() {
    if (!imagePreview) return;
    downloadImagePages(imagePreview.pages);
    onNotify?.(
      imagePreview.pages.length > 1
        ? `已儲存全部 ${imagePreview.pages.length} 張圖片`
        : '已儲存圖片'
    );
    setImagePreview(null);
  }

  const memberNameMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.display_name])),
    [members]
  );
  const memberAvatarMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.avatar ?? ''])),
    [members]
  );

  const activeMembers = useMemo(
    () => members.filter((m) => m.status === 'active'),
    [members]
  );

  const myAllExpenses = useMemo(() => {
    const list: Array<{
      exp: ExpenseRecord;
      myOwedBase: number;
      myOwedForeign: number;
      isPersonal: boolean;
      myItems: Array<{
        id: string;
        label: string;
        myForeignMinor: number;
        shareCount: number;
      }>;
    }> = [];

    for (const exp of expenses) {
      const isPersonal =
        exp.status === 'personal' && exp.createdBy === currentUserId;
      let myOwedBase = 0;
      let myOwedForeign = 0;
      let participantCount = 1;

      if (isPersonal) {
        myOwedBase =
          exp.breakdown?.finalBaseTotalMinor ??
          Math.round(exp.subtotalMinor * exp.fxRate);
        myOwedForeign = exp.breakdown?.netForeignMinor ?? exp.subtotalMinor;
      } else if (exp.status === 'settled_split' && exp.breakdown) {
        const mySplit = exp.breakdown.splits.find(
          (s) => s.userId === currentUserId
        );
        if (!mySplit || mySplit.owedBaseMinor <= 0) continue;
        myOwedBase = mySplit.owedBaseMinor;
        myOwedForeign = mySplit.owedForeignMinor;
        participantCount = Math.max(1, exp.breakdown.splits.length);
      } else {
        continue;
      }

      if (myOwedBase <= 0) continue;

      const myItems: Array<{
        id: string;
        label: string;
        myForeignMinor: number;
        shareCount: number;
      }> = [];

      if (exp.items && exp.items.length > 0) {
        if (isPersonal) {
          for (const it of exp.items) {
            myItems.push({
              id: it.id,
              label: it.translatedLabel || it.label,
              myForeignMinor: it.amountMinor,
              shareCount: 1,
            });
          }
        } else if (exp.splitMode === 'itemized') {
          for (const it of exp.items) {
            if (!it.participantIds.includes(currentUserId)) continue;
            const sc = Math.max(1, it.participantIds.length);
            myItems.push({
              id: it.id,
              label: it.translatedLabel || it.label,
              myForeignMinor: Math.round(it.amountMinor / sc),
              shareCount: sc,
            });
          }
        } else if (exp.splitMode === 'equal') {
          for (const it of exp.items) {
            myItems.push({
              id: it.id,
              label: it.translatedLabel || it.label,
              myForeignMinor: Math.round(it.amountMinor / participantCount),
              shareCount: participantCount,
            });
          }
        }
      }

      list.push({
        exp,
        myOwedBase,
        myOwedForeign,
        isPersonal,
        myItems,
      });
    }

    list.sort((a, b) =>
      (b.exp.spentAt || '').localeCompare(a.exp.spentAt || '')
    );
    return list;
  }, [expenses, currentUserId]);

  const myAllTotalBase = useMemo(
    () => myAllExpenses.reduce((sum, r) => sum + r.myOwedBase, 0),
    [myAllExpenses]
  );

  const myExpenseGroups = useMemo(() => {
    const now = new Date();
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const todayKey = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
    const yest = new Date(now.getTime() - 86400000);
    const yestKey = `${yest.getFullYear()}-${pad2(yest.getMonth() + 1)}-${pad2(yest.getDate())}`;
    const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
    const formatDateGroupLabel = (dateKey: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return dateKey;
      const [y, m, d] = dateKey.split('-').map(Number);
      const dt = new Date(y!, (m ?? 1) - 1, d ?? 1);
      const base = `${pad2(m!)}/${pad2(d!)} 週${weekdays[dt.getDay()]}`;
      if (dateKey === todayKey) return `今天 · ${base}`;
      if (dateKey === yestKey) return `昨天 · ${base}`;
      return base;
    };

    const preTripRows: typeof myAllExpenses = [];
    const dateMap = new Map<
      string,
      {
        key: string;
        label: string;
        totalBase: number;
        rows: typeof myAllExpenses;
      }
    >();
    for (const row of myAllExpenses) {
      if (isExpensePreTrip(row.exp, tripStartDate)) {
        preTripRows.push(row);
        continue;
      }
      const dateKey = (row.exp.spentAt || '').slice(0, 10) || '未標日期';
      const entry = dateMap.get(dateKey) ?? {
        key: dateKey,
        label: formatDateGroupLabel(dateKey),
        totalBase: 0,
        rows: [],
      };
      entry.totalBase += row.myOwedBase;
      entry.rows.push(row);
      dateMap.set(dateKey, entry);
    }
    const result = Array.from(dateMap.values()).sort((a, b) =>
      b.key.localeCompare(a.key)
    );
    if (preTripRows.length > 0) {
      result.push({
        key: 'pre-trip',
        label: '行前準備',
        totalBase: preTripRows.reduce((sum, r) => sum + r.myOwedBase, 0),
        rows: preTripRows,
      });
    }
    return result;
  }, [myAllExpenses, tripStartDate]);

  const {
    groupExpenses,
    privateExpenses,
    privateTotalBase,
    days,
    totalBase,
    pendingGroupCount,
    pendingGroupBase,
    tripForeignTotals,
    avgPerDay,
    avgPerMember,
    peakDay,
    biggestExpense,
    memberRanking,
    categoryRanking,
  } = useMemo(() => {
    const groupExps = expenses.filter((e) => e.visibility !== 'private');
    const privExps = expenses.filter((e) => e.visibility === 'private');
    const privTotal = privExps.reduce(
      (sum, e) => sum + (e.breakdown?.finalBaseTotalMinor ?? 0),
      0
    );
    const pendingExps = groupExps.filter((e) => e.status !== 'settled_split');
    const pendingCountTotal = pendingExps.length;
    const pendingBaseTotal = pendingExps.reduce(
      (sum, e) => sum + (e.breakdown?.finalBaseTotalMinor ?? 0),
      0
    );

    const byDate = new Map<string, ExpenseRecord[]>();
    const preTripExps: ExpenseRecord[] = [];
    const grandForeignMap = new Map<string, number>();
    let maxSingle: ExpenseRecord | null = null;
    let maxSingleAmt = -1;

    for (const exp of groupExps) {
      if (isExpensePreTrip(exp, tripStartDate)) {
        preTripExps.push(exp);
      } else {
        const dateKey = (exp.spentAt || '').slice(0, 10) || '未填日期';
        const list = byDate.get(dateKey) ?? [];
        list.push(exp);
        byDate.set(dateKey, list);
      }

      const baseAmt = exp.breakdown?.finalBaseTotalMinor ?? 0;
      if (baseAmt > maxSingleAmt) {
        maxSingleAmt = baseAmt;
        maxSingle = exp;
      }

      const foreignAmt = exp.breakdown?.netForeignMinor ?? exp.subtotalMinor;
      if (foreignAmt > 0 && exp.currency !== 'TWD') {
        grandForeignMap.set(
          exp.currency,
          (grandForeignMap.get(exp.currency) ?? 0) + foreignAmt
        );
      }
    }

    const sortedDates = Array.from(byDate.keys()).sort((a, b) =>
      a.localeCompare(b)
    );

    const tripMemberOwed = new Map<string, number>();
    const tripMemberPaid = new Map<string, number>();
    for (const m of activeMembers) {
      tripMemberOwed.set(m.user_id, 0);
      tripMemberPaid.set(m.user_id, 0);
    }

    const tripCategoryMap = new Map<
      string,
      { amountBase: number; count: number }
    >();

    const bucketSpecs: Array<{
      date: string;
      dayNumber: number;
      isPreTrip: boolean;
      exps: ExpenseRecord[];
    }> = [];
    if (preTripExps.length > 0) {
      bucketSpecs.push({
        date: '行前準備',
        dayNumber: 0,
        isPreTrip: true,
        exps: preTripExps,
      });
    }
    const startMs =
      tripStartDate && /^\d{4}-\d{2}-\d{2}$/.test(tripStartDate)
        ? Date.parse(`${tripStartDate}T00:00:00Z`)
        : NaN;
    sortedDates.forEach((date, idx) => {
      let dayNum = idx + 1;
      if (!Number.isNaN(startMs) && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
        const diff = Math.round(
          (Date.parse(`${date}T00:00:00Z`) - startMs) / 86400000
        );
        if (diff >= 0) dayNum = diff + 1;
      }
      bucketSpecs.push({
        date,
        dayNumber: dayNum,
        isPreTrip: false,
        exps: byDate.get(date) ?? [],
      });
    });

    const dayBuckets: DayBucket[] = bucketSpecs.map((spec) => {
      const date = spec.date;
      const dayExps = [...spec.exps].sort((a, b) =>
        (b.spentAt || '').localeCompare(a.spentAt || '')
      );
      let dayTotal = 0;
      let pendingCount = 0;
      const foreignMap = new Map<string, number>();
      const dayOwed = new Map<string, number>();
      const dayPaid = new Map<string, number>();
      const dayCatMap = new Map<
        string,
        { amountBase: number; count: number }
      >();

      for (const exp of dayExps) {
        const baseAmt = exp.breakdown?.finalBaseTotalMinor ?? 0;
        dayTotal += baseAmt;
        if (exp.status === 'pending_split') pendingCount += 1;

        const foreignAmt = exp.breakdown?.netForeignMinor ?? exp.subtotalMinor;
        if (foreignAmt > 0) {
          foreignMap.set(
            exp.currency,
            (foreignMap.get(exp.currency) ?? 0) + foreignAmt
          );
        }

        const cat = exp.category || '其他';
        const prevDayCat = dayCatMap.get(cat) ?? { amountBase: 0, count: 0 };
        dayCatMap.set(cat, {
          amountBase: prevDayCat.amountBase + baseAmt,
          count: prevDayCat.count + 1,
        });

        const prevTripCat = tripCategoryMap.get(cat) ?? {
          amountBase: 0,
          count: 0,
        };
        tripCategoryMap.set(cat, {
          amountBase: prevTripCat.amountBase + baseAmt,
          count: prevTripCat.count + 1,
        });

        if (exp.status === 'settled_split') {
          if (exp.paidBy) {
            dayPaid.set(exp.paidBy, (dayPaid.get(exp.paidBy) ?? 0) + baseAmt);
            tripMemberPaid.set(
              exp.paidBy,
              (tripMemberPaid.get(exp.paidBy) ?? 0) + baseAmt
            );
          }
          for (const s of exp.breakdown?.splits ?? []) {
            dayOwed.set(
              s.userId,
              (dayOwed.get(s.userId) ?? 0) + s.owedBaseMinor
            );
            tripMemberOwed.set(
              s.userId,
              (tripMemberOwed.get(s.userId) ?? 0) + s.owedBaseMinor
            );
          }
        }
      }

      const allDayUserIds = new Set([
        ...activeMembers.map((m) => m.user_id),
        ...dayOwed.keys(),
        ...dayPaid.keys(),
      ]);

      const memberSpend = Array.from(allDayUserIds)
        .map((userId) => ({
          userId,
          owedBase: dayOwed.get(userId) ?? 0,
          paidBase: dayPaid.get(userId) ?? 0,
        }))
        .sort((a, b) => b.owedBase - a.owedBase || b.paidBase - a.paidBase);

      const categories = Array.from(dayCatMap.entries())
        .map(([category, v]) => ({ category, ...v }))
        .sort((a, b) => b.amountBase - a.amountBase);

      const foreignTotals = Array.from(foreignMap.entries()).map(
        ([currency, amount]) => ({ currency, amount })
      );

      return {
        date,
        dayNumber: spec.dayNumber,
        isPreTrip: spec.isPreTrip,
        expenses: dayExps,
        totalBase: dayTotal,
        pendingCount,
        foreignTotals,
        memberSpend,
        categories,
      };
    });

    const grandTotal = dayBuckets.reduce((sum, d) => sum + d.totalBase, 0);
    const tripDaysOnly = dayBuckets.filter((d) => !d.isPreTrip);
    const dayCount = tripDaysOnly.length;
    const memberCount = Math.max(1, activeMembers.length);

    const memberRankList =
      settlement && settlement.balances.length > 0
        ? [...settlement.balances]
            .map((b) => ({
              userId: b.userId,
              owedBase: b.totalOwedBase,
              paidBase: b.totalPaidBase,
            }))
            .sort((a, b) => b.owedBase - a.owedBase || b.paidBase - a.paidBase)
        : Array.from(
            new Set([
              ...activeMembers.map((m) => m.user_id),
              ...tripMemberOwed.keys(),
              ...tripMemberPaid.keys(),
            ])
          )
            .map((userId) => ({
              userId,
              owedBase: tripMemberOwed.get(userId) ?? 0,
              paidBase: tripMemberPaid.get(userId) ?? 0,
            }))
            .sort((a, b) => b.owedBase - a.owedBase || b.paidBase - a.paidBase);

    const catRankList = Array.from(tripCategoryMap.entries())
      .map(([category, v]) => ({ category, ...v }))
      .sort((a, b) => b.amountBase - a.amountBase);

    const peakPool = tripDaysOnly.length > 0 ? tripDaysOnly : dayBuckets;
    const peak =
      peakPool.length > 0
        ? peakPool.reduce((best, cur) =>
            cur.totalBase > best.totalBase ? cur : best
          )
        : null;

    return {
      groupExpenses: groupExps,
      privateExpenses: privExps,
      privateTotalBase: privTotal,
      days: dayBuckets,
      totalBase: grandTotal,
      pendingGroupCount: pendingCountTotal,
      pendingGroupBase: pendingBaseTotal,
      tripForeignTotals: Array.from(grandForeignMap.entries()).map(
        ([currency, amount]) => ({ currency, amount })
      ),
      avgPerDay: dayCount > 0 ? Math.round(grandTotal / dayCount) : 0,
      avgPerMember: Math.round(grandTotal / memberCount),
      peakDay: peak,
      biggestExpense: maxSingle,
      memberRanking: memberRankList,
      categoryRanking: catRankList,
    };
  }, [expenses, activeMembers, settlement, tripStartDate]);

  const maxDayTotal = Math.max(1, ...days.map((d) => d.totalBase));
  const maxMemberOwed = Math.max(1, ...memberRanking.map((m) => m.owedBase));
  const maxCategoryAmt = Math.max(
    1,
    ...categoryRanking.map((c) => c.amountBase)
  );
  const totalSettledOwed = Math.max(
    1,
    memberRanking.reduce((s, m) => s + m.owedBase, 0)
  );

  const totalSlides = 5;

  function goReplay(nextIdx: number, explicitDir?: 1 | -1) {
    const clamped = (nextIdx + totalSlides) % totalSlides;
    setReplayDir(explicitDir ?? (nextIdx >= replaySlide ? 1 : -1));
    setReplaySlide(clamped);
    replayElapsedRef.current = 0;
    setReplayProgress(0);
  }

  function cycleReplayDuration() {
    const curIdx = REPLAY_DURATION_OPTIONS.indexOf(
      replayDurationSec as (typeof REPLAY_DURATION_OPTIONS)[number]
    );
    const nextSec =
      REPLAY_DURATION_OPTIONS[(curIdx + 1) % REPLAY_DURATION_OPTIONS.length] ??
      10;
    setReplayDurationSec(nextSec);
    replayElapsedRef.current = 0;
    setReplayProgress(0);
  }

  useEffect(() => {
    if (
      scope !== 'replay' ||
      !replayAutoPlay ||
      replayDragging ||
      groupExpenses.length === 0
    ) {
      return;
    }
    let rafId = 0;
    let lastTs = performance.now();
    const durationMs = Math.max(1000, replayDurationSec * 1000);

    const tick = (now: number) => {
      const dt = document.hidden ? 0 : Math.min(200, Math.max(0, now - lastTs));
      lastTs = now;
      replayElapsedRef.current += dt;
      if (replayElapsedRef.current >= durationMs) {
        replayElapsedRef.current = 0;
        setReplayProgress(0);
        setReplayDir(1);
        setReplaySlide((prev) => (prev + 1) % totalSlides);
      } else {
        setReplayProgress(replayElapsedRef.current / durationMs);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [scope, replayAutoPlay, replayDragging, replayDurationSec, groupExpenses.length]);

  function handleReplayDragStart() {
    setReplayDragging(true);
    suppressStageClickRef.current = true;
  }

  function handleReplayDragEnd(
    _e: globalThis.MouseEvent | globalThis.TouchEvent | globalThis.PointerEvent,
    info: { offset: { x: number }; velocity: { x: number } }
  ) {
    setReplayDragging(false);
    const dx = info.offset.x;
    const vx = info.velocity.x;
    if (Math.abs(dx) >= 44 || (Math.abs(dx) >= 20 && Math.abs(vx) >= 350)) {
      if (dx < 0) {
        goReplay(replaySlide + 1, 1);
      } else {
        goReplay(replaySlide - 1, -1);
      }
    }
    window.setTimeout(() => {
      suppressStageClickRef.current = false;
    }, 260);
  }

  function handleReplayStageClick(e: MouseEvent<HTMLDivElement>) {
    if (suppressStageClickRef.current) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, input, select, textarea')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / Math.max(1, rect.width);
    if (ratio < 0.35) {
      goReplay(replaySlide - 1, -1);
    } else {
      goReplay(replaySlide + 1, 1);
    }
  }

  function handleReplayStageKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      goReplay(replaySlide - 1, -1);
    } else if (e.key === 'ArrowRight' || e.key === ' ') {
      e.preventDefault();
      goReplay(replaySlide + 1, 1);
    }
  }

  const textMain = elderFont ? 'text-base' : 'text-sm';
  const replayThemes = useMemo(() => {
    const base = isDark ? REPLAY_THEMES_DARK : REPLAY_THEMES_LIGHT;
    const peak = getAccentPeakReplayPalette(accentTheme, isDark);
    return base.map((t, idx) =>
      idx === 3
        ? {
            bg: peak.bgCss,
            orb1: peak.orb1Css,
            orb2: peak.orb2Css,
            orb3: peak.orb3Css,
            accent: peak.accent,
          }
        : t
    );
  }, [accentTheme, isDark]);
  const theme = replayThemes[replaySlide] ?? replayThemes[0]!;
  const topCategory = categoryRanking[0] ?? null;
  const topCatPct =
    topCategory && totalBase > 0
      ? Math.round((topCategory.amountBase / totalBase) * 100)
      : 0;
  const replayBgWords: [string, string] = (
    [
      ['REPLAY', `${days.filter((d) => !d.isPreTrip).length} DAYS`],
      ['TOP PICK', topCategory?.category ?? 'STYLE'],
      ['TRIP MVP', 'HERO'],
      [
        'PEAK DAY',
        peakDay
          ? peakDay.isPreTrip
            ? 'PRE-TRIP'
            : `DAY ${peakDay.dayNumber}`
          : 'HIGHLIGHT',
      ],
      ['MEMORIES', 'TOGETHER'],
    ] as Array<[string, string]>
  )[replaySlide] ?? ['REPLAY', 'JOURNEY'];

  const categoryPalette = useMemo(
    () => getAccentChartPalette(accentTheme, isDark),
    [accentTheme, isDark]
  );

  const categoryColorMap = new Map(
    categoryRanking.map((c, idx) => [
      c.category,
      categoryPalette[idx % categoryPalette.length]!,
    ])
  );

  async function handleShareReplay() {
    if (sharingSlide) return;
    setSharingSlide(true);
    setShareFeedback(null);
    try {
      const result = await renderReplaySlideImage({
        slideIndex: replaySlide,
        totalSlides,
        bgWords: replayBgWords,
        dark: isDark,
        accentTheme,
        totalBase,
        daysCount: days.filter((d) => !d.isPreTrip).length,
        expensesCount: groupExpenses.length,
        avgPerMember,
        avgPerDay,
        tripForeignTotals,
        topCategory,
        topCatPct,
        topCategories: categoryRanking.slice(0, 3).map((cat) => ({
          category: cat.category,
          amountBase: cat.amountBase,
          count: cat.count,
          pct:
            totalBase > 0
              ? Math.round((cat.amountBase / totalBase) * 100)
              : 0,
        })),
        topSpenderName: memberRanking[0]
          ? formatMemberLabel(
              memberRanking[0].userId,
              currentUserId,
              memberNameMap
            )
          : '無',
        topSpenderOwedBase: memberRanking[0]?.owedBase ?? 0,
        topMembers: memberRanking.slice(0, 3).map((m) => ({
          name: formatMemberLabel(m.userId, currentUserId, memberNameMap),
          owedBase: m.owedBase,
        })),
        peakDayLabel: peakDay
          ? peakDay.isPreTrip
            ? '行前準備'
            : `Day ${peakDay.dayNumber} · ${shortDateLabel(peakDay.date)}`
          : '尚無',
        peakDayTotalBase: peakDay?.totalBase ?? 0,
        peakDayCount: peakDay?.expenses.length ?? 0,
        biggestExpense: biggestExpense
          ? {
              title: biggestExpense.title,
              category: biggestExpense.category,
              baseAmount: biggestExpense.breakdown?.finalBaseTotalMinor ?? 0,
              foreignText:
                biggestExpense.currency !== 'TWD'
                  ? formatForeign(
                      biggestExpense.currency,
                      biggestExpense.breakdown?.netForeignMinor ??
                        biggestExpense.subtotalMinor
                    )
                  : '',
            }
          : null,
      });
      setImagePreview({
        pages: [result],
        title: `Replay 回顧 ${replaySlide + 1}/${totalSlides}`,
      });
    } catch {
      setShareFeedback('匯出失敗');
      onNotify?.('產生 Replay 圖卡失敗，請稍後再試');
      window.setTimeout(() => setShareFeedback(null), 2200);
    } finally {
      setSharingSlide(false);
    }
  }

  async function handleShareMyExpenses() {
    if (sharingMyExpenses) return;
    setSharingMyExpenses(true);
    try {
      const myName = memberNameMap.get(currentUserId) || '我';
      const pages = await renderMyExpensesCardImages({
        tripName: tripName?.trim() || '旅遊花費',
        userName: myName,
        totalBaseMinor: myAllTotalBase,
        dark: isDark,
        filenameBase: `${tripName?.trim() || 'kairos'}-我的消費.jpg`,
        rows: myAllExpenses.map((row) => ({
          title: row.exp.title,
          dateLabel: isExpensePreTrip(row.exp, tripStartDate)
            ? '行前'
            : (row.exp.spentAt || '').slice(5, 10),
          category: row.exp.category,
          currency: row.exp.currency,
          myBaseMinor: row.myOwedBase,
          isPersonal: row.isPersonal,
          items: row.myItems.map((it) => ({
            label: it.label,
            myForeignMinor: it.myForeignMinor,
            shareCount: it.shareCount,
          })),
        })),
      });
      setImagePreview({
        pages,
        title: '我的消費明細',
        subtitle:
          pages.length > 1
            ? `共 ${myAllExpenses.length} 筆 · 分為 ${pages.length} 張高畫質圖卡`
            : undefined,
      });
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : '產生消費明細圖卡失敗，請稍後再試'
      );
    } finally {
      setSharingMyExpenses(false);
    }
  }

  function renderGroupEmptyState(title: string, subtitle: string) {
    return (
      <div
        className="flex flex-col items-center rounded-3xl px-5 py-6 sm:py-7 text-center space-y-2.5"
        style={{
          background: 'var(--card)',
          border: '1px solid var(--border)',
        }}
      >
        <div
          className="flex h-12 w-12 items-center justify-center rounded-2xl"
          style={{
            background: 'var(--brand-soft)',
            color: 'var(--brand-text)',
          }}
        >
          <Sparkles className="h-6 w-6" />
        </div>
        <div className="space-y-1 max-w-xs">
          <p className="text-sm font-bold" style={{ color: 'var(--ink)' }}>
            {title}
          </p>
          <p
            className="text-xs leading-relaxed"
            style={{ color: 'var(--muted)' }}
          >
            {subtitle}
          </p>
        </div>
        {onGoToExpenses && (
          <button
            type="button"
            onClick={onGoToExpenses}
            className="btn-soft-brand mt-1 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full px-5 text-sm font-semibold transition active:scale-[0.98] cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>開始記一筆</span>
          </button>
        )}
      </div>
    );
  }

  const categoryChartSummary =
    categoryRanking.length > 0 && totalBase > 0
      ? `分類比例：${categoryRanking
          .map(
            (c) =>
              `${c.category} ${Math.round((c.amountBase / totalBase) * 100)}%`
          )
          .join('、')}`
      : '尚無分類資料';

  const dailyChartSummary =
    days.length > 0
      ? `每日花費趨勢共 ${days.length} 個時段，最高單日 ${peakDay ? formatTwd(peakDay.totalBase) : 'NT$0'}`
      : '尚無每日花費資料';

  const memberChartSummary =
    memberRanking.length > 0
      ? `成員花費排行共 ${memberRanking.length} 位成員`
      : '尚無成員花費資料';

  const slideMotionTransition = {
    duration: reducedMotion ? 0.01 : 0.28,
    ease: APPLE_EASE,
  };

  const replayWatermarkVariants = {
    enter: (dir: number) =>
      reducedMotion ? { opacity: 0 } : { opacity: 0, x: dir * 24 },
    center: reducedMotion ? { opacity: 1 } : { opacity: 1, x: 0 },
    exit: (dir: number) =>
      reducedMotion ? { opacity: 0 } : { opacity: 0, x: -dir * 24 },
  };

  const replaySlideVariants = {
    enter: (dir: number) =>
      reducedMotion
        ? { opacity: 0 }
        : { opacity: 0, x: dir * 64, scale: 0.985 },
    center: reducedMotion
      ? { opacity: 1 }
      : { opacity: 1, x: 0, scale: 1 },
    exit: (dir: number) =>
      reducedMotion
        ? { opacity: 0 }
        : { opacity: 0, x: -dir * 96, scale: 0.985 },
  };

  const replaySlideMotionProps = {
    custom: replayDir,
    variants: replaySlideVariants,
    initial: 'enter' as const,
    animate: 'center' as const,
    exit: 'exit' as const,
    transition: slideMotionTransition,
    drag: reducedMotion ? (false as const) : ('x' as const),
    dragConstraints: { left: 0, right: 0 },
    dragElastic: 0.45,
    dragDirectionLock: true,
    dragMomentum: false,
    onDragStart: handleReplayDragStart,
    onDragEnd: handleReplayDragEnd,
  };

  return (
    <div className="space-y-3.5 sm:space-y-4">
      {/* Sleek Apple Underline Sub-Tab Strip */}
      <div
        role="tablist"
        aria-label="花費回顧視角"
        className="grid grid-cols-3 border-b text-xs font-semibold md:flex md:items-center md:gap-7"
        style={{ borderColor: 'var(--border)' }}
      >
        {(
          [
            { id: 'replay', label: 'Replay' },
            { id: 'trip', label: '整趟總覽' },
            { id: 'mine', label: '我的消費' },
          ] as const
        ).map((tab) => {
          const active = scope === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setScope(tab.id)}
              className="relative flex h-10 items-center justify-center px-2 transition-colors cursor-pointer md:px-1"
              style={{ color: active ? 'var(--brand-text)' : 'var(--muted)' }}
            >
              <span>{tab.label}</span>
              {active && (
                <motion.span
                  layoutId="review-scope-underline"
                  transition={reducedMotion ? { duration: 0.01 } : RAIL_SPRING}
                  className="pointer-events-none absolute inset-x-3 -bottom-px h-[2px] rounded-full md:inset-x-0"
                  style={{ background: 'var(--brand-fill)' }}
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Active Tab Content + Discreet Private Spend Note (wrapped to prevent space-y margin jump on height exit) */}
      <div>
      {/* Tab 1: Replay Story Stage (100% exclusive horizontal swipe ownership) */}
      {scope === 'replay' && (
        <motion.div
          key="review-replay"
          role="tabpanel"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{
            duration: reducedMotion ? 0.01 : 0.14,
            ease: APPLE_EASE,
          }}
        >
            {groupExpenses.length === 0 ? (
              renderGroupEmptyState(
                '尚無團體消費可製作 Replay',
                privateExpenses.length > 0
                  ? '你已有個人私帳紀錄，可切至「我的消費」查看；開始記錄團體消費後會自動生成旅程 Replay。'
                  : '開始記帳後，這裡會自動生成旅程 Replay 與每日花費統計。'
              )
            ) : (
              <div className="mx-auto w-full max-w-xl space-y-2">
                {/* External Replay Controls Above Card */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setReplayAutoPlay((v) => !v)}
                      aria-label={
                        replayAutoPlay ? '暫停自動輪轉' : '開始自動輪轉'
                      }
                      className="relative inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                      style={
                        replayAutoPlay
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
                      {replayAutoPlay ? (
                        <Pause className="h-3.5 w-3.5" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      <span>{replayAutoPlay ? '自動輪轉' : '已暫停'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={cycleReplayDuration}
                      aria-label="切換每頁停留時間"
                      className="relative inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold tabular-nums transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                      style={{
                        background: 'var(--subtle)',
                        color: 'var(--ink)',
                      }}
                    >
                      <Clock
                        className="h-3.5 w-3.5"
                        style={{ color: 'var(--muted)' }}
                      />
                      <span>{replayDurationSec}s</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleShareReplay()}
                    disabled={sharingSlide}
                    aria-label="分享這張 Replay 圖片"
                    className="relative inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition active:scale-95 disabled:opacity-60 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                    style={{
                      background: 'var(--subtle)',
                      color: 'var(--ink)',
                    }}
                  >
                    {sharingSlide ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : shareFeedback ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Share className="h-3.5 w-3.5" />
                    )}
                    <span>{shareFeedback ?? '分享圖片'}</span>
                  </button>
                </div>

                <div
                  data-no-swipe="true"
                  role="region"
                  tabIndex={0}
                  aria-label="旅程 Replay 回顧，可左右滑動或點按左右側切換卡片"
                  onClick={handleReplayStageClick}
                  onKeyDown={handleReplayStageKeyDown}
                  className={`replay-stage ${isDark ? '' : 'replay-stage-light'} min-h-[clamp(355px,calc(100dvh-21.5rem-env(safe-area-inset-top)),475px)] sm:min-h-[480px] p-4 sm:p-6 text-white flex flex-col justify-between cursor-pointer select-none`}
                >
                  {/* Crossfading rounded background & aurora layers (zero 1-frame snap) */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 overflow-hidden rounded-[28px]"
                    style={{ clipPath: 'inset(0 round 28px)' }}
                  >
                    {replayThemes.map((t, idx) => (
                      <div
                        key={idx}
                        className="absolute inset-0 transition-opacity duration-500 ease-out"
                        style={{
                          background: t.bg,
                          opacity: idx === replaySlide ? 1 : 0,
                        }}
                      />
                    ))}
                    <AnimatePresence initial={false}>
                      <motion.div
                        key={`replay-orbs-${isDark ? 'd' : 'l'}-${replaySlide}`}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{
                          duration: reducedMotion ? 0.01 : 0.4,
                          ease: APPLE_EASE,
                        }}
                        className="absolute inset-0"
                      >
                        <span
                          className="replay-orb-1"
                          style={{ background: theme.orb1 }}
                        />
                        <span
                          className="replay-orb-2"
                          style={{ background: theme.orb2 }}
                        />
                        <span
                          className="replay-orb-3"
                          style={{ background: theme.orb3 }}
                        />
                      </motion.div>
                    </AnimatePresence>
                  </div>

                  {/* Ambient Blended Background Typography (subtle top framing + prominent clear bottom showcase) */}
                  <AnimatePresence
                    mode="popLayout"
                    initial={false}
                    custom={replayDir}
                  >
                    <motion.div
                      key={`replay-bg-${replaySlide}`}
                      custom={replayDir}
                      variants={replayWatermarkVariants}
                      initial="enter"
                      animate="center"
                      exit="exit"
                      transition={slideMotionTransition}
                      aria-hidden="true"
                      className="replay-watermark pointer-events-none absolute inset-0 z-[1] flex flex-col justify-between overflow-hidden px-4 sm:px-5 pt-14 sm:pt-[4.5rem] pb-2.5 sm:pb-4"
                    >
                      <span className="-ml-1.5 sm:-ml-2 text-[3.25rem] sm:text-[5rem] font-black uppercase leading-[0.86] tracking-[-0.05em] whitespace-nowrap opacity-55">
                        {replayBgWords[0]}
                      </span>
                      <span className="self-end -mr-1.5 sm:-mr-2 text-[3.5rem] sm:text-[5rem] font-black uppercase leading-[0.86] tracking-[-0.04em] whitespace-nowrap opacity-95">
                        {replayBgWords[1]}
                      </span>
                    </motion.div>
                  </AnimatePresence>

                  {/* Top Replay Story Progress Bars (wrapped in 32px+ py-3 hit buttons) + Label */}
                  <div className="relative z-10 space-y-1">
                    <div className="-my-2 grid grid-cols-5 gap-1.5">
                      {Array.from({ length: totalSlides }).map((_, idx) => {
                        const pct =
                          idx < replaySlide
                            ? 100
                            : idx === replaySlide
                              ? replayAutoPlay || replayProgress > 0
                                ? Math.min(100, Math.max(0, replayProgress * 100))
                                : 100
                              : 0;
                        return (
                          <button
                            key={idx}
                            type="button"
                            aria-label={`切換至第 ${idx + 1} 張回顧`}
                            aria-current={idx === replaySlide ? 'step' : undefined}
                            onClick={(e) => {
                              e.stopPropagation();
                              goReplay(idx);
                            }}
                            className="group flex min-h-[32px] w-full items-center py-3 focus:outline-none cursor-pointer"
                          >
                            <span className="block h-1.5 w-full overflow-hidden rounded-full bg-white/25 transition-opacity group-hover:opacity-85">
                              <span
                                className="block h-full rounded-full bg-white"
                                style={{
                                  width: `${pct}%`,
                                  opacity: idx <= replaySlide ? 1 : 0,
                                }}
                              />
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] font-bold tracking-[0.16em] uppercase text-white/75">
                      <span className="inline-flex items-center gap-1.5">
                        <Sparkles
                          className="h-3.5 w-3.5"
                          style={{ color: theme.accent }}
                        />
                        TRIP REPLAY
                      </span>
                      <span className="tabular-nums text-white/70">
                        {replaySlide + 1} / {totalSlides}
                      </span>
                    </div>
                  </div>

                  {/* Overlapping PopLayout Slide Stage — Balanced Optical Center Above Clear Bottom Watermark Band */}
                  <div className="relative z-10 mt-2 flex flex-1 flex-col">
                    <AnimatePresence
                      mode="popLayout"
                      initial={false}
                      custom={replayDir}
                    >
                      {replaySlide === 0 && (
                        <motion.div
                          key="replay-0"
                          {...replaySlideMotionProps}
                          className="flex flex-1 w-full flex-col justify-center gap-5 sm:gap-6 pt-2 pb-13 sm:pb-18"
                        >
                          <div className="space-y-2">
                            <p
                              className="text-xs font-bold tracking-widest uppercase"
                              style={{ color: theme.accent }}
                            >
                              這趟旅程我們一共花了
                            </p>
                            <p className="text-[clamp(2.35rem,10vw,3.6rem)] font-black tracking-[-0.03em] tabular-nums leading-[1.02] break-words">
                              {formatTwd(totalBase)}
                            </p>
                            {tripForeignTotals.length > 0 && (
                              <p className="text-sm sm:text-base font-bold text-white/80 tabular-nums">
                                {tripForeignTotals
                                  .map((ft) => formatForeign(ft.currency, ft.amount))
                                  .join('  ·  ')}
                              </p>
                            )}
                          </div>

                          {/* Open Editorial Hairline Metric Strip (Apple Music Replay style — no outer box) */}
                          <div
                            className={`border-t border-white/20 pt-3.5 sm:pt-4 tabular-nums ${
                              elderFont
                                ? 'grid grid-cols-2 gap-x-4 gap-y-3'
                                : 'grid grid-cols-[minmax(0,0.78fr)_minmax(0,0.78fr)_minmax(0,1.44fr)] gap-3 sm:gap-5'
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="text-[11px] font-semibold tracking-wide text-white/65 truncate">
                                旅程天數
                              </p>
                              <p className="mt-0.5 text-[clamp(1.05rem,4vw,1.35rem)] font-black leading-tight truncate">
                                {days.filter((d) => !d.isPreTrip).length} 天
                              </p>
                            </div>
                            <div className="min-w-0">
                              <p className="text-[11px] font-semibold tracking-wide text-white/65 truncate">
                                總筆數
                              </p>
                              <p className="mt-0.5 text-[clamp(1.05rem,4vw,1.35rem)] font-black leading-tight truncate">
                                {groupExpenses.length} 筆
                              </p>
                            </div>
                            <div
                              className={`min-w-0 ${
                                elderFont ? 'col-span-2' : ''
                              }`}
                            >
                              <p className="text-[11px] font-semibold tracking-wide text-white/65 truncate">
                                每人平均
                              </p>
                              <p className="mt-0.5 text-[clamp(1.05rem,4vw,1.35rem)] font-black leading-tight truncate">
                                {formatTwd(avgPerMember)}
                              </p>
                            </div>
                          </div>
                        </motion.div>
                      )}

                      {replaySlide === 1 && (
                        <motion.div
                          key="replay-1"
                          {...replaySlideMotionProps}
                          className="flex flex-1 w-full flex-col justify-center gap-4 sm:gap-5 pt-2 pb-13 sm:pb-18"
                        >
                          <div className="space-y-1">
                            <p
                              className="text-xs font-bold tracking-widest uppercase"
                              style={{ color: theme.accent }}
                            >
                              最愛花錢的分類冠軍
                            </p>
                            <div className="flex flex-wrap items-baseline gap-2.5">
                              <p className="text-[clamp(2.05rem,8.8vw,2.95rem)] font-black tracking-tight leading-none">
                                {topCategory?.category ?? '尚無'}
                              </p>
                              <span
                                className="text-[clamp(1.35rem,5.4vw,1.95rem)] font-black tabular-nums leading-none"
                                style={{ color: theme.accent }}
                              >
                                {topCatPct}%
                              </span>
                            </div>
                            {topCategory && (
                              <p className="text-xs sm:text-sm font-semibold text-white/80 tabular-nums">
                                共 {topCategory.count} 筆 ·{' '}
                                {formatTwd(topCategory.amountBase)}
                              </p>
                            )}
                          </div>

                          {/* Open Proportional Bar Chart Directly on Poster Canvas */}
                          <div className="space-y-2.5 sm:space-y-3 border-t border-white/18 pt-3 sm:pt-3.5">
                            {categoryRanking.slice(0, 3).map((cat, idx) => {
                              const pct =
                                totalBase > 0
                                  ? Math.round((cat.amountBase / totalBase) * 100)
                                  : 0;
                              const isFirst = idx === 0;
                              return (
                                <div key={cat.category} className="space-y-1">
                                  <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
                                    <span className="inline-flex min-w-0 items-baseline gap-2">
                                      <span
                                        className="w-5 shrink-0 font-black"
                                        style={
                                          isFirst
                                            ? { color: theme.accent }
                                            : undefined
                                        }
                                      >
                                        {String(idx + 1).padStart(2, '0')}
                                      </span>
                                      <span
                                        className={`truncate ${
                                          isFirst
                                            ? 'text-sm font-black text-white'
                                            : 'font-bold text-white/85'
                                        }`}
                                      >
                                        {cat.category}
                                      </span>
                                      <span className="shrink-0 text-[11px] font-medium text-white/60">
                                        {cat.count} 筆
                                      </span>
                                    </span>
                                    <span
                                      className={`shrink-0 ${
                                        isFirst
                                          ? 'font-black text-white'
                                          : 'font-bold text-white/80'
                                      }`}
                                    >
                                      {formatTwd(cat.amountBase)} · {pct}%
                                    </span>
                                  </div>
                                  <div
                                    role="meter"
                                    aria-label={`${cat.category} 佔比`}
                                    aria-valuenow={pct}
                                    aria-valuemin={0}
                                    aria-valuemax={100}
                                    className="h-1.5 w-full overflow-hidden rounded-full bg-white/15"
                                  >
                                    <motion.div
                                      initial={{ width: 0 }}
                                      animate={{
                                        width: `${Math.max(8, pct)}%`,
                                      }}
                                      transition={{
                                        duration: reducedMotion ? 0.01 : 0.55,
                                        delay: reducedMotion ? 0 : idx * 0.08,
                                        ease: APPLE_EASE,
                                      }}
                                      className={`h-full rounded-full ${
                                        isFirst ? 'bg-white' : 'bg-white/55'
                                      }`}
                                    />
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </motion.div>
                      )}

                      {replaySlide === 2 && (
                        <motion.div
                          key="replay-2"
                          {...replaySlideMotionProps}
                          className="flex flex-1 w-full flex-col justify-center gap-4 sm:gap-5 pt-2 pb-13 sm:pb-18"
                        >
                          <div className="space-y-2.5">
                            <p
                              className="inline-flex items-center gap-1.5 text-xs font-bold tracking-widest uppercase"
                              style={{ color: theme.accent }}
                            >
                              <Crown className="h-3.5 w-3.5" />
                              全團消費 MVP
                            </p>
                            {memberRanking[0] && (
                              <div className="flex items-center gap-3.5">
                                <div className="rounded-full p-1 ring-2 ring-white/50">
                                  <MemberAvatar
                                    name={
                                      memberNameMap.get(memberRanking[0].userId) ||
                                      '員'
                                    }
                                    avatar={memberAvatarMap.get(
                                      memberRanking[0].userId
                                    )}
                                    userId={memberRanking[0].userId}
                                    size="lg"
                                  />
                                </div>
                                <div className="min-w-0 space-y-0.5">
                                  <p className="truncate text-[clamp(1.8rem,7.4vw,2.5rem)] font-black tracking-tight leading-tight">
                                    {formatMemberLabel(
                                      memberRanking[0].userId,
                                      currentUserId,
                                      memberNameMap
                                    )}
                                  </p>
                                  <p className="text-sm sm:text-base font-extrabold text-white/85 tabular-nums">
                                    實際消費 {formatTwd(memberRanking[0].owedBase)}
                                  </p>
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Open Runners-Up Podium (#2 & #3 only — no duplicate #1 row, no outer box) */}
                          {memberRanking.length > 1 && (
                            <div className="divide-y divide-white/15 border-t border-white/18 tabular-nums">
                              {memberRanking.slice(1, 3).map((m, idx) => (
                                <div
                                  key={m.userId}
                                  className="flex items-center justify-between gap-3 py-2.5 text-xs sm:text-sm"
                                >
                                  <span className="inline-flex items-center gap-2.5 min-w-0">
                                    <span className="w-5 font-black text-white/60">
                                      {String(idx + 2).padStart(2, '0')}
                                    </span>
                                    <MemberAvatar
                                      name={memberNameMap.get(m.userId) || '員'}
                                      avatar={memberAvatarMap.get(m.userId)}
                                      userId={m.userId}
                                      size="sm"
                                    />
                                    <span className="truncate font-bold text-white/90">
                                      {formatMemberLabel(
                                        m.userId,
                                        currentUserId,
                                        memberNameMap
                                      )}
                                    </span>
                                  </span>
                                  <span className="shrink-0 font-extrabold text-white/90">
                                    {formatTwd(m.owedBase)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </motion.div>
                      )}

                      {replaySlide === 3 && (
                        <motion.div
                          key="replay-3"
                          {...replaySlideMotionProps}
                          className="flex flex-1 w-full flex-col justify-center gap-4 sm:gap-5 pt-2 pb-13 sm:pb-18"
                        >
                          <div className="space-y-1.5">
                            <p
                              className="inline-flex items-center gap-1.5 text-xs font-bold tracking-widest uppercase"
                              style={{ color: theme.accent }}
                            >
                              <Flame className="h-3.5 w-3.5" />
                              全場最高潮的一天
                            </p>
                            {peakDay && (
                              <>
                                <p className="text-[clamp(1.95rem,8.4vw,2.85rem)] font-black tracking-tight leading-tight tabular-nums">
                                  {peakDay.isPreTrip
                                    ? '行前準備 · '
                                    : `Day ${peakDay.dayNumber} · `}
                                  {shortDateLabel(peakDay.date)}
                                </p>
                                <p className="text-sm sm:text-base font-bold text-white/85 tabular-nums">
                                  單日花費 {formatTwd(peakDay.totalBase)} · 共{' '}
                                  {peakDay.expenses.length} 筆
                                </p>
                              </>
                            )}
                          </div>

                          {/* Editorial Left-Rule Highlight for Single Biggest Expense (no 4-sided box) */}
                          {biggestExpense && (
                            <div
                              className="border-l-[3px] pl-3.5 sm:pl-4 space-y-1 text-left"
                              style={{ borderColor: theme.accent }}
                            >
                              <p className="text-[11px] font-bold tracking-wide text-white/70">
                                單筆最大手筆 · {biggestExpense.category}
                              </p>
                              <p className="truncate text-lg sm:text-xl font-black leading-snug">
                                {biggestExpense.title}
                              </p>
                              <div className="flex flex-wrap items-baseline gap-2.5 tabular-nums">
                                <span className="text-base sm:text-lg font-black text-white">
                                  {formatTwd(
                                    biggestExpense.breakdown?.finalBaseTotalMinor ??
                                      0
                                  )}
                                </span>
                                {biggestExpense.currency !== 'TWD' && (
                                  <span className="text-xs sm:text-sm font-bold text-white/70">
                                    {formatForeign(
                                      biggestExpense.currency,
                                      biggestExpense.breakdown?.netForeignMinor ??
                                        biggestExpense.subtotalMinor
                                    )}
                                  </span>
                                )}
                              </div>
                            </div>
                          )}
                        </motion.div>
                      )}

                      {replaySlide === 4 && (
                        <motion.div
                          key="replay-4"
                          {...replaySlideMotionProps}
                          className="flex flex-1 w-full flex-col justify-center gap-3.5 sm:gap-4 pt-2 pb-13 sm:pb-18"
                        >
                          <div className="space-y-1">
                            <p
                              className="text-xs font-bold tracking-widest uppercase"
                              style={{ color: theme.accent }}
                            >
                              旅程精華總結
                            </p>
                            <p className="text-[clamp(1.6rem,6.6vw,2.25rem)] font-black tracking-tight leading-snug">
                              每一筆回憶
                              <br />
                              都算得清清楚楚
                            </p>
                          </div>

                          {/* Apple Music Replay Year-End Summary Sheet (open full-width hairline rows — zero 2x2 grid boxes) */}
                          <dl className="divide-y divide-white/18 border-y border-white/18 tabular-nums">
                            <div className="flex items-baseline justify-between gap-3 py-2 sm:py-2.5">
                              <dt className="text-xs font-semibold text-white/70">
                                全團總花費
                              </dt>
                              <dd className="text-sm sm:text-base font-black">
                                {formatTwd(totalBase)}
                              </dd>
                            </div>
                            <div className="flex items-baseline justify-between gap-3 py-2 sm:py-2.5">
                              <dt className="text-xs font-semibold text-white/70">
                                冠軍分類
                              </dt>
                              <dd className="truncate text-sm sm:text-base font-black">
                                {topCategory
                                  ? `${topCategory.category} · ${topCatPct}%`
                                  : '無'}
                              </dd>
                            </div>
                            <div className="flex items-baseline justify-between gap-3 py-2 sm:py-2.5">
                              <dt className="text-xs font-semibold text-white/70">
                                消費 MVP
                              </dt>
                              <dd className="truncate text-sm sm:text-base font-black">
                                {memberRanking[0]
                                  ? formatMemberLabel(
                                      memberRanking[0].userId,
                                      currentUserId,
                                      memberNameMap
                                    )
                                  : '無'}
                              </dd>
                            </div>
                            <div className="flex items-baseline justify-between gap-3 py-2 sm:py-2.5">
                              <dt className="text-xs font-semibold text-white/70">
                                平均每日
                              </dt>
                              <dd className="text-sm sm:text-base font-black">
                                {formatTwd(avgPerDay)}
                              </dd>
                            </div>
                          </dl>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>

                {/* Subtle Swipe / Tap Hint Outside Card */}
                <p
                  className="pt-0.5 text-center text-xs font-medium tracking-wide"
                  style={{ color: 'var(--muted)' }}
                >
                  左右滑動或點按兩側切換
                </p>
              </div>
            )}
          </motion.div>
        )}

        {/* Tab 2: Full Trip Overview */}
        {scope === 'trip' && (
          <motion.div
            key="review-trip"
            role="tabpanel"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{
              duration: reducedMotion ? 0.01 : 0.14,
              ease: APPLE_EASE,
            }}
          >
            {groupExpenses.length === 0 ? (
              renderGroupEmptyState(
                '尚無團體消費總覽',
                privateExpenses.length > 0
                  ? '目前僅有個人私帳紀錄，可切至「我的消費」瀏覽；新增團體消費後這裡會顯示每日趨勢與分類統計。'
                  : '開始記帳後，這裡會自動整理整趟旅程的每日花費與成員統計。'
              )
            ) : (
              <div className="space-y-3.5 sm:space-y-4">
                {/* Signature Hero Overview Card */}
                <section className="colored-hero-card relative overflow-hidden rounded-[28px] p-4 sm:p-5 text-white space-y-3.5 sm:space-y-4">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-16 -right-12 h-48 w-48 rounded-full opacity-30 blur-3xl"
                  style={{
                    background:
                      'radial-gradient(circle, color-mix(in srgb, var(--brand) 52%, #ffffff) 0%, transparent 70%)',
                  }}
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-16 -left-10 h-44 w-44 rounded-full opacity-25 blur-3xl"
                  style={{
                    background:
                      'radial-gradient(circle, rgba(255, 255, 255, 0.34) 0%, transparent 70%)',
                  }}
                />

                <div className="relative z-10 flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1.5">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold tracking-wide text-white/95">
                      <TrendingUp className="h-3.5 w-3.5" />
                      整趟總覽 · {days.filter((d) => !d.isPreTrip).length} 天 ·{' '}
                      {groupExpenses.length} 筆
                    </span>
                    <p
                      className={`${
                        elderFont
                          ? 'text-4xl sm:text-5xl'
                          : 'text-3xl sm:text-4xl'
                      } font-black tracking-tight tabular-nums leading-tight text-white`}
                    >
                      {formatTwd(totalBase)}
                    </p>
                    {pendingGroupCount > 0 && (
                      <p className="text-xs font-semibold text-white/85 tabular-nums">
                        含 {pendingGroupCount} 筆待分帳或未歸入結算（{formatTwd(pendingGroupBase)}）
                      </p>
                    )}
                  </div>

                  {tripForeignTotals.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 tabular-nums">
                      {tripForeignTotals.map((ft) => (
                        <span
                          key={ft.currency}
                          className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-white backdrop-blur-md"
                        >
                          {formatForeign(ft.currency, ft.amount)}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="relative z-10 grid grid-cols-2 sm:grid-cols-3 gap-2.5 tabular-nums">
                  <div className="min-w-0 rounded-2xl bg-white/12 p-3 backdrop-blur-md border border-white/15">
                    <p className="text-[11px] text-white/90">平均每日</p>
                    <p className="mt-0.5 text-[clamp(0.95rem,4vw,1.125rem)] font-extrabold leading-tight text-white whitespace-nowrap">
                      {formatTwd(avgPerDay)}
                    </p>
                  </div>
                  <div className="min-w-0 rounded-2xl bg-white/12 p-3 backdrop-blur-md border border-white/15">
                    <p className="text-[11px] text-white/90">
                      每人平均 · {activeMembers.length} 人
                    </p>
                    <p className="mt-0.5 text-[clamp(0.95rem,4vw,1.125rem)] font-extrabold leading-tight text-white whitespace-nowrap">
                      {formatTwd(avgPerMember)}
                    </p>
                  </div>
                  <div className="col-span-2 sm:col-span-1 min-w-0 rounded-2xl bg-white/14 p-3 backdrop-blur-md border border-white/20 flex items-center justify-between gap-2 sm:block">
                    <div className="min-w-0">
                      <p className="inline-flex items-center gap-1 text-[11px] text-white font-semibold">
                        <Flame className="h-3 w-3 shrink-0" />
                        花費最高日
                      </p>
                      {peakDay && (
                        <p className="mt-0.5 text-[11px] text-white/90 sm:hidden">
                          {peakDay.isPreTrip
                            ? '行前準備'
                            : `Day ${peakDay.dayNumber} · ${shortDateLabel(peakDay.date)}`}
                        </p>
                      )}
                    </div>
                    <p className="sm:mt-0.5 text-[clamp(1rem,4.2vw,1.125rem)] font-extrabold leading-tight text-white whitespace-nowrap shrink-0">
                      {peakDay ? formatTwd(peakDay.totalBase) : 'NT$0'}
                    </p>
                    {peakDay && (
                      <p className="hidden sm:block text-[11px] text-white/90">
                        {peakDay.isPreTrip
                          ? '行前準備'
                          : `Day ${peakDay.dayNumber} · ${shortDateLabel(peakDay.date)}`}
                      </p>
                    )}
                  </div>
                </div>
              </section>

              <div className="grid grid-cols-1 gap-3.5 sm:gap-5 lg:grid-cols-12 xl:gap-7 2xl:gap-9 min-[2400px]:gap-12 lg:items-start">
                {/* Left: Interactive Daily Spending Bars (Tap any day to view & open expenses!) */}
                <section
                  className="rounded-3xl p-4 sm:p-5 2xl:p-6 space-y-3 lg:col-span-7 min-[2200px]:col-span-5 shadow-xs"
                  style={{
                    background: 'var(--card)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="flex h-7 w-7 items-center justify-center rounded-xl"
                        style={{
                          background: 'var(--brand-soft)',
                          color: 'var(--brand-text)',
                        }}
                      >
                        <BarChart3 className="h-4 w-4" />
                      </span>
                      <h3 className="text-sm font-bold">每日花費趨勢</h3>
                    </div>
                    <span className="text-xs" style={{ color: 'var(--muted)' }}>
                      點任一天看明細
                    </span>
                  </div>

                  <div
                    role="img"
                    aria-label={dailyChartSummary}
                    className="sr-only"
                  />

                  <div className="space-y-2">
                    {days.map((d, idx) => {
                      const pct = Math.max(
                        5,
                        Math.round((d.totalBase / maxDayTotal) * 100)
                      );
                      const isPeak = peakDay?.date === d.date && days.length > 1;
                      const isExpanded = expandedDayDates.has(d.date);
                      const dayLabel = d.isPreTrip
                        ? '行前準備'
                        : `Day ${d.dayNumber} ${shortDateLabel(d.date)}`;

                      return (
                        <div
                          key={d.date}
                          className="overflow-hidden rounded-2xl transition-colors"
                          style={{
                            background: isExpanded
                              ? 'var(--subtle)'
                              : 'transparent',
                          }}
                        >
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() => {
                              setExpandedDayDates((prev) => {
                                const next = new Set(prev);
                                if (next.has(d.date)) next.delete(d.date);
                                else next.add(d.date);
                                return next;
                              });
                            }}
                            className="w-full min-h-[44px] space-y-2 rounded-2xl p-2.5 text-left transition active:opacity-80 cursor-pointer"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="inline-flex items-center gap-1.5 font-semibold min-w-0">
                                <span
                                  className="inline-flex h-5 items-center rounded-md px-1.5 text-[11px] font-bold tabular-nums"
                                  style={{
                                    background: isPeak
                                      ? 'var(--brand-soft)'
                                      : isExpanded
                                        ? 'var(--card)'
                                        : 'var(--subtle)',
                                    color: isPeak
                                      ? 'var(--brand-text)'
                                      : 'var(--muted)',
                                  }}
                                >
                                  {d.isPreTrip ? '行前' : `D${d.dayNumber}`}
                                </span>
                                <span className="truncate">
                                  {shortDateLabel(d.date)}
                                </span>
                                {isPeak && (
                                  <span
                                    className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-bold text-white"
                                    style={{
                                      background: 'var(--brand-fill)',
                                      color: '#ffffff',
                                    }}
                                  >
                                    <Flame className="h-3 w-3" />
                                    最高
                                  </span>
                                )}
                              </span>
                              <span className="inline-flex shrink-0 items-center gap-1.5 font-bold tabular-nums">
                                <span>{formatTwd(d.totalBase)}</span>
                                <span
                                  className="font-normal"
                                  style={{ color: 'var(--muted)' }}
                                >
                                  · {d.expenses.length} 筆
                                </span>
                                <ChevronRight
                                  className={`h-4 w-4 transition-transform duration-200 ${
                                    isExpanded ? 'rotate-90' : ''
                                  }`}
                                  style={{ color: 'var(--muted)' }}
                                />
                              </span>
                            </div>
                            <div
                              role="meter"
                              aria-label={`${dayLabel} 花費 ${formatTwd(d.totalBase)}`}
                              aria-valuenow={pct}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              className="h-2.5 w-full overflow-hidden rounded-full"
                              style={{
                                background: isExpanded
                                  ? 'var(--card)'
                                  : 'var(--subtle)',
                              }}
                            >
                              <motion.div
                                initial={{ width: 0 }}
                                animate={{ width: `${pct}%` }}
                                transition={{
                                  duration: reducedMotion ? 0.01 : 0.45,
                                  delay: reducedMotion
                                    ? 0
                                    : Math.min(idx * 0.04, 0.25),
                                  ease: APPLE_EASE,
                                }}
                                className="h-full rounded-full"
                                style={{
                                  background: isPeak
                                    ? 'linear-gradient(90deg, var(--hero-from), var(--brand-fill), var(--brand))'
                                    : isDark
                                      ? 'color-mix(in srgb, var(--brand) 42%, var(--subtle))'
                                      : 'color-mix(in srgb, var(--brand-fill) 42%, var(--subtle))',
                                  boxShadow: isPeak
                                    ? '0 0 10px -2px color-mix(in srgb, var(--brand) 48%, transparent)'
                                    : undefined,
                                }}
                              />
                            </div>
                          </button>

                          <AnimatePresence initial={false}>
                            {isExpanded && (
                              <motion.div
                                initial={{ height: 0, opacity: 0 }}
                                animate={{ height: 'auto', opacity: 1 }}
                                exit={{ height: 0, opacity: 0 }}
                                transition={{
                                  duration: reducedMotion ? 0.01 : 0.2,
                                  ease: APPLE_EASE,
                                }}
                                className="overflow-hidden"
                              >
                                <div
                                  className="space-y-1.5 border-t px-2.5 pb-2.5 pt-2"
                                  style={{ borderColor: 'var(--border)' }}
                                >
                                  {d.expenses.map((exp) => {
                                    const baseAmt =
                                      exp.breakdown?.finalBaseTotalMinor ?? 0;
                                    const foreignAmt =
                                      exp.breakdown?.netForeignMinor ??
                                      exp.subtotalMinor;
                                    return (
                                      <button
                                        key={exp.id}
                                        type="button"
                                        onClick={() => onSelectExpense(exp)}
                                        className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition active:opacity-80 cursor-pointer"
                                        style={{
                                          background: 'var(--card)',
                                          border: '1px solid var(--border)',
                                        }}
                                      >
                                        <div className="min-w-0 flex-1 space-y-0.5">
                                          <p
                                            className={`truncate font-semibold ${textMain}`}
                                          >
                                            {exp.title}
                                          </p>
                                          <p
                                            className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums"
                                            style={{ color: 'var(--muted)' }}
                                          >
                                            <span>
                                              {formatTimeOnly(exp.spentAt)}
                                            </span>
                                            <span>·</span>
                                            <span>{exp.category}</span>
                                            {exp.paidBy && (
                                              <>
                                                <span>·</span>
                                                <span>
                                                  {formatMemberLabel(
                                                    exp.paidBy,
                                                    currentUserId,
                                                    memberNameMap
                                                  )}{' '}
                                                  付
                                                </span>
                                              </>
                                            )}
                                          </p>
                                        </div>
                                        <div className="flex shrink-0 items-center gap-1.5 text-right tabular-nums">
                                          <div>
                                            <p className="text-xs font-bold">
                                              {formatTwd(baseAmt)}
                                            </p>
                                            {exp.currency !== 'TWD' &&
                                              foreignAmt > 0 && (
                                                <p
                                                  className="text-[11px]"
                                                  style={{
                                                    color: 'var(--muted)',
                                                  }}
                                                >
                                                  {formatForeign(
                                                    exp.currency,
                                                    foreignAmt
                                                  )}
                                                </p>
                                              )}
                                          </div>
                                          <ChevronRight
                                            className="h-3.5 w-3.5 shrink-0"
                                            style={{ color: 'var(--muted)' }}
                                          />
                                        </div>
                                      </button>
                                    );
                                  })}
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* Right: Member Spend Ranking + Category Breakdown (side-by-side 2-col on 27"–32" displays) */}
                <div className="space-y-3.5 sm:space-y-4 lg:col-span-5 min-[2200px]:col-span-7 min-[2200px]:grid min-[2200px]:grid-cols-2 min-[2200px]:gap-7 min-[2400px]:gap-10 min-[2200px]:space-y-0 min-[2200px]:items-start">
                  <section
                    className="rounded-3xl p-4 sm:p-5 space-y-3 shadow-xs"
                    style={{
                      background: 'var(--card)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="flex h-7 w-7 items-center justify-center rounded-xl"
                        style={{
                          background: 'var(--brand-soft)',
                          color: 'var(--brand-text)',
                        }}
                      >
                        <Users className="h-4 w-4" />
                      </span>
                      <h3 className="text-sm font-bold">大家整趟花費</h3>
                    </div>

                    <div
                      role="img"
                      aria-label={memberChartSummary}
                      className="sr-only"
                    />

                    <div className="space-y-3.5">
                      {memberRanking.map((m, idx) => {
                        const sharePct = Math.round(
                          (m.owedBase / totalSettledOwed) * 100
                        );
                        const barPct =
                          m.owedBase > 0
                            ? Math.max(
                                6,
                                Math.round((m.owedBase / maxMemberOwed) * 100)
                              )
                            : 0;
                        const label = formatMemberLabel(
                          m.userId,
                          currentUserId,
                          memberNameMap
                        );
                        return (
                          <div key={m.userId} className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="inline-flex items-center gap-2 min-w-0">
                                <span
                                  className="w-4 text-center text-[11px] font-bold tabular-nums"
                                  style={{
                                    color:
                                      idx === 0
                                        ? 'var(--brand-text)'
                                        : 'var(--muted)',
                                  }}
                                >
                                  {idx + 1}
                                </span>
                                <MemberAvatar
                                  name={memberNameMap.get(m.userId) || '員'}
                                  avatar={memberAvatarMap.get(m.userId)}
                                  userId={m.userId}
                                  size="sm"
                                />
                                <span
                                  className={`${textMain} truncate font-semibold`}
                                >
                                  {label}
                                </span>
                              </span>
                              <span className="tabular-nums text-right">
                                <strong>{formatTwd(m.owedBase)}</strong>
                                <span
                                  className="ml-1.5"
                                  style={{ color: 'var(--muted)' }}
                                >
                                  {sharePct}%
                                </span>
                              </span>
                            </div>
                            <div
                              role="meter"
                              aria-label={`${label} 佔全團花費 ${sharePct}%`}
                              aria-valuenow={sharePct}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              className="h-2 w-full overflow-hidden rounded-full"
                              style={{ background: 'var(--subtle)' }}
                            >
                              <motion.div
                                initial={{ width: 0 }}
                                animate={{ width: `${barPct}%` }}
                                transition={{
                                  duration: reducedMotion ? 0.01 : 0.45,
                                  delay: reducedMotion
                                    ? 0
                                    : Math.min(idx * 0.05, 0.25),
                                  ease: APPLE_EASE,
                                }}
                                className="h-full rounded-full"
                                style={{
                                  background:
                                    m.userId === currentUserId
                                      ? 'linear-gradient(90deg, var(--hero-from), var(--brand-fill), var(--brand))'
                                      : isDark
                                        ? 'linear-gradient(90deg, color-mix(in srgb, var(--muted) 75%, transparent), var(--muted))'
                                        : 'linear-gradient(90deg, color-mix(in srgb, var(--muted) 88%, #0f172a 12%), color-mix(in srgb, var(--muted) 72%, #ffffff 28%))',
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  <section
                    className="rounded-3xl p-4 sm:p-5 space-y-3 shadow-xs"
                    style={{
                      background: 'var(--card)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="flex h-7 w-7 items-center justify-center rounded-xl"
                        style={{
                          background: 'var(--brand-soft)',
                          color: 'var(--brand-text)',
                        }}
                      >
                        <PieChart className="h-4 w-4" />
                      </span>
                      <h3 className="text-sm font-bold">分類比例</h3>
                    </div>

                    {/* Stacked Proportion Bar */}
                    {categoryRanking.length > 0 && totalBase > 0 && (
                      <div
                        role="img"
                        aria-label={categoryChartSummary}
                        className="flex h-3 w-full overflow-hidden rounded-full gap-0.5 p-0.5"
                        style={{ background: 'var(--subtle)' }}
                      >
                        {categoryRanking.map((c) => {
                          const pct = Math.max(
                            2,
                            (c.amountBase / totalBase) * 100
                          );
                          const color =
                            categoryColorMap.get(c.category) ??
                            categoryPalette[0]!;
                          const segmentGradient = isDark
                            ? `linear-gradient(90deg, color-mix(in srgb, ${color} 80%, #0f172a 20%) 0%, ${color} 56%, color-mix(in srgb, ${color} 78%, #ffffff 22%) 100%)`
                            : `linear-gradient(90deg, color-mix(in srgb, ${color} 84%, #0f172a 16%) 0%, ${color} 54%, color-mix(in srgb, ${color} 74%, #ffffff 26%) 100%)`;
                          return (
                            <div
                              key={c.category}
                              title={`${c.category} ${formatTwd(c.amountBase)}`}
                              className="h-full first:rounded-l-full last:rounded-r-full transition-all"
                              style={{
                                width: `${pct}%`,
                                background: segmentGradient,
                              }}
                            />
                          );
                        })}
                      </div>
                    )}

                    <div className="space-y-3">
                      {categoryRanking.map((c, idx) => {
                        const pct =
                          totalBase > 0
                            ? Math.round((c.amountBase / totalBase) * 100)
                            : 0;
                        const barPct = Math.max(
                          6,
                          Math.round((c.amountBase / maxCategoryAmt) * 100)
                        );
                        const color =
                          categoryColorMap.get(c.category) ??
                          categoryPalette[0]!;
                        const barGradient = isDark
                          ? `linear-gradient(90deg, color-mix(in srgb, ${color} 80%, #0f172a 20%) 0%, ${color} 56%, color-mix(in srgb, ${color} 78%, #ffffff 22%) 100%)`
                          : `linear-gradient(90deg, color-mix(in srgb, ${color} 84%, #0f172a 16%) 0%, ${color} 54%, color-mix(in srgb, ${color} 74%, #ffffff 26%) 100%)`;
                        const dotGradient = `linear-gradient(135deg, color-mix(in srgb, ${color} 82%, #0f172a 18%) 0%, ${color} 55%, color-mix(in srgb, ${color} 74%, #ffffff 26%) 100%)`;
                        return (
                          <div key={c.category} className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="inline-flex items-center gap-2 font-semibold">
                                <span
                                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                                  style={{ background: dotGradient }}
                                />
                                <span>{c.category}</span>
                                <span
                                  className="font-normal"
                                  style={{ color: 'var(--muted)' }}
                                >
                                  {c.count} 筆
                                </span>
                              </span>
                              <span className="tabular-nums">
                                <strong>{formatTwd(c.amountBase)}</strong>
                                <span
                                  className="ml-1.5"
                                  style={{ color: 'var(--muted)' }}
                                >
                                  {pct}%
                                </span>
                              </span>
                            </div>
                            <div
                              role="meter"
                              aria-label={`${c.category} 佔比 ${pct}%`}
                              aria-valuenow={pct}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              className="h-2 w-full overflow-hidden rounded-full"
                              style={{ background: 'var(--subtle)' }}
                            >
                              <motion.div
                                initial={{ width: 0 }}
                                animate={{ width: `${barPct}%` }}
                                transition={{
                                  duration: reducedMotion ? 0.01 : 0.45,
                                  delay: reducedMotion
                                    ? 0
                                    : Math.min(idx * 0.04, 0.25),
                                  ease: APPLE_EASE,
                                }}
                                className="h-full rounded-full"
                                style={{
                                  background: barGradient,
                                  boxShadow:
                                    idx === 0
                                      ? `0 0 10px -2px color-mix(in srgb, ${color} 44%, transparent)`
                                      : undefined,
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                </div>
              </div>
            </div>
            )}
          </motion.div>
        )}

        {/* Tab 3: My Expenses (Always accessible — even when only private expenses exist!) */}
        {scope === 'mine' && (
          <motion.div
            key="review-mine"
            role="tabpanel"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{
              duration: reducedMotion ? 0.01 : 0.14,
              ease: APPLE_EASE,
            }}
            className="space-y-3.5"
          >
            <section
              className="rounded-3xl p-4 sm:p-5 space-y-2"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className="text-xs font-semibold"
                  style={{ color: 'var(--muted)' }}
                >
                  我的消費 · 含分帳與個人
                </span>
                <div className="flex items-center gap-2">
                  <span
                    className="rounded-full px-2.5 py-1 text-[11px] font-semibold tabular-nums"
                    style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
                  >
                    共 {myAllExpenses.length} 筆
                  </span>
                  {myAllExpenses.length > 0 && (
                    <button
                      type="button"
                      disabled={sharingMyExpenses}
                      onClick={() => void handleShareMyExpenses()}
                      className="relative inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition active:scale-95 disabled:opacity-50 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                      style={{
                        background: 'var(--brand-soft)',
                        color: 'var(--brand-text)',
                      }}
                    >
                      {sharingMyExpenses ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Share className="h-3.5 w-3.5" />
                      )}
                      <span>{sharingMyExpenses ? '產圖中…' : '分享圖片'}</span>
                    </button>
                  )}
                </div>
              </div>
              <p className="text-2xl font-bold tracking-tight tabular-nums">
                {formatTwd(myAllTotalBase)}
              </p>
              <p className="text-xs" style={{ color: 'var(--muted)' }}>
                僅列出你需要負擔的消費與品項；平分項目已換算為平分後你的實際份額。
              </p>
            </section>

            {myExpenseGroups.length === 0 ? (
              <div
                className="flex flex-col items-center rounded-3xl px-5 py-6 text-center space-y-2.5"
                style={{
                  background: 'var(--card)',
                  border: '1px solid var(--border)',
                  color: 'var(--muted)',
                }}
              >
              <p className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>
                目前還沒有你需要負擔的消費紀錄
              </p>
              {onGoToExpenses && (
                <button
                  type="button"
                  onClick={onGoToExpenses}
                  className="btn-soft-brand inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-5 text-sm font-semibold transition active:scale-[0.98] cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>開始記一筆</span>
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {myExpenseGroups.map((group) => (
                <div key={group.key} className="space-y-1.5">
                  <div
                    className="flex items-center justify-between px-1 text-xs font-semibold tabular-nums"
                    style={{ color: 'var(--muted)' }}
                  >
                    <span>{group.label}</span>
                    <span>小計 {formatTwd(group.totalBase)}</span>
                  </div>
                  <div
                    className="rounded-2xl divide-y divide-[var(--border)] overflow-hidden"
                    style={{
                      background: 'var(--card)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    {group.rows.map(
                      ({
                        exp,
                        myOwedBase,
                        myOwedForeign,
                        isPersonal,
                        myItems,
                      }) => {
                        const expanded = expandedMyExpenseIds.has(exp.id);
                        const toggleExpand = () => {
                          setExpandedMyExpenseIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(exp.id)) next.delete(exp.id);
                            else next.add(exp.id);
                            return next;
                          });
                        };
                        return (
                          <div
                            key={exp.id}
                            style={{ borderColor: 'var(--border)' }}
                          >
                            <button
                              type="button"
                              aria-expanded={expanded}
                              onClick={toggleExpand}
                              className="w-full min-h-[56px] px-4 py-3.5 text-left transition active:opacity-80 cursor-pointer"
                            >
                              <div className="flex items-center justify-between gap-3">
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex items-center gap-1.5">
                                    <span
                                      className={`truncate font-semibold ${textMain}`}
                                    >
                                      {exp.title}
                                    </span>
                                    {isPersonal && (
                                      <span
                                        className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                        style={{
                                          background: 'var(--subtle)',
                                          color: 'var(--muted)',
                                        }}
                                      >
                                        <Lock className="h-2.5 w-2.5" />
                                        私帳
                                      </span>
                                    )}
                                  </div>
                                  <div
                                    className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums"
                                    style={{ color: 'var(--muted)' }}
                                  >
                                    <span>{formatTimeOnly(exp.spentAt)}</span>
                                    <span>·</span>
                                    <span>{exp.category}</span>
                                    {myItems.length > 0 && (
                                      <>
                                        <span>·</span>
                                        <span>{myItems.length} 項細項</span>
                                      </>
                                    )}
                                  </div>
                                </div>
                                <div className="flex shrink-0 items-center gap-2 text-right">
                                  <div>
                                    <p
                                      className={`font-bold tabular-nums ${textMain}`}
                                    >
                                      {formatTwd(myOwedBase)}
                                    </p>
                                    {exp.currency !== 'TWD' &&
                                      myOwedForeign > 0 && (
                                        <p
                                          className="text-[11px] tabular-nums"
                                          style={{ color: 'var(--muted)' }}
                                        >
                                          {formatForeign(
                                            exp.currency,
                                            myOwedForeign
                                          )}
                                        </p>
                                      )}
                                  </div>
                                  <ChevronDown
                                    className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                                      expanded ? 'rotate-180' : ''
                                    }`}
                                    style={{ color: 'var(--muted)' }}
                                  />
                                </div>
                              </div>
                            </button>

                            <AnimatePresence initial={false}>
                              {expanded && (
                                <motion.div
                                  initial={{ height: 0, opacity: 0 }}
                                  animate={{ height: 'auto', opacity: 1 }}
                                  exit={{ height: 0, opacity: 0 }}
                                  transition={{
                                    duration: reducedMotion ? 0.01 : 0.2,
                                    ease: APPLE_EASE,
                                  }}
                                  className="overflow-hidden"
                                >
                                  <div
                                    className="border-t px-4 py-3 space-y-2.5"
                                    style={{
                                      borderColor: 'var(--border)',
                                      background: 'var(--subtle)',
                                    }}
                                  >
                                    {myItems.length > 0 ? (
                                      <ul className="space-y-1.5 text-xs">
                                        {myItems.map((it) => (
                                          <li
                                            key={it.id}
                                            className="flex items-center justify-between gap-2"
                                          >
                                            <span
                                              className="truncate"
                                              style={{ color: 'var(--ink)' }}
                                            >
                                              {it.label}
                                              {it.shareCount > 1 && (
                                                <span
                                                  className="ml-1.5 text-[11px]"
                                                  style={{
                                                    color: 'var(--muted)',
                                                  }}
                                                >
                                                  · {it.shareCount} 人平分
                                                </span>
                                              )}
                                            </span>
                                            <span
                                              className="shrink-0 font-semibold tabular-nums"
                                              style={{ color: 'var(--ink)' }}
                                            >
                                              {formatForeign(
                                                exp.currency,
                                                it.myForeignMinor
                                              )}
                                            </span>
                                          </li>
                                        ))}
                                      </ul>
                                    ) : (
                                      <p
                                        className="text-xs"
                                        style={{ color: 'var(--muted)' }}
                                      >
                                        無個別商品細項
                                      </p>
                                    )}
                                    <div className="flex justify-end pt-0.5">
                                      <button
                                        type="button"
                                        onClick={() => onSelectExpense(exp)}
                                        className="relative inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                                        style={{
                                          background: 'var(--card)',
                                          color: 'var(--brand-text)',
                                          border: '1px solid var(--border)',
                                        }}
                                      >
                                        <span>查看完整消費詳情</span>
                                        <ChevronRight className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  </div>
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </div>
                        );
                      }
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          </motion.div>
        )}

      {/* Discreet Personal Private Spend Note */}
      <AnimatePresence initial={false}>
        {scope !== 'mine' && privateExpenses.length > 0 && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{
              duration: reducedMotion ? 0.01 : 0.18,
              ease: APPLE_EASE,
            }}
            className="overflow-hidden"
          >
            <div className="pt-3.5 sm:pt-4">
              <div
                className="flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs tabular-nums"
                style={{
                  background: 'var(--card)',
                  border: '1px solid var(--border)',
                  color: 'var(--muted)',
                }}
              >
                <Lock className="h-3.5 w-3.5 shrink-0" />
                <span>
                  另含你的 {privateExpenses.length} 筆私帳合計{' '}
                  {formatTwd(privateTotalBase)}，未計入全團統計。
                </span>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      </div>

      {/* Unified Shared ShareImagePreviewModal */}
      <ShareImagePreviewModal
        open={Boolean(imagePreview)}
        title={imagePreview?.title ?? ''}
        subtitle={imagePreview?.subtitle}
        pages={imagePreview?.pages}
        sharing={sharingPreview}
        shareLabel="分享圖片"
        downloadLabel="儲存圖片"
        onClose={() => setImagePreview(null)}
        onShare={handleSharePreviewImage}
        onDownload={handleDownloadPreviewImage}
      />
    </div>
  );
}
