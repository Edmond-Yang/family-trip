import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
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
  BarChart3,
  Camera,
  Check,
  ChevronDown,
  Clock,
  Copy,
  Download,
  FolderPlus,
  HelpCircle,
  KeyRound,
  Lock,
  LogOut,
  Mic,
  Moon,
  PenLine,
  Plus,
  Receipt,
  Scale,
  Settings,
  Shield,
  Sparkles,
  Square,
  Sun,
  Type,
  X,
} from 'lucide-react';
import { AiThinkingIndicator } from './components/AiThinkingIndicator';
import { MemberAvatar } from './components/MemberAvatar';
import { OnboardingTour } from './components/OnboardingTour';
import { SwipeableExpenseRow } from './components/SwipeableExpenseRow';
import {
  CreateTripModal,
  DEFAULT_TRIP_SETUP,
  TripSetupFields,
  tripSetupToApiPayload,
  type TripSetupValues,
} from './components/TripSetupForm';
import { detectClientEnv } from './lib/env-detect';
import { blobToDataUrl, pickSupportedAudioMimeType } from './lib/speech';
import {
  DEFAULT_SYNC_PREFS,
  formatTwd,
  type AuthStatus,
  type BackgroundSyncPrefs,
  type ExpenseDraftPrefill,
  type ExpenseRecord,
  type SettlementResponse,
  type TripDetail,
  type TripMember,
} from './types';

// Route- & Modal-level code splitting for faster mobile initial load
const AvatarPickerModal = lazy(() =>
  import('./components/AvatarPickerModal').then((m) => ({
    default: m.AvatarPickerModal,
  }))
);
const BatchDraftsModal = lazy(() =>
  import('./components/BatchDraftsModal').then((m) => ({
    default: m.BatchDraftsModal,
  }))
);
const ExpenseDetailModal = lazy(() =>
  import('./components/ExpenseDetailModal').then((m) => ({
    default: m.ExpenseDetailModal,
  }))
);
const ExpenseModal = lazy(() =>
  import('./components/ExpenseModal').then((m) => ({
    default: m.ExpenseModal,
  }))
);
const FamilyTab = lazy(() =>
  import('./components/FamilyTab').then((m) => ({ default: m.FamilyTab }))
);
const ReceiptCaptureModal = lazy(() =>
  import('./components/ReceiptCaptureModal').then((m) => ({
    default: m.ReceiptCaptureModal,
  }))
);
const SettleTab = lazy(() =>
  import('./components/SettleTab').then((m) => ({ default: m.SettleTab }))
);
const TranslateTab = lazy(() =>
  import('./components/TranslateTab').then((m) => ({ default: m.TranslateTab }))
);

type ActiveTab = 'expenses' | 'ai' | 'settle' | 'family';

interface InvitePreview {
  valid: boolean;
  purpose?: 'join_trip' | 'rebind_passkey';
  tripName?: string;
  expiresAt?: string;
  requiresApproval?: boolean;
  error?: string;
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
            parsed.intervalSec === 5 ||
            parsed.intervalSec === 10 ||
            parsed.intervalSec === 30 ||
            parsed.intervalSec === 60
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

