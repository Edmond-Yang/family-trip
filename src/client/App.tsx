import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  startAuthentication,
  startRegistration,
} from '@simplewebauthn/browser';
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import {
  AlertTriangle,
  BookOpen,
  Calculator,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  CloudOff,
  Copy,
  Crown,
  Download,
  HelpCircle,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Mic,
  Monitor,
  Moon,
  PenLine,
  Plus,
  QrCode,
  Receipt,
  RotateCcw,
  Scale,
  Search,
  Settings,
  Share,
  ShoppingBag,
  Sparkles,
  Square,
  SquarePlus,
  Store,
  Sun,
  Tag,
  Trash2,
  Type,
  User,
  Wrench,
  X,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { AiThinkingIndicator } from './components/AiThinkingIndicator';
import { AppleSwitch } from './components/AppleSwitch';
import { ConfirmDialog } from './components/ConfirmDialog';
import { ExpenseQuickPeek } from './components/ExpenseQuickPeek';
import { KairosLogo } from './components/KairosLogo';
import {
  LiquidGlassTabBar,
  type LiquidGlassTabItem,
} from './components/LiquidGlassTabBar';
import { MemberAvatar } from './components/MemberAvatar';
import { SwipeableExpenseRow } from './components/SwipeableExpenseRow';
import {
  CreateTripModal,
  DEFAULT_TRIP_SETUP,
  TripSetupFields,
  tripSetupToApiPayload,
  type TripSetupValues,
} from './components/TripSetupForm';
import {
  ENABLE_ONE_TIME_DEVICE_LABEL_REFRESH,
} from '../shared/device-label-refresh';
import {
  clearDeviceLabelRefreshStorage,
  runOneTimeDeviceLabelRefresh,
} from './lib/device-label-refresh';
import {
  DESKTOP_LAYOUT_MEDIA_QUERY,
  detectClientEnv,
  detectDetailedDeviceLabel,
} from './lib/env-detect';
import {
  MAX_AUTO_SAVE_RETRIES,
  PENDING_EXPENSE_SAVES_STORAGE_KEY,
  createQueuedExpenseSaveJob,
  executeExpenseSaveJob,
  loadPendingExpenseSaves,
  savePendingExpenseSaves,
  type ExpenseSaveJobInput,
  type QueuedExpenseSaveJob,
} from './lib/expense-save-queue';
import {
  APPLE_EASE,
  APPLE_SPRING,
  RAIL_SPRING,
  TAP_SPRING,
  prefersReducedMotion,
} from './lib/motion';
import {
  useSheetSwipeDismiss,
  type SheetDetent,
} from './lib/useSheetSwipeDismiss';
import { blobToDataUrl, pickSupportedAudioMimeType } from './lib/speech';
import type { ShareImagePage } from './lib/share-image-utils';
import {
  DEFAULT_SYNC_PREFS,
  formatForeign,
  formatShortVersionId,
  formatTimeOnly,
  formatTwd,
  isExpensePreTrip,
  type AuthStatus,
  type BackgroundSyncPrefs,
  type ExpenseDraftPrefill,
  type ExpenseRecord,
  type ProposedExpenseEdit,
  type SettlementResponse,
  type TripDetail,
  type TripMember,
} from './types';

const AI_INITIAL_SUB_MODE = 'chat' as const;
const APP_BUILD_ID =
  typeof __APP_BUILD_ID__ === 'string' && __APP_BUILD_ID__
    ? __APP_BUILD_ID__
    : 'dev';

// Route- & Modal-level code splitting for faster mobile initial load,
// paired with idle post-auth chunk prefetch so tabs and modals open with 0ms chunk wait.
const loadAiExpenseEditConfirmModal = () =>
  import('./components/AiExpenseEditConfirmModal');
const loadAvatarPickerModal = () => import('./components/AvatarPickerModal');
const loadBatchDraftsModal = () => import('./components/BatchDraftsModal');
const loadExpenseDetailModal = () => import('./components/ExpenseDetailModal');
const loadExpenseModal = () => import('./components/ExpenseModal');
const loadFamilyTab = () => import('./components/FamilyTab');
const loadFeatureGuideModal = () => import('./components/FeatureGuideModal');
const loadJoinRoomQrModal = () => import('./components/JoinRoomQrModal');
const loadOnboardingTour = () => import('./components/OnboardingTour');
const loadPersonalSettingsModal = () =>
  import('./components/PersonalSettingsModal');
const loadPriceCalcModal = () => import('./components/PriceCalcModal');
const loadReceiptCaptureModal = () =>
  import('./components/ReceiptCaptureModal');
const loadSettleTab = () => import('./components/SettleTab');
const loadShareImagePreviewModal = () =>
  import('./components/ShareImagePreviewModal');
const loadTranslateTab = () => import('./components/TranslateTab');

const AiExpenseEditConfirmModal = lazy(() =>
  loadAiExpenseEditConfirmModal().then((m) => ({
    default: m.AiExpenseEditConfirmModal,
  }))
);
const AvatarPickerModal = lazy(() =>
  loadAvatarPickerModal().then((m) => ({
    default: m.AvatarPickerModal,
  }))
);
const BatchDraftsModal = lazy(() =>
  loadBatchDraftsModal().then((m) => ({
    default: m.BatchDraftsModal,
  }))
);
const ExpenseDetailModal = lazy(() =>
  loadExpenseDetailModal().then((m) => ({
    default: m.ExpenseDetailModal,
  }))
);
const ExpenseModal = lazy(() =>
  loadExpenseModal().then((m) => ({
    default: m.ExpenseModal,
  }))
);
const FamilyTab = lazy(() =>
  loadFamilyTab().then((m) => ({ default: m.FamilyTab }))
);
const FeatureGuideModal = lazy(() =>
  loadFeatureGuideModal().then((m) => ({
    default: m.FeatureGuideModal,
  }))
);
import type { FeatureGuideJumpTarget } from './components/FeatureGuideModal';
const JoinRoomQrModal = lazy(() =>
  loadJoinRoomQrModal().then((m) => ({
    default: m.JoinRoomQrModal,
  }))
);
const OnboardingTour = lazy(() =>
  loadOnboardingTour().then((m) => ({
    default: m.OnboardingTour,
  }))
);
const PersonalSettingsModal = lazy(() =>
  loadPersonalSettingsModal().then((m) => ({
    default: m.PersonalSettingsModal,
  }))
);
import type { PersonalSettingsSection } from './components/PersonalSettingsModal';
const PriceCalcModal = lazy(() =>
  loadPriceCalcModal().then((m) => ({
    default: m.PriceCalcModal,
  }))
);
const ReceiptCaptureModal = lazy(() =>
  loadReceiptCaptureModal().then((m) => ({
    default: m.ReceiptCaptureModal,
  }))
);
const SettleTab = lazy(() =>
  loadSettleTab().then((m) => ({ default: m.SettleTab }))
);
const ShareImagePreviewModal = lazy(() =>
  loadShareImagePreviewModal().then((m) => ({
    default: m.ShareImagePreviewModal,
  }))
);
const TranslateTab = lazy(() =>
  loadTranslateTab().then((m) => ({ default: m.TranslateTab }))
);
import { AiProviderBadge } from './components/AiProviderBadge';
import { ServicePausedCard } from './components/ServicePausedCard';

type ActiveTab = 'expenses' | 'ai' | 'settle' | 'family';
type ThemeMode = 'system' | 'light' | 'dark';
type ExpenseEditSection = 'overview' | 'split' | 'items';
type LedgerSearchTag = {
  id: string;
  kind: 'member' | 'proxy' | 'category' | 'keyword';
  label: string;
  value: string;
};
type LedgerSearchSuggestion = LedgerSearchTag & {
  subKind?: 'store' | 'item';
  searchHaystack: string;
  matchCount: number;
};

const NAV_ITEMS: ReadonlyArray<{
  id: ActiveTab;
  label: string;
  Icon: typeof Receipt;
}> = [
  { id: 'expenses', label: '帳目', Icon: Receipt },
  { id: 'ai', label: '助手', Icon: Sparkles },
  { id: 'settle', label: '結算', Icon: Scale },
  { id: 'family', label: '設定', Icon: Settings },
];

function getExpenseInvolvedUserIds(
  exp: ExpenseRecord,
  includePaidBy: boolean
): Set<string> {
  const ids = new Set<string>();
  if (includePaidBy && exp.paidBy) {
    ids.add(exp.paidBy);
  }
  // Personal/private expenses belong strictly to their owner — never match stale split arrays
  if (exp.status === 'personal') {
    if (exp.createdBy) ids.add(exp.createdBy);
    return ids;
  }

  // Authoritative computed breakdown splits: only users with an actual non-zero share
  if (exp.breakdown?.splits && exp.breakdown.splits.length > 0) {
    const isZeroTotal = (exp.breakdown.finalBaseTotalMinor ?? 0) === 0;
    for (const s of exp.breakdown.splits) {
      if (s.owedBaseMinor > 0 || s.owedForeignMinor > 0) {
        ids.add(s.userId);
      } else if (
        isZeroTotal &&
        exp.splitMode === 'equal' &&
        Array.isArray(exp.participantIds) &&
        exp.participantIds.includes(s.userId)
      ) {
        ids.add(s.userId);
      }
    }
    if (exp.splitMode === 'itemized' && Array.isArray(exp.items)) {
      for (const item of exp.items) {
        if (item.amountMinor > 0 && Array.isArray(item.participantIds)) {
          for (const uid of item.participantIds) {
            ids.add(uid);
          }
        }
      }
    }
    return ids;
  }

  // Fallback when breakdown is absent (e.g. pending_split): strictly follow active splitMode
  if (exp.splitMode === 'itemized') {
    if (Array.isArray(exp.items) && exp.items.length > 0) {
      for (const item of exp.items) {
        if (item.amountMinor > 0 && Array.isArray(item.participantIds)) {
          for (const uid of item.participantIds) {
            ids.add(uid);
          }
        }
      }
    } else if (Array.isArray(exp.participantIds)) {
      for (const uid of exp.participantIds) {
        ids.add(uid);
      }
    }
  } else if (exp.splitMode === 'shares') {
    if (exp.shares) {
      for (const [uid, weight] of Object.entries(exp.shares)) {
        if (weight > 0) ids.add(uid);
      }
    }
  } else if (exp.splitMode === 'exact') {
    if (exp.exactForeignAmounts) {
      for (const [uid, amt] of Object.entries(exp.exactForeignAmounts)) {
        if (amt > 0) ids.add(uid);
      }
    }
  } else if (Array.isArray(exp.participantIds)) {
    for (const uid of exp.participantIds) {
      ids.add(uid);
    }
  }

  return ids;
}

function expenseInvolvesUser(
  exp: ExpenseRecord,
  userId: string,
  includePaidBy: boolean
): boolean {
  return getExpenseInvolvedUserIds(exp, includePaidBy).has(userId);
}

const KANA_OR_HANGUL_RE =
  /[\u3040-\u30ff\uff66-\uff9f\uac00-\ud7af\u1100-\u11ff]/;
const HAN_CHAR_RE = /\p{Script=Han}/u;

function normalizeChineseSearchText(raw: string): string {
  return raw
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/薬/g, '藥')
    .replace(/臺/g, '台')
    .replace(/麪/g, '麵')
    .replace(/裏/g, '裡')
    .replace(/着/g, '著');
}

function isCleanChineseText(raw: string): boolean {
  const s = raw.trim();
  return Boolean(s) && HAN_CHAR_RE.test(s) && !KANA_OR_HANGUL_RE.test(s);
}

function pickChinesePrimaryLabel(
  primary: string | null | undefined,
  fallback: string | null | undefined
): string {
  const p = (primary ?? '').trim();
  const f = (fallback ?? '').trim();
  if (isCleanChineseText(p)) return p;
  if (isCleanChineseText(f)) return f;
  if (p && HAN_CHAR_RE.test(p)) return p;
  if (f && HAN_CHAR_RE.test(f)) return f;
  return p || f;
}

function expenseMatchesQueryText(
  exp: ExpenseRecord,
  normalizedQuery: string,
  memberNameMap: Map<string, string>,
  currentUserId?: string
): boolean {
  const q = normalizeChineseSearchText(normalizedQuery);
  if (!q) return true;
  const isChineseQuery = HAN_CHAR_RE.test(q) && !KANA_OR_HANGUL_RE.test(q);

  if (normalizeChineseSearchText(exp.title).includes(q)) return true;
  if (normalizeChineseSearchText(exp.category).includes(q)) return true;
  if (normalizeChineseSearchText(exp.note || '').includes(q)) return true;

  const merchantRaw = (exp.merchant || '').trim();
  if (
    merchantRaw &&
    (!exp.title.trim() || !isChineseQuery) &&
    normalizeChineseSearchText(merchantRaw).includes(q)
  ) {
    return true;
  }

  // Exact 3-letter currency code only (prevents 1-letter queries like "j" matching every JPY expense)
  if (q.length === 3 && exp.currency.toLowerCase() === q) {
    return true;
  }
  // Date-formatted query only (prevents digits like "2" matching every 2026 expense)
  if (
    q.length >= 4 &&
    /^\d{2,4}[-/]/.test(q) &&
    (exp.spentAt || '').toLowerCase().includes(q.replace(/\//g, '-'))
  ) {
    return true;
  }
  if (exp.visibility === 'private' && (q === '私帳' || q === '個人私帳')) {
    return true;
  }
  if (exp.isPreTrip && (q === '行前' || q === '行前準備')) {
    return true;
  }
  if (
    exp.status === 'pending_split' &&
    (q === '待補' || q === '待補齊' || q === '暫緩分攤')
  ) {
    return true;
  }
  if (Array.isArray(exp.items)) {
    for (const item of exp.items) {
      const zhItem = (item.translatedLabel || '').trim();
      const rawItem = item.label.trim();
      if (zhItem) {
        if (normalizeChineseSearchText(zhItem).includes(q)) return true;
        if (
          !isChineseQuery &&
          rawItem &&
          normalizeChineseSearchText(rawItem).includes(q)
        ) {
          return true;
        }
      } else if (rawItem && normalizeChineseSearchText(rawItem).includes(q)) {
        return true;
      }
    }
  }
  // Strictly match ONLY users who actually paid or participated (non-zero share) in this expense
  const involvedUserIds = getExpenseInvolvedUserIds(exp, true);
  for (const uid of involvedUserIds) {
    const name = normalizeChineseSearchText(memberNameMap.get(uid) || '');
    if (name && name.includes(q)) return true;
    if (currentUserId && uid === currentUserId && q === '我') {
      return true;
    }
  }
  return false;
}

function expenseMatchesTag(
  exp: ExpenseRecord,
  tag: LedgerSearchTag,
  memberNameMap: Map<string, string>,
  currentUserId?: string
): boolean {
  if (tag.kind === 'proxy') {
    return expenseInvolvesUser(exp, tag.value, false);
  }
  if (tag.kind === 'member') {
    return expenseInvolvesUser(exp, tag.value, true);
  }
  if (tag.kind === 'category') {
    return exp.category.trim().toLowerCase() === tag.value.trim().toLowerCase();
  }
  return expenseMatchesQueryText(
    exp,
    tag.value.trim().toLowerCase(),
    memberNameMap,
    currentUserId
  );
}

function searchTagKindPrefix(
  kind: LedgerSearchTag['kind'],
  subKind?: 'store' | 'item'
): string {
  if (kind === 'proxy') return '代購';
  if (kind === 'member') return '成員';
  if (kind === 'category') return '分類';
  return subKind === 'item' ? '品項' : '商店';
}

interface InvitePreview {
  valid: boolean;
  purpose?: 'join_trip' | 'rebind_passkey';
  tripName?: string;
  expiresAt?: string;
  requiresApproval?: boolean;
  existingPlatforms?: Array<'apple' | 'android' | 'windows' | 'other'>;
  error?: string;
}

function formatDateGroupLabel(dateKey: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return dateKey;
  const now = new Date();
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const todayKey = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  const yest = new Date(now.getTime() - 86400000);
  const yestKey = `${yest.getFullYear()}-${pad2(yest.getMonth() + 1)}-${pad2(yest.getDate())}`;
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y!, (m ?? 1) - 1, d ?? 1);
  const base = `${pad2(m!)}/${pad2(d!)} 週${weekdays[dt.getDay()]}`;
  if (dateKey === todayKey) return `今天 · ${base}`;
  if (dateKey === yestKey) return `昨天 · ${base}`;
  return base;
}

function currencyShortLabel(currency: string): string {
  if (currency === 'JPY') return '日圓';
  if (currency === 'KRW') return '韓元';
  if (currency === 'TWD') return '新台幣';
  if (currency === 'USD') return '美元';
  if (currency === 'EUR') return '歐元';
  if (currency === 'HKD') return '港幣';
  if (currency === 'THB') return '泰銖';
  if (currency === 'SGD') return '新幣';
  return currency;
}

function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? !window.matchMedia('(min-width: 640px)').matches
      : false
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia('(min-width: 640px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobile(!e.matches);
    setIsMobile(!mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);
  return isMobile;
}

const TEXT_INPUT_SELECTOR =
  'input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="range"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="color"]), textarea, [contenteditable="true"]';

function isElementActiveTextInput(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (!el.isConnected) return false;
  if (!el.matches(TEXT_INPUT_SELECTOR)) return false;
  if ('disabled' in el && Boolean((el as HTMLInputElement).disabled)) return false;
  if (el.closest('[inert], [aria-hidden="true"]')) return false;
  return true;
}

function useIsCompactNavViewport(): boolean {
  const [isCompact, setIsCompact] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? !window.matchMedia(DESKTOP_LAYOUT_MEDIA_QUERY).matches
      : false
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia(DESKTOP_LAYOUT_MEDIA_QUERY);
    const onChange = (e: MediaQueryListEvent) => setIsCompact(!e.matches);
    setIsCompact(!mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);
  return isCompact;
}

function MobileProfileSheet({
  user,
  activeTripRole,
  themeMode,
  elderFont,
  workerVersionId,
  onChangeThemeMode,
  onToggleElderFont,
  onOpenPersonalSettings,
  onOpenCreateTrip,
  onOpenJoinRoom,
  onOpenFeatureGuide,
  onStartTour,
  onLogout,
  onCopyVersion,
  onDismissStart,
  onClose,
}: {
  user: NonNullable<AuthStatus['user']>;
  activeTripRole: TripDetail['role'];
  themeMode: ThemeMode;
  elderFont: boolean;
  workerVersionId?: string | null;
  onChangeThemeMode: (mode: ThemeMode) => void;
  onToggleElderFont: () => void;
  onOpenPersonalSettings: () => void;
  onOpenCreateTrip: () => void;
  onOpenJoinRoom: () => void;
  onOpenFeatureGuide: () => void;
  onStartTour: () => void;
  onLogout: () => void;
  onCopyVersion: (fullId: string) => void;
  onDismissStart?: () => void;
  onClose: () => void;
}) {
  const reducedMotion = prefersReducedMotion();
  const pendingActionRef = useRef<{
    fn: () => void;
    opensModal: boolean;
  } | null>(null);

  const { sheetRef, backdropRef, dismiss, handleTouchProps } =
    useSheetSwipeDismiss({
      onClose: () => {
        onClose();
        const act = pendingActionRef.current;
        pendingActionRef.current = null;
        act?.fn();
      },
      onDismissStart: () => {
        if (!pendingActionRef.current?.opensModal) {
          onDismissStart?.();
        }
      },
    });

  function closeThen(fn: () => void, opensModal = true) {
    pendingActionRef.current = { fn, opensModal };
    dismiss();
  }

  function handoffTo(fn: () => void) {
    onClose();
    fn();
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        dismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dismiss]);

  const roleLabel = user.isOwner
    ? '系統管理員'
    : activeTripRole === 'owner'
      ? '帳本建立者'
      : '一般成員';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain sm:hidden"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Outer non-motion backdrop owned by useSheetSwipeDismiss */}
      <div
        ref={backdropRef}
        className="absolute inset-x-0 -inset-y-24"
        onClick={dismiss}
      >
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: reducedMotion ? 0.01 : 0.2, ease: APPLE_EASE }}
          className="h-full w-full apple-sheet-scrim"
        />
      </div>

      {/* Outer non-motion sheet wrapper owned by useSheetSwipeDismiss */}
      <div
        ref={sheetRef}
        className="relative z-10 flex w-full justify-center will-change-transform"
      >
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="個人與帳本選單"
          initial={reducedMotion ? { opacity: 0 } : { y: '100%' }}
          animate={reducedMotion ? { opacity: 1 } : { y: 0 }}
          transition={{
            duration: reducedMotion ? 0.01 : 0.28,
            ease: APPLE_EASE,
          }}
          className="apple-sheet-elevated apple-bottom-sheet flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-[28px] border-t"
          style={{
            background: 'var(--sheet-surface)',
            color: 'var(--ink)',
            borderColor: 'var(--border)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div {...handleTouchProps} className="shrink-0 touch-none px-5 pt-2.5 pb-2.5">
            <div className="flex justify-center pb-2.5" aria-hidden="true">
              <div className="apple-sheet-grabber" />
            </div>
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <MemberAvatar
                  name={user.displayName}
                  avatar={user.avatar}
                  userId={user.id}
                  size="lg"
                />
                <div className="min-w-0 space-y-1">
                  <p className="truncate text-base font-bold leading-tight">
                    {user.displayName}
                  </p>
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                    style={
                      user.isOwner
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
                    {user.isOwner && <Crown className="h-3 w-3" />}
                    {roleLabel}
                  </span>
                </div>
              </div>
              <button
                type="button"
                aria-label="關閉"
                onClick={dismiss}
                className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] space-y-2.5">
            {/* Primary Actions Group */}
            <div
              className="overflow-hidden rounded-2xl divide-y divide-[var(--border)]"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
              }}
            >
              <button
                type="button"
                onClick={() => handoffTo(onOpenPersonalSettings)}
                className="flex min-h-[46px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm font-medium active:opacity-80 cursor-pointer"
                style={{ borderColor: 'var(--border)' }}
              >
                <span className="inline-flex items-center gap-3">
                  <Settings
                    className="h-5 w-5 shrink-0"
                    style={{ color: 'var(--brand-text)' }}
                  />
                  <span>個人設定</span>
                </span>
                <ChevronRight
                  className="h-4 w-4"
                  style={{ color: 'var(--muted)' }}
                />
              </button>

              <button
                type="button"
                onClick={() => handoffTo(onOpenCreateTrip)}
                className="flex min-h-[46px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm font-medium active:opacity-80 cursor-pointer"
                style={{ borderColor: 'var(--border)' }}
              >
                <span className="inline-flex items-center gap-3">
                  <SquarePlus
                    className="h-5 w-5 shrink-0"
                    style={{ color: 'var(--brand-text)' }}
                  />
                  <span>建立新帳本</span>
                </span>
                <ChevronRight
                  className="h-4 w-4"
                  style={{ color: 'var(--muted)' }}
                />
              </button>

              <button
                type="button"
                onClick={() => handoffTo(onOpenJoinRoom)}
                className="flex min-h-[46px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm font-medium active:opacity-80 cursor-pointer"
                style={{ borderColor: 'var(--border)' }}
              >
                <span className="inline-flex items-center gap-3">
                  <QrCode
                    className="h-5 w-5 shrink-0"
                    style={{ color: 'var(--brand-text)' }}
                  />
                  <span>加入帳本</span>
                </span>
                <ChevronRight
                  className="h-4 w-4"
                  style={{ color: 'var(--muted)' }}
                />
              </button>
            </div>

            {/* Display Preferences Group */}
            <div
              className="rounded-2xl p-3.5 space-y-3"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
              }}
            >
              <div className="space-y-1.5">
                <p
                  className="text-xs font-semibold"
                  style={{ color: 'var(--muted)' }}
                >
                  外觀模式
                </p>
                <div
                  role="radiogroup"
                  aria-label="外觀模式"
                  className="relative grid grid-cols-3 rounded-xl p-[3px]"
                  style={{ background: 'var(--subtle)' }}
                >
                  <motion.span
                    aria-hidden="true"
                    initial={false}
                    animate={{
                      x: `${
                        (themeMode === 'light'
                          ? 1
                          : themeMode === 'dark'
                            ? 2
                            : 0) * 100
                      }%`,
                    }}
                    transition={
                      reducedMotion ? { duration: 0.01 } : RAIL_SPRING
                    }
                    className="pointer-events-none absolute top-[3px] bottom-[3px] left-[3px] w-[calc((100%-6px)/3)] rounded-lg"
                    style={{
                      background: 'var(--card)',
                      boxShadow: '0 1px 2px rgba(0,0,0,0.08)',
                    }}
                  />
                  {(
                    [
                      { id: 'system', label: '系統', Icon: Monitor },
                      { id: 'light', label: '淺色', Icon: Sun },
                      { id: 'dark', label: '深色', Icon: Moon },
                    ] as const
                  ).map(({ id, label, Icon }) => {
                    const active = themeMode === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => onChangeThemeMode(id)}
                        className="relative z-10 inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold whitespace-nowrap transition-colors duration-150 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
                        style={{
                          color: active ? 'var(--ink)' : 'var(--muted)',
                        }}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div
                className="flex min-h-[40px] items-center justify-between gap-3 border-t pt-2.5"
                style={{ borderColor: 'var(--border)' }}
              >
                <span
                  id="mobile-profile-elder-font-label"
                  className="inline-flex items-center gap-2.5 text-sm font-medium"
                >
                  <Type
                    className="h-4 w-4 shrink-0"
                    style={{ color: 'var(--muted)' }}
                  />
                  <span>文字加大模式</span>
                </span>
                <AppleSwitch
                  checked={elderFont}
                  onChange={() => onToggleElderFont()}
                  ariaLabelledBy="mobile-profile-elder-font-label"
                />
              </div>
            </div>

            {/* Tour & Sign Out */}
            <div
              className="overflow-hidden rounded-2xl divide-y divide-[var(--border)]"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
              }}
            >
              <button
                type="button"
                onClick={() => handoffTo(onOpenFeatureGuide)}
                className="flex min-h-[46px] w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-medium active:opacity-80 cursor-pointer"
                style={{ borderColor: 'var(--border)' }}
              >
                <BookOpen
                  className="h-5 w-5 shrink-0"
                  style={{ color: 'var(--muted)' }}
                />
                <span>功能一覽</span>
              </button>

              <button
                type="button"
                onClick={() => closeThen(onStartTour, true)}
                className="flex min-h-[46px] w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-medium active:opacity-80 cursor-pointer"
                style={{ borderColor: 'var(--border)' }}
              >
                <HelpCircle
                  className="h-5 w-5 shrink-0"
                  style={{ color: 'var(--muted)' }}
                />
                <span>快速導覽</span>
              </button>

              <button
                type="button"
                onClick={() => closeThen(onLogout, false)}
                className="flex min-h-[46px] w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold active:opacity-80 cursor-pointer"
                style={{ color: 'var(--danger)', borderColor: 'var(--border)' }}
              >
                <LogOut className="h-5 w-5 shrink-0" />
                <span>登出</span>
              </button>
            </div>

            {/* Subtle Build & Worker Version Footer (Single-Line Non-Wrapping) */}
            <div
              className="flex items-center justify-between gap-2 px-2 pt-0.5 text-[11px] tabular-nums whitespace-nowrap"
              style={{ color: 'var(--muted)' }}
            >
              <button
                type="button"
                onClick={() =>
                  onCopyVersion(workerVersionId || APP_BUILD_ID)
                }
                className="relative inline-flex min-w-0 items-center gap-1 whitespace-nowrap transition active:opacity-70 cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1"
                aria-label="複製版本代碼"
              >
                <span className="truncate">
                  版本 {formatShortVersionId(workerVersionId)} · 建置 {APP_BUILD_ID}
                </span>
                <Copy className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="relative inline-flex shrink-0 items-center gap-1 font-semibold whitespace-nowrap transition active:opacity-70 cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1.5"
                style={{ color: 'var(--brand-text, var(--brand))' }}
              >
                <RotateCcw className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>重新載入</span>
              </button>
            </div>
          </div>
        </motion.div>
      </div>
    </div>
  );
}

function QuickTextExpenseSheet({
  trip,
  defaultCurrency,
  inputText,
  busy,
  recording,
  recordSeconds,
  onChangeCurrency,
  onChangeInputText,
  onToggleVoice,
  onSubmit,
  onGoToAiSettings,
  onDismissStart,
  onClose,
}: {
  trip: TripDetail;
  defaultCurrency: string;
  inputText: string;
  busy: boolean;
  recording: boolean;
  recordSeconds: number;
  onChangeCurrency: (cur: string) => void;
  onChangeInputText: (val: string) => void;
  onToggleVoice: () => void;
  onSubmit: () => void;
  onGoToAiSettings: () => void;
  onDismissStart?: () => void;
  onClose: () => void;
}) {
  const reducedMotion = prefersReducedMotion();
  const [isDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 640px)').matches;
  });
  const [waapiDismissed, setWaapiDismissed] = useState(false);
  const pendingActionRef = useRef<(() => void) | null>(null);

  const { sheetRef, backdropRef, dismiss, handleTouchProps } =
    useSheetSwipeDismiss({
      onClose: () => {
        onClose();
        const act = pendingActionRef.current;
        pendingActionRef.current = null;
        act?.();
      },
      onDismissStart: () => {
        setWaapiDismissed(true);
        if (!pendingActionRef.current) {
          onDismissStart?.();
        }
      },
    });

  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (!busyRef.current) dismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dismiss]);

  const aiAvailable = Boolean(trip.aiStatus?.available);
  const exampleText =
    trip.targetLanguage === 'ko'
      ? '明洞烤肉爸爸刷 112000 韓元，阿嬤沒吃；咖啡廳我先付 18000 韓元大家平分'
      : trip.targetLanguage === 'en'
        ? '牛排館爸爸刷 145 美元，阿嬤沒吃；咖啡廳我先付 24 美元大家平分'
        : '一蘭拉麵爸爸刷 9800 日幣，阿嬤沒吃；星巴克我先付 1200 日幣大家平分';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Outer non-motion backdrop owned by useSheetSwipeDismiss */}
      <div
        ref={backdropRef}
        className="absolute inset-x-0 -inset-y-24"
        onClick={() => {
          if (!busy) dismiss();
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

      {/* Outer non-motion sheet wrapper owned by useSheetSwipeDismiss */}
      <div
        ref={sheetRef}
        className="relative z-10 flex w-full justify-center will-change-transform sm:max-w-md"
      >
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="quick-text-sheet-title"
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
            duration: reducedMotion ? 0.01 : 0.28,
            ease: APPLE_EASE,
          }}
          className="apple-sheet-elevated apple-bottom-sheet flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-[28px] border border-b-0 sm:rounded-3xl sm:border-b"
          style={{
            background: 'var(--sheet-surface)',
            color: 'var(--ink)',
            borderColor: 'var(--border)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Drag-to-dismiss Grabber & Header */}
          <div
            {...handleTouchProps}
            className="shrink-0 touch-none px-5 pt-2.5 pb-2 sm:pt-4"
          >
            <div
              className="flex justify-center pb-2.5 sm:hidden"
              aria-hidden="true"
            >
              <div className="apple-sheet-grabber" />
            </div>
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-start gap-2.5">
                <Sparkles
                  className="mt-0.5 h-5 w-5 shrink-0"
                  style={{ color: 'var(--brand-text)' }}
                />
                <div className="min-w-0 space-y-1">
                  <h2
                    id="quick-text-sheet-title"
                    className="text-base font-bold"
                  >
                    一句話快記
                  </h2>
                  <p className="text-xs" style={{ color: 'var(--muted)' }}>
                    打字或語音說出誰付、金額與誰分 · 一次多筆也行
                  </p>
                  <AiProviderBadge aiStatus={trip.aiStatus} />
                </div>
              </div>
              <button
                type="button"
                aria-label="關閉"
                disabled={busy}
                onClick={dismiss}
                className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full disabled:opacity-45 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Scrollable Content */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-1.5 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] space-y-3 sm:pb-5">
            {!aiAvailable ? (
              <ServicePausedCard
                kind="ai_unavailable"
                compact
                actionLabel="前往設定 AI 金鑰"
                onAction={() => {
                  pendingActionRef.current = onGoToAiSettings;
                  dismiss();
                }}
              />
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span style={{ color: 'var(--muted)' }}>未說幣別時預設</span>
                  <div
                    className="inline-flex rounded-xl p-[3px] font-semibold"
                    style={{ background: 'var(--subtle)' }}
                  >
                    {trip.defaultForeignCurrency !== 'TWD' && (
                      <button
                        type="button"
                        disabled={busy || recording}
                        onClick={() =>
                          onChangeCurrency(trip.defaultForeignCurrency)
                        }
                        className="relative h-8 rounded-lg px-3 transition disabled:opacity-45 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-0.5"
                        style={
                          defaultCurrency === trip.defaultForeignCurrency
                            ? {
                                background: 'var(--card)',
                                color: 'var(--ink)',
                                boxShadow: '0 1px 2px rgba(15, 23, 42, 0.06)',
                              }
                            : { color: 'var(--muted)' }
                        }
                      >
                        {currencyShortLabel(trip.defaultForeignCurrency)}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy || recording}
                      onClick={() => onChangeCurrency('TWD')}
                      className="relative h-8 rounded-lg px-3 transition disabled:opacity-45 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-0.5"
                      style={
                        defaultCurrency === 'TWD'
                          ? {
                              background: 'var(--card)',
                              color: 'var(--ink)',
                              boxShadow: '0 1px 2px rgba(15, 23, 42, 0.06)',
                            }
                          : { color: 'var(--muted)' }
                      }
                    >
                      新台幣
                    </button>
                  </div>
                </div>

                <div
                  className="rounded-2xl p-3 space-y-1.5"
                  style={{
                    background: 'var(--subtle)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <label htmlFor="quick-text-input" className="sr-only">
                    消費內容描述
                  </label>
                  <textarea
                    id="quick-text-input"
                    rows={3}
                    value={inputText}
                    disabled={busy || recording}
                    onChange={(e) => onChangeInputText(e.target.value)}
                    placeholder={
                      recording
                        ? '正在聽你說話，說完再點一次停止鍵…'
                        : trip.targetLanguage === 'ko'
                          ? '例：明洞烤肉爸爸刷 112000 韓元，阿嬤沒吃；咖啡廳 18000 韓元平分'
                          : trip.targetLanguage === 'en'
                            ? '例：牛排館爸爸刷 145 美元，阿嬤沒吃；咖啡廳 24 美元平分'
                            : '例：一蘭拉麵爸爸刷 9800 日幣，阿嬤沒吃；星巴克 1200 日幣平分'
                    }
                    className="w-full resize-none bg-transparent text-sm leading-relaxed focus:outline-none disabled:opacity-60"
                    style={{ color: 'var(--ink)' }}
                  />
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <button
                      type="button"
                      disabled={busy || recording}
                      onClick={() => onChangeInputText(exampleText)}
                      className="relative inline-flex h-7 items-center rounded-xl px-2 text-xs font-semibold transition hover:opacity-80 disabled:opacity-40 cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1"
                      style={{ color: 'var(--brand-text)' }}
                    >
                      填入範例試試
                    </button>
                    {inputText.trim() && !busy && (
                      <button
                        type="button"
                        onClick={() => onChangeInputText('')}
                        className="relative inline-flex h-7 items-center rounded-xl px-2 text-xs font-medium cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1"
                        style={{ color: 'var(--muted)' }}
                      >
                        清除
                      </button>
                    )}
                  </div>
                </div>

                {busy && (
                  <AiThinkingIndicator
                    compactStage
                    steps={[
                      'AI 正在理解你的消費內容…',
                      '自動辨識誰付錢與分攤對象…',
                      '整理金額與分類草稿中…',
                    ]}
                  />
                )}

                <div className="flex items-center gap-2.5">
                  <motion.button
                    type="button"
                    whileTap={TAP_SPRING}
                    disabled={busy || trip.aiStatus?.supportsAudio === false}
                    title={
                      trip.aiStatus?.supportsAudio === false
                        ? '目前 AI 供應商不支援語音輸入'
                        : '語音快記'
                    }
                    onClick={onToggleVoice}
                    className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-2xl px-4 text-sm font-semibold transition disabled:opacity-45 cursor-pointer"
                    style={
                      recording
                        ? {
                            background: 'var(--danger-soft)',
                            color: 'var(--danger)',
                          }
                        : {
                            background: 'var(--subtle)',
                            color: 'var(--ink)',
                            border: '1px solid var(--border)',
                          }
                    }
                  >
                    {recording ? (
                      <>
                        <Square className="h-4 w-4 fill-current" />
                        <span className="tabular-nums">
                          0:{String(recordSeconds).padStart(2, '0')} 停止
                        </span>
                      </>
                    ) : (
                      <>
                        <Mic
                          className="h-4 w-4"
                          style={{ color: 'var(--brand-text)' }}
                        />
                        <span>語音</span>
                      </>
                    )}
                  </motion.button>
                  <motion.button
                    type="button"
                    whileTap={TAP_SPRING}
                    disabled={busy || recording || !inputText.trim()}
                    onClick={onSubmit}
                    className="btn-soft-brand inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-2xl text-sm font-semibold transition disabled:opacity-45 cursor-pointer"
                  >
                    {busy ? (
                      <span>解析中…</span>
                    ) : (
                      <>
                        <Sparkles className="h-4 w-4" />
                        <span>解析成草稿</span>
                      </>
                    )}
                  </motion.button>
                </div>
              </>
            )}
          </div>
        </motion.div>
      </div>
    </div>
  );
}

export default function App() {
  const clientEnv = useMemo(() => detectClientEnv(), []);
  const [inviteToken, setInviteToken] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('token')?.trim() || null;
  });
  const [pendingApprovalWait, setPendingApprovalWait] = useState<{
    displayName: string;
    pollToken: string;
  } | null>(null);

  const [syncPrefs, setSyncPrefs] = useState<BackgroundSyncPrefs>(() => {
    try {
      const raw = localStorage.getItem('ft_sync_prefs_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<BackgroundSyncPrefs>;
        return {
          enabled: parsed.enabled ?? DEFAULT_SYNC_PREFS.enabled,
          intervalSec:
            parsed.intervalSec === 30 || parsed.intervalSec === 60
              ? parsed.intervalSec
              : DEFAULT_SYNC_PREFS.intervalSec,
          notifyNewMember:
            parsed.notifyNewMember ?? DEFAULT_SYNC_PREFS.notifyNewMember,
          notifyNewExpense:
            parsed.notifyNewExpense ?? DEFAULT_SYNC_PREFS.notifyNewExpense,
          notifyUpdateExpense:
            parsed.notifyUpdateExpense ??
            DEFAULT_SYNC_PREFS.notifyUpdateExpense,
        };
      }
    } catch {
      // ignore
    }
    return DEFAULT_SYNC_PREFS;
  });

  function updateSyncPrefs(next: BackgroundSyncPrefs) {
    setSyncPrefs(next);
    try {
      localStorage.setItem('ft_sync_prefs_v1', JSON.stringify(next));
    } catch {
      // ignore
    }
  }

  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    try {
      const saved = sessionStorage.getItem('ft_active_tab_v1');
      if (
        saved === 'expenses' ||
        saved === 'ai' ||
        saved === 'settle' ||
        saved === 'family'
      ) {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'expenses';
  });
  const [aiSubMode, setAiSubMode] = useState<'chat' | 'translate'>(
    AI_INITIAL_SUB_MODE
  );

  const tabScrollPositionsRef = useRef<Partial<Record<ActiveTab, number>>>({});
  const panelScrollRefs = useRef<Partial<Record<ActiveTab, HTMLDivElement | null>>>({});
  const appShellRef = useRef<HTMLDivElement | null>(null);
  const activeTabRef = useRef<ActiveTab>(activeTab);
  const isRestoringTabScrollRef = useRef(false);
  const isCompactNavViewport = useIsCompactNavViewport();
  const isCompactNavViewportRef = useRef(isCompactNavViewport);
  isCompactNavViewportRef.current = isCompactNavViewport;

  // Synchronized horizontal page stage (idle <-> tap directional slide <-> live oval-lens scrub)
  type TabStageState =
    | { mode: 'idle' }
    | {
        mode: 'tap-slide';
        fromIdx: number;
        toIdx: number;
        outgoingScrollY: number;
        incomingScrollY: number;
        seq: number;
      }
    | {
        mode: 'scrub';
        anchorIdx: number;
        anchorScrollY: number;
        settlingToIdx: number | null;
      };

  const [tabStage, setTabStage] = useState<TabStageState>({ mode: 'idle' });
  const tabStageModeRef = useRef<TabStageState['mode']>('idle');
  tabStageModeRef.current = tabStage.mode;
  const tabTrackRef = useRef<HTMLDivElement | null>(null);
  const tabStageTimerRef = useRef<number | null>(null);
  const tabTrackSettleCleanupRef = useRef<(() => void) | null>(null);
  const tabSlideSeqRef = useRef(0);
  const scrubProgressRef = useRef(0);
  const scrubSettlingRef = useRef(false);
  const scrubTargetTabRef = useRef<ActiveTab | null>(null);
  const ledgerSearchCollapseRef = useRef<HTMLDivElement | null>(null);
  const ledgerSearchBoxRef = useRef<HTMLDivElement | null>(null);
  const ledgerSearchToggleRef = useRef<HTMLButtonElement | null>(null);

  const clearTabStageTimer = useCallback(() => {
    if (tabStageTimerRef.current !== null) {
      window.clearTimeout(tabStageTimerRef.current);
      tabStageTimerRef.current = null;
    }
    if (tabTrackSettleCleanupRef.current) {
      const cleanup = tabTrackSettleCleanupRef.current;
      tabTrackSettleCleanupRef.current = null;
      cleanup();
    }
  }, []);

  const scheduleTrackSettle = useCallback(
    (track: HTMLDivElement | null, onSettle: () => void, fallbackMs = 380) => {
      clearTabStageTimer();
      let settled = false;
      let rafId: number | null = null;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTabStageTimer();
        onSettle();
      };
      const onTransitionEnd = (e: TransitionEvent) => {
        if (e.target !== track || e.propertyName !== 'transform') return;
        // Wait 1 rAF so Safari commits the final composited transform before mode switches to idle
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          finish();
        });
      };
      if (track) {
        track.addEventListener('transitionend', onTransitionEnd);
        tabTrackSettleCleanupRef.current = () => {
          track.removeEventListener('transitionend', onTransitionEnd);
          if (rafId !== null) {
            window.cancelAnimationFrame(rafId);
            rafId = null;
          }
        };
      }
      tabStageTimerRef.current = window.setTimeout(finish, fallbackMs);
    },
    [clearTabStageTimer]
  );

  useEffect(() => {
    return () => clearTabStageTimer();
  }, [clearTabStageTimer]);

  useEffect(() => {
    const onScroll = () => {
      if (
        isRestoringTabScrollRef.current ||
        tabStageModeRef.current === 'scrub'
      ) {
        return;
      }
      tabScrollPositionsRef.current[activeTabRef.current] = window.scrollY;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const scrollTabPanelToTop = useCallback((tab: ActiveTab) => {
    const behavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth';
    tabScrollPositionsRef.current[tab] = 0;

    const panelEl = panelScrollRefs.current[tab];
    if (panelEl) {
      if (panelEl.scrollTop > 0) {
        panelEl.scrollTo({ top: 0, behavior });
      }
      const descendants = panelEl.querySelectorAll<HTMLElement>(
        'div, section, main, ul'
      );
      for (const el of descendants) {
        if (el.scrollTop > 0 && el.scrollHeight > el.clientHeight) {
          const overflowY = window.getComputedStyle(el).overflowY;
          if (overflowY === 'auto' || overflowY === 'scroll') {
            el.scrollTo({ top: 0, behavior });
          }
        }
      }
    }

    if (!isCompactNavViewportRef.current && tabStageModeRef.current === 'idle') {
      if (window.scrollY > 0) {
        window.scrollTo({ top: 0, behavior });
      }
    }
  }, []);

  const handleTabSelect = useCallback(
    (nextTab: ActiveTab) => {
      const currentTab = activeTabRef.current;
      if (nextTab === currentTab) {
        if (tabStageModeRef.current !== 'scrub' || scrubSettlingRef.current) {
          scrollTabPanelToTop(nextTab);
        }
        return;
      }

      if (scrubSettlingRef.current) {
        if (nextTab === scrubTargetTabRef.current) {
          setActiveTab(nextTab);
          return;
        }
        // User tapped/keyboard-switched to a different tab during scrub-settle: cancel stale settle
        clearTabStageTimer();
        scrubSettlingRef.current = false;
        scrubTargetTabRef.current = null;
      }

      const isMobileShell = isCompactNavViewportRef.current;
      const outgoingScrollY = isMobileShell
        ? 0
        : tabStageModeRef.current === 'scrub'
          ? (tabScrollPositionsRef.current[currentTab] ?? 0)
          : window.scrollY;
      if (!isMobileShell) {
        tabScrollPositionsRef.current[currentTab] = outgoingScrollY;
      }
      const incomingScrollY = isMobileShell
        ? 0
        : (tabScrollPositionsRef.current[nextTab] ?? 0);

      if (prefersReducedMotion()) {
        clearTabStageTimer();
        setTabStage({ mode: 'idle' });
        setActiveTab(nextTab);
        return;
      }

      const fromIdx = Math.max(
        0,
        NAV_ITEMS.findIndex((item) => item.id === currentTab)
      );
      const toIdx = Math.max(
        0,
        NAV_ITEMS.findIndex((item) => item.id === nextTab)
      );

      clearTabStageTimer();
      tabSlideSeqRef.current += 1;
      setTabStage({
        mode: 'tap-slide',
        fromIdx,
        toIdx,
        outgoingScrollY,
        incomingScrollY,
        seq: tabSlideSeqRef.current,
      });
      setActiveTab(nextTab);
    },
    [clearTabStageTimer, scrollTabPanelToTop]
  );

  const handleTabScrubStart = useCallback(() => {
    if (prefersReducedMotion()) return;
    const wasSettling = scrubSettlingRef.current;
    clearTabStageTimer();
    scrubSettlingRef.current = false;
    scrubTargetTabRef.current = null;
    const currentTab = activeTabRef.current;
    const anchorIdx = Math.max(
      0,
      NAV_ITEMS.findIndex((item) => item.id === currentTab)
    );
    let anchorScrollY = 0;
    if (!isCompactNavViewportRef.current) {
      if (wasSettling) {
        // Sync scroll immediately to target tab's saved offset so rapid re-drag mid-settle
        // never captures the previous tab's deferred window.scrollY and blanks short tabs (AI).
        anchorScrollY = tabScrollPositionsRef.current[currentTab] ?? 0;
        isRestoringTabScrollRef.current = true;
        window.scrollTo({ top: anchorScrollY, behavior: 'auto' });
        isRestoringTabScrollRef.current = false;
      } else {
        anchorScrollY = window.scrollY;
        tabScrollPositionsRef.current[currentTab] = anchorScrollY;
      }
    }
    scrubProgressRef.current = anchorIdx;
    setTabStage({
      mode: 'scrub',
      anchorIdx,
      anchorScrollY,
      settlingToIdx: null,
    });
  }, [clearTabStageTimer]);

  const handleTabScrubProgress = useCallback((progress: number) => {
    if (prefersReducedMotion()) return;
    scrubProgressRef.current = progress;
    const track = tabTrackRef.current;
    if (track && tabStageModeRef.current === 'scrub') {
      track.style.transition = 'none';
      track.style.transform = `translate3d(${(-progress * 100).toFixed(3)}%, 0, 0)`;
    }
  }, []);

  const handleTabScrubEnd = useCallback(
    (targetId: ActiveTab, targetIdx: number, committed: boolean) => {
      if (prefersReducedMotion()) return;
      clearTabStageTimer();
      scrubSettlingRef.current = true;
      scrubTargetTabRef.current = committed ? targetId : activeTabRef.current;
      setTabStage((prev) =>
        prev.mode === 'scrub' ? { ...prev, settlingToIdx: targetIdx } : prev
      );

      const track = tabTrackRef.current;
      if (track) {
        track.style.transition =
          'transform 300ms cubic-bezier(0.32, 0.72, 0, 1)';
        track.style.transform = `translate3d(${-targetIdx * 100}%, 0, 0)`;
      }

      scheduleTrackSettle(track, () => {
        scrubSettlingRef.current = false;
        scrubTargetTabRef.current = null;
        const resolvedTab = committed ? targetId : activeTabRef.current;
        setTabStage({ mode: 'idle' });
        if (!isCompactNavViewportRef.current) {
          const targetY = tabScrollPositionsRef.current[resolvedTab] ?? 0;
          isRestoringTabScrollRef.current = true;
          window.scrollTo({ top: targetY, behavior: 'auto' });
          window.requestAnimationFrame(() => {
            window.scrollTo({ top: targetY, behavior: 'auto' });
            isRestoringTabScrollRef.current = false;
          });
        }
      });
    },
    [clearTabStageTimer, scheduleTrackSettle]
  );

  // Imperatively drive 120Hz track positioning across tap-slide, live scrub, and idle rest
  useLayoutEffect(() => {
    const track = tabTrackRef.current;
    if (!track) return;

    const currentActiveIdx = Math.max(
      0,
      NAV_ITEMS.findIndex((item) => item.id === activeTab)
    );

    // Mobile (< md): permanent 4-slot horizontal flex track (0%, -100%, -200%, -300%).
    // Track never switches layout modes or resets transform to 0%, eliminating previous-page button flashes.
    if (isCompactNavViewport) {
      if (tabStage.mode === 'idle') {
        track.style.transition = 'none';
        track.style.transform = `translate3d(${-currentActiveIdx * 100}%, 0, 0)`;
        return;
      }

      if (tabStage.mode === 'scrub') {
        if (tabStage.settlingToIdx === null) {
          track.style.transition = 'none';
          track.style.transform = `translate3d(${(-scrubProgressRef.current * 100).toFixed(3)}%, 0, 0)`;
        } else {
          track.style.transition =
            'transform 300ms cubic-bezier(0.32, 0.72, 0, 1)';
          track.style.transform = `translate3d(${-tabStage.settlingToIdx * 100}%, 0, 0)`;
        }
        return;
      }

      // tap-slide on permanent 4-slot mobile track: glide directly from current composited offset to toIdx
      if (!track.style.transform) {
        track.style.transition = 'none';
        track.style.transform = `translate3d(${-tabStage.fromIdx * 100}%, 0, 0)`;
        void track.getBoundingClientRect();
      }
      track.style.transition =
        'transform 300ms cubic-bezier(0.32, 0.72, 0, 1)';
      track.style.transform = `translate3d(${-tabStage.toIdx * 100}%, 0, 0)`;

      scheduleTrackSettle(track, () => {
        isRestoringTabScrollRef.current = false;
        setTabStage({ mode: 'idle' });
      });
      return;
    }

    if (tabStage.mode === 'idle') {
      track.style.transition = '';
      track.style.transform = '';
      return;
    }

    if (tabStage.mode === 'scrub') {
      if (tabStage.settlingToIdx === null) {
        track.style.transition = 'none';
        track.style.transform = `translate3d(${(-scrubProgressRef.current * 100).toFixed(3)}%, 0, 0)`;
      } else {
        track.style.transition =
          'transform 300ms cubic-bezier(0.32, 0.72, 0, 1)';
        track.style.transform = `translate3d(${-tabStage.settlingToIdx * 100}%, 0, 0)`;
      }
      return;
    }

    // tap-slide (desktop): align window scroll pre-paint so marginTop matches viewport with 0-frame jump
    isRestoringTabScrollRef.current = true;
    window.scrollTo({ top: tabStage.incomingScrollY, behavior: 'auto' });
    const movingForward = tabStage.toIdx > tabStage.fromIdx;
    const startX = movingForward ? '0%' : '-100%';
    const targetX = movingForward ? '-100%' : '0%';
    track.style.transition = 'none';
    track.style.transform = `translate3d(${startX}, 0, 0)`;
    // Flush start frame before animating smoothly to target
    void track.getBoundingClientRect();
    track.style.transition = 'transform 300ms cubic-bezier(0.32, 0.72, 0, 1)';
    track.style.transform = `translate3d(${targetX}, 0, 0)`;

    scheduleTrackSettle(track, () => {
      isRestoringTabScrollRef.current = false;
      setTabStage({ mode: 'idle' });
    });
  }, [tabStage, activeTab, isCompactNavViewport, scheduleTrackSettle]);

  useEffect(() => {
    activeTabRef.current = activeTab;
    try {
      sessionStorage.setItem('ft_active_tab_v1', activeTab);
    } catch {
      // ignore
    }
    if (tabStageModeRef.current === 'scrub' || isCompactNavViewportRef.current) {
      return;
    }
    const targetY =
      activeTab === 'ai' ? 0 : (tabScrollPositionsRef.current[activeTab] ?? 0);
    isRestoringTabScrollRef.current = true;
    window.scrollTo({ top: targetY, behavior: 'auto' });
    const rafId = window.requestAnimationFrame(() => {
      window.scrollTo({ top: targetY, behavior: 'auto' });
      isRestoringTabScrollRef.current = false;
    });
    return () => {
      window.cancelAnimationFrame(rafId);
      isRestoringTabScrollRef.current = false;
    };
  }, [activeTab]);
  const settleInitialSubView = 'settle' as const;

  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem('ft_theme_v2');
      if (saved === 'dark' || saved === 'light' || saved === 'system') {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'system';
  });

  const [systemDark, setSystemDark] = useState<boolean>(() => {
    try {
      return Boolean(
        window.matchMedia &&
          window.matchMedia('(prefers-color-scheme: dark)').matches
      );
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    setSystemDark(mql.matches);
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    }
    mql.addListener(onChange);
    return () => mql.removeListener(onChange);
  }, []);

  const theme: 'light' | 'dark' =
    themeMode === 'system' ? (systemDark ? 'dark' : 'light') : themeMode;

  const isMobileViewport = useIsMobileViewport();

  const [elderFont, setElderFont] = useState<boolean>(() => {
    try {
      return localStorage.getItem('ft_elder_font') === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    const color = theme === 'dark' ? '#0b0f17' : '#eceef2';
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
      if (themeMode === 'system') {
        const media = m.getAttribute('media') || '';
        m.setAttribute(
          'content',
          media.includes('dark') ? '#0b0f17' : '#eceef2'
        );
      } else {
        m.setAttribute('content', color);
      }
    });
  }, [theme, themeMode]);

  useEffect(() => {
    try {
      localStorage.setItem('ft_theme_v2', themeMode);
    } catch {
      // ignore
    }
  }, [themeMode]);

  useEffect(() => {
    document.documentElement.dataset.fontScale = elderFont ? 'large' : 'normal';
  }, [elderFont]);

  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authLoadError, setAuthLoadError] = useState<string | null>(null);
  const [invitePreview, setInvitePreview] = useState<InvitePreview | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isNoticeError = Boolean(
    notice && /失敗|錯誤|無法|不支援|無效|逾時|中斷/.test(notice)
  );

  useEffect(() => {
    if (!notice || isNoticeError) return;
    const timer = window.setTimeout(() => setNotice(null), 3200);
    return () => window.clearTimeout(timer);
  }, [notice, isNoticeError]);

  // Auth / Init Forms
  const [ownerName, setOwnerName] = useState('');
  const [ownerAvatar, setOwnerAvatar] = useState('');
  const [initTripSetup, setInitTripSetup] =
    useState<TripSetupValues>(DEFAULT_TRIP_SETUP);
  const [creatingFirstTrip, setCreatingFirstTrip] = useState(false);
  const [createTripOpen, setCreateTripOpen] = useState(false);
  const [joinRoomOpen, setJoinRoomOpen] = useState(false);
  const [pendingRoomJoin, setPendingRoomJoin] = useState<{
    tripId: string;
    tripName: string;
  } | null>(null);
  const [authGateTab, setAuthGateTab] = useState<'login' | 'register'>('login');

  const markDeviceKnownUser = useCallback(() => {
    try {
      localStorage.setItem('ft_known_device_user', '1');
    } catch {
      // ignore
    }
  }, []);
  const [registerName, setRegisterName] = useState('');
  const [registerAvatar, setRegisterAvatar] = useState('');
  const [zeroTripMode, setZeroTripMode] = useState<'choose' | 'create'>(
    'choose'
  );
  const [recoveryCodesOnce, setRecoveryCodesOnce] = useState<string[] | null>(
    null
  );
  const [recoveryExpanded, setRecoveryExpanded] = useState(false);
  const [recoveryCopied, setRecoveryCopied] = useState(false);
  const [inviteDisplayName, setInviteDisplayName] = useState('');
  const [inviteAvatar, setInviteAvatar] = useState('');
  const [avatarPickerMode, setAvatarPickerMode] = useState<
    'owner_init' | 'register' | 'invite' | 'self' | null
  >(null);
  const [savingSelfAvatar, setSavingSelfAvatar] = useState(false);
  const [showRecoveryForm, setShowRecoveryForm] = useState(false);
  const [recoveryInput, setRecoveryInput] = useState('');

  // Authenticated Trip Data
  const [trips, setTrips] = useState<TripDetail[]>([]);
  const [tripsLoaded, setTripsLoaded] = useState(false);
  const [activeTripId, setActiveTripId] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem('ft_active_trip_id_v1');
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      if (activeTripId) {
        sessionStorage.setItem('ft_active_trip_id_v1', activeTripId);
      }
    } catch {
      // ignore
    }
    tabScrollPositionsRef.current = {};
    setLedgerSearchOpen(false);
    setLedgerSearchQuery('');
    setLedgerSearchTags([]);
    window.scrollTo({ top: 0, behavior: 'auto' });
    Object.values(panelScrollRefs.current).forEach((el) => {
      el?.scrollTo({ top: 0, behavior: 'auto' });
    });
  }, [activeTripId]);
  const [members, setMembers] = useState<TripMember[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [settlement, setSettlement] = useState<SettlementResponse | null>(null);
  const [latestInvite, setLatestInvite] = useState<{
    id?: string;
    url: string;
    expiresAt: string;
    purpose: 'join_trip' | 'rebind_passkey';
    maxUses?: number;
    expiresInSeconds?: number;
  } | null>(null);

  // Detail & Edit Modals + Long-Press Peek + Quick Text Parse Modal
  const [peekExpense, setPeekExpense] = useState<ExpenseRecord | null>(null);
  const [detailExpense, setDetailExpense] = useState<ExpenseRecord | null>(
    null
  );
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [expenseEditFromHandoff, setExpenseEditFromHandoff] = useState(false);
  const [expenseModalInitialSection, setExpenseModalInitialSection] = useState<
    ExpenseEditSection | undefined
  >(undefined);
  const [expenseModalInitialDetent, setExpenseModalInitialDetent] = useState<
    SheetDetent | undefined
  >(undefined);
  const [editingExpense, setEditingExpense] = useState<ExpenseRecord | null>(
    null
  );

  // Preload ExpenseDetailModal & ExpenseModal chunks on Peek/Detail open for 0ms handoff
  useEffect(() => {
    if (peekExpense) {
      void loadExpenseDetailModal();
      void import('./components/ExpenseModal');
    }
  }, [peekExpense]);

  useEffect(() => {
    if (detailExpense) {
      void import('./components/ExpenseModal');
    }
  }, [detailExpense]);
  const [pendingDeleteExpense, setPendingDeleteExpense] =
    useState<ExpenseRecord | null>(null);
  const [deletingExpenseBusy, setDeletingExpenseBusy] = useState(false);
  const [bgReceiptParse, setBgReceiptParse] = useState<
    | { status: 'parsing'; jobId: number; photoCount: number }
    | {
        status: 'ready';
        jobId: number;
        drafts: ExpenseDraftPrefill[];
        label: string;
        hasMismatch: boolean;
      }
    | { status: 'error'; jobId: number; message: string }
    | null
  >(null);
  const bgReceiptJobIdRef = useRef(0);
  const [ledgerSearchOpen, setLedgerSearchOpen] = useState(false);
  const [ledgerSearchQuery, setLedgerSearchQuery] = useState('');
  const [ledgerSearchTags, setLedgerSearchTags] = useState<LedgerSearchTag[]>(
    []
  );
  const [externalAiAskRequest, setExternalAiAskRequest] = useState<{
    id: number;
    prompt: string;
  } | null>(null);
  const ledgerSearchInputRef = useRef<HTMLInputElement | null>(null);
  const resumePersonalSettingsAfterAvatarRef = useRef(false);
  const [prefillDraft, setPrefillDraft] = useState<ExpenseDraftPrefill | null>(
    null
  );
  const [batchDrafts, setBatchDrafts] = useState<ExpenseDraftPrefill[] | null>(
    null
  );
  const [batchSourceLabel, setBatchSourceLabel] = useState<string | undefined>(
    undefined
  );
  const [editingBatchIndex, setEditingBatchIndex] = useState<number | null>(
    null
  );
  const [saveJobs, setSaveJobs] = useState<QueuedExpenseSaveJob[]>(() =>
    loadPendingExpenseSaves()
  );
  const saveJobsRef = useRef<QueuedExpenseSaveJob[]>(saveJobs);
  saveJobsRef.current = saveJobs;

  useEffect(() => {
    savePendingExpenseSaves(saveJobs);
  }, [saveJobs]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onStorage = (e: StorageEvent) => {
      if (e.key === PENDING_EXPENSE_SAVES_STORAGE_KEY) {
        setSaveJobs(loadPendingExpenseSaves());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const [quickTextOpen, setQuickTextOpen] = useState(false);
  const [quickDefaultCurrency, setQuickDefaultCurrency] = useState<string>('JPY');
  const [quickTextInput, setQuickTextInput] = useState('');
  const [quickTextBusy, setQuickTextBusy] = useState(false);
  const [quickRecording, setQuickRecording] = useState(false);
  const [quickRecordSeconds, setQuickRecordSeconds] = useState(0);
  const quickRecorderRef = useRef<MediaRecorder | null>(null);
  const quickChunksRef = useRef<Blob[]>([]);
  const quickTimerRef = useRef<number | null>(null);
  const [receiptCaptureOpen, setReceiptCaptureOpen] = useState(false);
  const [priceCalcOpen, setPriceCalcOpen] = useState(false);
  const [ledgerView, setLedgerView] = useState<'all' | 'mine' | 'my_paid'>('all');
  const [myPaidFilter, setMyPaidFilter] = useState<
    'all' | 'unreconciled' | 'pending'
  >('all');
  const [expandedMyExpenseIds, setExpandedMyExpenseIds] = useState<Set<string>>(
    () => new Set()
  );
  const [sharingMyExpenses, setSharingMyExpenses] = useState(false);
  const [sharingMyExpensesPreview, setSharingMyExpensesPreview] =
    useState(false);
  const [myExpensesPreview, setMyExpensesPreview] = useState<{
    pages: ShareImagePage[];
    title: string;
    subtitle?: string;
  } | null>(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [personalSettingsOpen, setPersonalSettingsOpen] = useState(false);
  const [personalSettingsSection, setPersonalSettingsSection] =
    useState<PersonalSettingsSection | null>(null);
  const openPersonalSettings = useCallback(
    (section: PersonalSettingsSection | null = null) => {
      setPersonalSettingsSection(section);
      setPersonalSettingsOpen(true);
    },
    []
  );
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const authUserId = authStatus?.user?.id ?? null;
  const isUserAuthenticated = Boolean(authStatus?.authenticated && authUserId);
  const prevAuthUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    const prevId = prevAuthUserIdRef.current;
    prevAuthUserIdRef.current = authUserId;
    if (prevId && prevId !== authUserId) {
      void loadPersonalSettingsModal()
        .then((m) => m.invalidatePersonalDeviceCache(prevId))
        .catch(() => {});
    }
    if (authUserId && prevId !== authUserId) {
      void loadPersonalSettingsModal()
        .then((m) => m.invalidatePersonalDeviceCache(authUserId))
        .catch(() => {});
    }
  }, [authUserId]);
  useEffect(() => {
    if (!ENABLE_ONE_TIME_DEVICE_LABEL_REFRESH) {
      clearDeviceLabelRefreshStorage();
      return;
    }
    if (!isUserAuthenticated || !authUserId) return;
    void runOneTimeDeviceLabelRefresh(authUserId, {
      onRefreshed: () => {
        void loadPersonalSettingsModal()
          .then((m) => m.invalidatePersonalDeviceCache(authUserId))
          .catch(() => {});
      },
    });
  }, [isUserAuthenticated, authUserId]);
  useEffect(() => {
    if (!profileMenuOpen || !authUserId) return;
    void loadPersonalSettingsModal()
      .then((m) => m.prefetchPersonalSettingsData(authUserId))
      .catch(() => {});
    void loadJoinRoomQrModal().catch(() => {});
  }, [profileMenuOpen, authUserId]);
  useEffect(() => {
    if (!profileMenuOpen || isMobileViewport) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        profileMenuRef.current &&
        !profileMenuRef.current.contains(e.target as Node)
      ) {
        setProfileMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setProfileMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [profileMenuOpen, isMobileViewport]);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const keyboardBlurTimerRef = useRef<number | null>(null);
  const focusedInputRef = useRef<HTMLElement | null>(null);

  const clearKeyboardBlurTimer = useCallback(() => {
    if (keyboardBlurTimerRef.current !== null) {
      window.clearTimeout(keyboardBlurTimerRef.current);
      keyboardBlurTimerRef.current = null;
    }
  }, []);

  const handleKeyboardFocusChange = useCallback(
    (focused: boolean) => {
      clearKeyboardBlurTimer();
      if (focused) {
        if (isCompactNavViewport) {
          if (isElementActiveTextInput(document.activeElement)) {
            focusedInputRef.current = document.activeElement;
          }
          setKeyboardOpen(true);
        }
        return;
      }
      keyboardBlurTimerRef.current = window.setTimeout(() => {
        keyboardBlurTimerRef.current = null;
        if (!isElementActiveTextInput(document.activeElement)) {
          focusedInputRef.current = null;
          setKeyboardOpen(false);
        }
      }, 150);
    },
    [clearKeyboardBlurTimer, isCompactNavViewport]
  );

  useEffect(() => {
    if (!isCompactNavViewport) {
      clearKeyboardBlurTimer();
      focusedInputRef.current = null;
      setKeyboardOpen(false);
      return;
    }

    const onFocusIn = (e: FocusEvent) => {
      const target = e.target;
      if (target instanceof Element && isElementActiveTextInput(target)) {
        clearKeyboardBlurTimer();
        focusedInputRef.current = target;
        setKeyboardOpen(true);
      }
    };

    const onFocusOut = (e: FocusEvent) => {
      const target = e.target;
      if (target instanceof Element && target.matches(TEXT_INPUT_SELECTOR)) {
        clearKeyboardBlurTimer();
        keyboardBlurTimerRef.current = window.setTimeout(() => {
          keyboardBlurTimerRef.current = null;
          if (!isElementActiveTextInput(document.activeElement)) {
            focusedInputRef.current = null;
            setKeyboardOpen(false);
          }
        }, 150);
      }
    };

    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      clearKeyboardBlurTimer();
    };
  }, [clearKeyboardBlurTimer, isCompactNavViewport]);

  // Guard against unmounted/disabled/inert inputs + snap iOS Safari root viewport cleanly
  // back to top: 0 across ALL mobile tabs when keyboard closes (including post-dismiss settle at ~320ms)
  // so the bottom menu bar never drifts vertically.
  useEffect(() => {
    if (keyboardOpen || !isCompactNavViewport) return;
    const snapTop = () => {
      if (typeof window !== 'undefined' && window.scrollY > 0) {
        window.scrollTo(0, 0);
      }
    };
    snapTop();
    const timer = window.setTimeout(snapTop, 320);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', snapTop);
    return () => {
      window.clearTimeout(timer);
      vv?.removeEventListener('resize', snapTop);
    };
  }, [keyboardOpen, activeTab, isCompactNavViewport]);

  // Safari/iOS-safe outside-tap dismissal for Spotlight search suggestion tray
  // (avoids WebKit input blur firing with relatedTarget=null before chip tap completes)
  useEffect(() => {
    if (!ledgerSearchOpen) return;
    const onOutsidePointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (ledgerSearchBoxRef.current?.contains(target)) return;
      if (ledgerSearchToggleRef.current?.contains(target)) return;
      if (
        document.activeElement instanceof HTMLElement &&
        ledgerSearchCollapseRef.current?.contains(document.activeElement)
      ) {
        document.activeElement.blur();
      }
      setLedgerSearchOpen(false);
    };
    document.addEventListener('pointerdown', onOutsidePointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', onOutsidePointerDown, true);
    };
  }, [ledgerSearchOpen]);

  useEffect(() => {
    if (!keyboardOpen) return;
    if (!isCompactNavViewport) {
      clearKeyboardBlurTimer();
      focusedInputRef.current = null;
      setKeyboardOpen(false);
      return;
    }

    const verifyFocusStillValid = (force = false) => {
      if (isElementActiveTextInput(document.activeElement)) {
        focusedInputRef.current = document.activeElement;
        return;
      }
      if (
        !force &&
        document.activeElement instanceof Element &&
        document.activeElement.closest('[data-keep-composer-focus="true"]')
      ) {
        return;
      }
      const tracked = focusedInputRef.current;
      const trackedInvalid =
        tracked !== null && !isElementActiveTextInput(tracked);
      if (force || trackedInvalid || keyboardBlurTimerRef.current === null) {
        clearKeyboardBlurTimer();
        focusedInputRef.current = null;
        setKeyboardOpen(false);
      }
    };

    const observer = new MutationObserver(() => {
      verifyFocusStillValid(false);
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled', 'inert', 'hidden', 'aria-hidden'],
    });

    const vv = window.visualViewport;
    const onViewportResize = () => {
      verifyFocusStillValid(false);
    };
    const onWindowBlur = () => {
      verifyFocusStillValid(true);
    };
    vv?.addEventListener('resize', onViewportResize);
    window.addEventListener('blur', onWindowBlur);

    return () => {
      observer.disconnect();
      vv?.removeEventListener('resize', onViewportResize);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [keyboardOpen, isCompactNavViewport, clearKeyboardBlurTimer]);
  const [tourOpen, setTourOpen] = useState(false);
  const [featureGuideOpen, setFeatureGuideOpen] = useState(false);
  const [pendingAiEditProposal, setPendingAiEditProposal] =
    useState<ProposedExpenseEdit | null>(null);
  const [editingProposalId, setEditingProposalId] = useState<string | null>(
    null
  );
  const [appliedProposalIds, setAppliedProposalIds] = useState<Set<string>>(
    () => new Set()
  );
  const [tourPromptDismissed, setTourPromptDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('ft_tour_done_v1') === '1';
    } catch {
      return true;
    }
  });

  const isAuthedReady = Boolean(
    authStatus?.authenticated && authStatus.user && activeTripId
  );

  function finishTour() {
    setTourOpen(false);
    setTourPromptDismissed(true);
    try {
      localStorage.setItem('ft_tour_done_v1', '1');
    } catch {
      // ignore
    }
  }

  function startTourReplay() {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    clearTabStageTimer();
    setTabStage({ mode: 'idle' });
    setActiveTab('expenses');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' });
      panelScrollRefs.current.expenses?.scrollTo({ top: 0, behavior: 'auto' });
    }
    window.setTimeout(() => setTourOpen(true), 120);
  }

  function cycleThemeMode() {
    setThemeMode((prev) =>
      prev === 'system' ? 'light' : prev === 'light' ? 'dark' : 'system'
    );
  }

  function toggleElderFont() {
    setElderFont((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('ft_elder_font', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }

  const tripRefreshSeqRef = useRef(0);

  const refreshAuthAndTrips = useCallback(async (): Promise<AuthStatus | null> => {
    try {
      setAuthLoadError(null);
      let shouldSpeculateTrips = false;
      try {
        shouldSpeculateTrips =
          localStorage.getItem('ft_known_device_user') === '1';
      } catch {
        // ignore storage errors
      }
      const speculativeTripsPromise = shouldSpeculateTrips
        ? fetch('/api/trips').catch(() => null)
        : null;
      const res = await fetch('/api/auth/status');
      if (!res.ok) {
        throw new Error(`伺服器暫時無回應 · ${res.status}`);
      }
      const data = (await res.json()) as AuthStatus;
      setAuthStatus(data);
      if (data.authenticated) {
        markDeviceKnownUser();
        const specRes = speculativeTripsPromise
          ? await speculativeTripsPromise
          : null;
        const tripRes =
          specRes && specRes.ok ? specRes : await fetch('/api/trips');
        if (!tripRes.ok) {
          throw new Error(`載入帳本列表失敗 · ${tripRes.status}`);
        }
        const tripData = (await tripRes.json()) as { trips: TripDetail[] };
        setTrips(tripData.trips);
        setActiveTripId((prev) =>
          prev && tripData.trips.some((t) => t.id === prev)
            ? prev
            : (tripData.trips[0]?.id ?? null)
        );
        setTripsLoaded(true);
      } else {
        setTrips([]);
        setActiveTripId(null);
        setTripsLoaded(false);
      }
      return data;
    } catch (err) {
      setAuthLoadError(
        err instanceof Error ? err.message : '無法連線至伺服器，請稍後再試'
      );
      return null;
    }
  }, [markDeviceKnownUser]);

  const refreshTripData = useCallback(async (tripId: string) => {
    const seq = ++tripRefreshSeqRef.current;
    const [memRes, expRes, setRes] = await Promise.all([
      fetch(`/api/trips/${tripId}/members`),
      fetch(`/api/trips/${tripId}/expenses`),
      fetch(`/api/trips/${tripId}/settlement?mode=minimal`),
    ]);
    if (seq !== tripRefreshSeqRef.current) return;
    if (memRes.status === 403 || expRes.status === 403) {
      await refreshAuthAndTrips();
      return;
    }
    if (memRes.ok) {
      const d = (await memRes.json()) as { members: TripMember[] };
      if (seq === tripRefreshSeqRef.current) setMembers(d.members);
    }
    if (expRes.ok) {
      const d = (await expRes.json()) as { expenses: ExpenseRecord[] };
      if (seq === tripRefreshSeqRef.current) {
        setExpenses(d.expenses);
        setDetailExpense((prev) =>
          prev ? (d.expenses.find((e) => e.id === prev.id) ?? null) : null
        );
      }
    }
    if (setRes.ok) {
      const d = (await setRes.json()) as SettlementResponse;
      if (seq === tripRefreshSeqRef.current) setSettlement(d);
    }
  }, [refreshAuthAndTrips]);

  useEffect(() => {
    void refreshAuthAndTrips();
  }, [refreshAuthAndTrips]);

  useEffect(() => {
    if (!inviteToken) return;
    fetch(`/api/invites/preview?token=${encodeURIComponent(inviteToken)}`)
      .then((r) => r.json() as Promise<InvitePreview>)
      .then((data) => setInvitePreview(data))
      .catch(() =>
        setInvitePreview({ valid: false, error: '無法驗證邀請連結' })
      );
  }, [inviteToken]);

  // Auto-poll after Passkey registration when waiting for Owner approval -> jump straight to Home once approved!
  useEffect(() => {
    if (!pendingApprovalWait) return;
    let cancelled = false;
    async function checkApproval() {
      if (!pendingApprovalWait || cancelled) return;
      try {
        const res = await fetch('/api/invites/approval-status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            approvalPollToken: pendingApprovalWait.pollToken,
          }),
        });
        const data = (await res.json()) as { status?: string };
        if (cancelled) return;
        if (res.ok && data.status === 'approved') {
          setPendingApprovalWait(null);
          setInviteToken(null);
          setInvitePreview(null);
          window.history.replaceState({}, '', '/');
          setActiveTab('expenses');
          await refreshAuthAndTrips();
          setNotice('管理員已核准，歡迎加入行程！');
        } else if (res.status === 403 || res.status === 410) {
          setPendingApprovalWait(null);
          setNotice('核准狀態已更新，請直接點擊 Passkey 登入');
        }
      } catch {
        // retry next tick
      }
    }
    const timer = window.setInterval(() => void checkApproval(), 2500);
    const onVis = () => {
      if (document.visibilityState === 'visible') void checkApproval();
    };
    const onFocus = () => void checkApproval();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', onFocus);
    };
  }, [pendingApprovalWait, refreshAuthAndTrips]);

  // Poll GET /api/trips while an authenticated member waits for Owner approval on a room join
  useEffect(() => {
    if (!pendingRoomJoin || !authStatus?.authenticated) return;
    let cancelled = false;
    async function checkRoomApproval() {
      if (!pendingRoomJoin || cancelled) return;
      try {
        const res = await fetch('/api/trips');
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { trips?: TripDetail[] };
        const list = data.trips || [];
        const matched = list.find((t) => t.id === pendingRoomJoin.tripId);
        if (matched && !cancelled) {
          setTrips(list);
          setTripsLoaded(true);
          setActiveTripId(matched.id);
          setActiveTab('expenses');
          setPendingRoomJoin(null);
          setNotice(`已核准加入「${matched.name || pendingRoomJoin.tripName}」`);
        }
      } catch {
        // retry next tick
      }
    }
    const timer = window.setInterval(() => void checkRoomApproval(), 2500);
    const onVis = () => {
      if (document.visibilityState === 'visible') void checkRoomApproval();
    };
    const onFocus = () => void checkRoomApproval();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', onFocus);
    };
  }, [pendingRoomJoin, authStatus?.authenticated]);

  interface SyncSnapshot {
    tripId: string;
    expenseCount: number;
    latestExpenseUpdatedAt: string;
    latestExpenseCreatedAt: string;
    activeMemberCount: number;
    pendingMemberCount: number;
    markCount: number;
    latestMarkAt: string;
    joinChannelPaused?: boolean;
    deviceBindPaused?: boolean;
    maintenanceMode?: boolean;
    loginPaused?: boolean;
    tripJoinPaused?: boolean;
  }
  const syncSnapshotRef = useRef<SyncSnapshot | null>(null);
  const muteNextSyncNoticeRef = useRef<number>(0);
  const syncNeedsBaselineRef = useRef<boolean>(false);
  const selfMutationSeqRef = useRef<number>(0);
  // Short-lived, progressive-backoff watch window armed ONLY right after generating a trip join QR code
  // (catches joins within 2.5s–6s even after closing the QR modal, using <= 6 lightweight requests total, then stops completely)
  const inviteWatchRef = useRef<{
    tripId: string;
    watchUntilMs: number;
    remainingSlots: number;
  } | null>(null);
  const [inviteWatchEpoch, setInviteWatchEpoch] = useState(0);
  const triggerImmediateSyncRef = useRef<((force?: boolean) => void) | null>(
    null
  );

  const markSelfMutation = useCallback(() => {
    selfMutationSeqRef.current += 1;
    syncNeedsBaselineRef.current = true;
    muteNextSyncNoticeRef.current = Date.now() + 4000;
  }, []);

  const runSaveJob = useCallback(
    async (job: QueuedExpenseSaveJob) => {
      const result = await executeExpenseSaveJob(job);
      if (result.ok) {
        setSaveJobs((prev) => prev.filter((item) => item.id !== job.id));
        if (!result.unchanged) {
          markSelfMutation();
          void refreshTripData(job.tripId);
          setNotice(
            job.isEdit ? `已更新「${job.title}」` : `已儲存「${job.title}」`
          );
        }
      } else {
        setSaveJobs((prev) =>
          prev.map((item) =>
            item.id === job.id
              ? {
                  ...item,
                  status: 'failed',
                  error: result.error,
                  retryCount: item.retryCount + 1,
                  nonRetryable: Boolean(result.nonRetryable),
                  httpStatus: result.status,
                }
              : item
          )
        );
        setNotice(
          result.nonRetryable
            ? `「${job.title}」無法儲存：${result.error}`
            : `「${job.title}」上傳失敗，已暫存待重試`
        );
      }
    },
    [markSelfMutation, refreshTripData]
  );

  const enqueueExpenseSave = useCallback(
    (jobInput: ExpenseSaveJobInput) => {
      const job = createQueuedExpenseSaveJob(jobInput);
      setSaveJobs((prev) => [job, ...prev]);
      if (editingBatchIndex !== null) {
        setBatchDrafts((prev) => {
          if (!prev) return null;
          const next = prev.filter((_, i) => i !== editingBatchIndex);
          return next.length > 0 ? next : null;
        });
        setEditingBatchIndex(null);
      }
      void runSaveJob(job);
    },
    [editingBatchIndex, runSaveJob]
  );

  const retryExpenseSave = useCallback(
    (jobId: string) => {
      const target = saveJobsRef.current.find((j) => j.id === jobId);
      if (!target || target.status === 'saving') return;
      const nextJob: QueuedExpenseSaveJob = {
        ...target,
        status: 'saving',
        error: undefined,
      };
      setSaveJobs((prev) =>
        prev.map((item) => (item.id === jobId ? nextJob : item))
      );
      void runSaveJob(nextJob);
    },
    [runSaveJob]
  );

  const retryAllFailedSaves = useCallback(() => {
    const failed = saveJobsRef.current.filter((j) => j.status === 'failed');
    if (failed.length === 0) return;
    setSaveJobs((prev) =>
      prev.map((item) =>
        item.status === 'failed'
          ? { ...item, status: 'saving', error: undefined }
          : item
      )
    );
    for (const job of failed) {
      void runSaveJob({ ...job, status: 'saving', error: undefined });
    }
  }, [runSaveJob]);

  const discardExpenseSave = useCallback((jobId: string) => {
    setSaveJobs((prev) => prev.filter((item) => item.id !== jobId));
  }, []);

  useEffect(() => {
    const onOnline = () => {
      const retryable = saveJobsRef.current.filter(
        (j) =>
          j.status === 'failed' &&
          !j.nonRetryable &&
          j.retryCount < MAX_AUTO_SAVE_RETRIES
      );
      if (retryable.length === 0) return;
      setNotice(`網路已恢復，正在自動重傳 ${retryable.length} 筆暫存消費…`);
      setSaveJobs((prev) =>
        prev.map((item) =>
          item.status === 'failed' &&
          !item.nonRetryable &&
          item.retryCount < MAX_AUTO_SAVE_RETRIES
            ? { ...item, status: 'saving', error: undefined }
            : item
        )
      );
      for (const job of retryable) {
        void runSaveJob({ ...job, status: 'saving', error: undefined });
      }
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [runSaveJob]);

  useEffect(() => {
    if (authStatus?.authenticated && activeTripId) {
      syncSnapshotRef.current = null;
      syncNeedsBaselineRef.current = false;
      void refreshTripData(activeTripId);
    }
  }, [authStatus?.authenticated, activeTripId, refreshTripData]);

  // Deep-link ?tab=family from OS Web Push notification tap & live Service Worker push bridge
  useEffect(() => {
    if (!authStatus?.authenticated || typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      const requestedTab = url.searchParams.get('tab');
      if (
        requestedTab === 'expenses' ||
        requestedTab === 'ai' ||
        requestedTab === 'settle' ||
        requestedTab === 'family'
      ) {
        handleTabSelect(requestedTab);
        url.searchParams.delete('tab');
        window.history.replaceState(
          null,
          '',
          url.pathname + url.search + url.hash
        );
      }
    } catch {
      // ignore URL parse errors
    }
  }, [authStatus?.authenticated, handleTabSelect]);

  useEffect(() => {
    if (
      !authStatus?.authenticated ||
      typeof navigator === 'undefined' ||
      !('serviceWorker' in navigator)
    ) {
      return;
    }
    const onSwMessage = (event: MessageEvent) => {
      const msg = event.data as
        | { type?: string; url?: string; tag?: string }
        | undefined;
      if (!msg?.type) return;
      if (msg.type === 'KAIROS_PUSH_EVENT') {
        // Zero-polling instant wakeup whenever a Web Push arrives while the app is open
        triggerImmediateSyncRef.current?.(true);
      } else if (msg.type === 'KAIROS_NOTIFICATION_CLICK') {
        if (
          msg.url?.includes('tab=family') ||
          msg.tag?.startsWith('member-join-')
        ) {
          handleTabSelect('family');
        }
        triggerImmediateSyncRef.current?.(true);
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () =>
      navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, [authStatus?.authenticated, handleTabSelect]);

  // Background auto-sync polling + progressive-backoff post-QR watch + immediate refresh on tab focus
  useEffect(() => {
    const activeWatch =
      inviteWatchRef.current &&
      inviteWatchRef.current.tripId === activeTripId &&
      inviteWatchRef.current.watchUntilMs > Date.now()
        ? inviteWatchRef.current
        : null;
    if (
      !authStatus?.authenticated ||
      !activeTripId ||
      (!syncPrefs.enabled && !activeWatch)
    ) {
      triggerImmediateSyncRef.current = null;
      return;
    }
    let cancelled = false;
    let inFlight = false;
    let lastPolledAt = 0;
    let watchTimer: number | null = null;

    const clearWatchTimer = () => {
      if (watchTimer !== null) {
        window.clearTimeout(watchTimer);
        watchTimer = null;
      }
    };

    async function pollSyncState(force = false) {
      const now = Date.now();
      const minGapMs = force ? 400 : 2000;
      if (
        cancelled ||
        inFlight ||
        now - lastPolledAt < minGapMs ||
        (!force && document.visibilityState !== 'visible') ||
        !activeTripId
      ) {
        return;
      }
      const mutationSeqAtStart = selfMutationSeqRef.current;
      const needsBaselineAtStart = syncNeedsBaselineRef.current;
      inFlight = true;
      lastPolledAt = now;
      try {
        const res = await fetch(`/api/trips/${activeTripId}/sync-state`);
        if (cancelled) return;
        if (res.status === 401) {
          const latestAuth = await refreshAuthAndTrips();
          if (latestAuth && !latestAuth.authenticated) {
            setNotice('此裝置登入已失效或已被遠端登出，請重新登入');
          }
          return;
        }
        if (res.status === 403) {
          await refreshAuthAndTrips();
          setNotice('此帳本存取權限已變更，已為你同步最新帳本列表');
          return;
        }
        if (res.status === 503) {
          await refreshAuthAndTrips();
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as Omit<SyncSnapshot, 'tripId'>;
        const next: SyncSnapshot = { tripId: activeTripId, ...data };
        const prev = syncSnapshotRef.current;

        if (
          typeof data.joinChannelPaused === 'boolean' ||
          typeof data.deviceBindPaused === 'boolean' ||
          typeof data.maintenanceMode === 'boolean' ||
          typeof data.loginPaused === 'boolean'
        ) {
          setAuthStatus((curr) => {
            if (!curr) return curr;
            const nextJoin = data.joinChannelPaused ?? curr.joinChannelPaused;
            const nextBind = data.deviceBindPaused ?? curr.deviceBindPaused;
            const nextMaint = data.maintenanceMode ?? curr.maintenanceMode;
            const nextLogin = data.loginPaused ?? curr.loginPaused;
            if (
              nextJoin === curr.joinChannelPaused &&
              nextBind === curr.deviceBindPaused &&
              nextMaint === curr.maintenanceMode &&
              nextLogin === curr.loginPaused
            ) {
              return curr;
            }
            return {
              ...curr,
              joinChannelPaused: nextJoin,
              deviceBindPaused: nextBind,
              maintenanceMode: nextMaint,
              loginPaused: nextLogin,
            };
          });
        }
        if (typeof data.tripJoinPaused === 'boolean') {
          if (data.tripJoinPaused && inviteWatchRef.current?.tripId === activeTripId) {
            inviteWatchRef.current = null;
            clearWatchTimer();
          }
          setTrips((curr) => {
            const target = curr.find((t) => t.id === activeTripId);
            if (!target || Boolean(target.joinPaused) === data.tripJoinPaused) {
              return curr;
            }
            return curr.map((t) =>
              t.id === activeTripId
                ? { ...t, joinPaused: data.tripJoinPaused }
                : t
            );
          });
        }

        if (selfMutationSeqRef.current !== mutationSeqAtStart) {
          syncSnapshotRef.current = next;
          return;
        }

        if (
          !prev ||
          prev.tripId !== activeTripId ||
          needsBaselineAtStart ||
          syncNeedsBaselineRef.current
        ) {
          syncNeedsBaselineRef.current = false;
          syncSnapshotRef.current = next;
          return;
        }

        const pendingDelta = Math.max(
          0,
          next.pendingMemberCount - prev.pendingMemberCount
        );
        const activeDelta = Math.max(
          0,
          next.activeMemberCount - prev.activeMemberCount
        );
        const newMemberJoined = pendingDelta > 0 || activeDelta > 0;
        const newExpenseAdded =
          next.expenseCount > prev.expenseCount ||
          (next.latestExpenseCreatedAt > prev.latestExpenseCreatedAt &&
            next.expenseCount >= prev.expenseCount);
        const expenseOrSettlementUpdated =
          next.latestExpenseUpdatedAt !== prev.latestExpenseUpdatedAt ||
          next.expenseCount !== prev.expenseCount ||
          next.markCount !== prev.markCount ||
          next.latestMarkAt !== prev.latestMarkAt;

        const changed =
          newMemberJoined || newExpenseAdded || expenseOrSettlementUpdated;
        syncSnapshotRef.current = next;

        // Early-stop the post-QR watch window as soon as the expected invite slot(s) arrive
        if (
          newMemberJoined &&
          inviteWatchRef.current &&
          inviteWatchRef.current.tripId === activeTripId
        ) {
          inviteWatchRef.current.remainingSlots -= pendingDelta + activeDelta;
          if (inviteWatchRef.current.remainingSlots <= 0) {
            inviteWatchRef.current = null;
            clearWatchTimer();
          }
        }

        if (!changed) return;

        await refreshTripData(activeTripId);
        if (Date.now() < muteNextSyncNoticeRef.current) return;

        if (pendingDelta > 0 && syncPrefs.notifyNewMember) {
          setNotice('有新成員申請加入，點此前往「設定」核准');
        } else if (activeDelta > 0 && syncPrefs.notifyNewMember) {
          setNotice('行程成員已更新');
        } else if (newExpenseAdded && syncPrefs.notifyNewExpense) {
          setNotice('帳本有新消費紀錄，已自動同步');
        } else if (expenseOrSettlementUpdated && syncPrefs.notifyUpdateExpense) {
          setNotice('帳本消費或收款狀態已更新');
        }
      } catch {
        // ignore transient network errors
      } finally {
        inFlight = false;
      }
    }

    triggerImmediateSyncRef.current = (force = false) => {
      void pollSyncState(force);
    };

    // Progressive-backoff post-QR watch schedule (2.5s -> 3.5s -> 5s -> 7s -> 9s -> 12s, <= 6 lightweight checks total)
    const WATCH_BACKOFF_MS = [2500, 3500, 5000, 7000, 9000, 12000];
    let watchStep = 0;
    const scheduleNextWatchStep = () => {
      clearWatchTimer();
      const watch = inviteWatchRef.current;
      if (
        cancelled ||
        !watch ||
        watch.tripId !== activeTripId ||
        Date.now() >= watch.watchUntilMs
      ) {
        if (watch && Date.now() >= watch.watchUntilMs) {
          inviteWatchRef.current = null;
        }
        return;
      }
      const delay =
        WATCH_BACKOFF_MS[Math.min(watchStep, WATCH_BACKOFF_MS.length - 1)]!;
      watchStep += 1;
      watchTimer = window.setTimeout(() => {
        watchTimer = null;
        if (cancelled) return;
        const latestWatch = inviteWatchRef.current;
        if (
          !latestWatch ||
          latestWatch.tripId !== activeTripId ||
          Date.now() >= latestWatch.watchUntilMs
        ) {
          if (latestWatch && Date.now() >= latestWatch.watchUntilMs) {
            inviteWatchRef.current = null;
          }
          return;
        }
        if (document.visibilityState === 'visible') {
          void pollSyncState(false);
        }
        scheduleNextWatchStep();
      }, delay);
    };

    // Prime baseline snapshot immediately
    void pollSyncState(false);
    if (activeWatch) {
      scheduleNextWatchStep();
    }
    const timer = syncPrefs.enabled
      ? window.setInterval(
          () => void pollSyncState(false),
          syncPrefs.intervalSec * 1000
        )
      : null;
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        const hasLiveWatch = Boolean(
          inviteWatchRef.current &&
            inviteWatchRef.current.tripId === activeTripId &&
            inviteWatchRef.current.watchUntilMs > Date.now()
        );
        void pollSyncState(hasLiveWatch);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      cancelled = true;
      triggerImmediateSyncRef.current = null;
      clearWatchTimer();
      if (timer !== null) window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [
    authStatus?.authenticated,
    activeTripId,
    syncPrefs,
    inviteWatchEpoch,
    refreshTripData,
    refreshAuthAndTrips,
  ]);

  const activeTrip = trips.find((t) => t.id === activeTripId) ?? null;

  const memberNameMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.display_name])),
    [members]
  );
  const memberAvatarMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.avatar ?? ''])),
    [members]
  );

  // Client-side Step-Up TTL tracking (mirrors server 3-min STEP_UP_TTL_MS with 5s safety margin)
  const stepUpExpiresAtMsRef = useRef<number>(0);
  useEffect(() => {
    if (!authStatus?.authenticated || !authStatus.stepUpActive) {
      stepUpExpiresAtMsRef.current = 0;
      return;
    }
    const parsedMs = authStatus.stepUpExpiresAt
      ? Date.parse(authStatus.stepUpExpiresAt)
      : NaN;
    const expiresMs = Number.isFinite(parsedMs)
      ? parsedMs
      : Date.now() + 175_000;
    stepUpExpiresAtMsRef.current = expiresMs;
    const remainingMs = expiresMs - Date.now();
    if (remainingMs <= 0) {
      stepUpExpiresAtMsRef.current = 0;
      setAuthStatus((prev) =>
        prev && prev.stepUpActive
          ? { ...prev, stepUpActive: false, stepUpExpiresAt: null }
          : prev
      );
      return;
    }
    const timer = window.setTimeout(() => {
      stepUpExpiresAtMsRef.current = 0;
      setAuthStatus((prev) =>
        prev && prev.stepUpActive
          ? { ...prev, stepUpActive: false, stepUpExpiresAt: null }
          : prev
      );
    }, remainingMs);
    return () => window.clearTimeout(timer);
  }, [
    authStatus?.authenticated,
    authStatus?.stepUpActive,
    authStatus?.stepUpExpiresAt,
  ]);

  function isClientStepUpFresh(): boolean {
    return Boolean(
      authStatus?.stepUpActive &&
        stepUpExpiresAtMsRef.current > Date.now() + 5000
    );
  }

  // forceFresh = true: always prompt Passkey again, even inside the 3-minute step-up window
  async function ensureStepUp(forceFresh = false): Promise<boolean> {
    if (!forceFresh && isClientStepUpFresh()) return true;
    const optRes = await fetch('/api/auth/step-up/options', { method: 'POST' });
    const optData = (await optRes.json()) as {
      challengeId?: string;
      options?: PublicKeyCredentialRequestOptionsJSON;
      error?: string;
    };
    if (!optRes.ok || !optData.options || !optData.challengeId) {
      throw new Error(optData.error || '無法啟動 Passkey 二次驗證');
    }
    const assertion = await startAuthentication({
      optionsJSON: optData.options,
    });
    const verRes = await fetch('/api/auth/step-up/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: optData.challengeId,
        response: assertion,
      }),
    });
    const verData = (await verRes.json().catch(() => ({}))) as {
      verified?: boolean;
      stepUpExpiresAt?: string;
      error?: string;
    };
    if (!verRes.ok) {
      throw new Error(
        verData.error || 'Passkey 確認失敗，請再試一次生物辨識驗證'
      );
    }
    const nextExpiresIso =
      verData.stepUpExpiresAt || new Date(Date.now() + 180_000).toISOString();
    stepUpExpiresAtMsRef.current = Date.parse(nextExpiresIso);
    setAuthStatus((prev) =>
      prev
        ? { ...prev, stepUpActive: true, stepUpExpiresAt: nextExpiresIso }
        : prev
    );
    await refreshAuthAndTrips();
    return true;
  }

  async function fetchWithStepUp(
    input: string,
    init: RequestInit,
    opts?: { forceFresh?: boolean; skipInitialPrompt?: boolean }
  ): Promise<Response> {
    if (!opts?.skipInitialPrompt) {
      await ensureStepUp(Boolean(opts?.forceFresh));
    }
    const firstRes = await fetch(input, init);
    if (firstRes.status !== 403 || opts?.skipInitialPrompt) {
      return firstRes;
    }
    const errPayload = (await firstRes
      .clone()
      .json()
      .catch(() => ({}))) as { code?: string };
    if (errPayload.code !== 'STEP_UP_REQUIRED') {
      return firstRes;
    }
    stepUpExpiresAtMsRef.current = 0;
    setAuthStatus((prev) =>
      prev ? { ...prev, stepUpActive: false, stepUpExpiresAt: null } : prev
    );
    await ensureStepUp(true);
    return fetch(input, init);
  }

  async function handleOwnerInit() {
    if (!ownerName.trim()) {
      setNotice('請先輸入你的顯示名稱');
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const optRes = await fetch('/api/auth/owner-init/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: ownerName,
          avatar: ownerAvatar,
          skipInitialTrip: true,
        }),
      });
      const optData = (await optRes.json()) as {
        challengeId?: string;
        options?: PublicKeyCredentialCreationOptionsJSON;
        error?: string;
      };
      if (!optRes.ok || !optData.options || !optData.challengeId) {
        throw new Error(optData.error || '初始化失敗');
      }
      const attestation = await startRegistration({
        optionsJSON: optData.options,
      });
      const deviceLabel = await detectDetailedDeviceLabel();
      const { platformLabel, platform } = detectClientEnv();
      const verRes = await fetch('/api/auth/owner-init/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: optData.challengeId,
          deviceLabel,
          platformLabel,
          platform,
          response: attestation,
        }),
      });
      const verData = (await verRes.json()) as {
        verified?: boolean;
        recoveryCodes?: string[];
        error?: string;
      };
      if (!verRes.ok || !verData.verified) {
        throw new Error(verData.error || 'Passkey 建立失敗');
      }
      markDeviceKnownUser();
      setRecoveryCodesOnce(verData.recoveryCodes ?? null);
      setNotice('Passkey 已設定完成！接著建立你的第一本帳本');
      await refreshAuthAndTrips();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '初始化過程發生錯誤');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateFirstTrip() {
    setCreatingFirstTrip(true);
    setNotice(null);
    try {
      const payload = tripSetupToApiPayload(initTripSetup);
      const res = await fetch('/api/trips', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        trip?: { id: string; name: string };
        error?: string;
      };
      if (!res.ok || !data.trip) {
        throw new Error(data.error || '建立帳本失敗');
      }
      await refreshAuthAndTrips();
      setActiveTripId(data.trip.id);
      setActiveTab('expenses');
      setNotice(`已建立「${data.trip.name}」，開始記帳吧`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '建立帳本失敗');
    } finally {
      setCreatingFirstTrip(false);
    }
  }

  async function handleLogin(
    joinInviteOnSuccess?: boolean | React.MouseEvent
  ) {
    const shouldJoinInvite = joinInviteOnSuccess === true;
    setBusy(true);
    setNotice(null);
    try {
      const optRes = await fetch('/api/auth/login/options', { method: 'POST' });
      const optData = (await optRes.json()) as {
        challengeId?: string;
        options?: PublicKeyCredentialRequestOptionsJSON;
        error?: string;
      };
      if (!optRes.ok || !optData.options || !optData.challengeId) {
        throw new Error(optData.error || '無法取得登入挑戰');
      }
      const assertion = await startAuthentication({
        optionsJSON: optData.options,
      });
      const deviceLabel = await detectDetailedDeviceLabel();
      const verRes = await fetch('/api/auth/login/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: optData.challengeId,
          deviceLabel,
          response: assertion,
        }),
      });
      const verData = (await verRes.json()) as {
        verified?: boolean;
        error?: string;
      };
      if (!verRes.ok || !verData.verified) {
        throw new Error(verData.error || '登入失敗');
      }
      markDeviceKnownUser();
      const pendingJoinToken =
        shouldJoinInvite &&
        inviteToken &&
        invitePreview?.purpose !== 'rebind_passkey'
          ? inviteToken
          : null;
      if (inviteToken && !pendingJoinToken) {
        window.history.replaceState({}, '', '/');
        setInviteToken(null);
        setInvitePreview(null);
      }
      setZeroTripMode('choose');
      if (pendingJoinToken) {
        await handleJoinRoomByToken(pendingJoinToken);
      } else {
        await refreshAuthAndTrips();
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '登入過程發生錯誤');
    } finally {
      setBusy(false);
    }
  }

  async function handleMemberRegister() {
    if (!registerName.trim()) {
      setNotice('請輸入你的稱呼');
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const optRes = await fetch('/api/auth/register/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: registerName,
          avatar: registerAvatar,
        }),
      });
      const optData = (await optRes.json()) as {
        challengeId?: string;
        options?: PublicKeyCredentialCreationOptionsJSON;
        error?: string;
      };
      if (!optRes.ok || !optData.options || !optData.challengeId) {
        throw new Error(optData.error || '註冊失敗');
      }
      const attestation = await startRegistration({
        optionsJSON: optData.options,
      });
      const deviceLabel = await detectDetailedDeviceLabel();
      const { platformLabel, platform } = detectClientEnv();
      const verRes = await fetch('/api/auth/register/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: optData.challengeId,
          deviceLabel,
          platformLabel,
          platform,
          response: attestation,
        }),
      });
      const verData = (await verRes.json()) as {
        verified?: boolean;
        error?: string;
      };
      if (!verRes.ok || !verData.verified) {
        throw new Error(verData.error || 'Passkey 註冊失敗');
      }
      markDeviceKnownUser();
      setRegisterName('');
      setRegisterAvatar('');
      setZeroTripMode('choose');
      await refreshAuthAndTrips();
    } catch (err) {
      if (
        err instanceof Error &&
        (err.name === 'InvalidStateError' ||
          /InvalidStateError|previously registered|already registered/i.test(
            err.message
          ))
      ) {
        setAuthGateTab('login');
        setNotice('此裝置已有同步的 Passkey，已為你切換至「登入」');
      } else {
        setNotice(err instanceof Error ? err.message : '註冊過程發生錯誤');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleRedeemInvite() {
    if (!inviteToken) return;
    setBusy(true);
    setNotice(null);
    try {
      const optRes = await fetch('/api/invites/redeem/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: inviteToken,
          displayName: inviteDisplayName,
          avatar: inviteAvatar,
        }),
      });
      const optData = (await optRes.json()) as {
        challengeId?: string;
        options?: PublicKeyCredentialCreationOptionsJSON;
        error?: string;
      };
      if (!optRes.ok || !optData.options || !optData.challengeId) {
        throw new Error(optData.error || '邀請連結無效');
      }
      const attestation = await startRegistration({
        optionsJSON: optData.options,
      });
      const deviceLabel = await detectDetailedDeviceLabel();
      const { platformLabel, platform } = detectClientEnv();
      const verRes = await fetch('/api/invites/redeem/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: optData.challengeId,
          deviceLabel,
          platformLabel,
          platform,
          response: attestation,
        }),
      });
      const verData = (await verRes.json()) as {
        verified?: boolean;
        status?: string;
        approvalPollToken?: string;
        user?: { id: string; displayName: string };
        error?: string;
      };
      if (!verRes.ok || !verData.verified) {
        throw new Error(verData.error || '註冊失敗');
      }
      const wasRebind = invitePreview?.purpose === 'rebind_passkey';
      markDeviceKnownUser();
      window.history.replaceState({}, '', '/');
      setInviteToken(null);
      setInvitePreview(null);
      if (verData.status === 'pending_approval') {
        if (verData.approvalPollToken) {
          setPendingApprovalWait({
            displayName: verData.user?.displayName || inviteDisplayName || '你',
            pollToken: verData.approvalPollToken,
          });
        }
        setNotice('Passkey 已綁定，管理員按下核准後會自動跳轉進主畫面');
      } else {
        setActiveTab('expenses');
        await refreshAuthAndTrips();
        setNotice(wasRebind ? '已完成新裝置 Passkey 綁定！' : '歡迎加入行程！');
      }
    } catch (err) {
      if (
        err instanceof Error &&
        (err.name === 'InvalidStateError' ||
          /InvalidStateError|previously registered|already registered/i.test(
            err.message
          ))
      ) {
        setNotice(
          invitePreview?.purpose === 'rebind_passkey'
            ? '此裝置已有同步的 Passkey，請改點「以現有 Passkey 直接登入」即可'
            : '此裝置已有同步的 Passkey，請改點下方「已有帳號？以現有 Passkey 登入並加入」'
        );
      } else {
        setNotice(err instanceof Error ? err.message : '邀請處理失敗');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleRecoveryRedeem() {
    setBusy(true);
    setNotice(null);
    try {
      const optRes = await fetch('/api/auth/recovery/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recoveryCode: recoveryInput }),
      });
      const optData = (await optRes.json()) as {
        challengeId?: string;
        options?: PublicKeyCredentialCreationOptionsJSON;
        error?: string;
      };
      if (!optRes.ok || !optData.options || !optData.challengeId) {
        throw new Error(optData.error || '復原碼無效');
      }
      const attestation = await startRegistration({
        optionsJSON: optData.options,
      });
      const deviceLabel = await detectDetailedDeviceLabel();
      const { platformLabel, platform } = detectClientEnv();
      const verRes = await fetch('/api/auth/recovery/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: optData.challengeId,
          deviceLabel,
          platformLabel,
          platform,
          response: attestation,
        }),
      });
      const verData = (await verRes.json()) as {
        verified?: boolean;
        error?: string;
      };
      if (!verRes.ok || !verData.verified) {
        throw new Error(verData.error || '復原綁定失敗');
      }
      markDeviceKnownUser();
      setRecoveryInput('');
      setShowRecoveryForm(false);
      setNotice('已透過復原碼完成新裝置 Passkey 綁定');
      await refreshAuthAndTrips();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '復原失敗');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateInvite(
    purpose: 'join_trip' | 'rebind_passkey',
    targetUserId?: string,
    expiresInSeconds = 30,
    opts?: { maxUses?: number; silent?: boolean }
  ): Promise<boolean> {
    if (!activeTripId) return false;
    const silent = Boolean(opts?.silent);
    if (silent && !isClientStepUpFresh()) return false;
    if (!silent) {
      setBusy(true);
      setNotice(null);
    }
    try {
      const maxUses =
        purpose === 'rebind_passkey' ? 1 : (opts?.maxUses ?? 1);
      const res = await fetchWithStepUp(
        `/api/trips/${activeTripId}/invites`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            purpose,
            targetUserId,
            expiresInSeconds,
            maxUses,
            requiresApproval: purpose === 'join_trip',
          }),
        },
        { skipInitialPrompt: silent }
      );
      const data = (await res.json()) as {
        inviteId?: string;
        inviteUrl?: string;
        expiresAt?: string;
        maxUses?: number;
        expiresInSeconds?: number;
        error?: string;
      };
      if (!res.ok || !data.inviteUrl) {
        throw new Error(data.error || '建立邀請失敗');
      }
      const resolvedExpiresAt =
        data.expiresAt ??
        new Date(Date.now() + expiresInSeconds * 1000).toISOString();
      const resolvedMaxUses = data.maxUses ?? maxUses;
      setLatestInvite({
        id: data.inviteId,
        url: data.inviteUrl,
        expiresAt: resolvedExpiresAt,
        purpose,
        maxUses: resolvedMaxUses,
        expiresInSeconds: data.expiresInSeconds ?? expiresInSeconds,
      });
      if (purpose === 'join_trip') {
        const expMs = Date.parse(resolvedExpiresAt);
        const baseMs = Number.isFinite(expMs)
          ? expMs
          : Date.now() + expiresInSeconds * 1000;
        inviteWatchRef.current = {
          tripId: activeTripId,
          watchUntilMs: baseMs + 20_000,
          remainingSlots: resolvedMaxUses,
        };
        setInviteWatchEpoch((n) => n + 1);
      }
      if (!silent) {
        const durLabel =
          expiresInSeconds < 60
            ? `${expiresInSeconds} 秒`
            : `${Math.round(expiresInSeconds / 60)} 分鐘`;
        setNotice(
          purpose === 'rebind_passkey'
            ? `已產生 ${durLabel} 一次性換機重綁 QR Code`
            : `已產生 ${durLabel} 帳本邀請 QR Code`
        );
      }
      return true;
    } catch (err) {
      if (!silent) {
        setNotice(err instanceof Error ? err.message : '建立邀請失敗');
      }
      return false;
    } finally {
      if (!silent) setBusy(false);
    }
  }

  async function handleToggleJoinChannel(paused: boolean) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetchWithStepUp('/api/system/join-channel', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paused }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        joinChannelPaused?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '更新註冊狀態失敗');
      }
      setAuthStatus((prev) =>
        prev ? { ...prev, joinChannelPaused: paused } : prev
      );
      await refreshAuthAndTrips();
      setNotice(paused ? '已暫停新帳號註冊' : '已重新開啟新帳號註冊');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '更新註冊狀態失敗');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleTripJoinPaused(paused: boolean) {
    if (!activeTripId) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetchWithStepUp(
        `/api/trips/${activeTripId}/join-paused`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paused }),
        }
      );
      const data = (await res.json()) as {
        ok?: boolean;
        joinPaused?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '更新帳本加人設定失敗');
      }
      if (paused) {
        inviteWatchRef.current = null;
        setLatestInvite((prev) =>
          prev?.purpose === 'join_trip' ? null : prev
        );
      }
      setTrips((prev) =>
        prev.map((t) =>
          t.id === activeTripId ? { ...t, joinPaused: paused } : t
        )
      );
      await refreshAuthAndTrips();
      setNotice(
        paused
          ? '已停止本帳本加人，現有邀請碼已失效'
          : '已重新開放本帳本加人'
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '更新帳本加人設定失敗');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleDeviceBind(paused: boolean) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetchWithStepUp('/api/system/device-bind', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paused }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        deviceBindPaused?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '更新裝置綁定設定失敗');
      }
      if (paused) {
        setLatestInvite((prev) =>
          prev?.purpose === 'rebind_passkey' ? null : prev
        );
      }
      setAuthStatus((prev) =>
        prev ? { ...prev, deviceBindPaused: paused } : prev
      );
      await refreshAuthAndTrips();
      setNotice(paused ? '已暫停新增裝置綁定' : '已重新開放新增裝置綁定');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '更新裝置綁定設定失敗');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleMaintenance(paused: boolean) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetchWithStepUp('/api/system/maintenance', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paused }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        maintenanceMode?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '更新維修模式失敗');
      }
      setAuthStatus((prev) =>
        prev ? { ...prev, maintenanceMode: paused } : prev
      );
      await refreshAuthAndTrips();
      setNotice(
        paused ? '已開啟維修模式，一般成員暫停使用' : '已恢復正常營運'
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '更新維修模式失敗');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleLoginPaused(paused: boolean) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetchWithStepUp('/api/system/login-channel', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paused }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        loginPaused?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '更新登入權限失敗');
      }
      setAuthStatus((prev) =>
        prev ? { ...prev, loginPaused: paused } : prev
      );
      await refreshAuthAndTrips();
      setNotice(
        paused
          ? '已暫停其他帳號登入，既有裝置不受影響'
          : '已重新開放其他帳號登入'
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '更新登入權限失敗');
    } finally {
      setBusy(false);
    }
  }

  async function handleJoinRoomByToken(rawInput: string): Promise<boolean> {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      setNotice('請掃描帳本 QR Code 或貼上邀請連結');
      return false;
    }
    let token = trimmed;
    try {
      const parsed = new URL(trimmed);
      const fromQuery = parsed.searchParams.get('token')?.trim();
      if (fromQuery) token = fromQuery;
    } catch {
      // raw token
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/invites/join-existing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        alreadyMember?: boolean;
        status?: string;
        tripId?: string;
        tripName?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '加入帳本失敗');
      }
      window.history.replaceState({}, '', '/');
      setInviteToken(null);
      setInvitePreview(null);
      setJoinRoomOpen(false);
      await refreshAuthAndTrips();
      if (data.status === 'active' && data.tripId) {
        setActiveTripId(data.tripId);
        setActiveTab('expenses');
        setNotice(
          data.alreadyMember
            ? `你已在「${data.tripName}」中，已為你切換帳本`
            : `已加入「${data.tripName}」！`
        );
      } else {
        if (data.tripId) {
          setPendingRoomJoin({
            tripId: data.tripId,
            tripName: data.tripName || '帳本',
          });
        }
        setNotice(`已申請加入「${data.tripName}」，核准後會自動跳轉`);
      }
      return true;
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '加入帳本失敗');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleMemberAction(
    userId: string,
    action: 'approve' | 'revoke'
  ) {
    if (!activeTripId) return;
    setBusy(true);
    setNotice(null);
    try {
      const isGlobalOwner = Boolean(authStatus?.user?.isOwner);
      // Approving a new member always requires a fresh Passkey confirmation
      const res = await fetchWithStepUp(
        `/api/trips/${activeTripId}/members/${userId}/${action}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            action === 'revoke' && isGlobalOwner ? { revokePasskeys: true } : {}
          ),
        },
        { forceFresh: action === 'approve' }
      );
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '成員操作失敗');
      }
      markSelfMutation();
      if (action === 'approve' && latestInvite?.purpose === 'join_trip') {
        setLatestInvite(null);
      }
      setNotice(
        action === 'approve'
          ? '已核准成員加入行程'
          : isGlobalOwner
            ? '已即時撤銷該成員權限與裝置'
            : '已移除該成員的本帳本權限'
      );
      await refreshTripData(activeTripId);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '操作失敗');
    } finally {
      setBusy(false);
    }
  }

  async function handlePurgeReceipts() {
    if (!activeTripId) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetchWithStepUp(`/api/trips/${activeTripId}/receipts`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as {
        ok?: boolean;
        deletedCount?: number;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '清空失敗');
      }
      markSelfMutation();
      setNotice(`已清除 ${data.deletedCount ?? 0} 張收據原圖`);
      await refreshTripData(activeTripId);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '清空收據發生錯誤');
    } finally {
      setBusy(false);
    }
  }

  function closeQuickEntryModal() {
    if (quickTimerRef.current !== null) {
      window.clearInterval(quickTimerRef.current);
      quickTimerRef.current = null;
    }
    if (
      quickRecorderRef.current &&
      quickRecorderRef.current.state !== 'inactive'
    ) {
      quickRecorderRef.current.onstop = null;
      quickRecorderRef.current.stream.getTracks().forEach((t) => t.stop());
      quickRecorderRef.current.stop();
      quickRecorderRef.current = null;
    }
    setQuickRecording(false);
    setQuickRecordSeconds(0);
    setQuickTextOpen(false);
  }

  function openParsedDrafts(
    drafts: ExpenseDraftPrefill[],
    sourceLabel?: string
  ) {
    if (drafts.length === 0) return;
    if (drafts.length === 1) {
      setEditingExpense(null);
      setEditingBatchIndex(null);
      setExpenseModalInitialSection(undefined);
      setExpenseModalInitialDetent(undefined);
      setExpenseEditFromHandoff(false);
      setPrefillDraft(drafts[0]!);
      setExpenseModalOpen(true);
      return;
    }
    setBatchDrafts(drafts);
    setBatchSourceLabel(sourceLabel);
  }

  function downloadRecoveryCodesFile(codes: string[]) {
    const today = new Date().toISOString().slice(0, 10);
    const content = [
      'Kairos 旅遊助手 · 管理員換機備用鑰匙',
      `建立日期：${today}`,
      '用途：平常僅需生物辨識 / Passkey 登入；換新手機或遺失裝置時，輸入其中任一組即可重新綁定 Passkey，每組限用一次。',
      '',
      ...codes.map((c, idx) => `${idx + 1}. ${c}`),
      '',
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kairos-backup-keys-${today}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    setNotice('已下載備用鑰匙文字檔，可順手存進檔案或 iCloud Drive');
  }

  async function submitQuickParse(payload: {
    text?: string;
    audioDataUrl?: string;
  }) {
    if (!activeTripId || quickTextBusy) return;
    setQuickTextBusy(true);
    try {
      const res = await fetch(`/api/trips/${activeTripId}/ai/parse-text`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          defaultCurrency: quickDefaultCurrency,
        }),
      });
      type RawDraft = ExpenseDraftPrefill & { paidByUserId?: string | null };
      const data = (await res.json()) as {
        draft?: RawDraft;
        drafts?: RawDraft[];
        transcript?: string;
        error?: string;
      };
      const rawDrafts =
        Array.isArray(data.drafts) && data.drafts.length > 0
          ? data.drafts
          : data.draft
            ? [data.draft]
            : [];
      if (!res.ok || rawDrafts.length === 0) {
        throw new Error(data.error || '無法解析消費內容');
      }
      closeQuickEntryModal();
      setQuickTextInput('');
      const normalizedDrafts: ExpenseDraftPrefill[] = rawDrafts.map((d) => ({
        ...d,
        paidBy: d.paidByUserId !== undefined ? d.paidByUserId : d.paidBy,
      }));
      if (data.transcript) {
        setNotice(
          normalizedDrafts.length > 1
            ? `已聽懂並拆出 ${normalizedDrafts.length} 筆消費草稿`
            : `已聽懂「${data.transcript}」，請確認草稿後儲存`
        );
      }
      openParsedDrafts(
        normalizedDrafts,
        data.transcript ? `語音內容：${data.transcript}` : '已自動拆分多筆消費'
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '解析失敗');
    } finally {
      setQuickTextBusy(false);
    }
  }

  async function handleQuickTextParse() {
    if (!quickTextInput.trim()) return;
    await submitQuickParse({ text: quickTextInput.trim() });
  }

  async function handleToggleQuickVoiceRecord() {
    if (quickTextBusy) return;

    if (quickRecording && quickRecorderRef.current) {
      quickRecorderRef.current.stop();
      return;
    }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setNotice('此瀏覽器不支援麥克風錄音，請使用 Safari 或 Chrome');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = pickSupportedAudioMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      quickChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) quickChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        if (quickTimerRef.current !== null) {
          window.clearInterval(quickTimerRef.current);
          quickTimerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        setQuickRecording(false);
        setQuickRecordSeconds(0);
        quickRecorderRef.current = null;

        if (quickChunksRef.current.length === 0) return;
        const blob = new Blob(quickChunksRef.current, {
          type: recorder.mimeType || mimeType || 'audio/mp4',
        });
        const audioDataUrl = await blobToDataUrl(blob);
        await submitQuickParse({
          audioDataUrl,
          text: quickTextInput.trim() || undefined,
        });
      };

      quickRecorderRef.current = recorder;
      recorder.start();
      setQuickRecording(true);
      setQuickRecordSeconds(0);
      quickTimerRef.current = window.setInterval(() => {
        setQuickRecordSeconds((prev) => {
          if (prev >= 29) {
            recorder.stop();
            return 30;
          }
          return prev + 1;
        });
      }, 1000);
    } catch {
      setNotice('無法開啟麥克風，請確認瀏覽器已允許麥克風權限');
    }
  }

  async function handleTogglePinExpense(exp: ExpenseRecord) {
    if (!activeTripId) return;
    const nextPinned = !exp.isPinned;
    // Optimistic update for snappy swipe feel
    setExpenses((prev) =>
      prev.map((row) =>
        row.id === exp.id ? { ...row, isPinned: nextPinned } : row
      )
    );
    try {
      const res = await fetch(
        `/api/trips/${activeTripId}/expenses/${exp.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isPinned: nextPinned }),
        }
      );
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error || '更新釘選狀態失敗');
      }
      markSelfMutation();
      setNotice(nextPinned ? `已釘選「${exp.title}」` : `已取消釘選「${exp.title}」`);
      await refreshTripData(activeTripId);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '釘選失敗');
      await refreshTripData(activeTripId);
    }
  }

  async function handleDeleteExpenseRow(exp: ExpenseRecord) {
    if (!activeTripId) return;
    try {
      const res = await fetch(
        `/api/trips/${activeTripId}/expenses/${exp.id}`,
        { method: 'DELETE' }
      );
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error || '刪除細項失敗');
      }
      if (detailExpense?.id === exp.id) {
        setDetailExpense(null);
      }
      if (peekExpense?.id === exp.id) {
        setPeekExpense(null);
      }
      markSelfMutation();
      setNotice(`已刪除「${exp.title}」`);
      await refreshTripData(activeTripId);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '刪除失敗');
    }
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const key = window.localStorage.key(i);
        if (key && key.startsWith('ft_ai_chat_v1_')) {
          toRemove.push(key);
        }
      }
      for (const k of toRemove) {
        window.localStorage.removeItem(k);
      }
    } catch {
      // Ignore storage access errors
    }
    setTrips([]);
    setMembers([]);
    setExpenses([]);
    setSettlement(null);
    setLatestInvite(null);
    setPendingRoomJoin(null);
    await refreshAuthAndTrips();
  }

  const sortPinnedFirst = (list: ExpenseRecord[]) =>
    [...list].sort((a, b) => {
      const pinDiff = Number(b.isPinned) - Number(a.isPinned);
      if (pinDiff !== 0) return pinDiff;
      const spentDiff = (b.spentAt || '').localeCompare(a.spentAt || '');
      if (spentDiff !== 0) return spentDiff;
      return b.id.localeCompare(a.id);
    });
  const pendingExpenses = sortPinnedFirst(
    expenses.filter((e) => e.status === 'pending_split')
  );
  const regularExpenses = useMemo(
    () => sortPinnedFirst(expenses.filter((e) => e.status !== 'pending_split')),
    [expenses]
  );
  const currentUserId = authStatus?.user?.id;
  const normalizedSearch = normalizeChineseSearchText(ledgerSearchQuery);
  const hasActiveLedgerSearch =
    ledgerSearchTags.length > 0 || normalizedSearch.length > 0;

  const activeLedgerTagIds = useMemo(
    () => new Set(ledgerSearchTags.map((t) => t.id)),
    [ledgerSearchTags]
  );

  const ledgerSearchCandidatePools = useMemo(() => {
    const proxyList: LedgerSearchSuggestion[] = [];
    const memberList: LedgerSearchSuggestion[] = [];
    const categoryCounts = new Map<string, { label: string; count: number }>();
    const keywordMap = new Map<
      string,
      {
        label: string;
        subKind: 'store' | 'item';
        count: number;
        aliases: Set<string>;
      }
    >();

    for (const m of members) {
      if (m.status === 'pending_approval') continue;
      const isProxy = Boolean(m.is_proxy);
      const count = expenses.reduce(
        (acc, exp) => acc + (expenseInvolvesUser(exp, m.user_id, !isProxy) ? 1 : 0),
        0
      );
      if (m.status === 'revoked' && count === 0) continue;
      const isSelf = currentUserId === m.user_id;
      const baseHaystack = normalizeChineseSearchText(
        `${m.display_name} ${isProxy ? '代購' : '成員'}${isSelf ? ' 我' : ''}`
      );
      const item: LedgerSearchSuggestion = {
        id: `${isProxy ? 'proxy' : 'member'}:${m.user_id}`,
        kind: isProxy ? 'proxy' : 'member',
        label: m.display_name,
        value: m.user_id,
        searchHaystack: baseHaystack,
        matchCount: count,
      };
      if (isProxy) proxyList.push(item);
      else memberList.push(item);
    }

    proxyList.sort((a, b) => b.matchCount - a.matchCount);
    memberList.sort((a, b) => b.matchCount - a.matchCount);

    for (const exp of expenses) {
      const cat = exp.category.trim();
      if (cat) {
        const key = normalizeChineseSearchText(cat);
        const prev = categoryCounts.get(key);
        categoryCounts.set(key, {
          label: prev?.label ?? cat,
          count: (prev?.count ?? 0) + 1,
        });
      }

      const primaryStore = pickChinesePrimaryLabel(exp.title, exp.merchant);
      if (primaryStore) {
        const key = normalizeChineseSearchText(primaryStore);
        const prev = keywordMap.get(key);
        const aliases = prev?.aliases ?? new Set<string>();
        const merchantRaw = (exp.merchant || '').trim();
        if (merchantRaw && merchantRaw !== primaryStore) {
          aliases.add(normalizeChineseSearchText(merchantRaw));
        }
        const nextLabel =
          prev && isCleanChineseText(prev.label) ? prev.label : primaryStore;
        keywordMap.set(key, {
          label: nextLabel,
          subKind: 'store',
          count: (prev?.count ?? 0) + 1,
          aliases,
        });
      }

      if (Array.isArray(exp.items)) {
        for (const line of exp.items) {
          const primaryItem = pickChinesePrimaryLabel(
            line.translatedLabel,
            line.label
          );
          if (!primaryItem) continue;
          const key = normalizeChineseSearchText(primaryItem);
          const prev = keywordMap.get(key);
          const aliases = prev?.aliases ?? new Set<string>();
          const rawOrig = line.label.trim();
          if (rawOrig && rawOrig !== primaryItem) {
            aliases.add(normalizeChineseSearchText(rawOrig));
          }
          if (prev) {
            keywordMap.set(key, {
              ...prev,
              label: isCleanChineseText(prev.label) ? prev.label : primaryItem,
              count: prev.count + 1,
              aliases,
            });
          } else {
            keywordMap.set(key, {
              label: primaryItem,
              subKind: 'item',
              count: 1,
              aliases,
            });
          }
        }
      }
    }

    const categoryList: LedgerSearchSuggestion[] = Array.from(
      categoryCounts.entries()
    )
      .sort((a, b) => b[1].count - a[1].count)
      .map(([key, info]) => ({
        id: `category:${key}`,
        kind: 'category' as const,
        label: info.label,
        value: info.label,
        searchHaystack: normalizeChineseSearchText(`${info.label} 分類`),
        matchCount: info.count,
      }));

    const keywordList: LedgerSearchSuggestion[] = Array.from(
      keywordMap.entries()
    )
      .sort((a, b) => {
        const aZh = isCleanChineseText(a[1].label) ? 1 : 0;
        const bZh = isCleanChineseText(b[1].label) ? 1 : 0;
        if (aZh !== bZh) return bZh - aZh;
        if (a[1].subKind !== b[1].subKind) {
          return a[1].subKind === 'store' ? -1 : 1;
        }
        return b[1].count - a[1].count;
      })
      .map(([key, info]) => ({
        id: `keyword:${key}`,
        kind: 'keyword' as const,
        label: info.label,
        value: info.label,
        subKind: info.subKind,
        searchHaystack: [
          normalizeChineseSearchText(
            `${info.label} ${info.subKind === 'store' ? '商店' : '品項'}`
          ),
          ...Array.from(info.aliases),
        ].join(' '),
        matchCount: info.count,
      }));

    return {
      proxyList,
      memberList,
      categoryList,
      keywordList,
      all: [...proxyList, ...memberList, ...categoryList, ...keywordList],
    };
  }, [members, expenses, currentUserId]);

  const ledgerQuickPickSuggestions = useMemo(() => {
    const picks: LedgerSearchSuggestion[] = [
      ...ledgerSearchCandidatePools.proxyList
        .filter((s) => s.matchCount > 0 && !activeLedgerTagIds.has(s.id))
        .slice(0, 3),
      ...ledgerSearchCandidatePools.memberList
        .filter((s) => s.matchCount > 0 && !activeLedgerTagIds.has(s.id))
        .slice(0, 3),
      ...ledgerSearchCandidatePools.categoryList
        .filter((s) => s.matchCount > 0 && !activeLedgerTagIds.has(s.id))
        .slice(0, 3),
      ...ledgerSearchCandidatePools.keywordList
        .filter(
          (s) =>
            s.subKind === 'store' &&
            s.matchCount > 0 &&
            !activeLedgerTagIds.has(s.id)
        )
        .slice(0, 3),
    ];
    return picks.slice(0, 10);
  }, [ledgerSearchCandidatePools, activeLedgerTagIds]);

  const ledgerLiveSuggestions = useMemo(() => {
    if (!normalizedSearch) return [];
    const isChineseQuery =
      HAN_CHAR_RE.test(normalizedSearch) &&
      !KANA_OR_HANGUL_RE.test(normalizedSearch);
    const scored: Array<{ candidate: LedgerSearchSuggestion; score: number }> =
      [];

    for (const candidate of ledgerSearchCandidatePools.all) {
      if (activeLedgerTagIds.has(candidate.id)) continue;
      const normLabel = normalizeChineseSearchText(candidate.label);
      const labelExact = normLabel === normalizedSearch;
      const labelPrefix = normLabel.startsWith(normalizedSearch);
      const labelIncludes = normLabel.includes(normalizedSearch);
      const primaryHaystack = normalizeChineseSearchText(
        `${candidate.label} ${searchTagKindPrefix(candidate.kind, candidate.subKind)}`
      );
      const haystackMatch = isChineseQuery
        ? primaryHaystack.includes(normalizedSearch)
        : candidate.searchHaystack.includes(normalizedSearch);

      if (!labelIncludes && !haystackMatch) continue;

      let score = 0;
      if (isCleanChineseText(candidate.label)) score += 400;
      else if (HAN_CHAR_RE.test(candidate.label)) score += 200;
      if (labelExact) score += 300;
      else if (labelPrefix) score += 200;
      else if (labelIncludes) score += 120;
      if (candidate.kind !== 'keyword') score += 40;
      else if (candidate.subKind === 'store') score += 20;
      score += Math.min(30, candidate.matchCount);

      scored.push({ candidate, score });
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 8).map((entry) => entry.candidate);
  }, [ledgerSearchCandidatePools, activeLedgerTagIds, normalizedSearch]);

  const ledgerSearchScrollRafRef = useRef<number | null>(null);
  const ledgerSearchScrollTimerRef = useRef<number | null>(null);

  const clearLedgerSearchScrollTimers = useCallback(() => {
    if (ledgerSearchScrollRafRef.current !== null) {
      window.cancelAnimationFrame(ledgerSearchScrollRafRef.current);
      ledgerSearchScrollRafRef.current = null;
    }
    if (ledgerSearchScrollTimerRef.current !== null) {
      window.clearTimeout(ledgerSearchScrollTimerRef.current);
      ledgerSearchScrollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!ledgerSearchOpen) {
      clearLedgerSearchScrollTimers();
    }
    return () => clearLedgerSearchScrollTimers();
  }, [ledgerSearchOpen, clearLedgerSearchScrollTimers]);

  const scrollLedgerSearchIntoView = useCallback((instant = false) => {
    const box = ledgerSearchBoxRef.current;
    if (!box || typeof window === 'undefined') return;
    const behavior: ScrollBehavior =
      instant || prefersReducedMotion() ? 'auto' : 'smooth';
    const headerEl = document.querySelector('header.apple-topbar');
    const headerBottom = headerEl
      ? Math.ceil(headerEl.getBoundingClientRect().bottom)
      : 64;
    const safeTop = headerBottom + 10;

    const vv = window.visualViewport;
    const viewportBottom = vv
      ? vv.offsetTop + vv.height
      : window.innerHeight;
    const isVvKeyboardActive = Boolean(
      vv && window.innerHeight - vv.height > 110
    );

    const boxRect = box.getBoundingClientRect();
    const fullBoxHeight = Math.max(
      boxRect.height,
      box.offsetHeight,
      box.scrollHeight
    );
    const effectiveBottom = boxRect.top + fullBoxHeight;
    const toggleHeaderEl = (box.closest('[data-ledger-search-collapse]')
      ?.previousElementSibling ??
      box.parentElement?.previousElementSibling) as HTMLElement | null;
    const anchorTop = toggleHeaderEl
      ? Math.min(boxRect.top, toggleHeaderEl.getBoundingClientRect().top)
      : boxRect.top;
    const isSingleColumnStack = window.innerWidth < 1024;

    if (isCompactNavViewportRef.current) {
      const scroller = panelScrollRefs.current.expenses;
      if (!scroller) return;
      const scrollerRect = scroller.getBoundingClientRect();
      const bottomBarReserve = isVvKeyboardActive ? 12 : 98;
      const safeBottom = Math.min(scrollerRect.bottom, viewportBottom) - bottomBarReserve;
      const totalBlockHeight = effectiveBottom - anchorTop;

      if (isSingleColumnStack) {
        let deltaY = anchorTop - safeTop;
        if (totalBlockHeight > safeBottom - safeTop) {
          // If screen + keyboard is unusually short, prioritize keeping both input & bottom chips visible
          deltaY = Math.max(
            boxRect.top - safeTop,
            effectiveBottom - safeBottom + 8
          );
        }
        if (Math.abs(deltaY) > 2) {
          scroller.scrollTo({
            top: Math.max(0, scroller.scrollTop + deltaY),
            behavior,
          });
        }
        return;
      }

      // 2-column tablet landscape: only scroll if top is clipped under topbar or bottom chips extend below safeBottom
      let deltaY = 0;
      if (anchorTop < safeTop) {
        deltaY = anchorTop - safeTop;
      } else if (effectiveBottom > safeBottom) {
        deltaY = Math.min(
          anchorTop - safeTop,
          effectiveBottom - safeBottom + 14
        );
        if (deltaY < 0) deltaY = effectiveBottom - safeBottom + 14;
      }
      if (Math.abs(deltaY) > 2) {
        scroller.scrollTo({
          top: Math.max(0, scroller.scrollTop + deltaY),
          behavior,
        });
      }
      return;
    }

    const safeBottom = viewportBottom - 20;
    if (isSingleColumnStack) {
      const deltaY = anchorTop - safeTop;
      if (Math.abs(deltaY) > 2) {
        window.scrollTo({
          top: Math.max(0, window.scrollY + deltaY),
          behavior,
        });
      }
      return;
    }

    let deltaY = 0;
    if (anchorTop < safeTop) {
      deltaY = anchorTop - safeTop;
    } else if (effectiveBottom > safeBottom) {
      deltaY = effectiveBottom - safeBottom + 16;
      if (anchorTop - deltaY < safeTop) {
        deltaY = anchorTop - safeTop;
      }
    }
    if (Math.abs(deltaY) > 2) {
      window.scrollTo({
        top: Math.max(0, window.scrollY + deltaY),
        behavior,
      });
    }
  }, []);

  const scheduleLedgerSearchScroll = useCallback(() => {
    clearLedgerSearchScrollTimers();
    ledgerSearchScrollRafRef.current = window.requestAnimationFrame(() => {
      ledgerSearchScrollRafRef.current = null;
      scrollLedgerSearchIntoView(false);
      ledgerSearchScrollTimerRef.current = window.setTimeout(() => {
        ledgerSearchScrollTimerRef.current = null;
        scrollLedgerSearchIntoView(false);
      }, 220);
    });
  }, [clearLedgerSearchScrollTimers, scrollLedgerSearchIntoView]);

  const isLedgerSearchVisible = ledgerSearchOpen || hasActiveLedgerSearch;

  // Synchronous user-gesture search opener: unlocks DOM attributes & expands grid row
  // BEFORE calling input.focus() so iPhone/iPad Safari summons the virtual keyboard
  // immediately and Laptop/Desktop browsers place the blinking caret on the first click.
  const openAndFocusLedgerSearch = useCallback(() => {
    const collapseEl = ledgerSearchCollapseRef.current;
    if (collapseEl) {
      collapseEl.removeAttribute('inert');
      collapseEl.removeAttribute('aria-hidden');
      collapseEl.classList.remove('pointer-events-none');
      collapseEl.style.gridTemplateRows = '1fr';
      collapseEl.style.opacity = '1';
      void collapseEl.offsetHeight;
    }
    const inputEl = ledgerSearchInputRef.current;
    if (inputEl) {
      inputEl.tabIndex = 0;
      inputEl.focus({ preventScroll: true });
    }
    setLedgerSearchOpen(true);
    scheduleLedgerSearchScroll();
  }, [scheduleLedgerSearchScroll]);

  useLayoutEffect(() => {
    if (!ledgerSearchOpen) return;
    const ensureFocused = () => {
      const el = ledgerSearchInputRef.current;
      if (el && document.activeElement !== el) {
        el.focus({ preventScroll: true });
      }
    };
    ensureFocused();
    const rafId = window.requestAnimationFrame(ensureFocused);
    const timerId = window.setTimeout(ensureFocused, 60);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
    };
  }, [ledgerSearchOpen]);

  useLayoutEffect(() => {
    if (isLedgerSearchVisible) return;
    if (
      typeof document !== 'undefined' &&
      document.activeElement instanceof HTMLElement &&
      ledgerSearchCollapseRef.current?.contains(document.activeElement)
    ) {
      document.activeElement.blur();
    }
  }, [isLedgerSearchVisible]);

  // Keep the entire search card (including bottom clickable suggestion chips) in view
  // whenever the card expands/grows or the mobile virtual keyboard finishes sliding up.
  useEffect(() => {
    if (!ledgerSearchOpen || typeof window === 'undefined') return;
    let rafId: number | null = null;
    const queueCheck = () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        scrollLedgerSearchIntoView(false);
      });
    };
    const box = ledgerSearchBoxRef.current;
    let ro: ResizeObserver | null = null;
    if (box && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => queueCheck());
      ro.observe(box);
    }
    const vv = window.visualViewport;
    vv?.addEventListener('resize', queueCheck);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      vv?.removeEventListener('resize', queueCheck);
    };
  }, [ledgerSearchOpen, scrollLedgerSearchIntoView]);

  const addLedgerSearchTag = useCallback((tag: LedgerSearchTag) => {
    setLedgerSearchTags((prev) =>
      prev.some((t) => t.id === tag.id) ? prev : [...prev, tag]
    );
    setLedgerSearchQuery('');
    ledgerSearchInputRef.current?.focus({ preventScroll: true });
  }, []);

  const removeLedgerSearchTag = useCallback((tagId: string) => {
    setLedgerSearchTags((prev) => prev.filter((t) => t.id !== tagId));
  }, []);

  const clearLedgerSearch = useCallback(() => {
    setLedgerSearchTags([]);
    setLedgerSearchQuery('');
  }, []);

  const activeLedgerSearchSummary = useMemo(() => {
    const parts = [
      ...ledgerSearchTags.map((t) =>
        t.kind === 'proxy'
          ? `代購 ${t.label}`
          : t.kind === 'member'
            ? t.label
            : t.label
      ),
      ledgerSearchQuery.trim(),
    ].filter(Boolean);
    return parts.join(' · ').slice(0, 36);
  }, [ledgerSearchTags, ledgerSearchQuery]);

  const askAiForActiveLedgerSearch = useCallback(() => {
    const summary = activeLedgerSearchSummary.trim();
    if (!summary) return;
    clearLedgerSearchScrollTimers();
    ledgerSearchInputRef.current?.blur();
    setLedgerSearchOpen(false);
    setExternalAiAskRequest({
      id: Date.now(),
      prompt: `請幫我在這趟帳本明細裡找跟「${summary}」相關的消費品項（包含同義詞或品牌名）、購買店家、金額與分攤對象。`,
    });
    handleTabSelect('ai');
  }, [
    activeLedgerSearchSummary,
    clearLedgerSearchScrollTimers,
    handleTabSelect,
  ]);

  const matchesActiveLedgerSearch = useCallback(
    (exp: ExpenseRecord) => {
      if (!hasActiveLedgerSearch) return true;
      for (const tag of ledgerSearchTags) {
        if (!expenseMatchesTag(exp, tag, memberNameMap, currentUserId)) {
          return false;
        }
      }
      if (
        normalizedSearch &&
        !expenseMatchesQueryText(
          exp,
          normalizedSearch,
          memberNameMap,
          currentUserId
        )
      ) {
        return false;
      }
      return true;
    },
    [
      hasActiveLedgerSearch,
      ledgerSearchTags,
      normalizedSearch,
      memberNameMap,
      currentUserId,
    ]
  );

  const filteredPendingExpenses = useMemo(
    () =>
      hasActiveLedgerSearch
        ? pendingExpenses.filter(matchesActiveLedgerSearch)
        : pendingExpenses,
    [pendingExpenses, hasActiveLedgerSearch, matchesActiveLedgerSearch]
  );

  const filteredRegularExpenses = useMemo(
    () =>
      hasActiveLedgerSearch
        ? regularExpenses.filter(matchesActiveLedgerSearch)
        : regularExpenses,
    [regularExpenses, hasActiveLedgerSearch, matchesActiveLedgerSearch]
  );

  const filteredRegularTotalTwd = useMemo(
    () =>
      filteredRegularExpenses.reduce(
        (sum, exp) => sum + (exp.breakdown?.finalBaseTotalMinor ?? 0),
        0
      ) +
      filteredPendingExpenses.reduce(
        (sum, exp) => sum + (exp.breakdown?.finalBaseTotalMinor ?? 0),
        0
      ),
    [filteredRegularExpenses, filteredPendingExpenses]
  );

  const regularExpenseGroups = useMemo(() => {
    const pinned = filteredRegularExpenses.filter((e) => e.isPinned);
    const unpinned = filteredRegularExpenses.filter((e) => !e.isPinned);
    const groups: Array<{
      key: string;
      label: string;
      totalTwd: number;
      items: ExpenseRecord[];
    }> = [];
    if (pinned.length > 0) {
      groups.push({
        key: 'pinned',
        label: '已釘選',
        totalTwd: pinned.reduce(
          (sum, e) => sum + (e.breakdown?.finalBaseTotalMinor ?? 0),
          0
        ),
        items: pinned,
      });
    }

    const tripStart = activeTrip?.startDate ?? null;
    const preTripItems: ExpenseRecord[] = [];
    const dateMap = new Map<
      string,
      { key: string; label: string; totalTwd: number; items: ExpenseRecord[] }
    >();
    for (const exp of unpinned) {
      const dateKey = (exp.spentAt || '').slice(0, 10) || '未標日期';
      const isPre =
        Boolean(exp.isPreTrip) ||
        (Boolean(tripStart) &&
          /^\d{4}-\d{2}-\d{2}$/.test(dateKey) &&
          dateKey < tripStart!);
      if (isPre) {
        preTripItems.push(exp);
        continue;
      }
      const entry = dateMap.get(dateKey) ?? {
        key: dateKey,
        label: formatDateGroupLabel(dateKey),
        totalTwd: 0,
        items: [],
      };
      entry.totalTwd += exp.breakdown?.finalBaseTotalMinor ?? 0;
      entry.items.push(exp);
      dateMap.set(dateKey, entry);
    }
    const sortedDateGroups = Array.from(dateMap.values()).sort((a, b) =>
      b.key.localeCompare(a.key)
    );
    const result = [...groups, ...sortedDateGroups];
    if (preTripItems.length > 0) {
      result.push({
        key: 'pre-trip',
        label: '行前準備',
        totalTwd: preTripItems.reduce(
          (sum, e) => sum + (e.breakdown?.finalBaseTotalMinor ?? 0),
          0
        ),
        items: preTripItems,
      });
    }
    return result;
  }, [filteredRegularExpenses, activeTrip?.startDate]);
  const canEditExpense = (exp: ExpenseRecord): boolean => {
    const uid = authStatus?.user?.id;
    if (!uid || !activeTrip) return false;
    return (
      exp.createdBy === uid ||
      exp.paidBy === uid ||
      activeTrip.role === 'owner' ||
      activeTrip.role === 'admin'
    );
  };
  const myPaidExpenses = useMemo(() => {
    const uid = authStatus?.user?.id;
    if (!uid) return [];
    return expenses
      .filter((e) => e.paidBy === uid)
      .sort((a, b) => (b.spentAt || '').localeCompare(a.spentAt || ''));
  }, [expenses, authStatus?.user?.id]);
  const myPaidStats = useMemo(() => {
    let totalTwd = 0;
    let cardTwd = 0;
    let cashTwd = 0;
    let reconciledCount = 0;
    let unreconciledCount = 0;
    let pendingCount = 0;
    for (const exp of myPaidExpenses) {
      const twd = exp.breakdown?.finalBaseTotalMinor ?? 0;
      totalTwd += twd;
      const isCash = exp.fxFeeBps === 0 && exp.actualFxFeeBaseMinor === null;
      if (isCash) cashTwd += twd;
      else cardTwd += twd;
      if (exp.status === 'pending_split') pendingCount += 1;
      const isReconciled =
        exp.currency === 'TWD' || exp.actualBaseBeforeFeeMinor !== null;
      if (isReconciled) reconciledCount += 1;
      else unreconciledCount += 1;
    }
    return {
      totalTwd,
      cardTwd,
      cashTwd,
      reconciledCount,
      unreconciledCount,
      pendingCount,
    };
  }, [myPaidExpenses]);
  const filteredMyPaidExpenses = useMemo(() => {
    return myPaidExpenses.filter((exp) => {
      if (myPaidFilter === 'pending' && exp.status !== 'pending_split') {
        return false;
      }
      if (
        myPaidFilter === 'unreconciled' &&
        !(exp.currency !== 'TWD' && exp.actualBaseBeforeFeeMinor === null)
      ) {
        return false;
      }
      return matchesActiveLedgerSearch(exp);
    });
  }, [myPaidExpenses, myPaidFilter, matchesActiveLedgerSearch]);

  const filteredMyPaidTotalTwd = useMemo(
    () =>
      filteredMyPaidExpenses.reduce(
        (sum, exp) => sum + (exp.breakdown?.finalBaseTotalMinor ?? 0),
        0
      ),
    [filteredMyPaidExpenses]
  );

  const filteredMyPaidGroups = useMemo(() => {
    const map = new Map<
      string,
      { date: string; label: string; totalTwd: number; items: ExpenseRecord[] }
    >();
    for (const exp of filteredMyPaidExpenses) {
      const dateKey = (exp.spentAt || '').slice(0, 10) || '未標日期';
      const entry = map.get(dateKey) ?? {
        date: dateKey,
        label: formatDateGroupLabel(dateKey),
        totalTwd: 0,
        items: [],
      };
      entry.totalTwd += exp.breakdown?.finalBaseTotalMinor ?? 0;
      entry.items.push(exp);
      map.set(dateKey, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [filteredMyPaidExpenses]);
  const myBalance = settlement?.balances.find(
    (b) => b.userId === authStatus?.user?.id
  );
  const myActualSpendBase = useMemo(() => {
    const uid = authStatus?.user?.id;
    if (!uid) return 0;
    const groupOwed = myBalance?.totalOwedBase ?? 0;
    const personalSpend = expenses
      .filter((e) => e.status === 'personal' && e.createdBy === uid)
      .reduce((sum, e) => sum + (e.breakdown?.finalBaseTotalMinor ?? 0), 0);
    return groupOwed + personalSpend;
  }, [authStatus?.user?.id, myBalance?.totalOwedBase, expenses]);

  const mySpendRows = useMemo(() => {
    const uid = authStatus?.user?.id;
    if (!uid) return [];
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
      const isPersonal = exp.status === 'personal' && exp.createdBy === uid;
      let myOwedBase = 0;
      let myOwedForeign = 0;
      let participantCount = 1;

      if (isPersonal) {
        myOwedBase =
          exp.breakdown?.finalBaseTotalMinor ??
          Math.round(exp.subtotalMinor * exp.fxRate);
        myOwedForeign = exp.breakdown?.netForeignMinor ?? exp.subtotalMinor;
      } else if (exp.status === 'settled_split' && exp.breakdown) {
        const mySplit = exp.breakdown.splits.find((s) => s.userId === uid);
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
            if (!it.participantIds.includes(uid)) continue;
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
  }, [expenses, authStatus?.user?.id]);

  const mySpendStats = useMemo(() => {
    let totalTwd = 0;
    let groupTwd = 0;
    let personalTwd = 0;
    let personalCount = 0;
    for (const row of mySpendRows) {
      totalTwd += row.myOwedBase;
      if (row.isPersonal) {
        personalTwd += row.myOwedBase;
        personalCount += 1;
      } else {
        groupTwd += row.myOwedBase;
      }
    }
    return { totalTwd, groupTwd, personalTwd, personalCount };
  }, [mySpendRows]);

  const filteredMySpendRows = useMemo(
    () =>
      hasActiveLedgerSearch
        ? mySpendRows.filter((row) => matchesActiveLedgerSearch(row.exp))
        : mySpendRows,
    [mySpendRows, hasActiveLedgerSearch, matchesActiveLedgerSearch]
  );

  const filteredMySpendTotalTwd = useMemo(
    () => filteredMySpendRows.reduce((sum, row) => sum + row.myOwedBase, 0),
    [filteredMySpendRows]
  );

  const filteredMySpendGroups = useMemo(() => {
    const tripStart = activeTrip?.startDate ?? null;
    const preTripRows: typeof filteredMySpendRows = [];
    const dateMap = new Map<
      string,
      {
        key: string;
        label: string;
        totalTwd: number;
        rows: typeof filteredMySpendRows;
      }
    >();
    for (const row of filteredMySpendRows) {
      if (isExpensePreTrip(row.exp, tripStart)) {
        preTripRows.push(row);
        continue;
      }
      const dateKey = (row.exp.spentAt || '').slice(0, 10) || '未標日期';
      const entry = dateMap.get(dateKey) ?? {
        key: dateKey,
        label: formatDateGroupLabel(dateKey),
        totalTwd: 0,
        rows: [],
      };
      entry.totalTwd += row.myOwedBase;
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
        totalTwd: preTripRows.reduce((sum, r) => sum + r.myOwedBase, 0),
        rows: preTripRows,
      });
    }
    return result;
  }, [filteredMySpendRows, activeTrip?.startDate]);

  const handleShareMyExpenses = useCallback(async () => {
    if (sharingMyExpenses || mySpendRows.length === 0) return;
    setSharingMyExpenses(true);
    try {
      const uid = authStatus?.user?.id;
      const myName =
        (uid ? memberNameMap.get(uid) : null) ||
        authStatus?.user?.displayName ||
        '我';
      const tripTitle = activeTrip?.name?.trim() || '旅遊花費';
      const [{ renderMyExpensesCardImages }] = await Promise.all([
        import('./lib/my-expenses-share'),
        loadShareImagePreviewModal(),
      ]);
      const pages = await renderMyExpensesCardImages({
        tripName: tripTitle,
        userName: myName,
        totalBaseMinor: mySpendStats.totalTwd,
        dark: theme === 'dark',
        filenameBase: `${tripTitle}-我的消費.jpg`,
        rows: mySpendRows.map((row) => ({
          title: row.exp.title,
          dateLabel: isExpensePreTrip(row.exp, activeTrip?.startDate)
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
      setMyExpensesPreview({
        pages,
        title: '我的消費明細',
        subtitle:
          pages.length > 1
            ? `共 ${mySpendRows.length} 筆 · 分為 ${pages.length} 張高畫質圖卡`
            : undefined,
      });
    } catch {
      setNotice('產生我的消費圖卡失敗，請稍後再試');
    } finally {
      setSharingMyExpenses(false);
    }
  }, [
    sharingMyExpenses,
    mySpendRows,
    mySpendStats.totalTwd,
    authStatus?.user?.id,
    authStatus?.user?.displayName,
    memberNameMap,
    activeTrip?.name,
    activeTrip?.startDate,
    theme,
  ]);

  const handleShareMyExpensesPreview = useCallback(async () => {
    if (!myExpensesPreview || sharingMyExpensesPreview) return;
    setSharingMyExpensesPreview(true);
    try {
      const { shareImagePages } = await import('./lib/share-image-utils');
      const outcome = await shareImagePages(
        myExpensesPreview.pages,
        myExpensesPreview.title
      );
      if (outcome === 'shared') {
        setNotice(
          myExpensesPreview.pages.length > 1
            ? `已開啟系統分享全部 ${myExpensesPreview.pages.length} 張圖片`
            : '已開啟系統分享'
        );
        setMyExpensesPreview(null);
      } else if (outcome === 'downloaded') {
        setNotice(
          myExpensesPreview.pages.length > 1
            ? `已下載全部 ${myExpensesPreview.pages.length} 張圖片`
            : '已下載圖片'
        );
        setMyExpensesPreview(null);
      }
    } finally {
      setSharingMyExpensesPreview(false);
    }
  }, [myExpensesPreview, sharingMyExpensesPreview]);

  const handleDownloadMyExpensesPreview = useCallback(async () => {
    if (!myExpensesPreview) return;
    const { downloadImagePages } = await import('./lib/share-image-utils');
    downloadImagePages(myExpensesPreview.pages);
    setNotice(
      myExpensesPreview.pages.length > 1
        ? `已儲存全部 ${myExpensesPreview.pages.length} 張圖片`
        : '已儲存圖片'
    );
    setMyExpensesPreview(null);
  }, [myExpensesPreview]);
  const mobileTabItems: ReadonlyArray<LiquidGlassTabItem<ActiveTab>> = useMemo(
    () =>
      NAV_ITEMS.map(({ id, label, Icon }) => ({
        id,
        label,
        icon: <Icon className="h-[18px] w-[18px]" strokeWidth={2.05} />,
        tourId: `nav-${id}`,
      })),
    []
  );
  const desktopTabItems: ReadonlyArray<LiquidGlassTabItem<ActiveTab>> = useMemo(
    () =>
      NAV_ITEMS.map(({ id, label, Icon }) => ({
        id,
        label,
        icon: <Icon className="h-4 w-4" strokeWidth={2.05} />,
        tourId: `nav-${id}`,
      })),
    []
  );
  const handleCopyVersionId = useCallback((fullId: string) => {
    const text = fullId.trim();
    if (!text) return;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(text)
        .then(() => setNotice(`已複製版本代碼 ${text.slice(0, 8)}`))
        .catch(() => setNotice(`目前版本 ${text.slice(0, 8)}`));
    } else {
      setNotice(`目前版本 ${text.slice(0, 8)}`);
    }
  }, []);

  const activeRegularMemberCount = useMemo(() => {
    const active = members.filter((m) => m.status === 'active');
    const regular = active.filter((m) => !m.is_proxy);
    return regular.length > 0 ? regular.length : active.length || undefined;
  }, [members]);

  const isMaintenanceLocked = Boolean(
    authStatus?.maintenanceMode && !authStatus.user?.isOwner
  );

  const isAuthedShell = Boolean(
    authStatus?.authenticated &&
      authStatus.user &&
      activeTrip &&
      !isMaintenanceLocked
  );

  // Mobile App-Shell Viewport Lock (< md): keeps document non-scrollable on iOS Safari & PWA so
  // the bottom floating Menu Bar sits at the exact same Y-position across 帳目 / 助手 / 結算 / 設定,
  // defeats WebKit's standalone black-translucent short-viewport chin bug, and tracks visualViewport while typing.
  useEffect(() => {
    const shell = appShellRef.current;
    const rootEl = document.documentElement;
    if (!shell || !isAuthedShell || !isCompactNavViewport) {
      if (shell) {
        shell.style.height = '';
        shell.style.top = '';
      }
      rootEl.style.removeProperty('--app-shell-h');
      return;
    }
    let lastAppliedHeight = -1;
    let lastAppliedTop = -1;
    let lastStandaloneShellH = '';
    const resolveIosStandaloneFullHeight = (): number => {
      if (
        typeof window === 'undefined' ||
        !clientEnv.isIos ||
        !clientEnv.isStandalonePwa
      ) {
        return 0;
      }
      const sw = window.screen?.width ?? 0;
      const sh = window.screen?.height ?? 0;
      if (sw <= 0 || sh <= 0) return 0;
      const isLandscape = window.innerWidth > window.innerHeight;
      const expectedW = isLandscape ? Math.max(sw, sh) : Math.min(sw, sh);
      const expectedH = isLandscape ? Math.min(sw, sh) : Math.max(sw, sh);
      // Only override when running full-width on iPhone/iPod standalone (never iPad Split View / Slide Over)
      if (Math.abs(window.innerWidth - expectedW) > 8) return 0;
      return expectedH;
    };
    const syncMobileShellViewport = () => {
      if (typeof window === 'undefined') return;
      const vv = window.visualViewport;
      const standaloneFullH = resolveIosStandaloneFullHeight();
      if (
        standaloneFullH > 0 &&
        standaloneFullH > window.innerHeight &&
        standaloneFullH - window.innerHeight <= 110
      ) {
        const nextVar = `${Math.round(standaloneFullH)}px`;
        if (lastStandaloneShellH !== nextVar) {
          rootEl.style.setProperty('--app-shell-h', nextVar);
          lastStandaloneShellH = nextVar;
        }
      } else if (lastStandaloneShellH !== '') {
        rootEl.style.removeProperty('--app-shell-h');
        lastStandaloneShellH = '';
      }

      const referenceFullH = Math.max(window.innerHeight, standaloneFullH);
      if (
        keyboardOpen &&
        vv &&
        vv.height > 120 &&
        vv.height < referenceFullH - 80
      ) {
        const nextHeight = Math.round(vv.height);
        const nextTop = vv.offsetTop > 0 ? Math.round(vv.offsetTop) : 0;
        if (
          lastAppliedHeight < 0 ||
          Math.abs(nextHeight - lastAppliedHeight) >= 2
        ) {
          shell.style.height = `${nextHeight}px`;
          lastAppliedHeight = nextHeight;
        }
        if (
          lastAppliedTop < 0 ||
          (nextTop === 0 && lastAppliedTop !== 0) ||
          Math.abs(nextTop - lastAppliedTop) >= 2
        ) {
          shell.style.top = nextTop > 0 ? `${nextTop}px` : '';
          lastAppliedTop = nextTop;
        }
      } else {
        if (lastAppliedHeight !== -1 || shell.style.height !== '') {
          shell.style.height = '';
          lastAppliedHeight = -1;
        }
        if (lastAppliedTop !== -1 || shell.style.top !== '') {
          shell.style.top = '';
          lastAppliedTop = -1;
        }
        if (!keyboardOpen && window.scrollY > 0) {
          window.scrollTo(0, 0);
        }
      }
    };
    syncMobileShellViewport();
    const vv = window.visualViewport;
    let postKeyboardTimerA: number | null = null;
    let postKeyboardTimerB: number | null = null;
    const handleFocusOutRestore = () => {
      if (postKeyboardTimerA !== null) window.clearTimeout(postKeyboardTimerA);
      if (postKeyboardTimerB !== null) window.clearTimeout(postKeyboardTimerB);
      postKeyboardTimerA = window.setTimeout(syncMobileShellViewport, 60);
      postKeyboardTimerB = window.setTimeout(syncMobileShellViewport, 260);
    };
    vv?.addEventListener('resize', syncMobileShellViewport);
    vv?.addEventListener('scroll', syncMobileShellViewport);
    window.addEventListener('resize', syncMobileShellViewport);
    window.addEventListener('orientationchange', syncMobileShellViewport);
    window.addEventListener('focusout', handleFocusOutRestore);
    return () => {
      if (postKeyboardTimerA !== null) window.clearTimeout(postKeyboardTimerA);
      if (postKeyboardTimerB !== null) window.clearTimeout(postKeyboardTimerB);
      vv?.removeEventListener('resize', syncMobileShellViewport);
      vv?.removeEventListener('scroll', syncMobileShellViewport);
      window.removeEventListener('resize', syncMobileShellViewport);
      window.removeEventListener('orientationchange', syncMobileShellViewport);
      window.removeEventListener('focusout', handleFocusOutRestore);
      shell.style.height = '';
      shell.style.top = '';
      rootEl.style.removeProperty('--app-shell-h');
    };
  }, [
    isAuthedShell,
    isCompactNavViewport,
    keyboardOpen,
    clientEnv.isIos,
    clientEnv.isStandalonePwa,
  ]);

  // Ensure newly mounted mobile 4-slot track starts aligned to activeTab with zero jump
  useLayoutEffect(() => {
    if (!isAuthedShell || !isCompactNavViewport) return;
    const track = tabTrackRef.current;
    if (!track || tabStageModeRef.current !== 'idle') return;
    const idx = Math.max(
      0,
      NAV_ITEMS.findIndex((item) => item.id === activeTabRef.current)
    );
    track.style.transition = 'none';
    track.style.transform = `translate3d(${-idx * 100}%, 0, 0)`;
  }, [isAuthedShell, isCompactNavViewport]);

  // Quietly warm lazy tab & modal JS chunks during idle time after initial shell paint
  const chunksPrefetchedRef = useRef(false);
  useEffect(() => {
    if (!isAuthedShell || chunksPrefetchedRef.current) return;

    const warmChunks = () => {
      if (chunksPrefetchedRef.current) return;
      chunksPrefetchedRef.current = true;
      void Promise.allSettled([
        loadExpenseDetailModal(),
        loadExpenseModal(),
        loadTranslateTab(),
        loadSettleTab(),
        loadFamilyTab(),
        loadPersonalSettingsModal(),
        loadPriceCalcModal(),
        loadReceiptCaptureModal(),
      ]);
    };

    const win = window as Window & {
      requestIdleCallback?: (
        cb: () => void,
        opts?: { timeout: number }
      ) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(warmChunks, { timeout: 1500 });
      return () => {
        win.cancelIdleCallback?.(idleId);
      };
    }

    const timerId = window.setTimeout(warmChunks, 600);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [isAuthedShell]);

  const [dismissingModalKey, setDismissingModalKey] = useState<string | null>(
    null
  );

  const activeModalIds = [
    expenseModalOpen && 'expense',
    detailExpense && 'detail',
    priceCalcOpen && 'calc',
    receiptCaptureOpen && 'receipt',
    batchDrafts && batchDrafts.length > 0 && !expenseModalOpen && 'batch',
    quickTextOpen && 'quick',
    personalSettingsOpen && 'settings',
    avatarPickerMode !== null && `avatar:${avatarPickerMode}`,
    createTripOpen && 'create',
    joinRoomOpen && 'join',
    profileMenuOpen && isMobileViewport && 'profile',
    pendingDeleteExpense !== null && 'delete',
    featureGuideOpen && 'guide',
    pendingAiEditProposal !== null && 'ai-edit-confirm',
  ].filter(Boolean) as string[];

  const activeModalKey = activeModalIds.join('|');
  const anyModalOpen = activeModalIds.length > 0;
  const hideMobileTabBar =
    (anyModalOpen && dismissingModalKey !== activeModalKey) || keyboardOpen;

  useEffect(() => {
    setDismissingModalKey(null);
  }, [activeModalKey]);

  useEffect(() => {
    if (!keyboardOpen) return;
    if (!isElementActiveTextInput(document.activeElement)) {
      clearKeyboardBlurTimer();
      focusedInputRef.current = null;
      setKeyboardOpen(false);
    }
  }, [
    activeTab,
    ledgerSearchOpen,
    activeModalKey,
    keyboardOpen,
    clearKeyboardBlurTimer,
  ]);

  // Laptop & Desktop keyboard shortcut: Cmd+K / Ctrl+K opens & focuses search on 帳目 tab
  useEffect(() => {
    if (!isAuthedShell || activeTab !== 'expenses' || anyModalOpen || tourOpen) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openAndFocusLedgerSearch();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isAuthedShell, activeTab, anyModalOpen, tourOpen, openAndFocusLedgerSearch]);

  const handleModalDismissStart = useCallback(() => {
    if (activeModalIds.length === 1) {
      setDismissingModalKey(activeModalKey);
    }
  }, [activeModalIds.length, activeModalKey]);

  const isRecoveryDedicatedStep = Boolean(
    recoveryCodesOnce &&
      authStatus?.authenticated &&
      !activeTrip &&
      !isMaintenanceLocked
  );

  const hasTopAuthedBanner = Boolean(
    isAuthedShell &&
      (clientEnv.inAppBrowser ||
        bgReceiptParse ||
        recoveryCodesOnce ||
        (authStatus?.maintenanceMode && authStatus.user?.isOwner) ||
        (inviteToken && authStatus?.authenticated && !pendingApprovalWait) ||
        pendingRoomJoin ||
        (activeTrip && saveJobs.some((j) => j.tripId === activeTrip.id)))
  );

  const isDesktopAiViewportLocked = Boolean(
    isAuthedShell &&
      !isCompactNavViewport &&
      activeTab === 'ai' &&
      tabStage.mode === 'idle'
  );
  const isMobileAiChatView = activeTab === 'ai' && aiSubMode === 'chat';

  return (
    <MotionConfig reducedMotion="user">
      <div
        ref={appShellRef}
        data-app-shell={isAuthedShell ? 'true' : undefined}
        data-nav-layout={
          isAuthedShell
            ? isCompactNavViewport
              ? 'compact'
              : 'desktop'
            : undefined
        }
        className={
          isAuthedShell
            ? isCompactNavViewport
              ? 'fixed inset-0 flex flex-col overflow-hidden overscroll-none'
              : `static flex flex-col ${
                  isDesktopAiViewportLocked
                    ? 'h-[100dvh] max-h-[100dvh] overflow-hidden overscroll-none'
                    : 'min-h-[100dvh] overflow-visible overscroll-auto'
                }`
            : 'min-h-[100dvh] flex flex-col'
        }
        style={{ color: 'var(--ink)', backgroundColor: 'var(--bg)' }}
      >
        {/* Clean Single-Row Translucent Frosted Top Navigation Bar (overlays mobile/tablet scroll containers so hero colors bloom softly underneath) */}
        {isAuthedShell && activeTrip && authStatus?.user && (
          <header
            className={`apple-topbar z-40 ${
              isCompactNavViewport
                ? 'absolute inset-x-0 top-0'
                : 'sticky top-0 shrink-0'
            }`}
          >
            <div
              className={`kairos-shell-container mx-auto flex items-center justify-between gap-2.5 px-4 sm:px-6 md:px-8 2xl:px-10 min-[2400px]:px-12 ${
                isCompactNavViewport ? 'h-14' : 'h-[58px] min-[2400px]:h-[64px]'
              }`}
            >
              {/* Left: Geometric Gold & Silver Kairos Logo + Dual-Row Brand & Trip Switcher */}
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <KairosLogo
                  theme={theme}
                  className="h-[34px] w-[34px] rounded-[9.5px]"
                />
                {trips.length > 1 ? (
                  <div className="relative flex min-h-[44px] min-w-0 max-w-full flex-col justify-center rounded-xl pr-1 transition focus-within:ring-2 focus-within:ring-[var(--brand)]">
                    <span
                      className="truncate text-[11px] font-semibold tracking-[0.03em] leading-none"
                      style={{ color: 'var(--muted)' }}
                    >
                      Kairos
                    </span>
                    <span className="mt-0.5 flex min-w-0 items-center gap-1">
                      <span
                        className="min-w-0 truncate text-[14px] font-bold tracking-tight leading-tight md:text-[15px]"
                        style={{ color: 'var(--ink)' }}
                      >
                        {activeTrip.name}
                      </span>
                      <ChevronDown
                        className="h-3.5 w-3.5 shrink-0"
                        style={{ color: 'var(--muted)' }}
                      />
                    </span>
                    <select
                      aria-label="切換行程帳本"
                      value={activeTrip.id}
                      onChange={(e) => setActiveTripId(e.target.value)}
                      className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0"
                    >
                      {trips.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="flex min-w-0 flex-col justify-center">
                    <span
                      className="truncate text-[11px] font-semibold tracking-[0.03em] leading-none"
                      style={{ color: 'var(--muted)' }}
                    >
                      Kairos
                    </span>
                    <span
                      className="mt-0.5 min-w-0 truncate text-[14px] font-bold tracking-tight leading-tight md:text-[15px]"
                      style={{ color: 'var(--ink)' }}
                    >
                      {activeTrip.name}
                    </span>
                  </div>
                )}
              </div>

              {/* Center (Desktop >= 1024px fine pointer): Unified Liquid Glass Tab Bar with 120Hz Draggable Oval Lens */}
              {!isCompactNavViewport && (
                <div className="w-[352px] xl:w-[388px] 2xl:w-[424px] min-[2400px]:w-[468px] shrink-0">
                  <LiquidGlassTabBar
                    variant="inline"
                    items={desktopTabItems}
                    activeId={activeTab}
                    onSelect={handleTabSelect}
                    onScrubStart={handleTabScrubStart}
                    onScrubProgress={handleTabScrubProgress}
                    onScrubEnd={handleTabScrubEnd}
                    ariaLabel="主要導覽"
                  />
                </div>
              )}

              {/* Right: + 記一筆 (34px pill, 44px hit area) + Avatar Menu Button (32px matching logo inside 44×44px hit target) */}
              <div
                className={`flex shrink-0 items-center gap-1.5 ${
                  !isCompactNavViewport ? 'flex-1 justify-end' : ''
                }`}
              >
                <motion.button
                  type="button"
                  whileTap={TAP_SPRING}
                  data-tour="quick-add"
                  onClick={() => {
                    setEditingExpense(null);
                    setPrefillDraft(null);
                    setExpenseModalInitialSection(undefined);
                    setExpenseModalInitialDetent(undefined);
                    setExpenseEditFromHandoff(false);
                    setExpenseModalOpen(true);
                  }}
                  className="btn-soft-brand relative inline-flex h-[34px] items-center gap-1 rounded-full px-3 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-0.5"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>記一筆</span>
                </motion.button>

                <div ref={profileMenuRef} className="relative">
                  <motion.button
                    type="button"
                    whileTap={TAP_SPRING}
                    data-tour="profile-menu"
                    aria-label="個人與帳本選單"
                    aria-expanded={profileMenuOpen}
                    onClick={() => setProfileMenuOpen((v) => !v)}
                    className="flex h-11 w-11 -mr-1.5 items-center justify-center rounded-full transition hover:opacity-90 cursor-pointer"
                  >
                    <MemberAvatar
                      name={authStatus.user.displayName}
                      avatar={authStatus.user.avatar}
                      userId={authStatus.user.id}
                      size="md"
                      className="h-8 w-8"
                    />
                  </motion.button>

                  {/* Desktop Concise Popover (>= sm) */}
                  <AnimatePresence>
                    {profileMenuOpen && !isMobileViewport && (
                      <motion.div
                        initial={{ opacity: 0, y: -6, scale: 0.96 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -6, scale: 0.96 }}
                        transition={APPLE_SPRING}
                        className={`apple-popover absolute right-0 mt-2 max-h-[calc(100dvh-4.75rem)] ${
                          elderFont ? 'w-80' : 'w-72'
                        } max-w-[calc(100vw-1.5rem)] origin-top-right overflow-y-auto overscroll-contain rounded-2xl p-2 z-50 divide-y divide-[var(--border)]`}
                      >
                        <div className="flex items-center gap-3 px-3 py-2.5">
                          <MemberAvatar
                            name={authStatus.user.displayName}
                            avatar={authStatus.user.avatar}
                            userId={authStatus.user.id}
                            size="md"
                          />
                          <div className="min-w-0 space-y-1">
                            <p className="truncate text-sm font-bold">
                              {authStatus.user.displayName}
                            </p>
                            <span
                              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                              style={
                                authStatus.user.isOwner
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
                              {authStatus.user.isOwner && (
                                <Crown className="h-3 w-3" />
                              )}
                              {authStatus.user.isOwner
                                ? '系統管理員'
                                : activeTrip.role === 'owner'
                                  ? '帳本建立者'
                                  : '一般成員'}
                            </span>
                          </div>
                        </div>

                        <div className="space-y-0.5 py-1.5 text-sm font-medium">
                          <button
                            type="button"
                            onClick={() => {
                              setProfileMenuOpen(false);
                              openPersonalSettings(null);
                            }}
                            className="flex min-h-[44px] lg:min-h-[38px] w-full items-center gap-3 rounded-xl px-3 py-2 lg:py-1.5 text-left transition hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                          >
                            <Settings
                              className="h-[18px] w-[18px] shrink-0"
                              style={{ color: 'var(--brand-text)' }}
                            />
                            <span>個人設定</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setProfileMenuOpen(false);
                              setCreateTripOpen(true);
                            }}
                            className="flex min-h-[44px] lg:min-h-[38px] w-full items-center gap-3 rounded-xl px-3 py-2 lg:py-1.5 text-left transition hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                          >
                            <SquarePlus
                              className="h-[18px] w-[18px] shrink-0"
                              style={{ color: 'var(--brand-text)' }}
                            />
                            <span>建立新帳本</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setProfileMenuOpen(false);
                              setJoinRoomOpen(true);
                            }}
                            className="flex min-h-[44px] lg:min-h-[38px] w-full items-center gap-3 rounded-xl px-3 py-2 lg:py-1.5 text-left transition hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                          >
                            <QrCode
                              className="h-[18px] w-[18px] shrink-0"
                              style={{ color: 'var(--brand-text)' }}
                            />
                            <span>加入帳本</span>
                          </button>

                          <div className="px-2 py-1.5">
                            <div
                              role="radiogroup"
                              aria-label="外觀模式"
                              className="relative grid grid-cols-3 rounded-xl p-[3px]"
                              style={{ background: 'var(--subtle)' }}
                            >
                              <motion.span
                                aria-hidden="true"
                                initial={false}
                                animate={{
                                  x: `${
                                    (themeMode === 'light'
                                      ? 1
                                      : themeMode === 'dark'
                                        ? 2
                                        : 0) * 100
                                  }%`,
                                }}
                                transition={
                                  prefersReducedMotion()
                                    ? { duration: 0.01 }
                                    : RAIL_SPRING
                                }
                                className="pointer-events-none absolute top-[3px] bottom-[3px] left-[3px] w-[calc((100%-6px)/3)] rounded-[9px]"
                                style={{
                                  background: 'var(--card)',
                                  boxShadow: '0 1px 2px rgba(0,0,0,0.08)',
                                }}
                              />
                              {(
                                [
                                  { id: 'system', label: '系統', Icon: Monitor },
                                  { id: 'light', label: '淺色', Icon: Sun },
                                  { id: 'dark', label: '深色', Icon: Moon },
                                ] as const
                              ).map(({ id, label, Icon }) => {
                                const active = themeMode === id;
                                return (
                                  <button
                                    key={id}
                                    type="button"
                                    role="radio"
                                    aria-checked={active}
                                    onClick={() => setThemeMode(id)}
                                    className="relative z-10 inline-flex min-h-[34px] items-center justify-center gap-1 rounded-[9px] text-[11px] font-semibold transition-colors duration-150 cursor-pointer"
                                    style={{
                                      color: active ? 'var(--ink)' : 'var(--muted)',
                                    }}
                                  >
                                    <Icon className="h-3 w-3 shrink-0" />
                                    <span>{label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={toggleElderFont}
                            className="flex min-h-[44px] lg:min-h-[38px] w-full items-center justify-between rounded-xl px-3 py-2 lg:py-1.5 text-left transition hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                          >
                            <span className="inline-flex items-center gap-3">
                              <Type
                                className="h-[18px] w-[18px] shrink-0"
                                style={{ color: 'var(--muted)' }}
                              />
                              <span>文字加大模式</span>
                            </span>
                            <span
                              className="text-xs font-semibold"
                              style={{
                                color: elderFont
                                  ? 'var(--brand-text)'
                                  : 'var(--muted)',
                              }}
                            >
                              {elderFont ? '開啟' : '關閉'}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setProfileMenuOpen(false);
                              setFeatureGuideOpen(true);
                            }}
                            className="flex min-h-[44px] lg:min-h-[38px] w-full items-center gap-3 rounded-xl px-3 py-2 lg:py-1.5 text-left transition hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                          >
                            <BookOpen
                              className="h-[18px] w-[18px] shrink-0"
                              style={{ color: 'var(--muted)' }}
                            />
                            <span>功能一覽</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setProfileMenuOpen(false);
                              startTourReplay();
                            }}
                            className="flex min-h-[44px] lg:min-h-[38px] w-full items-center gap-3 rounded-xl px-3 py-2 lg:py-1.5 text-left transition hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                          >
                            <HelpCircle
                              className="h-[18px] w-[18px] shrink-0"
                              style={{ color: 'var(--muted)' }}
                            />
                            <span>快速導覽</span>
                          </button>
                        </div>

                        <div className="pt-1.5 text-sm font-medium">
                          <button
                            type="button"
                            onClick={() => {
                              setProfileMenuOpen(false);
                              void handleLogout();
                            }}
                            className="flex min-h-[44px] lg:min-h-[38px] w-full items-center gap-3 rounded-xl px-3 py-2 lg:py-1.5 text-left transition hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                            style={{ color: 'var(--danger)' }}
                          >
                            <LogOut className="h-[18px] w-[18px] shrink-0" />
                            <span>登出</span>
                          </button>
                          <div
                            className="mt-1 flex items-center justify-between gap-2 px-2.5 py-1 text-[11px] tabular-nums whitespace-nowrap"
                            style={{ color: 'var(--muted)' }}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                handleCopyVersionId(
                                  authStatus?.workerVersionId || APP_BUILD_ID
                                )
                              }
                              className="inline-flex min-w-0 items-center gap-1 whitespace-nowrap transition hover:opacity-80 cursor-pointer"
                              aria-label="複製版本代碼"
                            >
                              <span className="truncate">
                                版本 {formatShortVersionId(authStatus?.workerVersionId)} · 建置 {APP_BUILD_ID}
                              </span>
                              <Copy className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => window.location.reload()}
                              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-semibold transition hover:opacity-80 cursor-pointer"
                              style={{ color: 'var(--brand-text, var(--brand))' }}
                            >
                              <RotateCcw className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>重載</span>
                            </button>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            </div>
          </header>
        )}

        {/* Mobile & Tablet Bottom Floating Liquid Glass Tab Bar — Anchored to appShellRef with ZERO vertical transform shift */}
        {isAuthedShell &&
          isCompactNavViewport &&
          activeTrip &&
          authStatus?.user && (
          <div
            aria-hidden={hideMobileTabBar}
            inert={hideMobileTabBar}
            className="pointer-events-none absolute inset-x-0 bottom-0 z-30"
            style={{
              visibility: keyboardOpen ? 'hidden' : 'visible',
              opacity: hideMobileTabBar ? 0 : 1,
              transition:
                prefersReducedMotion() || keyboardOpen
                  ? 'none'
                  : hideMobileTabBar
                    ? 'opacity 140ms cubic-bezier(0.32, 0.72, 0, 1)'
                    : 'opacity 200ms cubic-bezier(0.32, 0.72, 0, 1)',
            }}
          >
            {/* Progressive scroll-edge fade above the menu bar + solid floor below so no severed content ever peeks underneath */}
            <div
              aria-hidden="true"
              className="mobile-tabbar-floor"
            />
            <div
              aria-hidden="true"
              data-active={isMobileAiChatView ? 'false' : 'true'}
              className="mobile-tabbar-scroll-fade"
            />

            {/* Floating Liquid Glass Pill anchored cleanly near the bottom safe area */}
            <div
              className={`relative z-10 px-3 sm:px-6 pt-1 pb-[var(--mobile-tabbar-bottom)] ${
                hideMobileTabBar ? 'pointer-events-none' : 'pointer-events-auto'
              }`}
              onClick={(e) => e.stopPropagation()}
            >
              <LiquidGlassTabBar
                items={mobileTabItems}
                activeId={activeTab}
                onSelect={handleTabSelect}
                onScrubStart={handleTabScrubStart}
                onScrubProgress={handleTabScrubProgress}
                onScrubEnd={handleTabScrubEnd}
                ariaLabel="行動裝置主要導覽"
                disabled={hideMobileTabBar}
                className="mx-auto max-w-md"
              />
            </div>
          </div>
        )}

        {/* Main Fluid Content Area (Mobile & Tablet use independent per-tab scroll containers inside fixed app shell; Desktop locks viewport on AI tab & keeps native document flow elsewhere) */}
        <div
          className={`flex-1 min-h-0 min-w-0 flex flex-col ${
            isAuthedShell
              ? `kairos-shell-container mx-auto ${
                  !isCompactNavViewport
                    ? isDesktopAiViewportLocked
                      ? 'pb-4'
                      : 'pb-6 2xl:pb-8'
                    : ''
                }`
              : 'mx-auto w-full max-w-lg justify-center py-6 md:py-10'
          }`}
        >
          <div
            className={`px-4 sm:px-6 md:px-8 2xl:px-10 min-[2400px]:px-12 ${
              !isCompactNavViewport
                ? isDesktopAiViewportLocked
                  ? 'pt-3.5 lg:pt-5'
                  : 'pt-5 2xl:pt-6'
                : ''
            } flex flex-col ${
              isAuthedShell
                ? `flex-1 min-h-0 ${
                    isCompactNavViewport ? 'gap-3' : 'gap-5'
                  } ${
                    isCompactNavViewport && hasTopAuthedBanner
                      ? 'pt-[calc(env(safe-area-inset-top)+3.5rem)]'
                      : ''
                  }`
                : 'pt-3 gap-4 md:gap-6'
            }`}
          >
            {/* LINE / In-App Browser Guard */}
            {clientEnv.inAppBrowser && (
              <div
                className="first:mt-3 md:first:mt-0 shrink-0 flex items-start gap-3 rounded-2xl p-4 text-sm"
                style={{
                  background: 'var(--warn-soft)',
                  color: 'var(--warn)',
                  border: '1px solid var(--border)',
                }}
              >
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                <div>
                  <p className="font-semibold">
                    偵測到 {clientEnv.inAppBrowser} 內建瀏覽器
                  </p>
                  <p className="mt-1 text-xs leading-relaxed">
                    內建瀏覽器會阻擋 Passkey 與相機權限，請點角落選單改用 Safari 開啟。
                  </p>
                </div>
              </div>
            )}

            {/* Auth Gate Header (Only shown before login / 0-trip) */}
            {!isAuthedShell && (
              <header className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <KairosLogo
                    theme={theme}
                    className="h-11 w-11 rounded-[13px]"
                  />
                  <div className="min-w-0">
                    <h1 className="text-2xl font-bold tracking-tight md:text-3xl leading-tight">
                      Kairos 旅遊助手
                    </h1>
                    <p
                      className="mt-0.5 truncate text-xs font-medium"
                      style={{ color: 'var(--muted)' }}
                    >
                      旅遊記帳、分帳與隨行翻譯
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={cycleThemeMode}
                  title={
                    themeMode === 'system'
                      ? '外觀：跟隨系統 · 點擊切換淺色'
                      : themeMode === 'light'
                        ? '外觀：淺色模式 · 點擊切換深色'
                        : '外觀：深色模式 · 點擊跟隨系統'
                  }
                  aria-label={
                    themeMode === 'system'
                      ? '目前外觀跟隨系統，點擊切換為淺色模式'
                      : themeMode === 'light'
                        ? '目前為淺色模式，點擊切換為深色模式'
                        : '目前為深色模式，點擊改為跟隨系統'
                  }
                  className="relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                  style={{
                    background: 'var(--card)',
                    border: '1px solid var(--border)',
                    color: 'var(--ink)',
                  }}
                >
                  {themeMode === 'system' ? (
                    <Monitor className="h-4 w-4" />
                  ) : themeMode === 'dark' ? (
                    <Moon className="h-4 w-4" />
                  ) : (
                    <Sun className="h-4 w-4" />
                  )}
                </button>
              </header>
            )}

          {/* Persistent Non-Blocking Background Receipt AI Parse Pill */}
          <AnimatePresence>
            {isAuthedShell && bgReceiptParse && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.2, ease: APPLE_EASE }}
                className="first:mt-3 md:first:mt-0 shrink-0 w-full"
              >
                {bgReceiptParse.status === 'parsing' ? (
                  <div
                    role="status"
                    aria-live="polite"
                    className="flex items-center justify-between gap-3 rounded-2xl px-4 py-2.5 text-xs font-semibold shadow-xs"
                    style={{
                      background: 'var(--card)',
                      border: '1px solid var(--border)',
                      color: 'var(--ink)',
                    }}
                  >
                    <span className="inline-flex min-w-0 items-center gap-2">
                      <Loader2
                        className="h-4 w-4 shrink-0 animate-spin"
                        style={{ color: 'var(--brand-text)' }}
                      />
                      <span className="truncate">
                        收據 AI 辨識中
                        {bgReceiptParse.photoCount > 1
                          ? ` · 共 ${bgReceiptParse.photoCount} 張`
                          : ''}
                        …
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        bgReceiptJobIdRef.current += 1;
                        setBgReceiptParse(null);
                      }}
                      className="relative inline-flex h-8 shrink-0 items-center rounded-xl px-3 text-xs font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                      style={{
                        background: 'var(--subtle)',
                        color: 'var(--muted)',
                      }}
                    >
                      取消
                    </button>
                  </div>
                ) : bgReceiptParse.status === 'ready' ? (
                  <div
                    role="status"
                    aria-live="polite"
                    className="btn-soft-brand flex items-center gap-2 rounded-2xl p-1.5 pl-3.5"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        const ready = bgReceiptParse;
                        setBgReceiptParse(null);
                        openParsedDrafts(ready.drafts, ready.label);
                      }}
                      className="flex min-h-[40px] flex-1 items-center justify-between gap-2 text-left text-xs font-semibold cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        <span>
                          辨識完成 · 查看 {bgReceiptParse.drafts.length} 筆草稿
                          {bgReceiptParse.hasMismatch ? ' · 請核對差額' : ''}
                        </span>
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0" />
                    </button>
                    <button
                      type="button"
                      aria-label="關閉草稿通知"
                      onClick={() => setBgReceiptParse(null)}
                      className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full opacity-75 transition hover:opacity-100 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                      style={{ background: 'var(--card)' }}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <div
                    role="alert"
                    className="flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2 text-xs font-medium"
                    style={{
                      background: 'var(--danger-soft)',
                      color: 'var(--danger)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <span className="inline-flex min-w-0 items-center gap-2">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <span className="truncate">{bgReceiptParse.message}</span>
                    </span>
                    <button
                      type="button"
                      aria-label="關閉辨識錯誤"
                      onClick={() => setBgReceiptParse(null)}
                      className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>

        {/* Dedicated Backup Recovery Keys Step (1-Tap Copy or .txt Download, Shown Before 0-Trip Choice) */}
        {recoveryCodesOnce && (
          <section
            className="first:mt-3 md:first:mt-0 shrink-0 rounded-3xl overflow-hidden shadow-sm"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl"
                    style={{
                      background: 'var(--brand-soft)',
                      color: 'var(--brand-text)',
                    }}
                  >
                    <KeyRound className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-bold">換機備用鑰匙已就緒</h2>
                    <p
                      className="mt-0.5 text-xs leading-relaxed"
                      style={{ color: 'var(--muted)' }}
                    >
                      平常只需生物辨識 / Passkey · 僅未來換新手機時備用一次
                    </p>
                  </div>
                </div>
                {!isRecoveryDedicatedStep && (
                  <button
                    type="button"
                    onClick={() => {
                      setRecoveryCodesOnce(null);
                      setRecoveryExpanded(false);
                      setRecoveryCopied(false);
                    }}
                    aria-label="收起備用鑰匙"
                    className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                    style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              <div className="mt-3.5 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    const text = [
                      'Kairos 旅遊助手 · 管理員換機備用鑰匙',
                      ...recoveryCodesOnce.map((c, idx) => `${idx + 1}. ${c}`),
                    ].join('\n');
                    void navigator.clipboard.writeText(text);
                    setRecoveryCopied(true);
                    setNotice('已複製全部 8 組備用鑰匙，貼進密碼或備忘錄即可');
                  }}
                  className="btn-soft-brand inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-2xl text-xs font-semibold transition cursor-pointer"
                >
                  {recoveryCopied ? (
                    <Check className="h-4 w-4" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                  {recoveryCopied ? '已複製全部' : '一鍵複製'}
                </button>

                <button
                  type="button"
                  onClick={() => downloadRecoveryCodesFile(recoveryCodesOnce)}
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-2xl text-xs font-semibold transition cursor-pointer"
                  style={{
                    background: 'var(--subtle)',
                    color: 'var(--ink)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <Download
                    className="h-4 w-4"
                    style={{ color: 'var(--brand-text)' }}
                  />
                  下載備份檔
                </button>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  aria-expanded={recoveryExpanded}
                  onClick={() => setRecoveryExpanded((v) => !v)}
                  className="relative inline-flex h-8 items-center gap-1.5 rounded-xl px-2 font-medium cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                  style={{ color: 'var(--muted)' }}
                >
                  <ChevronDown
                    className={`h-4 w-4 transition ${
                      recoveryExpanded ? 'rotate-180' : ''
                    }`}
                  />
                  {recoveryExpanded ? '隱藏 8 組序號' : '展開查看 8 組序號'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRecoveryCodesOnce(null);
                    setRecoveryExpanded(false);
                    setRecoveryCopied(false);
                  }}
                  className="relative inline-flex h-8 items-center rounded-xl px-3 font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                  style={{ color: 'var(--brand-text)' }}
                >
                  {isRecoveryDedicatedStep ? '已保存，繼續建立帳本 →' : '存好了，完成'}
                </button>
              </div>

              <AnimatePresence initial={false}>
                {recoveryExpanded && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{
                      duration: prefersReducedMotion() ? 0.01 : 0.18,
                      ease: APPLE_EASE,
                    }}
                    className="overflow-hidden"
                  >
                    <div className="grid grid-cols-2 gap-2 pt-3 font-mono text-xs sm:grid-cols-4">
                      {recoveryCodesOnce.map((code, idx) => (
                        <button
                          key={code}
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(code);
                            setNotice(`已複製第 ${idx + 1} 組備用鑰匙`);
                          }}
                          className="min-h-[40px] rounded-xl px-2.5 py-2 text-center font-semibold tracking-wider transition hover:opacity-80 cursor-pointer"
                          style={{
                            background: 'var(--subtle)',
                            color: 'var(--ink)',
                          }}
                        >
                          {code}
                        </button>
                      ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </section>
        )}

        {/* Initial Loading or Network Error Guard (Calm Minimal Boot Spinner) */}
        {!authStatus && !inviteToken && !pendingApprovalWait && (
          <section
            className="rounded-3xl p-8 text-center space-y-4"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            {authLoadError ? (
              <>
                <p className="text-sm font-bold">連線暫時中斷</p>
                <p className="text-xs" style={{ color: 'var(--muted)' }}>
                  {authLoadError}
                </p>
                <button
                  type="button"
                  onClick={() => void refreshAuthAndTrips()}
                  className="btn-soft-brand inline-flex min-h-[44px] items-center justify-center rounded-2xl px-5 text-xs font-semibold transition cursor-pointer"
                >
                  重新連線
                </button>
              </>
            ) : (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-col items-center justify-center gap-3 py-4"
              >
                <Loader2
                  className="h-6 w-6 animate-spin motion-reduce:animate-none"
                  style={{ color: 'var(--brand-text)' }}
                />
                <p className="text-sm font-medium" style={{ color: 'var(--muted)' }}>
                  載入旅遊帳本中…
                </p>
              </div>
            )}
          </section>
        )}

        {/* Owner Maintenance Mode Active Banner */}
        {authStatus?.maintenanceMode && authStatus.user?.isOwner && (
          <div
            className="first:mt-3 md:first:mt-0 shrink-0 flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 text-xs"
            style={{
              background: 'var(--warn-soft)',
              color: 'var(--warn)',
              border: '1px solid var(--border)',
            }}
          >
            <span className="inline-flex items-center gap-2 font-semibold">
              <Wrench className="h-4 w-4 shrink-0" />
              系統目前處於維護模式，一般成員暫停使用
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleToggleMaintenance(false)}
              className="btn-soft-brand relative inline-flex h-8 shrink-0 items-center rounded-xl px-3.5 font-semibold transition disabled:opacity-50 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
            >
              恢復營運
            </button>
          </div>
        )}

        {/* Maintenance Mode Lockout Screen for Non-Owners */}
        {isMaintenanceLocked && (
          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24, ease: APPLE_EASE }}
          >
            <ServicePausedCard
              kind="maintenance"
              actionLabel="重新整理"
              onAction={() => void refreshAuthAndTrips()}
              secondaryLabel={!authStatus?.authenticated ? '管理員登入' : '登出'}
              onSecondaryAction={() => {
                if (!authStatus?.authenticated) {
                  if (!busy && clientEnv.supportsWebAuthn) void handleLogin();
                } else {
                  void handleLogout();
                }
              }}
            />
          </motion.section>
        )}

        {/* Authenticated user opened an invite link directly */}
        {!isMaintenanceLocked && inviteToken && authStatus?.authenticated && !pendingApprovalWait && (
          <section
            className="first:mt-3 md:first:mt-0 shrink-0 rounded-3xl p-5 space-y-4"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="flex items-center gap-2">
              <QrCode
                className="h-5 w-5"
                style={{ color: 'var(--brand-text)' }}
              />
              <h2 className="text-base font-bold">加入帳本確認</h2>
            </div>
            {!invitePreview ? (
              <p className="text-sm" style={{ color: 'var(--muted)' }}>
                驗證帳本邀請碼中…
              </p>
            ) : !invitePreview.valid ? (
              <p className="text-sm" style={{ color: 'var(--danger)' }}>
                {invitePreview.error || '邀請 QR Code 已失效'}
              </p>
            ) : (
              <p className="text-sm" style={{ color: 'var(--muted)' }}>
                是否以目前帳號{' '}
                <strong style={{ color: 'var(--ink)' }}>
                  {authStatus.user?.displayName}
                </strong>{' '}
                加入「
                <strong style={{ color: 'var(--ink)' }}>
                  {invitePreview.tripName}
                </strong>
                」？
              </p>
            )}
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  window.history.replaceState({}, '', '/');
                  setInviteToken(null);
                  setInvitePreview(null);
                }}
                className="min-h-[44px] flex-1 rounded-2xl text-xs font-semibold cursor-pointer"
                style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
              >
                取消
              </button>
              {invitePreview?.valid && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleJoinRoomByToken(inviteToken)}
                  className="btn-soft-brand min-h-[44px] flex-1 rounded-2xl text-xs font-semibold transition disabled:opacity-50 cursor-pointer"
                >
                  {busy ? '加入中…' : '確認加入帳本'}
                </button>
              )}
            </div>
          </section>
        )}

        {/* Authenticated with 0 trips: choose Join Ledger or Create Ledger (Shown after Recovery Step) */}
        {!isMaintenanceLocked &&
          !isRecoveryDedicatedStep &&
          authStatus?.authenticated &&
          authStatus.user &&
          !activeTrip && (
            tripsLoaded && trips.length === 0 ? (
              <motion.section
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.24, ease: APPLE_EASE }}
                className="rounded-3xl p-6 space-y-5"
                style={{
                  background: 'var(--card)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold"
                    style={
                      authStatus.user.isOwner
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
                    {authStatus.user.isOwner && (
                      <Crown className="h-3 w-3" />
                    )}
                    {authStatus.user.isOwner ? '系統管理員' : '一般成員'}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(pendingRoomJoin || zeroTripMode === 'create') && (
                      <button
                        type="button"
                        onClick={() => {
                          if (pendingRoomJoin) setPendingRoomJoin(null);
                          else setZeroTripMode('choose');
                        }}
                        className="relative inline-flex h-8 items-center rounded-full px-3 text-xs font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-0.5"
                        style={{ color: 'var(--muted)' }}
                      >
                        返回
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openPersonalSettings(null)}
                      className="relative inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-0.5"
                      style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                    >
                      <Settings
                        className="h-3.5 w-3.5"
                        style={{ color: 'var(--brand-text)' }}
                      />
                      個人設定
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleLogout()}
                      className="relative inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-0.5"
                      style={{
                        background: 'var(--danger-soft)',
                        color: 'var(--danger)',
                      }}
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      登出
                    </button>
                  </div>
                </div>

                {pendingRoomJoin ? (
                  <div className="space-y-3 py-3 text-center">
                    <div className="flex justify-center">
                      <Loader2
                        className="h-6 w-6 animate-spin motion-reduce:animate-none"
                        style={{ color: 'var(--brand-text)' }}
                      />
                    </div>
                    <h2 className="text-xl font-bold tracking-tight">
                      等待管理員核准
                    </h2>
                    <p
                      className="text-sm font-medium"
                      style={{ color: 'var(--ink)' }}
                    >
                      正在等待「{pendingRoomJoin.tripName}」核准…
                    </p>
                    <p className="text-xs" style={{ color: 'var(--muted)' }}>
                      管理員點選核准後，畫面會自動跳轉進帳本。
                    </p>
                  </div>
                ) : zeroTripMode === 'choose' ? (
                  <div className="space-y-4">
                    <h2 className="text-xl font-bold tracking-tight">
                      {authStatus.user.displayName}，選擇開始方式
                    </h2>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <motion.button
                        type="button"
                        whileTap={TAP_SPRING}
                        onClick={() => setJoinRoomOpen(true)}
                        className="flex min-h-[88px] flex-col items-start gap-2 rounded-2xl p-4 text-left transition cursor-pointer"
                        style={{
                          background: 'var(--subtle)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        <QrCode
                          className="h-5 w-5"
                          style={{ color: 'var(--brand-text)' }}
                        />
                        <div>
                          <p className="text-sm font-bold">加入帳本</p>
                          <p
                            className="mt-0.5 text-xs"
                            style={{ color: 'var(--muted)' }}
                          >
                            掃描同行者的 QR Code
                          </p>
                        </div>
                      </motion.button>

                      <motion.button
                        type="button"
                        whileTap={TAP_SPRING}
                        onClick={() => setZeroTripMode('create')}
                        className="btn-soft-brand flex min-h-[88px] flex-col items-start gap-2 rounded-2xl p-4 text-left transition cursor-pointer"
                      >
                        <SquarePlus className="h-5 w-5" />
                        <div>
                          <p className="text-sm font-bold">建立帳本</p>
                          <p className="mt-0.5 text-xs opacity-80">
                            開啟新的旅遊帳本
                          </p>
                        </div>
                      </motion.button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <h2 className="text-xl font-bold tracking-tight">建立帳本</h2>
                    <TripSetupFields
                      values={initTripSetup}
                      onChange={setInitTripSetup}
                      nameLabel="帳本名稱"
                      namePlaceholder={`例如 ${new Date().getFullYear()} 日本自由行`}
                      onSubmit={() => void handleCreateFirstTrip()}
                      submitLabel="建立帳本"
                      submitting={creatingFirstTrip}
                    />
                  </div>
                )}
              </motion.section>
            ) : (
              <section
                className="rounded-3xl p-8 text-center space-y-4"
                style={{
                  background: 'var(--card)',
                  border: '1px solid var(--border)',
                }}
              >
                <div
                  role="status"
                  aria-live="polite"
                  className="flex flex-col items-center gap-3 py-2"
                >
                  <Loader2
                    className="h-6 w-6 animate-spin motion-reduce:animate-none"
                    style={{ color: 'var(--brand-text)' }}
                  />
                  <p className="text-sm font-medium" style={{ color: 'var(--muted)' }}>
                    同步行程資料中…
                  </p>
                </div>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void refreshAuthAndTrips()}
                    className="inline-flex min-h-[44px] items-center rounded-2xl px-4 text-xs font-semibold cursor-pointer"
                    style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                  >
                    重新整理
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLogout()}
                    className="inline-flex min-h-[44px] items-center rounded-2xl px-4 text-xs font-semibold transition cursor-pointer"
                    style={{
                      background: 'var(--danger-soft)',
                      color: 'var(--danger)',
                    }}
                  >
                    登出
                  </button>
                </div>
              </section>
            )
          )}

        {/* Waiting For Owner Approval Gate (Calm Spinner, Auto-redirects on Approval) */}
        {!isMaintenanceLocked && pendingApprovalWait && !authStatus?.authenticated && (
          <section
            className="rounded-3xl p-6 space-y-4 text-center"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="mx-auto max-w-sm space-y-3.5">
              <div className="flex justify-center">
                <Loader2
                  className="h-7 w-7 animate-spin motion-reduce:animate-none"
                  style={{ color: 'var(--brand-text)' }}
                />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-bold">
                  {pendingApprovalWait.displayName} 的 Passkey 已綁定完成
                </h2>
                <p className="text-xs font-medium" style={{ color: 'var(--ink)' }}>
                  正在等待管理員點選「核准」，核准後會自動跳轉進帳本…
                </p>
              </div>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--muted)' }}>
                請保持此畫面開啟，或等管理員核准後直接點下方以生物辨識 / Passkey 登入。
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setPendingApprovalWait(null);
                  void handleLogin();
                }}
                className="btn-soft-brand min-h-[48px] w-full rounded-2xl text-sm font-semibold transition disabled:opacity-50 cursor-pointer"
              >
                管理員已核准 · 立即 Passkey 登入
              </button>
            </div>
          </section>
        )}

        {/* Invite Redemption Gate */}
        {!isMaintenanceLocked && inviteToken && !pendingApprovalWait && !authStatus?.authenticated && (
          <section
            className="rounded-3xl p-5 space-y-4"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="flex items-center gap-2">
              <KeyRound
                className="h-5 w-5"
                style={{ color: 'var(--brand-text)' }}
              />
              <h2 className="text-lg font-bold">
                {invitePreview?.purpose === 'rebind_passkey'
                  ? '綁定新裝置'
                  : '限時行程邀請'}
              </h2>
            </div>
            {!invitePreview ? (
              <p className="text-sm" style={{ color: 'var(--muted)' }}>
                驗證邀請連結中…
              </p>
            ) : !invitePreview.valid ? (
              <p className="text-sm" style={{ color: 'var(--danger)' }}>
                {invitePreview.error || '邀請連結已失效'}
              </p>
            ) : invitePreview.purpose === 'rebind_passkey' ? (
              (() => {
                const sameEcosystem =
                  clientEnv.platform !== 'other' &&
                  Boolean(
                    invitePreview.existingPlatforms?.includes(
                      clientEnv.platform
                    )
                  );
                return (
                  <div className="space-y-3">
                    <p
                      className="text-xs leading-relaxed"
                      style={{ color: 'var(--muted)' }}
                    >
                      {sameEcosystem
                        ? '偵測到此裝置與原裝置同屬同一系統，若登入同一個 Apple ID 或 Google 帳號，通行密鑰通常已自動同步，建議直接登入。'
                        : '偵測到跨裝置系統，例如 iPhone 與 Android，需要為這台裝置建立一把新的通行密鑰。'}
                    </p>
                    {sameEcosystem ? (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleLogin}
                          className="btn-soft-brand min-h-[48px] w-full rounded-2xl text-sm font-semibold transition disabled:opacity-50 cursor-pointer"
                        >
                          以現有 Passkey 直接登入
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleRedeemInvite}
                          className="min-h-[44px] w-full rounded-xl py-2 text-center text-xs font-medium disabled:opacity-50 cursor-pointer"
                          style={{ color: 'var(--muted)' }}
                        >
                          不同帳號或尚未同步？改建立新通行密鑰
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleRedeemInvite}
                          className="btn-soft-brand min-h-[48px] w-full rounded-2xl text-sm font-semibold transition disabled:opacity-50 cursor-pointer"
                        >
                          綁定新裝置 Passkey
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleLogin}
                          className="min-h-[44px] w-full rounded-xl py-2 text-center text-xs font-medium disabled:opacity-50 cursor-pointer"
                          style={{ color: 'var(--muted)' }}
                        >
                          此裝置已有同步的 Passkey？直接登入
                        </button>
                      </>
                    )}
                  </div>
                );
              })()
            ) : (
              <div className="space-y-3">
                <p className="text-sm" style={{ color: 'var(--muted)' }}>
                  受邀加入行程{' '}
                  <strong style={{ color: 'var(--ink)' }}>
                    {invitePreview.tripName}
                  </strong>
                </p>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    aria-label="選擇專屬頭像"
                    onClick={() => setAvatarPickerMode('invite')}
                    title="選擇我的專屬頭像"
                    className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full cursor-pointer"
                  >
                    <MemberAvatar
                      name={inviteDisplayName || '你'}
                      avatar={inviteAvatar}
                      size="lg"
                    />
                    <span
                      className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full shadow-sm"
                      style={{
                        background: 'var(--card)',
                        border: '1px solid var(--border)',
                        color: 'var(--brand-text)',
                      }}
                    >
                      <Camera className="h-2.5 w-2.5" />
                    </span>
                  </button>
                  <label htmlFor="invite-display-name" className="block flex-1">
                    <span
                      className="text-xs font-medium"
                      style={{ color: 'var(--muted)' }}
                    >
                      你在行程中的稱呼 · 點左側選頭像
                    </span>
                    <input
                      id="invite-display-name"
                      type="text"
                      value={inviteDisplayName}
                      onChange={(e) => setInviteDisplayName(e.target.value)}
                      placeholder="例如 爸爸、媽媽、妹妹"
                      className="mt-1 min-h-[44px] w-full rounded-xl px-3.5 py-2.5 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
                      style={{
                        background: 'var(--subtle)',
                        color: 'var(--ink)',
                      }}
                    />
                  </label>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleRedeemInvite}
                  className="btn-soft-brand min-h-[48px] w-full rounded-2xl text-sm font-semibold transition disabled:opacity-50 cursor-pointer"
                >
                  以 Passkey 加入行程
                </button>
                <button
                  type="button"
                  disabled={busy || !clientEnv.supportsWebAuthn}
                  onClick={() => void handleLogin(true)}
                  className="min-h-[44px] w-full rounded-xl py-2 text-center text-xs font-medium transition hover:opacity-85 disabled:opacity-50 cursor-pointer"
                  style={{ color: 'var(--muted)' }}
                >
                  已有帳號？以現有 Passkey 登入並加入
                </button>
              </div>
            )}
          </section>
        )}

        {/* Owner Step 1: Minimal Profile & Passkey Setup */}
        {!isMaintenanceLocked && authStatus && !authStatus.initialized && !inviteToken && !pendingApprovalWait && (
          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24, ease: APPLE_EASE }}
            className="rounded-3xl p-6 space-y-5"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                style={{
                  background: 'var(--brand-soft)',
                  color: 'var(--brand-text)',
                }}
              >
                <Crown className="h-3 w-3" />
                系統管理員
              </span>
              <span
                className="text-[11px] font-semibold"
                style={{ color: 'var(--muted)' }}
              >
                1 / 2
              </span>
            </div>

            <h2 className="text-center text-xl font-bold tracking-tight">
              設定稱呼與 Passkey
            </h2>

            <div className="flex flex-col items-center gap-4 py-1">
              <motion.button
                type="button"
                whileTap={TAP_SPRING}
                aria-label="選擇專屬頭像"
                onClick={() => setAvatarPickerMode('owner_init')}
                title="選擇頭像"
                className="relative flex h-14 w-14 items-center justify-center rounded-full cursor-pointer"
              >
                <MemberAvatar
                  name={ownerName || '你'}
                  avatar={ownerAvatar}
                  size="lg"
                />
                <span
                  className="absolute bottom-0 right-0 flex h-6 w-6 items-center justify-center rounded-full shadow-sm"
                  style={{
                    background: 'var(--card)',
                    border: '1px solid var(--border)',
                    color: 'var(--brand-text)',
                  }}
                >
                  <Camera className="h-3 w-3" />
                </span>
              </motion.button>

              <div className="w-full">
                <label htmlFor="owner-init-name" className="sr-only">
                  你的稱呼
                </label>
                <input
                  id="owner-init-name"
                  type="text"
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder="輸入你的稱呼"
                  autoFocus
                  className="min-h-[48px] w-full rounded-2xl px-4 py-3 text-center text-base font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
                  style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                />
              </div>
            </div>

            <motion.button
              type="button"
              whileTap={TAP_SPRING}
              disabled={busy || !ownerName.trim() || !clientEnv.supportsWebAuthn}
              onClick={handleOwnerInit}
              className="btn-soft-brand min-h-[48px] w-full rounded-2xl text-sm font-semibold transition disabled:opacity-40 cursor-pointer"
            >
              {busy ? '設定中…' : '設定 Passkey'}
            </motion.button>
          </motion.section>
        )}

        {/* Clean Login / Register Gate */}
        {!isMaintenanceLocked &&
          authStatus?.initialized &&
          !authStatus.authenticated &&
          !inviteToken &&
          !pendingApprovalWait && (
            <section
              className="rounded-3xl p-6 space-y-5"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
              }}
            >
              <div
                role="tablist"
                aria-label="登入或註冊"
                className="grid grid-cols-2 gap-1 rounded-2xl p-[3px] text-xs font-semibold"
                style={{ background: 'var(--subtle)' }}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={authGateTab === 'login'}
                  onClick={() => setAuthGateTab('login')}
                  className="relative h-9 rounded-xl transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
                  style={{
                    color:
                      authGateTab === 'login' ? 'var(--ink)' : 'var(--muted)',
                  }}
                >
                  {authGateTab === 'login' && (
                    <motion.span
                      layoutId="auth-gate-pill"
                      transition={RAIL_SPRING}
                      className="absolute inset-0 rounded-xl shadow-xs"
                      style={{ background: 'var(--card)' }}
                    />
                  )}
                  <span className="relative z-10">登入</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={authGateTab === 'register'}
                  onClick={() => setAuthGateTab('register')}
                  className="relative h-9 rounded-xl transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
                  style={{
                    color:
                      authGateTab === 'register'
                        ? 'var(--ink)'
                        : 'var(--muted)',
                  }}
                >
                  {authGateTab === 'register' && (
                    <motion.span
                      layoutId="auth-gate-pill"
                      transition={RAIL_SPRING}
                      className="absolute inset-0 rounded-xl shadow-xs"
                      style={{ background: 'var(--card)' }}
                    />
                  )}
                  <span className="relative z-10">註冊</span>
                </button>
              </div>

              <AnimatePresence mode="popLayout" initial={false}>
                {authGateTab === 'login' ? (
                  <motion.div
                    key="auth-login"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{
                      duration: prefersReducedMotion() ? 0.01 : 0.16,
                      ease: APPLE_EASE,
                    }}
                  >
                    {authStatus?.loginPaused && (
                      <div
                        className="mb-3 rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed"
                        style={{
                          background: 'var(--warn-soft)',
                          color: 'var(--warn)',
                        }}
                      >
                        目前系統暫停一般帳號新裝置登入，僅限系統擁有者可驗證登入。
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={busy || !clientEnv.supportsWebAuthn}
                      onClick={handleLogin}
                      className="btn-soft-brand min-h-[48px] w-full rounded-2xl text-sm font-semibold transition disabled:opacity-50 cursor-pointer"
                    >
                      生物辨識 / Passkey 登入
                    </button>

                    <button
                      type="button"
                      aria-expanded={showRecoveryForm}
                      onClick={() => setShowRecoveryForm((v) => !v)}
                      className="relative mt-2.5 h-9 w-full rounded-xl text-center text-xs font-medium cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
                      style={{ color: 'var(--muted)' }}
                    >
                      換新手機？使用復原碼
                    </button>

                    <AnimatePresence initial={false}>
                      {showRecoveryForm && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{
                            duration: prefersReducedMotion() ? 0.01 : 0.18,
                            ease: APPLE_EASE,
                          }}
                          className="overflow-hidden"
                        >
                          <div className="pt-2.5">
                            <div
                              className="space-y-2.5 rounded-2xl p-3.5"
                              style={{ background: 'var(--subtle)' }}
                            >
                              <label
                                htmlFor="recovery-code-input"
                                className="sr-only"
                              >
                                輸入 16 碼復原碼
                              </label>
                              <input
                                id="recovery-code-input"
                                type="text"
                                value={recoveryInput}
                                onChange={(e) =>
                                  setRecoveryInput(e.target.value)
                                }
                                placeholder="輸入 16 碼復原碼"
                                className="min-h-[44px] w-full rounded-xl px-3.5 py-2.5 font-mono text-sm uppercase focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
                                style={{
                                  background: 'var(--card)',
                                  color: 'var(--ink)',
                                  border: '1px solid var(--border)',
                                }}
                              />
                              <button
                                type="button"
                                disabled={busy || !recoveryInput.trim()}
                                onClick={handleRecoveryRedeem}
                                className="btn-soft-brand min-h-[44px] w-full rounded-xl text-xs font-semibold transition disabled:opacity-45 cursor-pointer"
                              >
                                綁定新裝置
                              </button>
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.div>
                ) : authStatus.joinChannelPaused ? (
                  <motion.div
                    key="auth-reg-paused"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{
                      duration: prefersReducedMotion() ? 0.01 : 0.16,
                      ease: APPLE_EASE,
                    }}
                  >
                    <ServicePausedCard kind="registration_paused" compact />
                  </motion.div>
                ) : (
                  <motion.div
                    key="auth-register"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{
                      duration: prefersReducedMotion() ? 0.01 : 0.16,
                      ease: APPLE_EASE,
                    }}
                    className="space-y-4"
                  >
                    <div className="flex flex-col items-center gap-4 py-1">
                      <motion.button
                        type="button"
                        whileTap={TAP_SPRING}
                        aria-label="選擇專屬頭像"
                        onClick={() => setAvatarPickerMode('register')}
                        title="選擇頭像"
                        className="relative flex h-14 w-14 items-center justify-center rounded-full cursor-pointer"
                      >
                        <MemberAvatar
                          name={registerName || '你'}
                          avatar={registerAvatar}
                          size="lg"
                        />
                        <span
                          className="absolute bottom-0 right-0 flex h-6 w-6 items-center justify-center rounded-full shadow-sm"
                          style={{
                            background: 'var(--card)',
                            border: '1px solid var(--border)',
                            color: 'var(--brand-text)',
                          }}
                        >
                          <Camera className="h-3 w-3" />
                        </span>
                      </motion.button>
                      <div className="w-full">
                        <label htmlFor="register-name" className="sr-only">
                          你的稱呼
                        </label>
                        <input
                          id="register-name"
                          type="text"
                          value={registerName}
                          onChange={(e) => setRegisterName(e.target.value)}
                          placeholder="輸入你的稱呼"
                          autoFocus
                          className="min-h-[48px] w-full rounded-2xl px-4 py-3 text-center text-base font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
                          style={{
                            background: 'var(--subtle)',
                            color: 'var(--ink)',
                          }}
                        />
                      </div>
                    </div>
                    <motion.button
                      type="button"
                      whileTap={TAP_SPRING}
                      disabled={
                        busy ||
                        !registerName.trim() ||
                        !clientEnv.supportsWebAuthn
                      }
                      onClick={() => void handleMemberRegister()}
                      className="btn-soft-brand min-h-[48px] w-full rounded-2xl text-sm font-semibold transition disabled:opacity-40 cursor-pointer"
                    >
                      {busy ? '註冊中…' : '設定 Passkey 並註冊'}
                    </motion.button>
                  </motion.div>
                )}
              </AnimatePresence>
            </section>
          )}

        {/* Pending Room Join Banner when already inside another trip */}
        {!isMaintenanceLocked && authStatus?.authenticated && authStatus.user && activeTrip && pendingRoomJoin && (
          <div
            className="first:mt-3 md:first:mt-0 shrink-0 flex items-center justify-between gap-2 rounded-2xl px-4 py-2 text-xs"
            style={{
              background: 'var(--brand-soft)',
              color: 'var(--brand-text)',
              border: '1px solid var(--border)',
            }}
          >
            <span className="inline-flex items-center gap-2 font-medium">
              <Clock className="h-4 w-4 shrink-0 animate-pulse motion-reduce:animate-none" />
              等待核准加入「{pendingRoomJoin.tripName}」，核准後會自動切換
            </span>
            <button
              type="button"
              onClick={() => setPendingRoomJoin(null)}
              aria-label="關閉等待提示"
              className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full opacity-75 hover:opacity-100 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Background Expense Save Progress & Offline/Failed Local Cache Queue */}
        {!isMaintenanceLocked && authStatus?.authenticated && activeTrip && (() => {
          const tripSaveJobs = saveJobs.filter((j) => j.tripId === activeTrip.id);
          if (tripSaveJobs.length === 0) return null;
          const savingCount = tripSaveJobs.filter((j) => j.status === 'saving').length;
          const failedJobs = tripSaveJobs.filter((j) => j.status === 'failed');
          return (
            <section
              aria-label="背景儲存進度與暫存區"
              className="first:mt-3 md:first:mt-0 shrink-0 rounded-2xl p-3.5 space-y-2.5 shadow-xs"
              style={{
                background: 'var(--card)',
                border: failedJobs.length > 0
                  ? '1px solid var(--warn)'
                  : '1px solid var(--border)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  {savingCount > 0 ? (
                    <>
                      <Loader2
                        className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none"
                        style={{ color: 'var(--brand-text)' }}
                      />
                      <span>正在背景儲存 {savingCount} 筆消費…</span>
                    </>
                  ) : (
                    <>
                      <CloudOff
                        className="h-4 w-4 shrink-0"
                        style={{ color: 'var(--warn)' }}
                      />
                      <span style={{ color: 'var(--warn)' }}>
                        {failedJobs.length} 筆上傳失敗 · 已本地暫存
                      </span>
                    </>
                  )}
                </div>
                {failedJobs.length > 0 && (
                  <motion.button
                    type="button"
                    whileTap={TAP_SPRING}
                    onClick={retryAllFailedSaves}
                    className="btn-soft-brand relative inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{failedJobs.length > 1 ? '全部重試' : '重新上傳'}</span>
                  </motion.button>
                )}
              </div>

              <div className="space-y-1.5">
                {tripSaveJobs.map((job) => (
                  <div
                    key={job.id}
                    className="flex items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-xs"
                    style={{ background: 'var(--subtle)' }}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-semibold">
                          {job.title}
                        </span>
                        {job.amountForeignMinor > 0 && (
                          <span
                            className="shrink-0 tabular-nums font-medium"
                            style={{ color: 'var(--muted)' }}
                          >
                            {formatForeign(job.currency, job.amountForeignMinor)}
                          </span>
                        )}
                      </div>
                      <p
                        className="mt-0.5 truncate text-[11px]"
                        style={{
                          color:
                            job.status === 'failed'
                              ? 'var(--warn)'
                              : 'var(--muted)',
                        }}
                      >
                        {job.status === 'saving'
                          ? '背景上傳中，可繼續操作其他畫面…'
                          : job.error || '網路異常，已暫存於此裝置'}
                      </p>
                    </div>
                    {job.status === 'saving' ? (
                      <Loader2
                        className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none"
                        style={{ color: 'var(--brand-text)' }}
                      />
                    ) : (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => retryExpenseSave(job.id)}
                          className="relative inline-flex h-8 items-center gap-1 rounded-xl px-2.5 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                          style={{
                            background: 'var(--brand-soft)',
                            color: 'var(--brand-text)',
                          }}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          重試
                        </button>
                        <button
                          type="button"
                          onClick={() => discardExpenseSave(job.id)}
                          aria-label={`移除暫存「${job.title}」`}
                          title="移除暫存"
                          className="relative inline-flex h-8 w-8 items-center justify-center rounded-xl cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                          style={{
                            background: 'var(--card)',
                            color: 'var(--muted)',
                          }}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          );
        })()}

        {/* Authenticated 4-Tab Workspace — Synchronized Horizontal Slide & Live Menu Bar Scrub (32px/64px Inter-Page Whitespace, Independent Mobile Scroll Containers) */}
        {!isMaintenanceLocked && authStatus?.authenticated && authStatus.user && activeTrip && (() => {
          const netBalance = myBalance?.netBalanceBase ?? 0;
          const isSlidingStage = tabStage.mode !== 'idle';

          const getPanelLayout = (panelIdx: number, panelId: ActiveTab) => {
            const isActive = activeTab === panelId;
            const isAiPanel = panelId === 'ai';

            // Mobile & Tablet (compact nav): permanent 4-slot horizontal flex track inside the fixed app shell.
            // Panels never switch between flex and absolute/invisible, preserving native scrollTop and preventing button flashes.
            if (isCompactNavViewport) {
              const topPadClass = hasTopAuthedBanner
                ? 'pt-3'
                : 'pt-[calc(env(safe-area-inset-top)+4.375rem)]';
              const baseScrollClass = isAiPanel
                ? `h-full min-h-0 w-full min-w-0 shrink-0 flex flex-col px-4 sm:px-6 md:px-8 2xl:px-10 min-[2400px]:px-12 ${topPadClass}`
                : `h-full min-h-0 w-full min-w-0 shrink-0 overflow-y-auto overscroll-y-contain px-4 sm:px-6 md:px-8 2xl:px-10 min-[2400px]:px-12 ${topPadClass} safe-main-pad`;
              return {
                visible: true,
                outerClass:
                  tabStage.mode === 'idle' && !isActive
                    ? `pointer-events-none ${baseScrollClass}`
                    : baseScrollClass,
                outerStyle: undefined as React.CSSProperties | undefined,
                innerClass: isAiPanel
                  ? 'flex flex-1 min-h-0 flex-col w-full'
                  : 'w-full',
                innerStyle: undefined as React.CSSProperties | undefined,
              };
            }

            const aiStageHeightClass =
              'md:h-[calc(100dvh-6.25rem)] min-h-[260px] flex flex-col';

            if (tabStage.mode === 'idle') {
              return {
                visible: isActive,
                outerClass: isActive
                  ? isAiPanel
                    ? 'w-full flex-1 min-h-0 flex flex-col'
                    : 'w-full'
                  : 'hidden',
                outerStyle: undefined as React.CSSProperties | undefined,
                innerClass: isAiPanel ? 'flex flex-1 min-h-0 flex-col w-full' : 'w-full',
                innerStyle: undefined as React.CSSProperties | undefined,
              };
            }

            if (tabStage.mode === 'tap-slide') {
              const isIncoming = panelIdx === tabStage.toIdx;
              const isOutgoing = panelIdx === tabStage.fromIdx;
              const visible = isIncoming || isOutgoing;
              if (!visible) {
                return {
                  visible: false,
                  outerClass: 'hidden',
                  outerStyle: undefined as React.CSSProperties | undefined,
                  innerClass: isAiPanel ? 'flex flex-1 min-h-0 flex-col w-full' : 'w-full',
                  innerStyle: undefined as React.CSSProperties | undefined,
                };
              }
              if (isOutgoing) {
                return {
                  visible: true,
                  outerClass: `w-full min-w-0 shrink-0 px-4 sm:px-6 md:px-8 2xl:px-10 min-[2400px]:px-12 overflow-hidden ${
                    isAiPanel ? aiStageHeightClass : 'max-h-[100dvh]'
                  }`,
                  outerStyle:
                    tabStage.incomingScrollY > 0
                      ? ({ marginTop: `${tabStage.incomingScrollY}px` } as React.CSSProperties)
                      : undefined,
                  innerClass: isAiPanel ? 'flex flex-1 min-h-0 flex-col w-full' : 'w-full',
                  innerStyle:
                    tabStage.outgoingScrollY > 0
                      ? ({
                          transform: `translate3d(0, ${-tabStage.outgoingScrollY}px, 0)`,
                        } as React.CSSProperties)
                      : undefined,
                };
              }
              return {
                visible: true,
                outerClass: `w-full min-w-0 shrink-0 px-4 sm:px-6 md:px-8 2xl:px-10 min-[2400px]:px-12 ${
                  isAiPanel ? aiStageHeightClass : ''
                }`,
                outerStyle: undefined as React.CSSProperties | undefined,
                innerClass: isAiPanel ? 'flex flex-1 min-h-0 flex-col w-full' : 'w-full',
                innerStyle: undefined as React.CSSProperties | undefined,
              };
            }

            // Live scrub mode (desktop): all 4 tabs visible side-by-side with 64px clean whitespace gap
            const isAnchor = panelIdx === tabStage.anchorIdx;
            if (isAnchor) {
              return {
                visible: true,
                outerClass: `w-full min-w-0 shrink-0 px-4 sm:px-6 md:px-8 2xl:px-10 min-[2400px]:px-12 ${
                  isAiPanel ? aiStageHeightClass : ''
                }`,
                outerStyle: undefined as React.CSSProperties | undefined,
                innerClass: isAiPanel ? 'flex flex-1 min-h-0 flex-col w-full' : 'w-full',
                innerStyle: undefined as React.CSSProperties | undefined,
              };
            }

            const savedScrollY = tabScrollPositionsRef.current[panelId] ?? 0;
            return {
              visible: true,
              outerClass: `w-full min-w-0 shrink-0 px-4 sm:px-6 md:px-8 2xl:px-10 min-[2400px]:px-12 overflow-hidden ${
                isAiPanel ? aiStageHeightClass : 'max-h-[calc(100dvh-7.5rem)]'
              }`,
              outerStyle:
                tabStage.anchorScrollY > 0
                  ? ({ marginTop: `${tabStage.anchorScrollY}px` } as React.CSSProperties)
                  : undefined,
              innerClass: isAiPanel ? 'flex flex-1 min-h-0 flex-col w-full' : 'w-full',
              innerStyle:
                savedScrollY > 0
                  ? ({
                      transform: `translate3d(0, ${-savedScrollY}px, 0)`,
                    } as React.CSSProperties)
                  : undefined,
            };
          };

          const expensesPanel = getPanelLayout(0, 'expenses');
          const aiPanel = getPanelLayout(1, 'ai');
          const settlePanel = getPanelLayout(2, 'settle');
          const familyPanel = getPanelLayout(3, 'family');

          return (
          <div
            className={`flex-1 min-h-0 flex flex-col ${
              isCompactNavViewport || isSlidingStage
                ? '-mx-4 w-[calc(100%+2rem)] sm:-mx-6 sm:w-[calc(100%+3rem)] md:-mx-8 md:w-[calc(100%+4rem)] 2xl:-mx-10 2xl:w-[calc(100%+5rem)] min-[2400px]:-mx-12 min-[2400px]:w-[calc(100%+6rem)] overflow-hidden'
                : ''
            }`}
          >
            <div
              ref={tabTrackRef}
              className={
                isCompactNavViewport
                  ? 'relative flex w-full flex-1 min-h-0 items-stretch will-change-transform'
                  : isSlidingStage
                    ? 'relative flex w-full flex-1 min-h-0 items-start will-change-transform'
                    : 'relative flex flex-1 min-h-0 flex-col w-full'
              }
            >
            {/* Panel 1: 帳目 */}
            <div
              ref={(el) => {
                panelScrollRefs.current.expenses = el;
              }}
              aria-hidden={activeTab !== 'expenses'}
              inert={activeTab !== 'expenses'}
              className={expensesPanel.outerClass}
              style={expensesPanel.outerStyle}
            >
              <div
                className={expensesPanel.innerClass}
                style={expensesPanel.innerStyle}
              >
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-6 xl:gap-8 2xl:gap-10 min-[2400px]:gap-12 lg:items-start">
                {/* Left Column on iPad/Mac/Desktop: Calm Hero + Streamlined Actions + Pending */}
                <div className="space-y-3 2xl:space-y-4 lg:col-span-5 xl:col-span-4 lg:sticky lg:top-20 min-[2400px]:top-24">
                  {/* Polite First-Run 6-Step Guide Prompt (Non-Blocking, Dismissible) */}
                  {!tourPromptDismissed && !tourOpen && !recoveryCodesOnce && (
                    <div
                      className="flex items-center justify-between gap-2 rounded-2xl px-3.5 py-1.5 text-xs"
                      style={{
                        background: 'var(--card)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <button
                        type="button"
                        onClick={startTourReplay}
                        className="flex min-h-[36px] flex-1 items-center gap-2 text-left font-medium cursor-pointer"
                      >
                        <Sparkles
                          className="h-4 w-4 shrink-0"
                          style={{ color: 'var(--brand-text)' }}
                        />
                        <span>
                          初次使用？
                          <strong
                            className="ml-1 font-semibold"
                            style={{ color: 'var(--brand-text)' }}
                          >
                            快速導覽
                          </strong>
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label="關閉導覽提示"
                        onClick={finishTour}
                        className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                        style={{ color: 'var(--muted)' }}
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  )}

                  {/* Calm, Focused Hero Balance Card */}
                  <section
                    data-tour="hero-card"
                    className="colored-hero-card colored-hero-glossy rounded-[26px] p-4 sm:p-5 2xl:p-6 text-white space-y-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-white/95">
                      <span className="font-medium tracking-wide">
                        全團累計消費
                      </span>
                      <span className="rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-medium tabular-nums">
                        1 {activeTrip.defaultForeignCurrency} = NT$
                        {activeTrip.lockFxRate
                          ? activeTrip.defaultFxRate
                          : (activeTrip.myFxRate ?? activeTrip.defaultFxRate)}
                        {' · '}
                        {activeTrip.lockFxRate
                          ? activeTrip.fxRateMode === 'live'
                            ? '全團即時'
                            : '全團鎖定'
                          : (activeTrip.myFxRateMode ?? activeTrip.fxRateMode) === 'live'
                            ? '即時'
                            : '固定'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-end justify-between gap-2">
                      <span
                        className={`${
                          elderFont ? 'text-4xl' : 'text-[34px]'
                        } font-bold tracking-tight tabular-nums leading-none`}
                      >
                        {formatTwd(settlement?.totalGroupSpendBase ?? 0)}
                      </span>
                      {pendingExpenses.length > 0 && (
                        <span className="whitespace-nowrap rounded-full bg-white/20 px-3 py-1 text-xs font-semibold text-white">
                          {pendingExpenses.length} 筆待補
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-3 border-t border-white/20 pt-3 tabular-nums min-[340px]:grid-cols-2">
                      <div className="min-w-0 space-y-0.5">
                        <span className="block text-xs font-medium text-white/95">
                          我的實際消費
                        </span>
                        <span
                          className={`block font-bold tracking-tight text-white ${
                            elderFont ? 'text-xl' : 'text-lg'
                          }`}
                        >
                          {formatTwd(myActualSpendBase)}
                        </span>
                      </div>

                      <div className="min-w-0 space-y-0.5 min-[340px]:border-l min-[340px]:border-white/20 min-[340px]:pl-4">
                        <span className="block text-xs font-medium text-white/95">
                          我的結餘
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {netBalance === 0 ? (
                            <span
                              className={`font-bold tracking-tight text-white ${
                                elderFont ? 'text-xl' : 'text-lg'
                              }`}
                            >
                              已結清
                            </span>
                          ) : (
                            <>
                              <span className="inline-flex shrink-0 items-center rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-bold text-white">
                                {netBalance > 0 ? '+ 應收' : '− 應付'}
                              </span>
                              <span
                                className={`font-bold tracking-tight text-white ${
                                  elderFont ? 'text-xl' : 'text-lg'
                                }`}
                              >
                                {formatTwd(Math.abs(netBalance))}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  </section>

                  {/* Unified Calm 3-Action Row (Primary CTA stays on + 記一筆; sleek single-line pills on Laptop/Desktop) */}
                  <section
                    data-tour="quick-actions"
                    className="grid grid-cols-3 gap-2.5"
                  >
                    <motion.button
                      type="button"
                      whileTap={TAP_SPRING}
                      onClick={() => setReceiptCaptureOpen(true)}
                      className="flex min-h-[54px] lg:min-h-[44px] flex-col lg:flex-row items-center justify-center gap-1 lg:gap-1.5 rounded-2xl px-2 lg:px-3 py-2.5 lg:py-2 text-center transition hover:opacity-90 [@media(hover:hover)_and_(pointer:fine)]:hover:border-[var(--brand)]/35 cursor-pointer"
                      style={{
                        background: 'var(--card)',
                        color: 'var(--ink)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <Camera
                        className="h-[18px] w-[18px] lg:h-4 lg:w-4 shrink-0"
                        style={{ color: 'var(--brand-text)' }}
                      />
                      <span className="whitespace-nowrap text-xs font-semibold">
                        拍收據
                      </span>
                    </motion.button>

                    <motion.button
                      type="button"
                      whileTap={TAP_SPRING}
                      onClick={() => {
                        setQuickDefaultCurrency(
                          authStatus.user?.personalDefaultCurrency ||
                            activeTrip.defaultForeignCurrency
                        );
                        setQuickTextOpen(true);
                      }}
                      className="flex min-h-[54px] lg:min-h-[44px] flex-col lg:flex-row items-center justify-center gap-1 lg:gap-1.5 rounded-2xl px-2 lg:px-3 py-2.5 lg:py-2 text-center transition hover:opacity-90 [@media(hover:hover)_and_(pointer:fine)]:hover:border-[var(--brand)]/35 cursor-pointer"
                      style={{
                        background: 'var(--card)',
                        color: 'var(--ink)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <PenLine
                        className="h-[18px] w-[18px] lg:h-4 lg:w-4 shrink-0"
                        style={{ color: 'var(--brand-text)' }}
                      />
                      <span className="whitespace-nowrap text-xs font-semibold">
                        快記
                      </span>
                    </motion.button>

                    <motion.button
                      type="button"
                      whileTap={TAP_SPRING}
                      onClick={() => setPriceCalcOpen(true)}
                      className="flex min-h-[54px] lg:min-h-[44px] flex-col lg:flex-row items-center justify-center gap-1 lg:gap-1.5 rounded-2xl px-2 lg:px-3 py-2.5 lg:py-2 text-center transition hover:opacity-90 [@media(hover:hover)_and_(pointer:fine)]:hover:border-[var(--brand)]/35 cursor-pointer"
                      style={{
                        background: 'var(--card)',
                        color: 'var(--ink)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <Calculator
                        className="h-[18px] w-[18px] lg:h-4 lg:w-4 shrink-0"
                        style={{ color: 'var(--brand-text)' }}
                      />
                      <span className="whitespace-nowrap text-xs font-semibold">
                        計算機
                      </span>
                    </motion.button>
                  </section>

                  {/* Pending Split Section */}
                  {filteredPendingExpenses.length > 0 && ledgerView === 'all' && (
                    <section className="space-y-2">
                      <div
                        className="flex items-center gap-1.5 text-xs font-semibold"
                        style={{ color: 'var(--warn)' }}
                      >
                        <Clock className="h-4 w-4" />
                        <span>待補齊 · 未填完會自動置頂</span>
                      </div>
                      <div className="space-y-2">
                        {filteredPendingExpenses.map((exp) => (
                          <SwipeableExpenseRow
                            key={exp.id}
                            expense={exp}
                            currentUserId={authStatus.user!.id}
                            memberNameMap={memberNameMap}
                            memberAvatarMap={memberAvatarMap}
                            elderFont={elderFont}
                            variant="pending"
                            canEdit={canEditExpense(exp)}
                            onOpen={() => setDetailExpense(exp)}
                            onPeek={() => setPeekExpense(exp)}
                            onEdit={() => {
                              setEditingExpense(exp);
                              setPrefillDraft(null);
                              setExpenseModalInitialSection(undefined);
                              setExpenseModalInitialDetent(undefined);
                              setExpenseEditFromHandoff(false);
                              setExpenseModalOpen(true);
                            }}
                            onTogglePin={() => void handleTogglePinExpense(exp)}
                            onDelete={() => setPendingDeleteExpense(exp)}
                          />
                        ))}
                      </div>
                    </section>
                  )}
                </div>

                {/* Right Column on iPad/Mac/Desktop: All Expenses vs My Spend vs My Paid View */}
                <section
                  className={`lg:col-span-7 xl:col-span-8 ${
                    ledgerSearchOpen ? 'min-h-[62dvh] lg:min-h-0' : ''
                  }`}
                >
                  <div
                    data-tour="expense-list"
                    className="mb-3 flex items-center justify-between gap-2"
                  >
                    <div
                      role="tablist"
                      aria-label="明細檢視切換"
                      className="relative inline-flex min-w-0 rounded-2xl p-[3px] text-xs font-semibold"
                      style={{
                        background: 'var(--subtle)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={ledgerView === 'all'}
                        onClick={() => setLedgerView('all')}
                        className="relative h-8 whitespace-nowrap rounded-xl px-2.5 sm:px-3.5 transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-0.5"
                        style={{
                          color:
                            ledgerView === 'all' ? 'var(--ink)' : 'var(--muted)',
                        }}
                      >
                        {ledgerView === 'all' && (
                          <motion.span
                            layoutId="ledger-view-pill"
                            transition={RAIL_SPRING}
                            className="absolute inset-0 rounded-xl shadow-xs"
                            style={{ background: 'var(--card)' }}
                          />
                        )}
                        <span className="relative z-10">全部明細</span>
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={ledgerView === 'mine'}
                        onClick={() => setLedgerView('mine')}
                        className="relative h-8 whitespace-nowrap rounded-xl px-2.5 sm:px-3.5 transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-0.5"
                        style={{
                          color:
                            ledgerView === 'mine'
                              ? 'var(--brand-text)'
                              : 'var(--muted)',
                        }}
                      >
                        {ledgerView === 'mine' && (
                          <motion.span
                            layoutId="ledger-view-pill"
                            transition={RAIL_SPRING}
                            className="absolute inset-0 rounded-xl shadow-xs"
                            style={{ background: 'var(--card)' }}
                          />
                        )}
                        <span className="relative z-10">我的消費</span>
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={ledgerView === 'my_paid'}
                        onClick={() => {
                          setLedgerView('my_paid');
                        }}
                        className="relative inline-flex h-8 items-center gap-1 sm:gap-1.5 whitespace-nowrap rounded-xl px-2.5 sm:px-3.5 transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-0.5"
                        style={{
                          color:
                            ledgerView === 'my_paid'
                              ? 'var(--brand-text)'
                              : 'var(--muted)',
                        }}
                      >
                        {ledgerView === 'my_paid' && (
                          <motion.span
                            layoutId="ledger-view-pill"
                            transition={RAIL_SPRING}
                            className="absolute inset-0 rounded-xl shadow-xs"
                            style={{ background: 'var(--card)' }}
                          />
                        )}
                        <span className="relative z-10">我的墊付</span>
                        <span
                          className="relative z-10 rounded-full px-1.5 py-0.5 text-[11px] leading-none tabular-nums"
                          style={{
                            background: 'var(--brand-soft)',
                            color: 'var(--brand-text)',
                          }}
                        >
                          {myPaidExpenses.length}
                        </span>
                      </button>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {hasActiveLedgerSearch && (
                        <span
                          className="hidden sm:inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-[11px] font-bold tabular-nums"
                          style={{
                            background: 'var(--brand-soft)',
                            color: 'var(--brand-text)',
                          }}
                        >
                          符合{' '}
                          {ledgerView === 'my_paid'
                            ? filteredMyPaidExpenses.length
                            : ledgerView === 'mine'
                              ? filteredMySpendRows.length
                              : filteredRegularExpenses.length +
                                filteredPendingExpenses.length}{' '}
                          筆
                        </span>
                      )}
                      <button
                        ref={ledgerSearchToggleRef}
                        type="button"
                        aria-label={ledgerSearchOpen ? '收合搜尋' : '搜尋消費明細'}
                        aria-expanded={isLedgerSearchVisible}
                        title={ledgerSearchOpen ? '收合搜尋' : '搜尋消費明細 (⌘K)'}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          if (ledgerSearchOpen) {
                            clearLedgerSearchScrollTimers();
                            ledgerSearchInputRef.current?.blur();
                            setLedgerSearchOpen(false);
                          } else {
                            openAndFocusLedgerSearch();
                          }
                        }}
                        className="relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-1"
                        style={
                          isLedgerSearchVisible
                            ? {
                                background: 'var(--brand-soft)',
                                color: 'var(--brand-text)',
                                border: '1px solid var(--brand)',
                              }
                            : {
                                background: 'var(--card)',
                                color: 'var(--muted)',
                                border: '1px solid var(--border)',
                              }
                        }
                      >
                        <Search className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* Always-Mounted Collapsible Multi-Tag Smart Search Panel (Enables 0ms synchronous focus & iOS keyboard summon on first tap/click) */}
                  <div
                    ref={ledgerSearchCollapseRef}
                    data-ledger-search-collapse="true"
                    aria-hidden={!isLedgerSearchVisible || undefined}
                    inert={!isLedgerSearchVisible || undefined}
                    className={`grid transition-[grid-template-rows,opacity] duration-[180ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${
                      isLedgerSearchVisible ? '' : 'pointer-events-none'
                    }`}
                    style={{
                      gridTemplateRows: isLedgerSearchVisible ? '1fr' : '0fr',
                      opacity: isLedgerSearchVisible ? 1 : 0,
                    }}
                  >
                    <div className="min-h-0 overflow-hidden">
                        <div
                          ref={ledgerSearchBoxRef}
                          className="px-0.5 pt-0.5 pb-3"
                          onBlur={(e) => {
                            // Only close on explicit keyboard Tab focus move to an outside element;
                            // touch/pointer taps inside the tray (where Safari sets relatedTarget=null)
                            // are handled cleanly by the capture-phase outside pointerdown listener.
                            if (
                              e.relatedTarget instanceof Node &&
                              !e.currentTarget.contains(e.relatedTarget) &&
                              !ledgerSearchToggleRef.current?.contains(
                                e.relatedTarget
                              )
                            ) {
                              setLedgerSearchOpen(false);
                            }
                          }}
                        >
                    <div
                      className="rounded-2xl p-2 space-y-2 transition-[border-color,box-shadow] duration-150"
                      style={{
                        background: 'var(--card)',
                        border:
                          ledgerSearchOpen
                            ? '1px solid color-mix(in srgb, var(--brand) 48%, var(--border))'
                            : hasActiveLedgerSearch
                              ? '1px solid color-mix(in srgb, var(--brand) 34%, var(--border))'
                              : '1px solid var(--border)',
                        boxShadow: ledgerSearchOpen
                          ? '0 0 0 2px color-mix(in srgb, var(--brand) 20%, transparent)'
                          : undefined,
                      }}
                    >
                      {/* Input Row */}
                      <div
                        onClick={() =>
                          ledgerSearchInputRef.current?.focus({
                            preventScroll: true,
                          })
                        }
                        className="flex items-center gap-2 rounded-xl px-3 py-0.5 cursor-text"
                        style={{ background: 'var(--subtle)' }}
                      >
                        <Search
                          className="h-4 w-4 shrink-0"
                          style={{
                            color: isLedgerSearchVisible
                              ? 'var(--brand-text)'
                              : 'var(--muted)',
                          }}
                        />
                        <label
                          htmlFor="ledger-search-input"
                          className="sr-only"
                        >
                          多標籤搜尋成員、代購對象、分類、店名或品項
                        </label>
                        <input
                          ref={ledgerSearchInputRef}
                          id="ledger-search-input"
                          type="search"
                          autoComplete="off"
                          tabIndex={isLedgerSearchVisible ? 0 : -1}
                          value={ledgerSearchQuery}
                          onFocus={() => {
                            setLedgerSearchOpen(true);
                            scheduleLedgerSearchScroll();
                          }}
                          onChange={(e) => {
                            setLedgerSearchQuery(e.target.value);
                            if (!ledgerSearchOpen) setLedgerSearchOpen(true);
                          }}
                          onKeyDown={(e) => {
                            if (
                              e.key === 'Enter' &&
                              !e.nativeEvent.isComposing
                            ) {
                              const trimmed = ledgerSearchQuery.trim();
                              if (!trimmed) {
                                ledgerSearchInputRef.current?.blur();
                                setLedgerSearchOpen(false);
                                return;
                              }
                              e.preventDefault();
                                addLedgerSearchTag({
                                  id: `keyword:${normalizeChineseSearchText(trimmed)}`,
                                  kind: 'keyword',
                                  label: trimmed,
                                  value: trimmed,
                                });
                              } else if (
                                e.key === 'Backspace' &&
                                ledgerSearchQuery === '' &&
                                ledgerSearchTags.length > 0
                              ) {
                                const last =
                                  ledgerSearchTags[
                                    ledgerSearchTags.length - 1
                                  ];
                                if (last) removeLedgerSearchTag(last.id);
                              } else if (e.key === 'Escape') {
                                ledgerSearchInputRef.current?.blur();
                                setLedgerSearchOpen(false);
                              }
                            }}
                            lang="zh-Hant"
                            placeholder={
                              ledgerSearchTags.length > 0
                                ? '繼續以中文疊加成員、分類、店名或品項…'
                                : '以中文搜尋成員、代購、分類、商店或品項…'
                            }
                          className={`min-h-[36px] w-full bg-transparent focus:outline-none ${
                            elderFont ? 'text-[19.5px]' : 'text-base md:text-sm'
                          }`}
                          style={{ color: 'var(--ink)' }}
                        />
                        {ledgerSearchQuery && (
                          <button
                            type="button"
                            data-keep-composer-focus="true"
                            aria-label="清除輸入文字"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              setLedgerSearchQuery('');
                              ledgerSearchInputRef.current?.focus({
                                preventScroll: true,
                              });
                            }}
                            className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                            style={{ color: 'var(--muted)' }}
                          >
                            <X className="h-4 w-4" />
                          </button>
                        )}
                        {ledgerSearchOpen && (
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              ledgerSearchInputRef.current?.blur();
                              setLedgerSearchOpen(false);
                            }}
                            className="relative shrink-0 rounded-lg px-2 py-1 text-xs font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                            style={{ color: 'var(--brand-text)' }}
                          >
                            完成
                          </button>
                        )}
                      </div>

                      {/* Active Stacked Tags (Always visible whenever tags are applied!) */}
                      {ledgerSearchTags.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 px-0.5">
                          {ledgerSearchTags.map((tag) => (
                            <span
                              key={tag.id}
                              className="inline-flex items-center gap-1 rounded-full py-1 pl-2.5 pr-1.5 text-xs font-semibold"
                              style={{
                                background: 'var(--brand-soft)',
                                color: 'var(--brand-text)',
                              }}
                            >
                              {tag.kind === 'proxy' ? (
                                <ShoppingBag className="h-3 w-3 shrink-0" />
                              ) : tag.kind === 'member' ? (
                                <User className="h-3 w-3 shrink-0" />
                              ) : tag.kind === 'category' ? (
                                <Tag className="h-3 w-3 shrink-0" />
                              ) : (
                                <Store className="h-3 w-3 shrink-0" />
                              )}
                              <span>
                                {tag.kind === 'proxy'
                                  ? `代購 · ${tag.label}`
                                  : tag.kind === 'member'
                                    ? `成員 · ${tag.label}`
                                    : tag.label}
                              </span>
                              <button
                                type="button"
                                data-keep-composer-focus="true"
                                aria-label={`移除條件 ${tag.label}`}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => {
                                  removeLedgerSearchTag(tag.id);
                                  if (ledgerSearchOpen) {
                                    ledgerSearchInputRef.current?.focus({
                                      preventScroll: true,
                                    });
                                  }
                                }}
                                className="relative ml-0.5 flex h-5 w-5 items-center justify-center rounded-full transition hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer before:content-[''] before:absolute before:-inset-2"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Expandable Smart Suggestion Chips (on focus or while typing) */}
                      <AnimatePresence initial={false}>
                        {(ledgerSearchOpen || normalizedSearch.length > 0) && (
                          <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            transition={{
                              duration: prefersReducedMotion() ? 0.01 : 0.16,
                              ease: APPLE_EASE,
                            }}
                            className="overflow-hidden"
                          >
                            <div className="px-0.5 pt-0.5 pb-0.5">
                              {normalizedSearch.length > 0 ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {ledgerLiveSuggestions.map((s) => (
                                    <button
                                      key={s.id}
                                      type="button"
                                      data-keep-composer-focus="true"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={() =>
                                        addLedgerSearchTag({
                                          id: s.id,
                                          kind: s.kind,
                                          label: s.label,
                                          value: s.value,
                                        })
                                      }
                                      className="relative inline-flex h-8 max-w-full items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:-inset-x-0.5"
                                      style={{
                                        background: 'var(--subtle)',
                                        color: 'var(--ink)',
                                        border: '1px solid var(--border)',
                                      }}
                                    >
                                      {s.kind === 'proxy' ? (
                                        <ShoppingBag
                                          className="h-3 w-3 shrink-0"
                                          style={{ color: 'var(--brand-text)' }}
                                        />
                                      ) : s.kind === 'member' ? (
                                        <User
                                          className="h-3 w-3 shrink-0"
                                          style={{ color: 'var(--brand-text)' }}
                                        />
                                      ) : s.kind === 'category' ? (
                                        <Tag
                                          className="h-3 w-3 shrink-0"
                                          style={{ color: 'var(--brand-text)' }}
                                        />
                                      ) : (
                                        <Store
                                          className="h-3 w-3 shrink-0"
                                          style={{ color: 'var(--muted)' }}
                                        />
                                      )}
                                      <span
                                        className="shrink-0 text-[11px] font-semibold"
                                        style={{ color: 'var(--muted)' }}
                                      >
                                        {searchTagKindPrefix(s.kind, s.subKind)}
                                      </span>
                                      <span className="truncate font-semibold">
                                        {s.label}
                                      </span>
                                    </button>
                                  ))}
                                  {!activeLedgerTagIds.has(
                                    `keyword:${normalizedSearch}`
                                  ) &&
                                    !ledgerLiveSuggestions.some(
                                      (s) =>
                                        s.kind === 'keyword' &&
                                        s.label.toLowerCase() ===
                                          normalizedSearch
                                    ) && (
                                      <button
                                        type="button"
                                        data-keep-composer-focus="true"
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={() => {
                                          const trimmed =
                                            ledgerSearchQuery.trim();
                                          if (!trimmed) return;
                                          addLedgerSearchTag({
                                            id: `keyword:${normalizeChineseSearchText(trimmed)}`,
                                            kind: 'keyword',
                                            label: trimmed,
                                            value: trimmed,
                                          });
                                        }}
                                        className="relative inline-flex h-8 max-w-full items-center gap-1 rounded-full px-2.5 text-xs font-semibold transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:-inset-x-0.5"
                                        style={{
                                          background: 'var(--brand-soft)',
                                          color: 'var(--brand-text)',
                                        }}
                                      >
                                        <Plus className="h-3.5 w-3.5 shrink-0" />
                                        <span className="truncate">
                                          加入「{ledgerSearchQuery.trim()}」
                                        </span>
                                      </button>
                                    )}
                                </div>
                              ) : (
                                ledgerQuickPickSuggestions.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {ledgerQuickPickSuggestions.map((s) => (
                                      <button
                                        key={s.id}
                                        type="button"
                                        data-keep-composer-focus="true"
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={() =>
                                          addLedgerSearchTag({
                                            id: s.id,
                                            kind: s.kind,
                                            label: s.label,
                                            value: s.value,
                                          })
                                        }
                                        className="relative inline-flex h-7 max-w-full items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-0.5"
                                        style={{
                                          background: 'var(--subtle)',
                                          color: 'var(--ink)',
                                        }}
                                      >
                                        {s.kind === 'proxy' ? (
                                          <ShoppingBag
                                            className="h-3 w-3 shrink-0"
                                            style={{
                                              color: 'var(--brand-text)',
                                            }}
                                          />
                                        ) : s.kind === 'member' ? (
                                          <User
                                            className="h-3 w-3 shrink-0"
                                            style={{
                                              color: 'var(--brand-text)',
                                            }}
                                          />
                                        ) : s.kind === 'category' ? (
                                          <Tag
                                            className="h-3 w-3 shrink-0"
                                            style={{ color: 'var(--muted)' }}
                                          />
                                        ) : (
                                          <Store
                                            className="h-3 w-3 shrink-0"
                                            style={{ color: 'var(--muted)' }}
                                          />
                                        )}
                                        <span
                                          className="shrink-0"
                                          style={{ color: 'var(--muted)' }}
                                        >
                                          {searchTagKindPrefix(
                                            s.kind,
                                            s.subKind
                                          )}
                                        </span>
                                        <span className="truncate">
                                          {s.label}
                                        </span>
                                      </button>
                                    ))}
                                  </div>
                                )
                              )}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>

                      {/* Live Match Summary Bar */}
                      {hasActiveLedgerSearch && (
                        <div
                          className="flex items-center justify-between gap-2 border-t px-0.5 pt-2 text-xs tabular-nums"
                          style={{ borderColor: 'var(--border)' }}
                        >
                          <span
                            className="font-semibold"
                            style={{ color: 'var(--muted)' }}
                          >
                            符合{' '}
                            {ledgerView === 'my_paid'
                              ? filteredMyPaidExpenses.length
                              : ledgerView === 'mine'
                                ? filteredMySpendRows.length
                                : filteredRegularExpenses.length +
                                  filteredPendingExpenses.length}{' '}
                            筆 ·{' '}
                            {formatTwd(
                              ledgerView === 'my_paid'
                                ? filteredMyPaidTotalTwd
                                : ledgerView === 'mine'
                                  ? filteredMySpendTotalTwd
                                  : filteredRegularTotalTwd
                            )}
                          </span>
                          <button
                            type="button"
                            data-keep-composer-focus="true"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              clearLedgerSearch();
                              if (ledgerSearchOpen) {
                                ledgerSearchInputRef.current?.focus({
                                  preventScroll: true,
                                });
                              }
                            }}
                            className="relative inline-flex h-7 items-center rounded-lg px-2 text-xs font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                            style={{ color: 'var(--brand-text)' }}
                          >
                            清除全部
                          </button>
                        </div>
                      )}
                        </div>
                        </div>
                    </div>
                  </div>

                  <AnimatePresence mode="popLayout" initial={false}>
                    {ledgerView === 'mine' ? (
                      <motion.div
                        key="ledger-mine"
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{
                          duration: prefersReducedMotion() ? 0.01 : 0.15,
                          ease: APPLE_EASE,
                        }}
                        className="space-y-3"
                      >
                        {/* Compact Summary Strip + Share Image Action (Matches My Paid Proportions) */}
                        <div
                          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-2.5 text-xs tabular-nums"
                          style={{
                            background: 'var(--card)',
                            border: '1px solid var(--border)',
                          }}
                        >
                          <div className="min-w-0 space-y-0.5">
                            <p className="font-semibold">
                              共 {mySpendRows.length} 筆 ·{' '}
                              {formatTwd(mySpendStats.totalTwd)}
                            </p>
                            <p
                              className="text-[11px]"
                              style={{ color: 'var(--muted)' }}
                            >
                              {mySpendStats.personalCount > 0
                                ? `分帳份額 ${formatTwd(mySpendStats.groupTwd)} · 私帳 ${formatTwd(mySpendStats.personalTwd)}`
                                : '僅列個人實際負擔份額 · 點按可展開細項'}
                            </p>
                          </div>
                          {mySpendRows.length > 0 && (
                            <button
                              type="button"
                              disabled={sharingMyExpenses}
                              onClick={() => void handleShareMyExpenses()}
                              className="relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition active:scale-95 disabled:opacity-50 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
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
                              <span>
                                {sharingMyExpenses ? '產圖中…' : '分享圖片'}
                              </span>
                            </button>
                          )}
                        </div>

                        {filteredMySpendGroups.length === 0 ? (
                          <div
                            className="rounded-2xl p-5 text-center space-y-2.5 text-sm"
                            style={{
                              background: 'var(--card)',
                              border: '1px solid var(--border)',
                              color: 'var(--muted)',
                            }}
                          >
                            <p>
                              {hasActiveLedgerSearch
                                ? '找不到符合搜尋條件的我的消費紀錄'
                                : '目前還沒有你需要負擔的消費紀錄。'}
                            </p>
                            {hasActiveLedgerSearch && (
                              <div className="flex flex-wrap items-center justify-center gap-2">
                                <button
                                  type="button"
                                  onClick={clearLedgerSearch}
                                  className="relative inline-flex h-8 items-center rounded-full px-3.5 text-xs font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                                  style={{
                                    background: 'var(--subtle)',
                                    color: 'var(--ink)',
                                  }}
                                >
                                  清除搜尋條件
                                </button>
                                {activeLedgerSearchSummary && (
                                  <button
                                    type="button"
                                    onClick={askAiForActiveLedgerSearch}
                                    className="relative inline-flex h-8 max-w-full items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                                    style={{
                                      background: 'var(--brand-soft)',
                                      color: 'var(--brand-text)',
                                    }}
                                  >
                                    <Sparkles className="h-3.5 w-3.5 shrink-0" />
                                    <span className="truncate">
                                      請 AI 在帳本裡找「{activeLedgerSearchSummary}」
                                    </span>
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {filteredMySpendGroups.map((group) => (
                              <div key={group.key} className="space-y-1.5">
                                <div
                                  className="flex items-center justify-between px-1 text-xs font-semibold tabular-nums"
                                  style={{ color: 'var(--muted)' }}
                                >
                                  <span>{group.label}</span>
                                  <span>小計 {formatTwd(group.totalTwd)}</span>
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
                                      const expanded =
                                        expandedMyExpenseIds.has(exp.id);
                                      const rowTextCls = elderFont
                                        ? 'text-base'
                                        : 'text-sm';
                                      return (
                                        <div
                                          key={exp.id}
                                          style={{
                                            borderColor: 'var(--border)',
                                          }}
                                        >
                                          <button
                                            type="button"
                                            aria-expanded={expanded}
                                            onClick={() => {
                                              setExpandedMyExpenseIds((prev) => {
                                                const next = new Set(prev);
                                                if (next.has(exp.id)) {
                                                  next.delete(exp.id);
                                                } else {
                                                  next.add(exp.id);
                                                }
                                                return next;
                                              });
                                            }}
                                            className="w-full min-h-[56px] px-4 py-3.5 text-left transition active:opacity-80 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-[var(--subtle)]/55 cursor-pointer"
                                          >
                                            <div className="flex items-center justify-between gap-3">
                                              <div className="min-w-0 flex-1 space-y-1">
                                                <div className="flex items-center gap-1.5">
                                                  <span
                                                    className={`truncate font-semibold ${rowTextCls}`}
                                                  >
                                                    {exp.title}
                                                  </span>
                                                  {isPersonal && (
                                                    <span
                                                      className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                                      style={{
                                                        background:
                                                          'var(--subtle)',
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
                                                  style={{
                                                    color: 'var(--muted)',
                                                  }}
                                                >
                                                  {formatTimeOnly(
                                                    exp.spentAt
                                                  ) && (
                                                    <>
                                                      <span>
                                                        {formatTimeOnly(
                                                          exp.spentAt
                                                        )}
                                                      </span>
                                                      <span>·</span>
                                                    </>
                                                  )}
                                                  <span>{exp.category}</span>
                                                  {myItems.length > 0 && (
                                                    <>
                                                      <span>·</span>
                                                      <span>
                                                        {myItems.length} 項細項
                                                      </span>
                                                    </>
                                                  )}
                                                </div>
                                              </div>
                                              <div className="flex shrink-0 items-center gap-2 text-right">
                                                <div>
                                                  <p
                                                    className={`font-bold tabular-nums ${rowTextCls}`}
                                                  >
                                                    {formatTwd(myOwedBase)}
                                                  </p>
                                                  {exp.currency !== 'TWD' &&
                                                    myOwedForeign > 0 && (
                                                      <p
                                                        className="text-[11px] tabular-nums"
                                                        style={{
                                                          color: 'var(--muted)',
                                                        }}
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
                                                  style={{
                                                    color: 'var(--muted)',
                                                  }}
                                                />
                                              </div>
                                            </div>
                                          </button>

                                          <AnimatePresence initial={false}>
                                            {expanded && (
                                              <motion.div
                                                initial={{
                                                  height: 0,
                                                  opacity: 0,
                                                }}
                                                animate={{
                                                  height: 'auto',
                                                  opacity: 1,
                                                }}
                                                exit={{
                                                  height: 0,
                                                  opacity: 0,
                                                }}
                                                transition={{
                                                  duration:
                                                    prefersReducedMotion()
                                                      ? 0.01
                                                      : 0.18,
                                                  ease: APPLE_EASE,
                                                }}
                                                className="overflow-hidden"
                                              >
                                                <div
                                                  className="border-t px-4 py-3 space-y-2.5"
                                                  style={{
                                                    borderColor:
                                                      'var(--border)',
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
                                                            style={{
                                                              color:
                                                                'var(--ink)',
                                                            }}
                                                          >
                                                            {it.label}
                                                            {it.shareCount >
                                                              1 && (
                                                              <span
                                                                className="ml-1.5 text-[11px]"
                                                                style={{
                                                                  color:
                                                                    'var(--muted)',
                                                                }}
                                                              >
                                                                ·{' '}
                                                                {it.shareCount}{' '}
                                                                人平分
                                                              </span>
                                                            )}
                                                          </span>
                                                          <span
                                                            className="shrink-0 font-semibold tabular-nums"
                                                            style={{
                                                              color:
                                                                'var(--ink)',
                                                            }}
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
                                                      style={{
                                                        color: 'var(--muted)',
                                                      }}
                                                    >
                                                      無個別商品細項
                                                    </p>
                                                  )}
                                                  <div className="flex justify-end pt-0.5">
                                                    <button
                                                      type="button"
                                                      onClick={() =>
                                                        setDetailExpense(exp)
                                                      }
                                                      className="relative inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                                                      style={{
                                                        background:
                                                          'var(--card)',
                                                        color:
                                                          'var(--brand-text)',
                                                        border:
                                                          '1px solid var(--border)',
                                                      }}
                                                    >
                                                      <span>
                                                        查看完整消費詳情
                                                      </span>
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
                    ) : ledgerView === 'my_paid' ? (
                      <motion.div
                        key="ledger-my-paid"
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{
                          duration: prefersReducedMotion() ? 0.01 : 0.15,
                          ease: APPLE_EASE,
                        }}
                        className="space-y-3"
                      >
                        {/* Compact 1-Line Summary Strip + Sleek Filter Chips */}
                        <div className="space-y-2">
                          <div
                            className="flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-2.5 text-xs tabular-nums"
                            style={{
                              background: 'var(--card)',
                              border: '1px solid var(--border)',
                            }}
                          >
                            <span className="font-semibold">
                              共 {myPaidExpenses.length} 筆 ·{' '}
                              {formatTwd(myPaidStats.totalTwd)}
                            </span>
                            <span style={{ color: 'var(--muted)' }}>
                              刷卡 {formatTwd(myPaidStats.cardTwd)} · 現金{' '}
                              {formatTwd(myPaidStats.cashTwd)}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            {(
                              [
                                {
                                  id: 'all' as const,
                                  label: `全部 ${myPaidExpenses.length}`,
                                },
                                {
                                  id: 'unreconciled' as const,
                                  label: `未填實刷 ${myPaidStats.unreconciledCount}`,
                                },
                                {
                                  id: 'pending' as const,
                                  label: `待補齊 ${myPaidStats.pendingCount}`,
                                },
                              ] as const
                            ).map((chip) => {
                              const active = myPaidFilter === chip.id;
                              return (
                                <button
                                  key={chip.id}
                                  type="button"
                                  aria-pressed={active}
                                  onClick={() => setMyPaidFilter(chip.id)}
                                  className="relative h-8 rounded-full px-3 font-semibold tabular-nums transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-0.5"
                                  style={
                                    active
                                      ? {
                                          background: 'var(--brand-soft)',
                                          color: 'var(--brand-text)',
                                          border: '1px solid var(--brand)',
                                        }
                                      : {
                                          background: 'var(--card)',
                                          color: 'var(--muted)',
                                          border: '1px solid var(--border)',
                                        }
                                  }
                                >
                                  {chip.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {filteredMyPaidGroups.length === 0 ? (
                          <div
                            className="rounded-2xl p-5 text-center space-y-2.5 text-sm"
                            style={{
                              background: 'var(--card)',
                              border: '1px solid var(--border)',
                              color: 'var(--muted)',
                            }}
                          >
                            <p>
                              {hasActiveLedgerSearch
                                ? '找不到符合搜尋條件的我的墊付消費'
                                : myPaidFilter === 'unreconciled'
                                  ? '太棒了，所有外幣我的墊付消費都已核對實刷金額。'
                                  : myPaidFilter === 'pending'
                                    ? '目前沒有待補齊的我的墊付消費。'
                                    : '目前還沒有由你墊付的消費紀錄。'}
                            </p>
                            {hasActiveLedgerSearch && (
                              <div className="flex flex-wrap items-center justify-center gap-2">
                                <button
                                  type="button"
                                  onClick={clearLedgerSearch}
                                  className="relative inline-flex h-8 items-center rounded-full px-3.5 text-xs font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                                  style={{
                                    background: 'var(--subtle)',
                                    color: 'var(--ink)',
                                  }}
                                >
                                  清除搜尋條件
                                </button>
                                {activeLedgerSearchSummary && (
                                  <button
                                    type="button"
                                    onClick={askAiForActiveLedgerSearch}
                                    className="relative inline-flex h-8 max-w-full items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                                    style={{
                                      background: 'var(--brand-soft)',
                                      color: 'var(--brand-text)',
                                    }}
                                  >
                                    <Sparkles className="h-3.5 w-3.5 shrink-0" />
                                    <span className="truncate">
                                      請 AI 在帳本裡找「{activeLedgerSearchSummary}」
                                    </span>
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {filteredMyPaidGroups.map((group) => (
                              <div key={group.date} className="space-y-1.5">
                                <div
                                  className="flex items-center justify-between px-1 text-xs font-semibold tabular-nums"
                                  style={{ color: 'var(--muted)' }}
                                >
                                  <span>{group.label}</span>
                                  <span>小計 {formatTwd(group.totalTwd)}</span>
                                </div>
                                <div
                                  className="rounded-2xl divide-y divide-[var(--border)] overflow-hidden"
                                  style={{
                                    background: 'var(--card)',
                                    border: '1px solid var(--border)',
                                  }}
                                >
                                  {group.items.map((exp) => (
                                    <SwipeableExpenseRow
                                      key={exp.id}
                                      expense={exp}
                                      currentUserId={authStatus.user!.id}
                                      memberNameMap={memberNameMap}
                                      memberAvatarMap={memberAvatarMap}
                                      elderFont={elderFont}
                                      variant={
                                        exp.status === 'pending_split'
                                          ? 'pending'
                                          : 'regular'
                                      }
                                      contained
                                      canEdit={canEditExpense(exp)}
                                      onOpen={() => setDetailExpense(exp)}
                                      onPeek={() => setPeekExpense(exp)}
                                      onEdit={() => {
                                        setEditingExpense(exp);
                                        setPrefillDraft(null);
                                        setExpenseModalInitialSection(undefined);
                                        setExpenseModalInitialDetent(undefined);
                                        setExpenseEditFromHandoff(false);
                                        setExpenseModalOpen(true);
                                      }}
                                      onTogglePin={() =>
                                        void handleTogglePinExpense(exp)
                                      }
                                      onDelete={() =>
                                        setPendingDeleteExpense(exp)
                                      }
                                    />
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </motion.div>
                    ) : (
                      <motion.div
                        key="ledger-all"
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{
                          duration: prefersReducedMotion() ? 0.01 : 0.15,
                          ease: APPLE_EASE,
                        }}
                      >
                        {regularExpenses.length === 0 && !hasActiveLedgerSearch ? (
                          <div
                            className="rounded-2xl p-5 text-center text-sm"
                            style={{
                              background: 'var(--card)',
                              border: '1px solid var(--border)',
                              color: 'var(--muted)',
                            }}
                          >
                            尚無已分帳紀錄，點右上角「記一筆」開始記帳。
                          </div>
                        ) : regularExpenseGroups.length === 0 &&
                          filteredPendingExpenses.length === 0 ? (
                          <div
                            className="rounded-2xl p-5 text-center space-y-2.5"
                            style={{
                              background: 'var(--card)',
                              border: '1px solid var(--border)',
                            }}
                          >
                            <p
                              className="text-sm"
                              style={{ color: 'var(--muted)' }}
                            >
                              {ledgerSearchTags.length === 0 &&
                              ledgerSearchQuery.trim()
                                ? `找不到符合「${ledgerSearchQuery.trim()}」的消費紀錄`
                                : '找不到符合目前篩選條件的消費紀錄'}
                            </p>
                            <div className="flex flex-wrap items-center justify-center gap-2">
                              <button
                                type="button"
                                onClick={clearLedgerSearch}
                                className="relative inline-flex h-8 items-center rounded-full px-3.5 text-xs font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                                style={{
                                  background: 'var(--subtle)',
                                  color: 'var(--ink)',
                                }}
                              >
                                清除搜尋條件
                              </button>
                              {activeLedgerSearchSummary && (
                                <button
                                  type="button"
                                  onClick={askAiForActiveLedgerSearch}
                                  className="relative inline-flex h-8 max-w-full items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                                  style={{
                                    background: 'var(--brand-soft)',
                                    color: 'var(--brand-text)',
                                  }}
                                >
                                  <Sparkles className="h-3.5 w-3.5 shrink-0" />
                                  <span className="truncate">
                                    請 AI 在帳本裡找「{activeLedgerSearchSummary}」
                                  </span>
                                </button>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {regularExpenseGroups.map((group) => (
                              <div key={group.key} className="space-y-1.5">
                                <div
                                  className="flex items-center justify-between px-1 text-xs font-semibold tabular-nums"
                                  style={{ color: 'var(--muted)' }}
                                >
                                  <span>{group.label}</span>
                                  <span>小計 {formatTwd(group.totalTwd)}</span>
                                </div>
                                <div
                                  className="rounded-2xl divide-y divide-[var(--border)] overflow-hidden"
                                  style={{
                                    background: 'var(--card)',
                                    border: '1px solid var(--border)',
                                  }}
                                >
                                  {group.items.map((exp) => (
                                    <SwipeableExpenseRow
                                      key={exp.id}
                                      expense={exp}
                                      currentUserId={authStatus.user!.id}
                                      memberNameMap={memberNameMap}
                                      memberAvatarMap={memberAvatarMap}
                                      elderFont={elderFont}
                                      variant="regular"
                                      canEdit={canEditExpense(exp)}
                                      onOpen={() => setDetailExpense(exp)}
                                      onPeek={() => setPeekExpense(exp)}
                                      onEdit={() => {
                                        setEditingExpense(exp);
                                        setPrefillDraft(null);
                                        setExpenseModalInitialSection(undefined);
                                        setExpenseModalInitialDetent(undefined);
                                        setExpenseEditFromHandoff(false);
                                        setExpenseModalOpen(true);
                                      }}
                                      onTogglePin={() =>
                                        void handleTogglePinExpense(exp)
                                      }
                                      onDelete={() =>
                                        setPendingDeleteExpense(exp)
                                      }
                                    />
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </section>
              </div>
              </div>
            </div>

            {/* Panel 2: 助手 — Real Viewport-Bounded Flex Height (Stable Across Prompt Tap & Keyboard Focus) */}
            <div
              ref={(el) => {
                panelScrollRefs.current.ai = el;
              }}
              aria-hidden={activeTab !== 'ai'}
              inert={activeTab !== 'ai'}
              className={aiPanel.outerClass}
              style={aiPanel.outerStyle}
            >
              <div
                className={aiPanel.innerClass}
                style={aiPanel.innerStyle}
              >
              <Suspense
                fallback={
                  <div
                    className="rounded-3xl p-8 text-center text-xs"
                    style={{ background: 'var(--card)', color: 'var(--muted)' }}
                  >
                    載入 AI 助手中…
                  </div>
                }
              >
                <TranslateTab
                  key={AI_INITIAL_SUB_MODE}
                  trip={activeTrip}
                  elderFont={elderFont}
                  memberCount={activeRegularMemberCount}
                  initialSubMode={AI_INITIAL_SUB_MODE}
                  onSubModeChange={setAiSubMode}
                  onTripUpdated={async () => {
                    await refreshAuthAndTrips();
                  }}
                  onOpenDrafts={(drafts, label) =>
                    openParsedDrafts(drafts, label)
                  }
                  onNotify={setNotice}
                  onInputFocusChange={handleKeyboardFocusChange}
                  onGoToAiSettings={() => openPersonalSettings('personal_ai')}
                  keyboardOpen={keyboardOpen}
                  compactNav={isCompactNavViewport}
                  externalAskRequest={externalAiAskRequest}
                  onExternalAskConsumed={(id) =>
                    setExternalAiAskRequest((prev) =>
                      prev?.id === id ? null : prev
                    )
                  }
                  onReviewProposedEdit={(proposal) =>
                    setPendingAiEditProposal(proposal)
                  }
                  appliedProposalIds={appliedProposalIds}
                />
              </Suspense>
              </div>
            </div>

            {/* Panel 3: 結算 */}
            <div
              ref={(el) => {
                panelScrollRefs.current.settle = el;
              }}
              aria-hidden={activeTab !== 'settle'}
              inert={activeTab !== 'settle'}
              className={settlePanel.outerClass}
              style={settlePanel.outerStyle}
            >
              <div
                className={settlePanel.innerClass}
                style={settlePanel.innerStyle}
              >
              <Suspense
                fallback={
                  <div
                    className="rounded-3xl p-8 text-center text-xs"
                    style={{ background: 'var(--card)', color: 'var(--muted)' }}
                  >
                    載入結算與回顧中…
                  </div>
                }
              >
                <SettleTab
                  key={settleInitialSubView}
                  trip={activeTrip}
                  members={members}
                  expenses={expenses}
                  currentUserId={authStatus.user.id}
                  settlement={settlement}
                  elderFont={elderFont}
                  initialSubView={settleInitialSubView}
                  onRefresh={() => {
                    markSelfMutation();
                    return refreshTripData(activeTrip.id);
                  }}
                  onNotify={setNotice}
                  onGoToExpenses={() => handleTabSelect('expenses')}
                  onSelectExpense={(exp) => setDetailExpense(exp)}
                  onEnsureStepUp={() => ensureStepUp(true)}
                />
              </Suspense>
              </div>
            </div>

            {/* Panel 4: 設定 */}
            <div
              ref={(el) => {
                panelScrollRefs.current.family = el;
              }}
              aria-hidden={activeTab !== 'family'}
              inert={activeTab !== 'family'}
              className={familyPanel.outerClass}
              style={familyPanel.outerStyle}
            >
              <div
                className={familyPanel.innerClass}
                style={familyPanel.innerStyle}
              >
              <Suspense
                fallback={
                  <div
                    className="rounded-3xl p-8 text-center text-xs"
                    style={{ background: 'var(--card)', color: 'var(--muted)' }}
                  >
                    載入設定中…
                  </div>
                }
              >
                <FamilyTab
                  trip={activeTrip}
                  trips={trips}
                  members={members}
                  currentUserId={authStatus.user.id}
                  isGlobalOwner={Boolean(authStatus.user.isOwner)}
                  personalFxFeeBps={authStatus.user.personalFxFeeBps ?? null}
                  personalCashbackBps={authStatus.user.personalCashbackBps ?? null}
                  stepUpActive={Boolean(authStatus.stepUpActive)}
                  deviceBindPaused={Boolean(authStatus.deviceBindPaused)}
                  elderFont={elderFont}
                  onSelectTrip={(tripId) => {
                    setActiveTripId(tripId);
                    setLatestInvite(null);
                    clearTabStageTimer();
                    setTabStage({ mode: 'idle' });
                    setActiveTab('expenses');
                  }}
                  onToggleTripJoinPaused={handleToggleTripJoinPaused}
                  onOpenPersonalSettings={() => openPersonalSettings(null)}
                  onCreateInvite={handleCreateInvite}
                  onMemberAction={handleMemberAction}
                  onPurgeReceipts={handlePurgeReceipts}
                  latestInvite={latestInvite}
                  onClearInvite={() => setLatestInvite(null)}
                  onEnsureStepUp={() => ensureStepUp(true)}
                  onTripDeleted={async (deletedTripId) => {
                    markSelfMutation();
                    setLatestInvite(null);
                    setExpenses([]);
                    setMembers([]);
                    setSettlement(null);
                    const remaining = trips.filter((t) => t.id !== deletedTripId);
                    setTrips(remaining);
                    setActiveTripId(remaining[0]?.id ?? null);
                    await refreshAuthAndTrips();
                    setNotice('已永久刪除此帳本');
                  }}
                  onTripUpdated={async () => {
                    markSelfMutation();
                    await refreshAuthAndTrips();
                    await refreshTripData(activeTrip.id);
                  }}
                  onNotify={setNotice}
                  busy={busy}
                />
              </Suspense>
              </div>
            </div>
            </div>
          </div>
          );
        })()}
        </div>
      </div>
      </div>

      {/* Floating Notice Toast Portaled to document.body so it ALWAYS floats above every modal & sheet */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {notice && (
              <motion.div
                role={isNoticeError ? 'alert' : 'status'}
                aria-live={isNoticeError ? 'assertive' : 'polite'}
                initial={{ opacity: 0, y: -12, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -10, scale: 0.96 }}
                transition={APPLE_SPRING}
                className="pointer-events-none fixed inset-x-4 top-[calc(env(safe-area-inset-top)+4.25rem)] z-[90] flex justify-center md:inset-x-auto md:right-6 md:top-[4.5rem]"
              >
                <button
                  type="button"
                  aria-label="關閉通知"
                  onClick={() => {
                    const isPendingMemberNotice =
                      notice.includes('新成員申請加入');
                    setNotice(null);
                    if (isPendingMemberNotice && isAuthedShell) {
                      handleTabSelect('family');
                    }
                  }}
                  className="apple-glass pointer-events-auto flex min-h-[44px] max-w-md items-center gap-2.5 rounded-2xl px-4 py-2.5 text-left text-sm font-medium transition hover:opacity-95 cursor-pointer"
                  style={{
                    color: 'var(--ink)',
                    borderColor: isNoticeError ? 'var(--danger)' : undefined,
                  }}
                >
                  {isNoticeError && (
                    <AlertTriangle
                      className="h-4 w-4 shrink-0"
                      style={{ color: 'var(--danger)' }}
                    />
                  )}
                  <span className="leading-snug">{notice}</span>
                  <X
                    className="h-4 w-4 shrink-0"
                    style={{ color: 'var(--muted)' }}
                  />
                </button>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* Mobile Profile Bottom Sheet (< sm) rendered outside overflow-hidden mobile shell */}
      {profileMenuOpen &&
        isMobileViewport &&
        isAuthedShell &&
        activeTrip &&
        authStatus?.user && (
          <MobileProfileSheet
            user={authStatus.user}
            activeTripRole={activeTrip.role}
            themeMode={themeMode}
            elderFont={elderFont}
            workerVersionId={authStatus.workerVersionId}
            onChangeThemeMode={setThemeMode}
            onToggleElderFont={toggleElderFont}
            onOpenPersonalSettings={() => openPersonalSettings(null)}
            onOpenCreateTrip={() => setCreateTripOpen(true)}
            onOpenJoinRoom={() => setJoinRoomOpen(true)}
            onOpenFeatureGuide={() => setFeatureGuideOpen(true)}
            onStartTour={startTourReplay}
            onLogout={() => void handleLogout()}
            onCopyVersion={handleCopyVersionId}
            onDismissStart={handleModalDismissStart}
            onClose={() => setProfileMenuOpen(false)}
          />
        )}

      {/* Spotlight Guided Onboarding Tour (Suspense OUTSIDE AnimatePresence for Clean Exit) */}
      <Suspense fallback={null}>
        <AnimatePresence>
          {isAuthedShell && tourOpen && (
            <OnboardingTour
              key="onboarding-tour"
              open={true}
              onClose={finishTour}
              onOpenFeatureGuide={() => {
                finishTour();
                setFeatureGuideOpen(true);
              }}
            />
          )}
        </AnimatePresence>
      </Suspense>

      {/* Lazy-Loaded Modals (Suspense OUTSIDE AnimatePresence on Every Sheet) */}
      <Suspense fallback={null}>
        {/* Avatar Picker Modal (Owner Init, Invite Join, or Self Profile — Restores PersonalSettings on Close) */}
        <AnimatePresence>
          {avatarPickerMode && (
            <AvatarPickerModal
              key="avatar-picker-modal"
              title="選擇專屬頭像"
              displayName={
                avatarPickerMode === 'owner_init'
                  ? ownerName || '你'
                  : avatarPickerMode === 'register'
                    ? registerName || '你'
                    : avatarPickerMode === 'invite'
                      ? inviteDisplayName || '你'
                      : authStatus?.user?.displayName || '你'
              }
              userId={
                avatarPickerMode === 'self' ? authStatus?.user?.id : undefined
              }
              initialAvatar={
                avatarPickerMode === 'owner_init'
                  ? ownerAvatar
                  : avatarPickerMode === 'register'
                    ? registerAvatar
                    : avatarPickerMode === 'invite'
                      ? inviteAvatar
                      : authStatus?.user?.avatar || ''
              }
              saving={savingSelfAvatar}
              onDismissStart={
                resumePersonalSettingsAfterAvatarRef.current
                  ? undefined
                  : handleModalDismissStart
              }
              onClose={() => {
                setAvatarPickerMode(null);
                if (resumePersonalSettingsAfterAvatarRef.current) {
                  resumePersonalSettingsAfterAvatarRef.current = false;
                  setPersonalSettingsOpen(true);
                }
              }}
              onSave={async (nextAvatar) => {
                if (avatarPickerMode === 'owner_init') {
                  setOwnerAvatar(nextAvatar);
                  setAvatarPickerMode(null);
                  return;
                }
                if (avatarPickerMode === 'register') {
                  setRegisterAvatar(nextAvatar);
                  setAvatarPickerMode(null);
                  return;
                }
                if (avatarPickerMode === 'invite') {
                  setInviteAvatar(nextAvatar);
                  setAvatarPickerMode(null);
                  return;
                }
                setSavingSelfAvatar(true);
                try {
                  const res = await fetch('/api/auth/profile', {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ avatar: nextAvatar }),
                  });
                  if (!res.ok) {
                    const err = (await res.json()) as { error?: string };
                    throw new Error(err.error || '更新頭像失敗');
                  }
                  setAvatarPickerMode(null);
                  if (resumePersonalSettingsAfterAvatarRef.current) {
                    resumePersonalSettingsAfterAvatarRef.current = false;
                    setPersonalSettingsOpen(true);
                  }
                  await refreshAuthAndTrips();
                  if (activeTripId) await refreshTripData(activeTripId);
                  setNotice('已更新我的專屬頭像');
                } catch (err) {
                  setNotice(err instanceof Error ? err.message : '更新頭像失敗');
                } finally {
                  setSavingSelfAvatar(false);
                }
              }}
            />
          )}
        </AnimatePresence>

        {/* Create New Ledger Modal */}
        <AnimatePresence>
          {createTripOpen && authStatus?.authenticated && (
            <CreateTripModal
              key="create-trip-modal"
              onDismissStart={handleModalDismissStart}
              onClose={() => setCreateTripOpen(false)}
              onCreated={async (newTripId, newTripName) => {
                await refreshAuthAndTrips();
                setActiveTripId(newTripId);
                setActiveTab('expenses');
                setNotice(`已建立新帳本「${newTripName}」`);
              }}
            />
          )}
        </AnimatePresence>

        {/* Scan QR Code / Paste Link to Join Another Ledger */}
        <AnimatePresence>
          {joinRoomOpen && authStatus?.authenticated && (
            <JoinRoomQrModal
              key="join-room-modal"
              busy={busy}
              onDismissStart={handleModalDismissStart}
              onClose={() => setJoinRoomOpen(false)}
              onJoin={handleJoinRoomByToken}
            />
          )}
        </AnimatePresence>

        {/* 0-Token Searchable Feature Guide Modal */}
        <AnimatePresence>
          {featureGuideOpen && isAuthedShell && (
            <FeatureGuideModal
              key="feature-guide-modal"
              onDismissStart={handleModalDismissStart}
              onClose={() => setFeatureGuideOpen(false)}
              onJump={(target: FeatureGuideJumpTarget) => {
                if (target === 'tour') {
                  startTourReplay();
                  return;
                }
                if (target === 'tab:expenses') {
                  handleTabSelect('expenses');
                  return;
                }
                if (target === 'tab:ai') {
                  handleTabSelect('ai');
                  return;
                }
                if (target === 'tab:settle') {
                  handleTabSelect('settle');
                  return;
                }
                if (target === 'tab:family') {
                  handleTabSelect('family');
                  return;
                }
                if (target === 'modal:receipt') {
                  handleTabSelect('expenses');
                  setReceiptCaptureOpen(true);
                  return;
                }
                if (target === 'modal:quick') {
                  handleTabSelect('expenses');
                  if (activeTrip) {
                    setQuickDefaultCurrency(
                      authStatus?.user?.personalDefaultCurrency ||
                        activeTrip.defaultForeignCurrency
                    );
                  }
                  setQuickTextOpen(true);
                  return;
                }
                if (target === 'modal:calc') {
                  setPriceCalcOpen(true);
                  return;
                }
                if (target === 'modal:personal_ai') {
                  openPersonalSettings('personal_ai');
                }
              }}
            />
          )}
        </AnimatePresence>

        {/* AI Proposed Expense Edit Before / After Confirmation Modal */}
        <AnimatePresence>
          {pendingAiEditProposal && activeTrip && authStatus?.user && (
            <AiExpenseEditConfirmModal
              key={`ai-edit-${pendingAiEditProposal.proposalId}`}
              proposal={pendingAiEditProposal}
              members={members}
              currentUserId={authStatus.user.id}
              onDismissStart={handleModalDismissStart}
              onClose={() => setPendingAiEditProposal(null)}
              onConfirmApply={async (proposal) => {
                const res = await fetch(
                  `/api/trips/${encodeURIComponent(activeTrip.id)}/expenses/${encodeURIComponent(proposal.expenseId)}`,
                  {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(proposal.patchPayload),
                  }
                );
                const data = (await res.json().catch(() => ({}))) as {
                  error?: string;
                };
                if (!res.ok) {
                  throw new Error(data.error || `更新失敗 · ${res.status}`);
                }
                setAppliedProposalIds((prev) => {
                  const next = new Set(prev);
                  next.add(proposal.proposalId);
                  return next;
                });
                markSelfMutation();
                await refreshTripData(activeTrip.id);
                setNotice(`已更新「${proposal.after.title}」`);
              }}
              onOpenFullEditor={(proposal) => {
                setEditingProposalId(proposal.proposalId);
                setEditingExpense(proposal.after);
                setPrefillDraft(null);
                setExpenseModalInitialSection(undefined);
                setExpenseModalInitialDetent(undefined);
                setExpenseEditFromHandoff(true);
                setExpenseModalOpen(true);
              }}
            />
          )}
        </AnimatePresence>

        {/* Quick Product Price Calculator Modal */}
        <AnimatePresence>
          {priceCalcOpen && activeTrip && (
            <PriceCalcModal
              key="price-calc-modal"
              trip={activeTrip}
              personalFxFeeBps={
                activeTrip.myFxFeeBps ?? authStatus?.user?.personalFxFeeBps ?? null
              }
              personalCashbackBps={
                activeTrip.myCashbackBps ?? authStatus?.user?.personalCashbackBps ?? null
              }
              onDismissStart={handleModalDismissStart}
              onClose={() => setPriceCalcOpen(false)}
              onNotify={setNotice}
            />
          )}
        </AnimatePresence>

        {/* In-Place Receipt Capture Modal with Non-Blocking Background Parse Pill */}
        <AnimatePresence>
          {receiptCaptureOpen && activeTrip && (
            <ReceiptCaptureModal
              key="receipt-capture-modal"
              trip={activeTrip}
              onDismissStart={handleModalDismissStart}
              onClose={() => setReceiptCaptureOpen(false)}
              onNotify={setNotice}
              onGoToAiSettings={() => openPersonalSettings('personal_ai')}
              onReadyDrafts={(drafts, label) => {
                setReceiptCaptureOpen(false);
                openParsedDrafts(drafts, label);
              }}
              onStartBackgroundParse={(photos, hintText, audioDataUrl) => {
                const targetTripId = activeTrip.id;
                const jobId = bgReceiptJobIdRef.current + 1;
                bgReceiptJobIdRef.current = jobId;
                setBgReceiptParse({
                  status: 'parsing',
                  jobId,
                  photoCount: photos.length,
                });
                void import('./lib/receipt-draft')
                  .then(({ parseReceiptsToDrafts }) =>
                    parseReceiptsToDrafts(
                      targetTripId,
                      photos,
                      hintText,
                      audioDataUrl,
                      { notifyOnComplete: true }
                    )
                  )
                  .then(({ drafts, singleMismatch, mismatchCount }) => {
                    if (bgReceiptJobIdRef.current !== jobId) return;
                    setBgReceiptParse({
                      status: 'ready',
                      jobId,
                      drafts,
                      label: '收據辨識草稿',
                      hasMismatch: Boolean(singleMismatch || mismatchCount > 0),
                    });
                  })
                  .catch((err) => {
                    if (bgReceiptJobIdRef.current !== jobId) return;
                    setBgReceiptParse({
                      status: 'error',
                      jobId,
                      message:
                        err instanceof Error ? err.message : '收據背景辨識失敗',
                    });
                  });
              }}
            />
          )}
        </AnimatePresence>

        {/* Batch Multi-Expense Drafts Review Modal */}
        <AnimatePresence>
          {batchDrafts &&
            batchDrafts.length > 0 &&
            !expenseModalOpen &&
            activeTrip &&
            authStatus?.user && (
              <BatchDraftsModal
                key="batch-drafts-modal"
                trip={activeTrip}
                members={members}
                currentUserId={authStatus.user.id}
                personalCashFxRate={authStatus.user.personalCashFxRate ?? null}
                drafts={batchDrafts}
                sourceLabel={batchSourceLabel}
                onDismissStart={handleModalDismissStart}
                onClose={() => {
                  setBatchDrafts(null);
                  setBatchSourceLabel(undefined);
                  setEditingBatchIndex(null);
                }}
                onEditOne={(draft, idx) => {
                  setEditingExpense(null);
                  setEditingBatchIndex(idx);
                  setExpenseModalInitialSection(undefined);
                  setExpenseModalInitialDetent(undefined);
                  setExpenseEditFromHandoff(false);
                  setPrefillDraft(draft);
                  setExpenseModalOpen(true);
                }}
                onRemoveOne={(idx) => {
                  setBatchDrafts((prev) => {
                    if (!prev) return null;
                    const next = prev.filter((_, i) => i !== idx);
                    return next.length > 0 ? next : null;
                  });
                }}
                onSavedAll={async (savedCount) => {
                  markSelfMutation();
                  setBatchDrafts(null);
                  setBatchSourceLabel(undefined);
                  setEditingBatchIndex(null);
                  await refreshTripData(activeTrip.id);
                  setNotice(`已一次入帳 ${savedCount} 筆消費`);
                }}
              />
            )}
        </AnimatePresence>
      </Suspense>

      {/* Cohesive Apple Bottom Sheet: Quick Natural-Language Expense Modal */}
      <AnimatePresence>
        {quickTextOpen && activeTrip && (
          <QuickTextExpenseSheet
            key="quick-text-sheet"
            trip={activeTrip}
            defaultCurrency={quickDefaultCurrency}
            inputText={quickTextInput}
            busy={quickTextBusy}
            recording={quickRecording}
            recordSeconds={quickRecordSeconds}
            onChangeCurrency={setQuickDefaultCurrency}
            onChangeInputText={setQuickTextInput}
            onToggleVoice={() => void handleToggleQuickVoiceRecord()}
            onSubmit={() => void handleQuickTextParse()}
            onGoToAiSettings={() => openPersonalSettings('personal_ai')}
            onDismissStart={handleModalDismissStart}
            onClose={closeQuickEntryModal}
          />
        )}
      </AnimatePresence>

      {/* iOS Long-Press Expense Quick Peek Overlay */}
      <AnimatePresence>
        {peekExpense && authStatus?.user && (
          <ExpenseQuickPeek
            key={`peek-${peekExpense.id}`}
            expense={peekExpense}
            members={members}
            currentUserId={authStatus.user.id}
            canEdit={canEditExpense(peekExpense)}
            onClose={() => setPeekExpense(null)}
            onOpenDetail={() => {
              const target = peekExpense;
              setPeekExpense(null);
              setDetailExpense(target);
            }}
            onEdit={() => {
              const target = peekExpense;
              setPeekExpense(null);
              setEditingExpense(target);
              setPrefillDraft(null);
              setExpenseModalInitialSection(undefined);
              setExpenseModalInitialDetent(undefined);
              setExpenseEditFromHandoff(false);
              setExpenseModalOpen(true);
            }}
            onTogglePin={() => {
              const target = peekExpense;
              setPeekExpense(null);
              void handleTogglePinExpense(target);
            }}
            onDelete={() => {
              const target = peekExpense;
              setPeekExpense(null);
              setPendingDeleteExpense(target);
            }}
          />
        )}
      </AnimatePresence>

      {/* Lazy-Loaded Expense Detail & Add/Edit Modals (Seamless Detail -> Edit Morph Handoff) */}
      <Suspense fallback={null}>
        {detailExpense && authStatus?.user && (
          <ExpenseDetailModal
            expense={detailExpense}
            members={members}
            currentUserId={authStatus.user.id}
            canEdit={canEditExpense(detailExpense)}
            onDismissStart={handleModalDismissStart}
            onClose={() => setDetailExpense(null)}
            onTogglePin={() => void handleTogglePinExpense(detailExpense)}
            onDelete={() => setPendingDeleteExpense(detailExpense)}
            onEdit={(section?: ExpenseEditSection, currentDetent?: SheetDetent) => {
              const target = detailExpense;
              setExpenseEditFromHandoff(true);
              setDetailExpense(null);
              setEditingExpense(target);
              setPrefillDraft(null);
              setExpenseModalInitialSection(section);
              setExpenseModalInitialDetent(currentDetent);
              setExpenseModalOpen(true);
            }}
          />
        )}

        {expenseModalOpen && activeTrip && authStatus?.user && (
          <ExpenseModal
            trip={activeTrip}
            members={members}
            currentUserId={authStatus.user.id}
            personalFxFeeBps={
              activeTrip.myFxFeeBps ?? authStatus.user.personalFxFeeBps ?? null
            }
            personalCashbackBps={
              activeTrip.myCashbackBps ?? authStatus.user.personalCashbackBps ?? null
            }
            personalDefaultCurrency={
              authStatus.user.personalDefaultCurrency ?? null
            }
            personalCashFxRate={authStatus.user.personalCashFxRate ?? null}
            editingExpense={editingExpense}
            prefillDraft={prefillDraft}
            initialSection={expenseModalInitialSection}
            initialDetent={expenseModalInitialDetent}
            fromHandoff={expenseEditFromHandoff}
            forceDirty={editingProposalId !== null}
            onDismissStart={
              batchDrafts && batchDrafts.length > 0
                ? undefined
                : handleModalDismissStart
            }
            onClose={() => {
              setExpenseModalOpen(false);
              setExpenseEditFromHandoff(false);
              setEditingExpense(null);
              setEditingProposalId(null);
              setPrefillDraft(null);
              setExpenseModalInitialSection(undefined);
              setExpenseModalInitialDetent(undefined);
              setEditingBatchIndex(null);
            }}
            onQueueSave={(job) => {
              if (editingProposalId) {
                const pid = editingProposalId;
                setAppliedProposalIds((prev) => {
                  const next = new Set(prev);
                  next.add(pid);
                  return next;
                });
                setEditingProposalId(null);
              }
              enqueueExpenseSave(job);
            }}
            onNotify={setNotice}
            onDeleted={async () => {
              markSelfMutation();
              await refreshTripData(activeTrip.id);
            }}
            onSaved={async () => {
              if (editingProposalId) {
                const pid = editingProposalId;
                setAppliedProposalIds((prev) => {
                  const next = new Set(prev);
                  next.add(pid);
                  return next;
                });
                setEditingProposalId(null);
              }
              markSelfMutation();
              await refreshTripData(activeTrip.id);
              if (editingBatchIndex !== null) {
                setBatchDrafts((prev) => {
                  if (!prev) return null;
                  const next = prev.filter((_, i) => i !== editingBatchIndex);
                  return next.length > 0 ? next : null;
                });
                setEditingBatchIndex(null);
              }
            }}
          />
        )}
      </Suspense>

      {/* Expense Delete Confirmation Dialog (Prevents Accidental 1-Tap Data Loss) */}
      <ConfirmDialog
        open={Boolean(pendingDeleteExpense)}
        title={
          pendingDeleteExpense
            ? `刪除「${pendingDeleteExpense.title}」？`
            : '刪除此筆消費？'
        }
        description="刪除後無法復原，並會立即重新計算全團結算金額。"
        confirmLabel="確認刪除"
        confirmTone="danger"
        busy={deletingExpenseBusy}
        onConfirm={async () => {
          if (!pendingDeleteExpense) return;
          setDeletingExpenseBusy(true);
          try {
            await handleDeleteExpenseRow(pendingDeleteExpense);
            setPendingDeleteExpense(null);
          } finally {
            setDeletingExpenseBusy(false);
          }
        }}
        onCancel={() => {
          if (!deletingExpenseBusy) setPendingDeleteExpense(null);
        }}
      />

      {/* Personal Settings Modal (Suspense OUTSIDE AnimatePresence) */}
      <Suspense fallback={null}>
        <AnimatePresence>
          {personalSettingsOpen && authStatus?.authenticated && authStatus.user && (
            <PersonalSettingsModal
              key="personal-settings-modal"
              user={authStatus.user}
              activeTrip={activeTrip}
              workerVersionId={authStatus.workerVersionId}
              initialSection={personalSettingsSection}
              themeMode={themeMode}
              onChangeThemeMode={setThemeMode}
              elderFont={elderFont}
              onToggleElderFont={toggleElderFont}
              joinChannelPaused={Boolean(authStatus.joinChannelPaused)}
              deviceBindPaused={Boolean(authStatus.deviceBindPaused)}
              maintenanceMode={Boolean(authStatus.maintenanceMode)}
              loginPaused={Boolean(authStatus.loginPaused)}
              syncPrefs={syncPrefs}
              onChangeSyncPrefs={updateSyncPrefs}
              onToggleJoinChannel={handleToggleJoinChannel}
              onToggleDeviceBind={handleToggleDeviceBind}
              onToggleMaintenance={handleToggleMaintenance}
              onToggleLoginPaused={handleToggleLoginPaused}
              onEnsureStepUp={() => ensureStepUp(true)}
              onUpdated={async () => {
                markSelfMutation();
                await refreshAuthAndTrips();
                if (activeTripId) await refreshTripData(activeTripId);
              }}
              onAccountDeleted={async () => {
                setTrips([]);
                setMembers([]);
                setExpenses([]);
                setSettlement(null);
                setLatestInvite(null);
                setPendingRoomJoin(null);
                setPersonalSettingsOpen(false);
                await refreshAuthAndTrips();
                setNotice('帳號已刪除');
              }}
              onNotify={setNotice}
              onOpenAvatarPicker={() => {
                resumePersonalSettingsAfterAvatarRef.current = true;
                setPersonalSettingsOpen(false);
                setAvatarPickerMode('self');
              }}
              onDismissStart={handleModalDismissStart}
              onClose={() => setPersonalSettingsOpen(false)}
              busy={busy}
            />
          )}
        </AnimatePresence>
      </Suspense>

      {/* Lazy-Loaded My Expenses Share Image Preview Modal */}
      {myExpensesPreview && (
        <Suspense fallback={null}>
          <ShareImagePreviewModal
            open={Boolean(myExpensesPreview)}
            title={myExpensesPreview.title}
            subtitle={myExpensesPreview.subtitle}
            pages={myExpensesPreview.pages}
            sharing={sharingMyExpensesPreview}
            shareLabel="分享圖片"
            downloadLabel="儲存圖片"
            onClose={() => setMyExpensesPreview(null)}
            onShare={handleShareMyExpensesPreview}
            onDownload={() => void handleDownloadMyExpensesPreview()}
          />
        </Suspense>
      )}
    </MotionConfig>
  );
}