  const [activeTab, setActiveTab] = useState<ActiveTab>('expenses');
  const [aiInitialSubMode] = useState<'chat' | 'translate'>('chat');
  const [settleInitialSubView, setSettleInitialSubView] = useState<
    'settle' | 'review'
  >('settle');

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('ft_theme');
      if (saved === 'dark' || saved === 'light') return saved;
      if (
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches
      ) {
        return 'dark';
      }
    } catch {
      // ignore
    }
    return 'light';
  });

  const [elderFont, setElderFont] = useState<boolean>(() => {
    try {
      return localStorage.getItem('ft_elder_font') === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('ft_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authLoadError, setAuthLoadError] = useState<string | null>(null);
  const [invitePreview, setInvitePreview] = useState<InvitePreview | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!notice) return;
    const isErrorish = /失敗|錯誤|無法|不支援|無效/.test(notice);
    const timer = window.setTimeout(
      () => setNotice(null),
      isErrorish ? 5000 : 3000
    );
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Auth / Init Forms
  const [ownerName, setOwnerName] = useState('我');
  const [ownerAvatar, setOwnerAvatar] = useState('');
  const [initTripSetup, setInitTripSetup] =
    useState<TripSetupValues>(DEFAULT_TRIP_SETUP);
  const [createTripOpen, setCreateTripOpen] = useState(false);
  const [recoveryCodesOnce, setRecoveryCodesOnce] = useState<string[] | null>(
    null
  );
  const [recoveryExpanded, setRecoveryExpanded] = useState(false);
  const [recoveryCopied, setRecoveryCopied] = useState(false);
  const [inviteDisplayName, setInviteDisplayName] = useState('');
  const [inviteAvatar, setInviteAvatar] = useState('');
  const [avatarPickerMode, setAvatarPickerMode] = useState<
    'owner_init' | 'invite' | 'self' | null
  >(null);
  const [savingSelfAvatar, setSavingSelfAvatar] = useState(false);
  const [showRecoveryForm, setShowRecoveryForm] = useState(false);
  const [recoveryInput, setRecoveryInput] = useState('');

  // Authenticated Trip Data
  const [trips, setTrips] = useState<TripDetail[]>([]);
  const [activeTripId, setActiveTripId] = useState<string | null>(null);
  const [members, setMembers] = useState<TripMember[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [settlement, setSettlement] = useState<SettlementResponse | null>(null);
  const [settleMode, setSettleMode] = useState<'minimal' | 'single_hub'>(
    'minimal'
  );
  const [latestInvite, setLatestInvite] = useState<{
    url: string;
    expiresAt: string;
    purpose: 'join_trip' | 'rebind_passkey';
  } | null>(null);

  // Detail & Edit Modals + Quick Text Parse Modal
  const [detailExpense, setDetailExpense] = useState<ExpenseRecord | null>(
    null
  );
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<ExpenseRecord | null>(
    null
  );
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
  const [quickTextOpen, setQuickTextOpen] = useState(false);
  const [quickTextInput, setQuickTextInput] = useState('');
  const [quickTextBusy, setQuickTextBusy] = useState(false);
  const [quickRecording, setQuickRecording] = useState(false);
  const [quickRecordSeconds, setQuickRecordSeconds] = useState(0);
  const quickRecorderRef = useRef<MediaRecorder | null>(null);
  const quickChunksRef = useRef<Blob[]>([]);
  const quickTimerRef = useRef<number | null>(null);
  const [receiptCaptureOpen, setReceiptCaptureOpen] = useState(false);
  const [keyboardFocused, setKeyboardFocused] = useState(false);
  const keyboardBlurTimerRef = useRef<number | null>(null);
  const handleKeyboardFocusChange = useCallback((focused: boolean) => {
    if (keyboardBlurTimerRef.current !== null) {
      window.clearTimeout(keyboardBlurTimerRef.current);
      keyboardBlurTimerRef.current = null;
    }
    if (focused) {
      setKeyboardFocused(true);
    } else {
      keyboardBlurTimerRef.current = window.setTimeout(() => {
        setKeyboardFocused(false);
        keyboardBlurTimerRef.current = null;
      }, 160);
    }
  }, []);
  const [tourOpen, setTourOpen] = useState(false);

  const isAuthedReady = Boolean(
    authStatus?.authenticated && authStatus.user && activeTripId
  );

  // Auto-launch spotlight onboarding once on a user's first entry to the main screen
  useEffect(() => {
    if (!isAuthedReady || recoveryCodesOnce) return;
    try {
      if (localStorage.getItem('ft_tour_done_v1') === '1') return;
    } catch {
      return;
    }
    const timer = window.setTimeout(() => {
      setActiveTab('expenses');
      setTourOpen(true);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [isAuthedReady, recoveryCodesOnce]);

  function finishTour() {
    setTourOpen(false);
    try {
      localStorage.setItem('ft_tour_done_v1', '1');
    } catch {
      // ignore
    }
  }

  function startTourReplay() {
    setActiveTab('expenses');
    window.setTimeout(() => setTourOpen(true), 120);
  }

  function toggleTheme() {
    setTheme((t) => (t === 'light' ? 'dark' : 'light'));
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

  const refreshAuthAndTrips = useCallback(async () => {
    try {
      setAuthLoadError(null);
      const res = await fetch('/api/auth/status');
      if (!res.ok) {
        throw new Error(`伺服器暫時無回應 (${res.status})`);
      }
      const data = (await res.json()) as AuthStatus;
      setAuthStatus(data);
      if (data.authenticated) {
        const tripRes = await fetch('/api/trips');
        if (tripRes.ok) {
          const tripData = (await tripRes.json()) as { trips: TripDetail[] };
          setTrips(tripData.trips);
          setActiveTripId((prev) =>
            prev && tripData.trips.some((t) => t.id === prev)
              ? prev
              : (tripData.trips[0]?.id ?? null)
          );
        }
      } else {
        setTrips([]);
        setActiveTripId(null);
      }
    } catch (err) {
      setAuthLoadError(
        err instanceof Error ? err.message : '無法連線至伺服器，請稍後再試'
      );
    }
  }, []);

  const refreshTripData = useCallback(
    async (tripId: string, modeOverride?: 'minimal' | 'single_hub') => {
      const mode = modeOverride ?? settleMode;
      const [memRes, expRes, setRes] = await Promise.all([
        fetch(`/api/trips/${tripId}/members`),
        fetch(`/api/trips/${tripId}/expenses`),
        fetch(`/api/trips/${tripId}/settlement?mode=${mode}`),
      ]);
      if (memRes.ok) {
        const d = (await memRes.json()) as { members: TripMember[] };
        setMembers(d.members);
      }
      if (expRes.ok) {
        const d = (await expRes.json()) as { expenses: ExpenseRecord[] };
        setExpenses(d.expenses);
      }
      if (setRes.ok) {
        const d = (await setRes.json()) as SettlementResponse;
        setSettlement(d);
      }
    },
    [settleMode]
  );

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
    const timer = window.setInterval(() => void checkApproval(), 3000);
    const onVis = () => {
      if (document.visibilityState === 'visible') void checkApproval();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [pendingApprovalWait, refreshAuthAndTrips]);

  interface SyncSnapshot {
    tripId: string;
    expenseCount: number;
    latestExpenseUpdatedAt: string;
    latestExpenseCreatedAt: string;
    activeMemberCount: number;
    pendingMemberCount: number;
    markCount: number;
    latestMarkAt: string;
  }
  const syncSnapshotRef = useRef<SyncSnapshot | null>(null);
  const muteNextSyncNoticeRef = useRef<number>(0);

  const markSelfMutation = useCallback(() => {
    muteNextSyncNoticeRef.current = Date.now() + 4000;
  }, []);

  useEffect(() => {
    if (authStatus?.authenticated && activeTripId) {
      syncSnapshotRef.current = null;
      void refreshTripData(activeTripId);
    }
  }, [authStatus?.authenticated, activeTripId, refreshTripData]);

  // Background auto-sync polling + immediate refresh on tab focus (configurable in Settings!)
  useEffect(() => {
    if (!authStatus?.authenticated || !activeTripId || !syncPrefs.enabled) {
      return;
    }
    let cancelled = false;
    async function pollSyncState() {
      if (cancelled || document.visibilityState !== 'visible' || !activeTripId) {
        return;
      }
      try {
        const res = await fetch(`/api/trips/${activeTripId}/sync-state`);
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as Omit<SyncSnapshot, 'tripId'>;
        const next: SyncSnapshot = { tripId: activeTripId, ...data };
        const prev = syncSnapshotRef.current;

        if (!prev || prev.tripId !== activeTripId) {
          syncSnapshotRef.current = next;
          return;
        }

        const newMemberJoined =
          next.pendingMemberCount > prev.pendingMemberCount ||
          next.activeMemberCount > prev.activeMemberCount;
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

        if (!changed) return;

        await refreshTripData(activeTripId);
        if (Date.now() < muteNextSyncNoticeRef.current) return;

        if (next.pendingMemberCount > prev.pendingMemberCount && syncPrefs.notifyNewMember) {
          setNotice('有新家人申請加入，可前往「設定」核准');
        } else if (
          next.activeMemberCount > prev.activeMemberCount &&
          syncPrefs.notifyNewMember
        ) {
          setNotice('行程成員已更新');
        } else if (newExpenseAdded && syncPrefs.notifyNewExpense) {
          setNotice('帳本有新消費紀錄，已自動同步');
        } else if (expenseOrSettlementUpdated && syncPrefs.notifyUpdateExpense) {
          setNotice('帳本消費或收款狀態已更新');
        }
      } catch {
        // ignore transient network errors
      }
    }

    // Prime baseline snapshot immediately
    void pollSyncState();
    const timer = window.setInterval(
      () => void pollSyncState(),
      syncPrefs.intervalSec * 1000
    );
    const onVisible = () => {
      if (document.visibilityState === 'visible') void pollSyncState();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [authStatus?.authenticated, activeTripId, syncPrefs, refreshTripData]);

  const activeTrip = trips.find((t) => t.id === activeTripId) ?? null;

  const memberNameMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.display_name])),
    [members]
  );
  const memberAvatarMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.avatar ?? ''])),
    [members]
  );

  // forceFresh = true: always prompt Passkey again, even inside the 5-minute step-up window
  async function ensureStepUp(forceFresh = false): Promise<boolean> {
    if (!forceFresh && authStatus?.stepUpActive) return true;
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
    if (!verRes.ok) {
      const err = (await verRes.json()) as { error?: string };
      throw new Error(err.error || 'Passkey 確認失敗，請再試一次 Face ID / Touch ID');
    }
    await refreshAuthAndTrips();
    return true;
  }

  async function handleOwnerInit() {
    if (!ownerName.trim()) {
      setNotice('請先輸入你的顯示名稱');
      return;
    }
    if (!initTripSetup.name.trim()) {
      setNotice('請先輸入帳本名稱');
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const setupPayload = tripSetupToApiPayload(initTripSetup);
      const optRes = await fetch('/api/auth/owner-init/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: ownerName,
          avatar: ownerAvatar,
          tripName: setupPayload.name,
          ...setupPayload,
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
      const verRes = await fetch('/api/auth/owner-init/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: optData.challengeId,
          deviceLabel: clientEnv.isIos ? 'Owner iPhone' : 'Owner Browser',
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
      setRecoveryCodesOnce(verData.recoveryCodes ?? null);
      setNotice('帳本已建立完成，下方有 8 組換手機用的備用鑰匙可順手存起來');
      await refreshAuthAndTrips();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '初始化過程發生錯誤');
    } finally {
      setBusy(false);
    }
  }

  async function handleLogin() {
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
      const verRes = await fetch('/api/auth/login/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: optData.challengeId,
          deviceLabel: clientEnv.isIos ? 'iPhone Safari' : 'Web Browser',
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
      await refreshAuthAndTrips();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '登入過程發生錯誤');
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
      const verRes = await fetch('/api/invites/redeem/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: optData.challengeId,
          deviceLabel: clientEnv.isIos ? 'Family iPhone' : 'Family Browser',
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
        setNotice('歡迎加入行程！');
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '邀請處理失敗');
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
      const verRes = await fetch('/api/auth/recovery/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: optData.challengeId,
          deviceLabel: '復原新裝置',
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
    expiresInSeconds = 60
  ) {
    if (!activeTripId) return;
    setBusy(true);
    setNotice(null);
    try {
      await ensureStepUp();
      const res = await fetch(`/api/trips/${activeTripId}/invites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          purpose,
          targetUserId,
          expiresInSeconds,
          maxUses: 1,
          requiresApproval: purpose === 'join_trip',
        }),
      });
      const data = (await res.json()) as {
        inviteUrl?: string;
        expiresAt?: string;
        error?: string;
      };
      if (!res.ok || !data.inviteUrl) {
        throw new Error(data.error || '建立邀請失敗');
      }
      setLatestInvite({
        url: data.inviteUrl,
        expiresAt:
          data.expiresAt ??
          new Date(Date.now() + expiresInSeconds * 1000).toISOString(),
        purpose,
      });
      const durLabel =
        expiresInSeconds < 60
          ? `${expiresInSeconds} 秒`
          : `${Math.round(expiresInSeconds / 60)} 分鐘`;
      setNotice(
        purpose === 'rebind_passkey'
          ? `已產生 ${durLabel} 一次性換機重綁 QR Code`
          : `已產生 ${durLabel} 一次性邀請 QR Code`
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '建立邀請失敗');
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
      // Approving a new member always requires a fresh Passkey confirmation
      await ensureStepUp(action === 'approve');
      const res = await fetch(
        `/api/trips/${activeTripId}/members/${userId}/${action}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            action === 'revoke' ? { revokePasskeys: true } : {}
          ),
        }
      );
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '成員操作失敗');
      }
      markSelfMutation();
      setNotice(
        action === 'approve'
          ? '已核准成員加入行程'
          : '已即時撤銷該成員權限與裝置'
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
      await ensureStepUp();
      const res = await fetch(`/api/trips/${activeTripId}/receipts`, {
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
      '家族旅遊助手 · 管理員換機備用鑰匙',
      `建立日期：${today}`,
      '用途：平常僅需 Face ID / Touch ID 登入；換新手機或遺失裝置時，輸入其中任一組即可重新綁定 Passkey，每組限用一次。',
      '',
      ...codes.map((c, idx) => `${idx + 1}. ${c}`),
      '',
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `family-trip-backup-keys-${today}.txt`;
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
        body: JSON.stringify(payload),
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
      markSelfMutation();
      setNotice(`已刪除「${exp.title}」`);
      await refreshTripData(activeTripId);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '刪除失敗');
    }
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    setTrips([]);
    setMembers([]);
    setExpenses([]);
    setSettlement(null);
    setLatestInvite(null);
    await refreshAuthAndTrips();
  }

  const sortPinnedFirst = (list: ExpenseRecord[]) =>
    [...list].sort((a, b) => Number(b.isPinned) - Number(a.isPinned));
  const pendingExpenses = sortPinnedFirst(
    expenses.filter((e) => e.status === 'pending_split')
  );
  const regularExpenses = sortPinnedFirst(
    expenses.filter((e) => e.status !== 'pending_split')
  );
  const myBalance = settlement?.balances.find(
    (b) => b.userId === authStatus?.user?.id
  );
  const pageTitleMap: Record<ActiveTab, string> = {
    expenses: '旅遊帳本',
    ai: 'AI 助手',
    settle: '結算與回顧',
    family: '設定',
  };

  const navItems: Array<{
    id: ActiveTab;
    label: string;
    Icon: typeof Receipt;
  }> = [
    { id: 'expenses', label: '記帳', Icon: Receipt },
    { id: 'ai', label: 'AI 助手', Icon: Sparkles },
    { id: 'settle', label: '結算', Icon: Scale },
    { id: 'family', label: '設定', Icon: Settings },
  ];

  const isAuthedShell = Boolean(
    authStatus?.authenticated && authStatus.user && activeTrip
  );

  return (
    <div
      className="min-h-[100dvh] md:flex"
      style={{ color: 'var(--ink)' }}
    >
      {/* iPad & Mac Persistent Left Sidebar (Hidden on iPhone) */}
      {isAuthedShell && activeTrip && authStatus?.user && (
        <aside
          className="hidden md:flex md:w-56 lg:w-64 xl:w-72 shrink-0 flex-col justify-between sticky top-0 h-[100dvh] p-4 xl:p-5"
          style={{
            background: 'var(--card)',
            borderRight: '1px solid var(--border)',
          }}
        >
          <div className="space-y-6">
            <div className="px-2 pt-2 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p
                  className="truncate text-xs font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--muted)' }}
                >
                  {activeTrip.defaultForeignCurrency} ·{' '}
                  {activeTrip.targetLanguage === 'ko'
                    ? '韓國'
                    : activeTrip.targetLanguage === 'ja'
                      ? '日本'
                      : '旅遊'}
                </p>
                {authStatus.user.isOwner && (
                  <button
                    type="button"
                    title="建立新帳本"
                    aria-label="建立新帳本"
                    onClick={() => setCreateTripOpen(true)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition"
                    style={{
                      background: 'var(--brand-soft)',
                      color: 'var(--brand)',
                    }}
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                    新帳本
                  </button>
                )}
              </div>
              {trips.length > 1 ? (
                <select
                  value={activeTrip.id}
                  onChange={(e) => setActiveTripId(e.target.value)}
                  className="w-full rounded-xl px-2.5 py-2 text-sm font-bold tracking-tight focus:outline-none"
                  style={{
                    background: 'var(--subtle)',
                    color: 'var(--ink)',
                  }}
                >
                  {trips.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              ) : (
                <h1 className="truncate text-lg font-bold tracking-tight">
                  {activeTrip.name}
                </h1>
              )}
            </div>

            <nav className="space-y-1">
              {navItems.map(({ id, label, Icon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    data-tour={`nav-${id}`}
                    onClick={() => setActiveTab(id)}
                    className="flex w-full items-center gap-3 rounded-2xl px-3.5 py-2.5 text-sm font-semibold transition"
                    style={
                      active
                        ? {
                            background: 'var(--brand-soft)',
                            color: 'var(--brand)',
                          }
                        : { color: 'var(--muted)' }
                    }
                  >
                    <Icon className="h-5 w-5 shrink-0" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          <div
            className="space-y-2 border-t pt-4"
            style={{ borderColor: 'var(--border)' }}
          >
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={toggleElderFont}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition"
                style={
                  elderFont
                    ? { background: 'var(--brand)', color: '#ffffff' }
                    : { background: 'var(--subtle)', color: 'var(--ink)' }
                }
              >
                <Type className="h-3.5 w-3.5" />
                {elderFont ? '大字中' : '放大字'}
              </button>
              <button
                type="button"
                onClick={startTourReplay}
                title="新手導覽"
                aria-label="新手導覽"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl transition"
                style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
              >
                <HelpCircle className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label="切換淺深色"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl transition"
                style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
              >
                {theme === 'dark' ? (
                  <Sun className="h-4 w-4" />
                ) : (
                  <Moon className="h-4 w-4" />
                )}
              </button>
            </div>

            <div className="flex items-center justify-between px-2 pt-1 text-xs">
              <button
                type="button"
                onClick={() => setAvatarPickerMode('self')}
                title="更換我的專屬頭像"
                className="flex items-center gap-2 min-w-0 rounded-xl py-1 pr-2 transition hover:opacity-80"
              >
                <MemberAvatar
                  name={authStatus.user.displayName}
                  avatar={authStatus.user.avatar}
                  userId={authStatus.user.id}
                  size="sm"
                />
                <span className="truncate font-semibold">
                  {authStatus.user.displayName}
                </span>
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1 font-medium"
                style={{ color: 'var(--muted)' }}
              >
                <LogOut className="h-3.5 w-3.5" />
                登出
              </button>
            </div>
          </div>
        </aside>
      )}

      {/* Main Fluid Content Area (iPhone -> iPad -> MacBook -> 27" Desktop) */}
      <div
        className={`safe-main-pad flex-1 min-w-0 min-h-[100dvh] flex flex-col ${
          isAuthedShell
            ? 'mx-auto w-full max-w-lg md:max-w-none lg:max-w-6xl xl:max-w-7xl 2xl:max-w-[1440px]'
            : 'mx-auto w-full max-w-lg justify-center py-6 md:py-10'
        }`}
      >
        <div
          className={`px-5 pt-5 md:px-8 md:pt-7 xl:px-10 2xl:px-12 flex flex-col gap-5 ${
            isAuthedShell ? 'flex-1 min-h-0' : ''
          }`}
        >
          {/* LINE / In-App Browser Guard */}
          {clientEnv.inAppBrowser && (
            <div
              className="flex items-start gap-3 rounded-2xl p-4 text-sm"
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

          {/* Header: Full controls on iPhone & Auth Gate; clean page title on iPad/Mac */}
          <header className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p
                className={`truncate text-xs font-medium ${
                  isAuthedShell ? 'md:hidden' : ''
                }`}
                style={{ color: 'var(--muted)' }}
              >
                {activeTrip
                  ? `${activeTrip.name} · ${activeTrip.defaultForeignCurrency}`
                  : 'Family Trip · Passkey Only'}
              </p>
              <h1 className="mt-0.5 text-2xl font-bold tracking-tight md:text-3xl">
                {authStatus?.authenticated
                  ? pageTitleMap[activeTab]
                  : '家族旅遊助手'}
              </h1>
            </div>

            <div
              className={`flex items-center gap-2 ${
                isAuthedShell ? 'md:hidden' : ''
              }`}
            >
              <button
                type="button"
                onClick={toggleElderFont}
                className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold transition"
                style={
                  elderFont
                    ? { background: 'var(--brand)', color: '#ffffff' }
                    : {
                        background: 'var(--card)',
                        border: '1px solid var(--border)',
                        color: 'var(--ink)',
                      }
                }
              >
                <Type className="h-3.5 w-3.5" />
                {elderFont ? '大字中' : '放大'}
              </button>

              <button
                type="button"
                onClick={startTourReplay}
                title="新手導覽"
                aria-label="新手導覽"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl transition"
                style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
              >
                <HelpCircle className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label="切換淺深色"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full transition"
                style={{
                  background: 'var(--card)',
                  border: '1px solid var(--border)',
                  color: 'var(--ink)',
                }}
              >
                {theme === 'dark' ? (
                  <Sun className="h-4 w-4" />
                ) : (
                  <Moon className="h-4 w-4" />
                )}
              </button>

              {authStatus?.authenticated && (
                <button
                  type="button"
                  onClick={handleLogout}
                  aria-label="登出"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full"
                  style={{
                    background: 'var(--card)',
                    border: '1px solid var(--border)',
                    color: 'var(--muted)',
                  }}
                >
                  <LogOut className="h-4 w-4" />
                </button>
              )}
            </div>
          </header>

        {/* Floating Auto-Dismiss Notice Toast (No Layout Shift, Auto-Closes in 3s) */}
        {notice && (
          <div className="pointer-events-none fixed inset-x-4 top-4 z-50 flex justify-center md:inset-x-auto md:right-6 md:top-6">
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="pointer-events-auto flex max-w-md items-center gap-2.5 rounded-2xl px-4 py-3 text-left text-sm font-medium shadow-xl backdrop-blur-md transition hover:opacity-90"
              style={{
                background: 'var(--card)',
                color: 'var(--ink)',
                border: '1px solid var(--brand)',
              }}
            >
              <span className="leading-snug">{notice}</span>
              <X
                className="h-4 w-4 shrink-0"
                style={{ color: 'var(--muted)' }}
              />
            </button>
          </div>
        )}

        {/* Sleek, Effortless Backup Recovery Keys Card (1-Tap Copy or .txt Download, Collapsible Grid) */}
        {recoveryCodesOnce && (
          <section
            className="rounded-3xl overflow-hidden shadow-sm"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl"
                    style={{
                      background: 'var(--brand-soft)',
                      color: 'var(--brand)',
                    }}
                  >
                    <KeyRound className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold">換機備用鑰匙已就緒</h2>
                    <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
                      平常只需 Face ID / Touch ID · 僅未來換新手機時備用一次
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setRecoveryCodesOnce(null);
                    setRecoveryExpanded(false);
                    setRecoveryCopied(false);
                  }}
                  aria-label="收起備用鑰匙"
                  className="rounded-full p-1.5"
                  style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    const text = [
                      '家族旅遊助手 · 管理員換機備用鑰匙',
                      ...recoveryCodesOnce.map((c, idx) => `${idx + 1}. ${c}`),
                    ].join('\n');
                    void navigator.clipboard.writeText(text);
                    setRecoveryCopied(true);
                    setNotice('已複製全部 8 組備用鑰匙，貼進密碼或備忘錄即可');
                  }}
                  className="inline-flex h-11 items-center justify-center gap-1.5 rounded-2xl text-xs font-semibold text-white transition"
                  style={{ background: 'var(--brand)' }}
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
                  className="inline-flex h-11 items-center justify-center gap-1.5 rounded-2xl text-xs font-semibold transition"
                  style={{
                    background: 'var(--subtle)',
                    color: 'var(--ink)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <Download className="h-4 w-4" style={{ color: 'var(--brand)' }} />
                  下載備份檔
                </button>
              </div>

              <div className="flex items-center justify-between pt-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setRecoveryExpanded((v) => !v)}
                  className="inline-flex items-center gap-1 font-medium"
                  style={{ color: 'var(--muted)' }}
                >
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition ${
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
                  className="font-semibold"
                  style={{ color: 'var(--brand)' }}
                >
                  存好了，完成
                </button>
              </div>

              {recoveryExpanded && (
                <div className="grid grid-cols-2 gap-2 pt-1 font-mono text-[11px] sm:grid-cols-4">
                  {recoveryCodesOnce.map((code, idx) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(code);
                        setNotice(`已複製第 ${idx + 1} 組備用鑰匙`);
                      }}
                      className="rounded-xl px-2.5 py-2 text-center font-semibold tracking-wider transition hover:opacity-80"
                      style={{
                        background: 'var(--subtle)',
                        color: 'var(--ink)',
                      }}
                    >
                      {code}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {/* Initial Loading or Network Error Guard (Never Render a Blank Black Screen!) */}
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
                  className="rounded-2xl px-5 py-2.5 text-xs font-semibold text-white"
                  style={{ background: 'var(--brand)' }}
                >
                  重新連線
                </button>
              </>
            ) : (
              <div className="flex justify-center py-2">
                <AiThinkingIndicator steps={['載入家族帳本中']} />
              </div>
            )}
          </section>
        )}

        {/* Authenticated but waiting for activeTrip sync */}
        {authStatus?.authenticated && authStatus.user && !activeTrip && (
          <section
            className="rounded-3xl p-8 text-center space-y-4"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="flex justify-center">
              <AiThinkingIndicator steps={['同步行程資料中']} />
            </div>
            <button
              type="button"
              onClick={() => void refreshAuthAndTrips()}
              className="rounded-xl px-4 py-2 text-xs font-semibold"
              style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
            >
              重新整理
            </button>
          </section>
        )}

        {/* Waiting For Owner Approval Gate (Auto-redirects to Home the instant Owner clicks Approve!) */}
        {pendingApprovalWait && !authStatus?.authenticated && (
          <section
            className="rounded-3xl p-6 space-y-4 text-center"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="mx-auto max-w-sm space-y-3">
              <AiThinkingIndicator
                steps={[
                  `${pendingApprovalWait.displayName} 的 Passkey 已完成綁定`,
                  '等待管理員按下「核准」中…',
                  '核准後會自動跳轉進入帳本主畫面…',
                ]}
              />
              <p className="text-xs leading-relaxed" style={{ color: 'var(--muted)' }}>
                請保持此畫面開啟，或等管理員核准後直接點下方以 Face ID / Touch ID 登入。
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setPendingApprovalWait(null);
                  void handleLogin();
                }}
                className="w-full rounded-xl py-3 text-sm font-semibold text-white disabled:opacity-50"
                style={{ background: 'var(--brand)' }}
              >
                管理員已核准 · 立即 Passkey 登入
              </button>
            </div>
          </section>
        )}

        {/* Invite Redemption Gate */}
        {inviteToken && !pendingApprovalWait && !authStatus?.authenticated && (
          <section
            className="rounded-3xl p-5 space-y-4"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="flex items-center gap-2">
              <KeyRound className="h-5 w-5" style={{ color: 'var(--brand)' }} />
              <h2 className="text-lg font-bold">限時行程邀請</h2>
            </div>
            {!invitePreview ? (
              <p className="text-sm" style={{ color: 'var(--muted)' }}>
                驗證邀請連結中…
              </p>
            ) : !invitePreview.valid ? (
              <p className="text-sm" style={{ color: 'var(--danger)' }}>
                {invitePreview.error || '邀請連結已失效'}
              </p>
            ) : (
              <div className="space-y-3">
                <p className="text-sm" style={{ color: 'var(--muted)' }}>
                  受邀加入行程{' '}
                  <strong style={{ color: 'var(--ink)' }}>
                    {invitePreview.tripName}
                  </strong>
                </p>
                {invitePreview.purpose === 'join_trip' && (
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setAvatarPickerMode('invite')}
                      title="選擇我的專屬頭像"
                      className="relative shrink-0 rounded-full"
                    >
                      <MemberAvatar
                        name={inviteDisplayName || '我'}
                        avatar={inviteAvatar}
                        size="lg"
                      />
                      <span
                        className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full shadow-sm"
                        style={{
                          background: 'var(--card)',
                          border: '1px solid var(--border)',
                          color: 'var(--brand)',
                        }}
                      >
                        <Camera className="h-2.5 w-2.5" />
                      </span>
                    </button>
                    <label className="block flex-1">
                      <span
                        className="text-xs font-medium"
                        style={{ color: 'var(--muted)' }}
                      >
                        你在行程中的稱呼 · 點左側選頭像
                      </span>
                      <input
                        type="text"
                        value={inviteDisplayName}
                        onChange={(e) => setInviteDisplayName(e.target.value)}
                        placeholder="例如 爸爸、媽媽、妹妹"
                        className="mt-1 w-full rounded-xl px-3.5 py-2.5 text-base"
                        style={{
                          background: 'var(--subtle)',
                          color: 'var(--ink)',
                        }}
                      />
                    </label>
                  </div>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleRedeemInvite}
                  className="w-full rounded-xl py-3 text-sm font-semibold text-white disabled:opacity-50"
                  style={{ background: 'var(--brand)' }}
                >
                  {invitePreview.purpose === 'rebind_passkey'
                    ? '綁定新裝置 Passkey'
                    : '以 Passkey 加入行程'}
                </button>
              </div>
            )}
          </section>
        )}

        {/* Owner Single-Init Gate */}
        {authStatus && !authStatus.initialized && !inviteToken && !pendingApprovalWait && (
          <section
            className="rounded-3xl p-5 space-y-4"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="flex items-center gap-2">
              <Shield className="h-5 w-5" style={{ color: 'var(--brand)' }} />
              <h2 className="text-lg font-bold">首次啟用 · 設定第一本帳本</h2>
            </div>
            <p
              className="text-xs leading-relaxed"
              style={{ color: 'var(--muted)' }}
            >
              先設定好你的稱呼與這趟帳本的幣別、匯率、手續費與分類，綁定 Passkey 後立即進入主畫面。完成後將永久關閉公開初始化入口。
            </p>
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setAvatarPickerMode('owner_init')}
                  title="選擇專屬頭像"
                  className="relative shrink-0 rounded-full"
                >
                  <MemberAvatar
                    name={ownerName || '我'}
                    avatar={ownerAvatar}
                    size="lg"
                  />
                  <span
                    className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full shadow-sm"
                    style={{
                      background: 'var(--card)',
                      border: '1px solid var(--border)',
                      color: 'var(--brand)',
                    }}
                  >
                    <Camera className="h-2.5 w-2.5" />
                  </span>
                </button>
                <label className="block flex-1">
                  <span
                    className="text-xs font-medium"
                    style={{ color: 'var(--muted)' }}
                  >
                    你的顯示名稱 · 點左側可選專屬頭像
                  </span>
                  <input
                    type="text"
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                    placeholder="例如 我、弟弟、爸爸"
                    className="mt-1.5 w-full rounded-xl px-3.5 py-2.5 text-sm font-medium focus:outline-none"
                    style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                  />
                </label>
              </div>

              <div
                className="border-t pt-4"
                style={{ borderColor: 'var(--border)' }}
              >
                <TripSetupFields
                  values={initTripSetup}
                  onChange={setInitTripSetup}
                  nameLabel="第一本帳本名稱"
                  namePlaceholder="例如 2027 日本家族旅"
                />
              </div>

              <button
                type="button"
                disabled={busy || !clientEnv.supportsWebAuthn}
                onClick={handleOwnerInit}
                className="h-12 w-full rounded-2xl text-sm font-semibold text-white disabled:opacity-50"
                style={{ background: 'var(--brand)' }}
              >
                完成設定並綁定 Passkey 進入
              </button>
            </div>
          </section>
        )}

        {/* Private Login Gate */}
        {authStatus?.initialized &&
          !authStatus.authenticated &&
          !inviteToken &&
          !pendingApprovalWait && (
            <section
              className="rounded-3xl p-6 space-y-4"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
              }}
            >
              <div className="flex items-center gap-2">
                <Lock className="h-5 w-5" style={{ color: 'var(--brand)' }} />
                <h2 className="text-lg font-bold">私人家族登入</h2>
              </div>
              <p
                className="text-xs leading-relaxed"
                style={{ color: 'var(--muted)' }}
              >
                無公開註冊頁，僅限受邀家人以 Face ID / Touch ID 登入。登入一次即可於旅程期間保持連線。
              </p>
              <button
                type="button"
                disabled={busy || !clientEnv.supportsWebAuthn}
                onClick={handleLogin}
                className="w-full rounded-xl py-3.5 text-sm font-semibold text-white disabled:opacity-50"
                style={{ background: 'var(--brand)' }}
              >
                使用 Face ID / Touch ID 登入
              </button>

              <button
                type="button"
                onClick={() => setShowRecoveryForm((v) => !v)}
                className="w-full text-center text-xs underline"
                style={{ color: 'var(--muted)' }}
              >
                換新手機？使用離線復原碼重新綁定
              </button>

              {showRecoveryForm && (
                <div
                  className="space-y-2.5 rounded-2xl p-3.5"
                  style={{ background: 'var(--subtle)' }}
                >
                  <input
                    type="text"
                    value={recoveryInput}
                    onChange={(e) => setRecoveryInput(e.target.value)}
                    placeholder="輸入 16 碼復原碼"
                    className="w-full rounded-xl px-3 py-2.5 font-mono text-sm uppercase"
                    style={{
                      background: 'var(--card)',
                      color: 'var(--ink)',
                      border: '1px solid var(--border)',
                    }}
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleRecoveryRedeem}
                    className="w-full rounded-xl py-2.5 text-xs font-semibold text-white"
                    style={{ background: 'var(--brand)' }}
                  >
                    驗證復原碼並綁定新裝置
                  </button>
                </div>
              )}
            </section>
          )}

        {/* Authenticated 4-Tab Workspace */}
        {authStatus?.authenticated && authStatus.user && activeTrip && (
          <>
            {activeTab === 'expenses' && (
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 xl:gap-7 lg:items-start">
                {/* Left Column on iPad/Mac/Desktop: Hero + Quick Actions + Pending */}
                <div className="space-y-5 lg:col-span-5 xl:col-span-4 lg:sticky lg:top-7">
                  {/* Modern Cobalt Hero Balance Card */}
                  <section
                    data-tour="hero-card"
                    className="rounded-3xl p-5 text-white shadow-lg space-y-4"
                    style={{
                      background:
                        'linear-gradient(135deg, var(--hero-from), var(--hero-to))',
                    }}
                  >
                    <div className="flex items-center justify-between text-xs text-white/80">
                      <span>全團累計消費</span>
                      <span className="rounded-full bg-white/15 px-2.5 py-0.5 tabular-nums">
                        1 {activeTrip.defaultForeignCurrency} ≈ NT$
                        {activeTrip.defaultFxRate}
                      </span>
                    </div>
                    <div className="flex items-end justify-between">
                      <span
                        className={`${
                          elderFont ? 'text-4xl' : 'text-3xl'
                        } font-bold tracking-tight tabular-nums`}
                      >
                        {formatTwd(settlement?.totalGroupSpendBase ?? 0)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {pendingExpenses.length > 0 && (
                          <span className="rounded-full bg-white/20 px-2.5 py-1 text-xs font-semibold">
                            {pendingExpenses.length} 筆待補齊
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setSettleInitialSubView('review');
                            setActiveTab('settle');
                          }}
                          className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-white/25"
                        >
                          <BarChart3 className="h-3.5 w-3.5" />
                          花費回顧
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center justify-between border-t border-white/15 pt-3 text-xs text-white/90 tabular-nums">
                      <span>
                        我已代墊 {formatTwd(myBalance?.totalPaidBase ?? 0)}
                      </span>
                      <span
                        className={
                          (myBalance?.netBalanceBase ?? 0) >= 0
                            ? 'font-semibold text-emerald-200'
                            : 'font-semibold text-rose-200'
                        }
                      >
                        {(myBalance?.netBalanceBase ?? 0) >= 0
                          ? `應收 +${formatTwd(myBalance?.netBalanceBase ?? 0)}`
                          : `應付 ${formatTwd(Math.abs(myBalance?.netBalanceBase ?? 0))}`}
                      </span>
                    </div>
                  </section>

                  {/* Airy 3 Quick Action Buttons */}
                  <section
                    data-tour="quick-actions"
                    className="grid grid-cols-3 gap-3"
                  >
                    <button
                      type="button"
                      onClick={() => setReceiptCaptureOpen(true)}
                      className="flex flex-col items-center gap-1.5 rounded-2xl py-3.5 text-center"
                      style={{
                        background: 'var(--card)',
                        color: 'var(--ink)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <Camera
                        className="h-5 w-5"
                        style={{ color: 'var(--brand)' }}
                      />
                      <span className="text-xs font-semibold">拍收據</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setQuickTextOpen(true)}
                      className="flex flex-col items-center gap-1.5 rounded-2xl py-3.5 text-center"
                      style={{
                        background: 'var(--card)',
                        color: 'var(--ink)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <PenLine
                        className="h-5 w-5"
                        style={{ color: 'var(--brand)' }}
                      />
                      <span className="text-xs font-semibold">一句話快記</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingExpense(null);
                        setPrefillDraft(null);
                        setExpenseModalOpen(true);
                      }}
                      className="flex flex-col items-center gap-1.5 rounded-2xl py-3.5 text-center text-white shadow-sm"
                      style={{ background: 'var(--brand)' }}
                    >
                      <Plus className="h-5 w-5" />
                      <span className="text-xs font-semibold">新增消費</span>
                    </button>
                  </section>

                  {/* Pending Split Section */}
                  {pendingExpenses.length > 0 && (
                    <section className="space-y-2.5">
                      <div
                        className="flex items-center gap-1.5 text-xs font-semibold"
                        style={{ color: 'var(--warn)' }}
                      >
                        <Clock className="h-3.5 w-3.5" />
                        <span>待補齊 · 未填完會自動置頂</span>
                      </div>
                      <div className="space-y-2">
                        {pendingExpenses.map((exp) => (
                          <SwipeableExpenseRow
                            key={exp.id}
                            expense={exp}
                            currentUserId={authStatus.user!.id}
                            memberNameMap={memberNameMap}
                            memberAvatarMap={memberAvatarMap}
                            elderFont={elderFont}
                            variant="pending"
                            onOpen={() => setDetailExpense(exp)}
                            onTogglePin={() => void handleTogglePinExpense(exp)}
                            onDelete={() => void handleDeleteExpenseRow(exp)}
                          />
                        ))}
                      </div>
                    </section>
                  )}
                </div>

                {/* Right Column on iPad/Mac/Desktop: Grouped Clean Expense List */}
                <section
                  data-tour="expense-list"
                  className="space-y-2.5 lg:col-span-7 xl:col-span-8"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <h3
                      className="font-semibold"
                      style={{ color: 'var(--muted)' }}
                    >
                      消費明細 · 右滑釘選、左滑刪除
                    </h3>
                  </div>

                  {regularExpenses.length === 0 ? (
                    <div
                      className="rounded-2xl p-7 text-center text-sm"
                      style={{
                        background: 'var(--card)',
                        border: '1px solid var(--border)',
                        color: 'var(--muted)',
                      }}
                    >
                      尚無已分帳紀錄，點擊上方「新增消費」開始記帳。
                    </div>
                  ) : (
                    <div
                      className="rounded-2xl divide-y overflow-hidden"
                      style={{
                        background: 'var(--card)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      {regularExpenses.map((exp) => (
                        <SwipeableExpenseRow
                          key={exp.id}
                          expense={exp}
                          currentUserId={authStatus.user!.id}
                          memberNameMap={memberNameMap}
                          memberAvatarMap={memberAvatarMap}
                          elderFont={elderFont}
                          variant="regular"
                          onOpen={() => setDetailExpense(exp)}
                          onTogglePin={() => void handleTogglePinExpense(exp)}
                          onDelete={() => void handleDeleteExpenseRow(exp)}
                        />
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}

            {activeTab === 'ai' && (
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
                  key={aiInitialSubMode}
                  trip={activeTrip}
                  elderFont={elderFont}
                  initialSubMode={aiInitialSubMode}
                  onTripUpdated={refreshAuthAndTrips}
                  onOpenDrafts={(drafts, label) =>
                    openParsedDrafts(drafts, label)
                  }
                  onNotify={setNotice}
                  onInputFocusChange={handleKeyboardFocusChange}
                />
              </Suspense>
            )}

            {activeTab === 'settle' && (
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
                  onModeChange={async (mode) => {
                    setSettleMode(mode);
                    await refreshTripData(activeTrip.id, mode);
                  }}
                  onRefresh={() => refreshTripData(activeTrip.id)}
                  onNotify={setNotice}
                  onGoToExpenses={() => setActiveTab('expenses')}
                  onSelectExpense={(exp) => setDetailExpense(exp)}
                />
              </Suspense>
            )}

            {activeTab === 'family' && (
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
                  isGlobalOwner={authStatus.user.isOwner}
                  members={members}
                  currentUserId={authStatus.user.id}
                  stepUpActive={Boolean(authStatus.stepUpActive)}
                  elderFont={elderFont}
                  onSelectTrip={(tripId) => {
                    setActiveTripId(tripId);
                    setActiveTab('expenses');
                  }}
                  onOpenCreateTrip={() => setCreateTripOpen(true)}
                  onStartTour={startTourReplay}
                  onCreateInvite={handleCreateInvite}
                  onMemberAction={handleMemberAction}
                  onPurgeReceipts={handlePurgeReceipts}
                  latestInvite={latestInvite}
                  syncPrefs={syncPrefs}
                  onChangeSyncPrefs={updateSyncPrefs}
                  onTripUpdated={async () => {
                    markSelfMutation();
                    await refreshAuthAndTrips();
                    await refreshTripData(activeTrip.id);
                  }}
                  onNotify={setNotice}
                  busy={busy}
                />
              </Suspense>
            )}
          </>
        )}
        </div>
      </div>

      {/* iPhone Floating Pill Bottom 4-Tab Bar (Hidden on iPad & Mac) */}
      {isAuthedShell && !keyboardFocused && (
        <div className="safe-bottom-nav pointer-events-none fixed inset-x-0 bottom-0 z-40 px-4 pt-2 md:hidden">
          <nav
            className="pointer-events-auto mx-auto grid max-w-md grid-cols-4 rounded-3xl px-2 py-2 shadow-lg backdrop-blur-md"
            style={{
              background: 'var(--nav)',
              border: '1px solid var(--border)',
            }}
          >
            {navItems.map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  data-tour={`nav-${id}`}
                  onClick={() => setActiveTab(id)}
                  className="flex flex-col items-center gap-1 text-xs font-semibold transition"
                  style={{ color: active ? 'var(--brand)' : 'var(--muted)' }}
                >
                  <span
                    className="flex h-8 w-12 items-center justify-center rounded-full transition"
                    style={{
                      background: active ? 'var(--brand-soft)' : 'transparent',
                    }}
                  >
                    <Icon className="h-5 w-5" />
                  </span>
                  <span>{id === 'ai' ? 'AI' : label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      )}

      {/* Spotlight Guided Onboarding Tour */}
      {isAuthedShell && (
        <OnboardingTour open={tourOpen} onClose={finishTour} />
      )}

      {/* Lazy-Loaded Modals */}
      <Suspense fallback={null}>
        {/* Avatar Picker Modal (Owner Init, Invite Join, or Self Profile) */}
        {avatarPickerMode && (
          <AvatarPickerModal
            title="選擇專屬頭像"
            displayName={
              avatarPickerMode === 'owner_init'
                ? ownerName || '我'
                : avatarPickerMode === 'invite'
                  ? inviteDisplayName || '我'
                  : authStatus?.user?.displayName || '我'
            }
            userId={
              avatarPickerMode === 'self' ? authStatus?.user?.id : undefined
            }
            initialAvatar={
              avatarPickerMode === 'owner_init'
                ? ownerAvatar
                : avatarPickerMode === 'invite'
                  ? inviteAvatar
                  : authStatus?.user?.avatar || ''
            }
            saving={savingSelfAvatar}
            onClose={() => setAvatarPickerMode(null)}
            onSave={async (nextAvatar) => {
              if (avatarPickerMode === 'owner_init') {
                setOwnerAvatar(nextAvatar);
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

        {/* Create New Ledger Modal (Pre-configured before entering main screen) */}
        {createTripOpen && authStatus?.user?.isOwner && (
          <CreateTripModal
            onClose={() => setCreateTripOpen(false)}
            onCreated={async (newTripId, newTripName) => {
              await refreshAuthAndTrips();
              setActiveTripId(newTripId);
              setActiveTab('expenses');
              setNotice(`已建立新帳本「${newTripName}」`);
            }}
          />
        )}

        {/* In-Place Receipt Capture Modal (No Tab Switching!) */}
        {receiptCaptureOpen && activeTrip && (
          <ReceiptCaptureModal
            trip={activeTrip}
            onClose={() => setReceiptCaptureOpen(false)}
            onNotify={setNotice}
            onReadyDrafts={(drafts, label) => {
              setReceiptCaptureOpen(false);
              openParsedDrafts(drafts, label);
            }}
          />
        )}

        {/* Batch Multi-Expense Drafts Review Modal */}
        {batchDrafts &&
          batchDrafts.length > 0 &&
          !expenseModalOpen &&
          activeTrip &&
          authStatus?.user && (
            <BatchDraftsModal
              trip={activeTrip}
              members={members}
              currentUserId={authStatus.user.id}
              drafts={batchDrafts}
              sourceLabel={batchSourceLabel}
              onClose={() => {
                setBatchDrafts(null);
                setBatchSourceLabel(undefined);
                setEditingBatchIndex(null);
              }}
              onEditOne={(draft, idx) => {
                setEditingExpense(null);
                setEditingBatchIndex(idx);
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
      </Suspense>

      {/* Clean Minimalist Quick Natural-Language Expense Modal (Text OR Voice, Single OR Multi) */}
      {quickTextOpen && activeTrip && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
          onClick={closeQuickEntryModal}
        >
          <div
            className="w-full max-w-md rounded-t-3xl p-5 shadow-2xl space-y-4 sm:rounded-3xl"
            style={{
              background: 'var(--card)',
              color: 'var(--ink)',
              border: '1px solid var(--border)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles
                  className="h-5 w-5"
                  style={{ color: 'var(--brand)' }}
                />
                <div>
                  <h2 className="text-base font-bold">一句話快記</h2>
                  <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                    打字或語音說出誰付、金額與誰分 · 一次多筆也行
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeQuickEntryModal}
                className="rounded-full p-1.5"
                style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div
              className="rounded-2xl p-3 space-y-2"
              style={{
                background: 'var(--subtle)',
                border: '1px solid var(--border)',
              }}
            >
              <textarea
                rows={3}
                value={quickTextInput}
                disabled={quickTextBusy || quickRecording}
                onChange={(e) => setQuickTextInput(e.target.value)}
                placeholder={
                  quickRecording
                    ? '正在聽你說話，說完再點一次停止鍵…'
                    : activeTrip.targetLanguage === 'ko'
                      ? '例：明洞烤肉爸爸刷 112000 韓元，阿嬤沒吃；咖啡廳 18000 韓元平分'
                      : '例：一蘭拉麵爸爸刷 9800 日幣，阿嬤沒吃；星巴克 1200 日幣平分'
                }
                className="w-full resize-none bg-transparent text-sm leading-relaxed focus:outline-none disabled:opacity-60"
                style={{ color: 'var(--ink)' }}
              />
              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={quickTextBusy || quickRecording}
                  onClick={() =>
                    setQuickTextInput(
                      activeTrip.targetLanguage === 'ko'
                        ? '明洞烤肉爸爸刷 112000 韓元，阿嬤沒吃；咖啡廳我先付 18000 韓元大家平分'
                        : '一蘭拉麵爸爸刷 9800 日幣，阿嬤沒吃；星巴克我先付 1200 日幣大家平分'
                    )
                  }
                  className="text-[11px] font-medium transition hover:opacity-80 disabled:opacity-40"
                  style={{ color: 'var(--brand)' }}
                >
                  填入範例試試
                </button>
                {quickTextInput.trim() && !quickTextBusy && (
                  <button
                    type="button"
                    onClick={() => setQuickTextInput('')}
                    className="text-[11px]"
                    style={{ color: 'var(--muted)' }}
                  >
                    清除
                  </button>
                )}
              </div>
            </div>

            {quickTextBusy && (
              <AiThinkingIndicator
                steps={[
                  'AI 正在理解你的消費內容…',
                  '自動辨識誰付錢與分攤對象…',
                  '整理金額與分類草稿中…',
                ]}
              />
            )}

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={quickTextBusy}
                onClick={() => void handleToggleQuickVoiceRecord()}
                className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-2xl px-4 text-sm font-semibold transition disabled:opacity-45"
                style={
                  quickRecording
                    ? { background: 'var(--danger)', color: '#ffffff' }
                    : {
                        background: 'var(--subtle)',
                        color: 'var(--ink)',
                        border: '1px solid var(--border)',
                      }
                }
              >
                {quickRecording ? (
                  <>
                    <Square className="h-4 w-4 fill-current" />
                    <span className="tabular-nums">
                      0:{String(quickRecordSeconds).padStart(2, '0')} 停止
                    </span>
                  </>
                ) : (
                  <>
                    <Mic className="h-4 w-4" style={{ color: 'var(--brand)' }} />
                    <span>語音</span>
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={quickTextBusy || quickRecording || !quickTextInput.trim()}
                onClick={handleQuickTextParse}
                className="inline-flex h-12 flex-1 items-center justify-center gap-1.5 rounded-2xl text-sm font-semibold text-white disabled:opacity-45"
                style={{ background: 'var(--brand)' }}
              >
                {quickTextBusy ? (
                  <AiThinkingIndicator compact steps={['AI 解析中…']} />
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    <span>解析成草稿</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lazy-Loaded Expense Detail & Add/Edit Modals */}
      <Suspense fallback={null}>
        {detailExpense && authStatus?.user && (
          <ExpenseDetailModal
            expense={detailExpense}
            members={members}
            currentUserId={authStatus.user.id}
            onClose={() => setDetailExpense(null)}
            onEdit={() => {
              const target = detailExpense;
              setDetailExpense(null);
              setEditingExpense(target);
              setPrefillDraft(null);
              setExpenseModalOpen(true);
            }}
          />
        )}

        {expenseModalOpen && activeTrip && authStatus?.user && (
          <ExpenseModal
            trip={activeTrip}
            members={members}
            currentUserId={authStatus.user.id}
            editingExpense={editingExpense}
            prefillDraft={prefillDraft}
            onClose={() => {
              setExpenseModalOpen(false);
              setEditingExpense(null);
              setPrefillDraft(null);
              setEditingBatchIndex(null);
            }}
            onSaved={async () => {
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
              setNotice(
                editingExpense ? '已更新帳目並重新計算結算' : '已新增消費紀錄'
              );
            }}
          />
        )}
      </Suspense>
    </div>
  );
}
