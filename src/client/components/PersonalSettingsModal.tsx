import { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import QRCode from 'qrcode';
import {
  Bell,
  BellOff,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  Crown,
  HelpCircle,
  KeyRound,
  Lock,
  LogOut,
  Monitor,
  Moon,
  Palette,
  QrCode,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Trash2,
  Type,
  Wrench,
  X,
} from 'lucide-react';
import {
  ACCENT_THEMES,
  applyAccentTheme,
  getStoredAccentTheme,
  type AccentThemeId,
} from '../lib/accent-theme';
import { getInFlightDeviceLabelRefresh } from '../lib/device-label-refresh';
import { detectDetailedDeviceLabel } from '../lib/env-detect';
import { APPLE_EASE, RAIL_SPRING } from '../lib/motion';
import { useEdgeSwipeBack } from '../lib/useEdgeSwipeBack';
import { useSheetSwipeDismiss } from '../lib/useSheetSwipeDismiss';
import {
  formatBpsPercent,
  formatShortVersionId,
  normalizeTrimmedNumericText,
  type AuthStatus,
  type BackgroundSyncPrefs,
  type TripDetail,
} from '../types';
import { AppleSwitch } from './AppleSwitch';
import { ConfirmDialog } from './ConfirmDialog';
import { MemberAvatar } from './MemberAvatar';
import {
  clearPersonalAiCache,
  PersonalAiPanel,
  prefetchPersonalAiData,
} from './PersonalAiPanel';
import { ServicePausedCard } from './ServicePausedCard';

export type PersonalSettingsSection =
  | 'theme_color'
  | 'personal_ai'
  | 'devices'
  | 'passkeys'
  | 'my_card'
  | 'sync';

type SettingsView =
  | 'root'
  | 'appearance'
  | 'my_card'
  | 'personal_ai'
  | 'devices'
  | 'delete_account'
  | 'admin_console';

function mapInitialSectionToView(
  section: PersonalSettingsSection | null | undefined
): SettingsView {
  switch (section) {
    case 'theme_color':
      return 'appearance';
    case 'my_card':
      return 'my_card';
    case 'personal_ai':
      return 'personal_ai';
    case 'sync':
    case 'devices':
    case 'passkeys':
      return 'devices';
    default:
      return 'root';
  }
}

const VIEW_TITLES: Record<SettingsView, string> = {
  root: '個人設定',
  appearance: '外觀與字體',
  my_card: '跨帳本預設刷卡參數',
  personal_ai: 'AI 金鑰與親友租借',
  devices: '裝置與推播通知',
  delete_account: '刪除帳號',
  admin_console: '系統管理員主控台',
};

type DeviceRecord = {
  id: string;
  device_label: string;
  created_at: string;
  revoked_at: string | null;
  is_primary?: boolean;
};

type SessionRecord = {
  id: string;
  device_label: string;
  created_at: string;
  rotated_at: string;
  expires_at: string;
  is_current: boolean;
  is_primary?: boolean;
};

type PushSubRecord = {
  id: string;
  session_id?: string | null;
  device_label: string;
  created_at: string;
  updated_at: string;
  is_current: boolean;
  can_remove?: boolean;
};

type DevicePushCacheEntry = {
  devices: DeviceRecord[];
  sessions: SessionRecord[];
  currentIsPrimary: boolean;
  maxDevices: number;
  devicesLoaded: boolean;
  pushConfigured: boolean;
  pushVapidKey: string | null;
  pushSubscribed: boolean;
  pushSubCount: number;
  pushSubs: PushSubRecord[];
  pushLoaded: boolean;
  updatedAt: number;
};

const devicePushCache = new Map<string, DevicePushCacheEntry>();
const devicePushPrefetchPromises = new Map<string, Promise<void>>();
const DEVICE_PUSH_PREFETCH_TTL_MS = 30_000;

function isBrowserPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

async function getPushServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!isBrowserPushSupported()) return null;
  try {
    return (
      (await navigator.serviceWorker.getRegistration('/')) ??
      (await navigator.serviceWorker.getRegistration()) ??
      null
    );
  } catch {
    return null;
  }
}

async function ensureActivePushServiceWorker(): Promise<ServiceWorkerRegistration> {
  const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  const readyReg = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<ServiceWorkerRegistration>((resolve) =>
      window.setTimeout(() => resolve(reg), 3500)
    ),
  ]);
  const targetReg = readyReg ?? reg;
  const candidate =
    targetReg.active ?? targetReg.waiting ?? targetReg.installing;
  if (candidate && candidate.state !== 'activated') {
    await new Promise<void>((resolve) => {
      const done = () => {
        candidate.removeEventListener('statechange', onState);
        resolve();
      };
      const onState = () => {
        if (candidate.state === 'activated' || candidate.state === 'redundant') {
          done();
        }
      };
      candidate.addEventListener('statechange', onState);
      window.setTimeout(done, 2500);
    });
  }
  return targetReg;
}

function patchDevicePushCacheForUser(
  userId: string,
  partial: Partial<DevicePushCacheEntry>
): DevicePushCacheEntry {
  const prev = devicePushCache.get(userId) ?? {
    devices: [],
    sessions: [],
    currentIsPrimary: true,
    maxDevices: 2,
    devicesLoaded: false,
    pushConfigured: false,
    pushVapidKey: null,
    pushSubscribed: false,
    pushSubCount: 0,
    pushSubs: [],
    pushLoaded: false,
    updatedAt: 0,
  };
  const next: DevicePushCacheEntry = {
    ...prev,
    ...partial,
    updatedAt: Date.now(),
  };
  devicePushCache.set(userId, next);
  return next;
}

async function fetchDevicesIntoCache(
  userId: string
): Promise<DevicePushCacheEntry | null> {
  try {
    const pendingRefresh = getInFlightDeviceLabelRefresh(userId);
    if (pendingRefresh) {
      await pendingRefresh.catch(() => false);
    }
    const res = await fetch('/api/auth/devices');
    if (!res.ok) return null;
    const data = (await res.json()) as {
      devices?: DeviceRecord[];
      sessions?: SessionRecord[];
      currentIsPrimary?: boolean;
      maxDevices?: number;
    };
    const nextDevices = Array.isArray(data.devices) ? data.devices : undefined;
    const nextSessions = Array.isArray(data.sessions)
      ? data.sessions
      : undefined;
    return patchDevicePushCacheForUser(userId, {
      ...(nextDevices ? { devices: nextDevices } : {}),
      ...(nextSessions ? { sessions: nextSessions } : {}),
      ...(typeof data.currentIsPrimary === 'boolean'
        ? { currentIsPrimary: data.currentIsPrimary }
        : {}),
      ...(typeof data.maxDevices === 'number'
        ? { maxDevices: data.maxDevices }
        : {}),
      devicesLoaded: true,
    });
  } catch {
    return null;
  }
}

async function fetchPushStatusIntoCache(
  userId: string
): Promise<DevicePushCacheEntry | null> {
  try {
    const pendingRefresh = getInFlightDeviceLabelRefresh(userId);
    if (pendingRefresh) {
      await pendingRefresh.catch(() => false);
    }
    const pushSupported = isBrowserPushSupported();
    let currentEndpoint: string | null = null;
    if (pushSupported) {
      const reg = await getPushServiceWorkerRegistration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      currentEndpoint = sub?.endpoint ?? null;
    }
    const query = currentEndpoint
      ? `?endpoint=${encodeURIComponent(currentEndpoint)}`
      : '';
    const res = await fetch(`/api/push/config${query}`);
    if (res.ok) {
      const data = (await res.json()) as {
        configured?: boolean;
        vapidPublicKey?: string | null;
        subscriptionCount?: number;
        currentEndpointSubscribed?: boolean;
        currentIsPrimary?: boolean;
        subscriptions?: PushSubRecord[];
      };
      return patchDevicePushCacheForUser(userId, {
        pushConfigured: Boolean(data.configured),
        pushVapidKey: data.vapidPublicKey ?? null,
        pushSubCount: data.subscriptionCount ?? 0,
        pushSubs: data.subscriptions ?? [],
        pushSubscribed: currentEndpoint
          ? Boolean(data.currentEndpointSubscribed)
          : false,
        pushLoaded: true,
      });
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Idempotently warms device, push config, and personal AI caches in the background
 * before PersonalSettingsModal mounts so opening renders immediately with zero stutter.
 */
export function prefetchPersonalSettingsData(userId: string): void {
  if (!userId || typeof window === 'undefined') return;
  if (devicePushPrefetchPromises.has(userId)) return;

  const existing = devicePushCache.get(userId);
  if (
    existing?.devicesLoaded &&
    existing?.pushLoaded &&
    Date.now() - existing.updatedAt < DEVICE_PUSH_PREFETCH_TTL_MS
  ) {
    return;
  }

  const task = Promise.all([
    fetchDevicesIntoCache(userId),
    fetchPushStatusIntoCache(userId),
    prefetchPersonalAiData(userId),
  ])
    .then(() => undefined)
    .finally(() => {
      devicePushPrefetchPromises.delete(userId);
    });

  devicePushPrefetchPromises.set(userId, task);
}

export function invalidatePersonalDeviceCache(userId: string): void {
  if (!userId) return;
  devicePushCache.delete(userId);
}

type SwipeActionItem = {
  id: string;
  label: string;
  icon: React.ReactNode;
  tone: 'danger' | 'warn';
  disabled?: boolean;
  onClick: () => void;
};

function SwipeableSettingsRow({
  actions,
  children,
}: {
  actions: SwipeActionItem[];
  children: React.ReactNode;
}) {
  const reducedMotion = useReducedMotion();
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);

  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const startOffsetRef = useRef(0);
  const axisRef = useRef<'none' | 'x' | 'y'>('none');
  const didSwipeRef = useRef(false);

  const canSwipe = actions.length > 0;
  const actionWidth = actions.length > 1 ? 148 : 84;
  const snapThreshold = Math.min(44, actionWidth / 2);

  function clamp(val: number) {
    if (val > 0) return 0;
    if (val < -actionWidth) {
      return -actionWidth + (val + actionWidth) * 0.25;
    }
    return val;
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!canSwipe) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, input, label, a')) return;
    startXRef.current = e.clientX;
    startYRef.current = e.clientY;
    startOffsetRef.current = offsetX;
    axisRef.current = 'none';
    didSwipeRef.current = false;
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!canSwipe) return;
    if (e.pointerType === 'mouse' && e.buttons !== 1) return;
    const dx = e.clientX - startXRef.current;
    const dy = e.clientY - startYRef.current;

    if (axisRef.current === 'none') {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.15) {
        axisRef.current = 'x';
        didSwipeRef.current = true;
        setDragging(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore if capture is unavailable
        }
      } else {
        axisRef.current = 'y';
        return;
      }
    }

    if (axisRef.current === 'x') {
      setOffsetX(clamp(startOffsetRef.current + dx));
    }
  }

  function finishDrag(e?: React.PointerEvent<HTMLDivElement>) {
    if (e && e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    if (axisRef.current !== 'x') {
      axisRef.current = 'none';
      return;
    }
    axisRef.current = 'none';
    setDragging(false);
    const keepOpen =
      startOffsetRef.current < -10
        ? offsetX <= startOffsetRef.current + 24
        : offsetX <= -snapThreshold;
    if (keepOpen) {
      setOffsetX(-actionWidth);
    } else {
      setOffsetX(0);
    }
  }

  function handleRowClick() {
    if (didSwipeRef.current) {
      didSwipeRef.current = false;
      return;
    }
    if (offsetX !== 0) {
      setOffsetX(0);
    }
  }

  const revealed = offsetX < -20;

  return (
    <li
      data-swipe-row={canSwipe ? 'true' : undefined}
      className="relative overflow-hidden select-none"
      style={{ borderColor: 'var(--border)' }}
    >
      {canSwipe && (
        <div
          aria-hidden={!revealed}
          className="absolute inset-y-0 right-0 flex overflow-hidden"
          style={{
            width: `${actionWidth}px`,
            opacity: offsetX < 0 ? Math.min(1, Math.abs(offsetX) / 28) : 0,
            pointerEvents: revealed ? 'auto' : 'none',
            transition:
              dragging || reducedMotion ? 'none' : 'opacity 180ms ease-out',
          }}
        >
          {actions.map((action) => (
            <button
              key={action.id}
              type="button"
              tabIndex={revealed ? 0 : -1}
              disabled={action.disabled}
              onClick={() => {
                setOffsetX(0);
                action.onClick();
              }}
              aria-label={action.label}
              className="flex h-full flex-1 flex-col items-center justify-center gap-1 px-1 text-[11px] font-semibold text-white cursor-pointer disabled:opacity-45"
              style={{
                background:
                  action.tone === 'warn'
                    ? 'var(--warn-fill)'
                    : 'var(--danger-fill)',
                color: '#ffffff',
              }}
            >
              {action.icon}
              <span>{action.label}</span>
            </button>
          ))}
        </div>
      )}

      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onClick={handleRowClick}
        className="relative flex items-center justify-between gap-3 bg-white px-4 py-3 touch-pan-y dark:bg-[#1f2430]"
        style={{
          transform: `translate3d(${offsetX}px, 0, 0)`,
          transition:
            dragging || reducedMotion
              ? 'none'
              : 'transform 200ms cubic-bezier(0.32, 0.72, 0, 1)',
        }}
      >
        {children}
      </div>
    </li>
  );
}

const THEME_MODE_LABELS: Record<'system' | 'light' | 'dark', string> = {
  system: '跟隨系統',
  light: '淺色',
  dark: '深色',
};

type ConfirmDialogState = {
  title: string;
  description: string;
  confirmLabel: string;
  confirmTone: 'danger' | 'primary';
  onConfirm: () => Promise<void>;
};

interface Props {
  user: NonNullable<AuthStatus['user']>;
  activeTrip: TripDetail | null;
  workerVersionId?: string | null;
  initialSection?: PersonalSettingsSection | null;
  themeMode?: 'system' | 'light' | 'dark';
  onChangeThemeMode?: (mode: 'system' | 'light' | 'dark') => void;
  elderFont?: boolean;
  onToggleElderFont?: () => void;
  joinChannelPaused: boolean;
  deviceBindPaused: boolean;
  maintenanceMode: boolean;
  loginPaused?: boolean;
  syncPrefs: BackgroundSyncPrefs;
  onChangeSyncPrefs: (next: BackgroundSyncPrefs) => void;
  onToggleJoinChannel: (paused: boolean) => Promise<void>;
  onToggleDeviceBind: (paused: boolean) => Promise<void>;
  onToggleMaintenance: (paused: boolean) => Promise<void>;
  onToggleLoginPaused?: (paused: boolean) => Promise<void>;
  onEnsureStepUp: () => Promise<boolean>;
  onUpdated: () => Promise<void>;
  onAccountDeleted: () => Promise<void>;
  onNotify: (msg: string) => void;
  onOpenAvatarPicker: () => void;
  onClose: () => void;
  onDismissStart?: () => void;
  busy: boolean;
}

export function PersonalSettingsModal({
  user,
  activeTrip,
  workerVersionId = null,
  initialSection = null,
  themeMode,
  onChangeThemeMode,
  elderFont,
  onToggleElderFont,
  joinChannelPaused,
  deviceBindPaused,
  maintenanceMode,
  loginPaused = false,
  syncPrefs,
  onChangeSyncPrefs,
  onToggleJoinChannel,
  onToggleDeviceBind,
  onToggleMaintenance,
  onToggleLoginPaused,
  onEnsureStepUp,
  onUpdated,
  onAccountDeleted,
  onNotify,
  onOpenAvatarPicker,
  onClose,
  onDismissStart,
  busy,
}: Props) {
  const dialogTitleId = useId();
  const elderSwitchId = useId();
  const elderLabelId = useId();
  const cardFeeInputId = useId();
  const cardCashbackInputId = useId();
  const cardSharedSwitchId = useId();
  const cardSharedLabelId = useId();
  const myCardTipPanelId = useId();
  const webPushSwitchId = useId();
  const webPushLabelId = useId();
  const autoSyncSwitchId = useId();
  const autoSyncLabelId = useId();
  const notifyMemberSwitchId = useId();
  const notifyMemberLabelId = useId();
  const notifyNewExpSwitchId = useId();
  const notifyNewExpLabelId = useId();
  const notifyUpdateExpSwitchId = useId();
  const notifyUpdateExpLabelId = useId();
  const notifyPrefsPanelId = useId();
  const passkeysPanelId = useId();
  const deleteAccountPanelId = useId();
  const adminAccessPanelId = useId();
  const adminMaintPanelId = useId();
  const adminJoinSwitchId = useId();
  const adminJoinLabelId = useId();
  const adminBindSwitchId = useId();
  const adminBindLabelId = useId();
  const adminLoginSwitchId = useId();
  const adminLoginLabelId = useId();
  const adminMaintSwitchId = useId();
  const adminMaintLabelId = useId();

  const reducedMotion = useReducedMotion();
  const [isDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 640px)').matches;
  });
  const dialogPanelRef = useRef<HTMLDivElement | null>(null);
  const { sheetRef, backdropRef, dismiss, handleTouchProps } =
    useSheetSwipeDismiss({ onClose, onDismissStart });
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;

  const [activeView, setActiveView] = useState<SettingsView>(() =>
    mapInitialSectionToView(initialSection)
  );
  const [navDir, setNavDir] = useState<1 | -1>(1);
  const [activeDeviceDisclosure, setActiveDeviceDisclosure] = useState<
    'notify' | 'passkeys' | null
  >(() => (initialSection === 'passkeys' ? 'passkeys' : null));
  const [myCardTipExpanded, setMyCardTipExpanded] = useState(false);
  const [deleteAccountExpanded, setDeleteAccountExpanded] = useState(false);
  const [activeAdminSection, setActiveAdminSection] = useState<
    'access' | 'maintenance' | null
  >(null);
  const [accentTheme, setAccentTheme] = useState<AccentThemeId>(getStoredAccentTheme);
  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof document !== 'undefined'
      ? document.documentElement.classList.contains('dark')
      : false
  );
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteAccountError, setDeleteAccountError] = useState<string | null>(null);

  // Unified ConfirmDialog state
  const [confirmState, setConfirmState] = useState<ConfirmDialogState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const confirmOpenRef = useRef(false);
  confirmOpenRef.current = Boolean(confirmState);

  function pushView(next: SettingsView) {
    setNavDir(1);
    setActiveView(next);
    setMyCardTipExpanded(false);
    setDeleteAccountExpanded(false);
    setActiveAdminSection(null);
    if (next === 'devices') {
      void Promise.all([loadMyDevices(), loadPushStatus()]);
    } else if (next === 'delete_account') {
      setDeleteAccountError(null);
    }
  }

  function popToRoot() {
    setNavDir(-1);
    setActiveView('root');
    setMyCardTipExpanded(false);
    setDeleteAccountExpanded(false);
    setActiveAdminSection(null);
  }

  // Track dark mode class changes so theme color swatches match light/dark accurately
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const syncDark = () =>
      setIsDark(document.documentElement.classList.contains('dark'));
    syncDark();
    const observer = new MutationObserver(syncDark);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
    return () => observer.disconnect();
  }, [themeMode]);

  // Sync initialSection if parent opens directly to a specific section
  useEffect(() => {
    setActiveView(mapInitialSectionToView(initialSection));
    if (initialSection === 'passkeys') {
      setActiveDeviceDisclosure('passkeys');
    } else if (initialSection === 'sync' || initialSection === 'devices') {
      setActiveDeviceDisclosure(null);
    }
  }, [initialSection]);

  // Focus sheet on mount & handle Escape cleanly
  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const frame = window.requestAnimationFrame(() => {
      dialogPanelRef.current?.focus({ preventScroll: true });
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !confirmOpenRef.current) {
        e.preventDefault();
        dismissRef.current();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKeyDown);
      previousFocus?.focus?.({ preventScroll: true });
    };
  }, []);

  // Personal Multi-Device Passkey Management + Cached Prefetch for Instant Render
  const cachedDevicePush = devicePushCache.get(user.id);
  const [myDevices, setMyDevices] = useState<DeviceRecord[]>(
    () => cachedDevicePush?.devices ?? []
  );
  const [mySessions, setMySessions] = useState<SessionRecord[]>(
    () => cachedDevicePush?.sessions ?? []
  );
  const [currentIsPrimary, setCurrentIsPrimary] = useState(
    () => cachedDevicePush?.currentIsPrimary ?? true
  );
  const [maxDevices, setMaxDevices] = useState(
    () => cachedDevicePush?.maxDevices ?? 2
  );
  const [devicesLoaded, setDevicesLoaded] = useState(
    () => cachedDevicePush?.devicesLoaded ?? false
  );
  const [devicesBusy, setDevicesBusy] = useState(false);
  const [deviceAddLink, setDeviceAddLink] = useState<{
    url: string;
    expiresAt: string;
  } | null>(null);
  const [deviceAddQr, setDeviceAddQr] = useState<string | null>(null);
  const [deviceAddRemainingSec, setDeviceAddRemainingSec] = useState(0);
  const [deviceAddError, setDeviceAddError] = useState<string | null>(null);
  const deviceQrCardRef = useRef<HTMLDivElement | null>(null);

  // OS-level Web Push Notifications (RFC 8291 + VAPID)
  const [pushConfigured, setPushConfigured] = useState(
    () => cachedDevicePush?.pushConfigured ?? false
  );
  const [pushConfigChecked, setPushConfigChecked] = useState(
    () => cachedDevicePush?.pushLoaded ?? false
  );
  const [pushVapidKey, setPushVapidKey] = useState<string | null>(
    () => cachedDevicePush?.pushVapidKey ?? null
  );
  const [pushSubscribed, setPushSubscribed] = useState(
    () => cachedDevicePush?.pushSubscribed ?? false
  );
  const [pushSubCount, setPushSubCount] = useState(
    () => cachedDevicePush?.pushSubCount ?? 0
  );
  const [pushSubs, setPushSubs] = useState<PushSubRecord[]>(
    () => cachedDevicePush?.pushSubs ?? []
  );
  const [pushBusy, setPushBusy] = useState(false);

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  function syncDevicePushStateFromCache(entry: DevicePushCacheEntry) {
    if (!isMountedRef.current) return;
    setMyDevices(entry.devices);
    setMySessions(entry.sessions);
    setCurrentIsPrimary(entry.currentIsPrimary);
    setMaxDevices(entry.maxDevices);
    setDevicesLoaded(entry.devicesLoaded);
    setPushConfigured(entry.pushConfigured);
    setPushConfigChecked(entry.pushLoaded);
    setPushVapidKey(entry.pushVapidKey);
    setPushSubCount(entry.pushSubCount);
    setPushSubs(entry.pushSubs);
    setPushSubscribed(entry.pushSubscribed);
  }

  const pushSupported = isBrowserPushSupported();
  const [isStandaloneDisplay, setIsStandaloneDisplay] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(display-mode: standalone)').matches ||
        Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
      : false
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(display-mode: standalone)');
    const updateStandalone = () => {
      setIsStandaloneDisplay(
        mq.matches ||
          Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
      );
    };
    updateStandalone();
    mq.addEventListener?.('change', updateStandalone);
    return () => mq.removeEventListener?.('change', updateStandalone);
  }, []);
  const isIosNeedsPwa =
    typeof navigator !== 'undefined' &&
    /iPhone|iPad|iPod/i.test(navigator.userAgent) &&
    !isStandaloneDisplay;

  function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = window.atob(base64);
    const out = new Uint8Array(new ArrayBuffer(raw.length));
    for (let i = 0; i < raw.length; i += 1) {
      out[i] = raw.charCodeAt(i);
    }
    return out;
  }

  async function loadPushStatus() {
    const entry = await fetchPushStatusIntoCache(user.id);
    if (entry && isMountedRef.current) {
      setPushConfigured(entry.pushConfigured);
      setPushConfigChecked(entry.pushLoaded);
      setPushVapidKey(entry.pushVapidKey);
      setPushSubCount(entry.pushSubCount);
      setPushSubs(entry.pushSubs);
      setPushSubscribed(entry.pushSubscribed);
    }
  }

  async function handleDeletePushSub(subId: string) {
    setPushBusy(true);
    try {
      const res = await fetch('/api/push/subscribe', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: subId }),
      });
      if (!res.ok) {
        throw new Error('移除推播裝置失敗');
      }
      await loadPushStatus();
      onNotify('已移除該裝置的推播訂閱');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '移除推播裝置失敗');
    } finally {
      setPushBusy(false);
    }
  }

  async function handleToggleWebPush() {
    if (!pushSupported) {
      onNotify('此瀏覽器不支援系統推播通知');
      return;
    }
    if (isIosNeedsPwa) {
      onNotify('iPhone 請先點底部分享 → 加入主畫面，再從主畫面開啟即可啟用');
      return;
    }
    setPushBusy(true);
    try {
      if (pushSubscribed) {
        const reg = await getPushServiceWorkerRegistration();
        const sub = reg ? await reg.pushManager.getSubscription() : null;
        const endpoint = sub?.endpoint;
        if (sub) await sub.unsubscribe();
        const res = await fetch('/api/push/subscribe', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint }),
        });
        const data = (await res.json()) as { subscriptionCount?: number };
        setPushSubscribed(false);
        if (typeof data.subscriptionCount === 'number') {
          setPushSubCount(data.subscriptionCount);
        }
        await Promise.all([loadPushStatus(), loadMyDevices()]);
        onNotify('已停用此裝置的系統推播通知');
        return;
      }

      // Request OS notification permission immediately inside the synchronous user gesture
      const currentPerm = Notification.permission;
      const perm =
        currentPerm === 'granted'
          ? 'granted'
          : await Notification.requestPermission();
      if (perm !== 'granted') {
        throw new Error('尚未允許通知權限，請至瀏覽器或系統設定開啟');
      }

      let activeConfigured = pushConfigured;
      let activeVapidKey = pushVapidKey;
      if (!activeConfigured || !activeVapidKey) {
        const fresh = await fetchPushStatusIntoCache(user.id);
        if (fresh && isMountedRef.current) {
          syncDevicePushStateFromCache(fresh);
        }
        activeConfigured = fresh?.pushConfigured ?? false;
        activeVapidKey = fresh?.pushVapidKey ?? null;
      }
      if (!activeConfigured || !activeVapidKey) {
        throw new Error('伺服器尚未完成推播通知設定');
      }

      const reg = await ensureActivePushServiceWorker();
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        try {
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(activeVapidKey),
          });
        } catch (subErr) {
          // Recover cleanly if a stale browser subscription had a mismatched applicationServerKey
          const existing = await reg.pushManager.getSubscription();
          if (existing) {
            await existing.unsubscribe().catch(() => false);
          }
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(activeVapidKey),
          });
          void subErr;
        }
      }
      const subJson = sub.toJSON();
      const detailedDeviceLabel = await detectDetailedDeviceLabel();
      const res = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint: sub.endpoint,
          keys: subJson.keys,
          deviceLabel: detailedDeviceLabel,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        subscriptionCount?: number;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '啟用系統推播失敗');
      }
      setPushSubscribed(true);
      if (typeof data.subscriptionCount === 'number') {
        setPushSubCount(data.subscriptionCount);
      }
      await Promise.all([loadPushStatus(), loadMyDevices()]);
      onNotify('已開啟此裝置的系統推播通知');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '操作推播通知失敗');
    } finally {
      setPushBusy(false);
    }
  }

  async function handleSendTestPush() {
    setPushBusy(true);
    try {
      const res = await fetch('/api/push/test', { method: 'POST' });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '測試推播發送失敗');
      }
      onNotify('已發送測試推播，請查看裝置通知列');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '測試推播發送失敗');
    } finally {
      setPushBusy(false);
    }
  }

  async function loadMyDevices() {
    const entry = await fetchDevicesIntoCache(user.id);
    if (entry && isMountedRef.current) {
      setMyDevices(entry.devices);
      setMySessions(entry.sessions);
      setCurrentIsPrimary(entry.currentIsPrimary);
      setMaxDevices(entry.maxDevices);
      setDevicesLoaded(entry.devicesLoaded);
    }
  }

  // Keep sheet entrance animation at uninterrupted 120fps: reuse warm prefetched cache
  // immediately, and defer cold background fetches by 160ms (cleaned up on unmount).
  useEffect(() => {
    const cached = devicePushCache.get(user.id);
    if (cached) {
      syncDevicePushStateFromCache(cached);
    }
    const isWarmAndFresh = Boolean(
      cached?.devicesLoaded &&
        cached?.pushLoaded &&
        Date.now() - cached.updatedAt < DEVICE_PUSH_PREFETCH_TTL_MS
    );
    if (isWarmAndFresh) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      const latestBeforeFetch = devicePushCache.get(user.id);
      if (latestBeforeFetch) {
        syncDevicePushStateFromCache(latestBeforeFetch);
        if (
          latestBeforeFetch.devicesLoaded &&
          latestBeforeFetch.pushLoaded &&
          Date.now() - latestBeforeFetch.updatedAt < DEVICE_PUSH_PREFETCH_TTL_MS
        ) {
          return;
        }
      }
      const inFlight = devicePushPrefetchPromises.get(user.id);
      if (inFlight) {
        void inFlight.then(() => {
          if (cancelled) return;
          const latest = devicePushCache.get(user.id);
          if (latest) syncDevicePushStateFromCache(latest);
        });
        return;
      }
      void Promise.all([
        loadMyDevices(),
        loadPushStatus(),
        prefetchPersonalAiData(user.id),
      ]);
    }, 160);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.id]);

  useEffect(() => {
    const onRefreshVisible = () => {
      if (document.visibilityState === 'visible') {
        void loadPushStatus();
        void loadMyDevices();
      }
    };
    document.addEventListener('visibilitychange', onRefreshVisible);
    window.addEventListener('focus', onRefreshVisible);
    return () => {
      document.removeEventListener('visibilitychange', onRefreshVisible);
      window.removeEventListener('focus', onRefreshVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.id]);

  useEffect(() => {
    if (deviceBindPaused && deviceAddLink) {
      setDeviceAddLink(null);
    }
  }, [deviceBindPaused, deviceAddLink]);

  useEffect(() => {
    if (!deviceAddLink) {
      setDeviceAddQr(null);
      setDeviceAddRemainingSec(0);
      return;
    }
    let active = true;
    QRCode.toDataURL(deviceAddLink.url, {
      width: 220,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((dataUrl) => {
        if (active) setDeviceAddQr(dataUrl);
      })
      .catch(() => {
        if (active) setDeviceAddQr(null);
      });
    const calcRem = () =>
      Math.max(
        0,
        Math.ceil((Date.parse(deviceAddLink.expiresAt) - Date.now()) / 1000)
      );
    setDeviceAddRemainingSec(calcRem());
    const timer = window.setInterval(() => {
      const rem = calcRem();
      setDeviceAddRemainingSec(rem);
      if (rem <= 0) {
        setDeviceAddLink(null);
        onNotify('新增裝置 QR Code 已過期');
      }
    }, 500);
    const pollTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadMyDevices();
      }
    }, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.clearInterval(pollTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceAddLink]);

  const activeMyDevices = myDevices
    .filter((d) => d.revoked_at === null)
    .sort((a, b) => Number(Boolean(b.is_primary)) - Number(Boolean(a.is_primary)));

  async function handleCreateMyDeviceLink() {
    setDevicesBusy(true);
    setDeviceAddError(null);
    try {
      await onEnsureStepUp();
      const res = await fetch('/api/auth/devices/add-link', {
        method: 'POST',
      });
      const data = (await res.json()) as {
        inviteUrl?: string;
        expiresAt?: string;
        error?: string;
      };
      if (!res.ok || !data.inviteUrl || !data.expiresAt) {
        throw new Error(data.error || '無法產生新增裝置 QR Code');
      }
      setDeviceAddLink({ url: data.inviteUrl, expiresAt: data.expiresAt });
      setActiveDeviceDisclosure('passkeys');
      onNotify('已產生 30 秒一次性新增裝置 QR Code');
      window.setTimeout(() => {
        deviceQrCardRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
        });
      }, 120);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '操作失敗';
      setDeviceAddError(msg);
      onNotify(msg);
    } finally {
      setDevicesBusy(false);
    }
  }

  async function handleRevokeMyDevice(credentialId: string) {
    setDevicesBusy(true);
    try {
      await onEnsureStepUp();
      const res = await fetch(
        `/api/auth/devices/${encodeURIComponent(credentialId)}`,
        { method: 'DELETE' }
      );
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '撤銷裝置失敗');
      }
      await loadMyDevices();
      onNotify('已撤銷該裝置的 Passkey');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '撤銷失敗');
    } finally {
      setDevicesBusy(false);
    }
  }

  const [gateCopyBusy, setGateCopyBusy] = useState(false);
  const [gateQrBusy, setGateQrBusy] = useState(false);
  const [gateEntryData, setGateEntryData] = useState<{
    url: string;
    configured: boolean;
  } | null>(null);
  const [gateEntryQr, setGateEntryQr] = useState<string | null>(null);
  const [gateEntryQrOpen, setGateEntryQrOpen] = useState(false);

  const entryLinkUnavailable = joinChannelPaused && Boolean(loginPaused);

  useEffect(() => {
    if (entryLinkUnavailable) {
      setGateEntryData(null);
      setGateEntryQr(null);
      setGateEntryQrOpen(false);
    }
  }, [entryLinkUnavailable]);

  async function fetchGateEntryLink(): Promise<{
    url: string;
    configured: boolean;
  } | null> {
    if (gateEntryData) return gateEntryData;
    const ok = await onEnsureStepUp();
    if (!ok) return null;
    const res = await fetch('/api/admin/gate-link');
    const data = (await res.json()) as {
      configured?: boolean;
      gateUrl?: string;
      error?: string;
    };
    if (!res.ok || !data.gateUrl) {
      throw new Error(data.error || '無法取得入口連結');
    }
    const next = { url: data.gateUrl, configured: Boolean(data.configured) };
    setGateEntryData(next);
    return next;
  }

  async function handleCopyGateEntryLink() {
    setGateCopyBusy(true);
    try {
      const entry = await fetchGateEntryLink();
      if (!entry) return;
      await navigator.clipboard.writeText(entry.url);
      onNotify(
        entry.configured
          ? joinChannelPaused
            ? '已複製專屬登入入口連結'
            : '已複製專屬入口連結'
          : '已複製網站入口連結'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '複製入口連結失敗');
    } finally {
      setGateCopyBusy(false);
    }
  }

  async function handleToggleGateEntryQr() {
    if (gateEntryQrOpen) {
      setGateEntryQrOpen(false);
      return;
    }
    setGateQrBusy(true);
    try {
      const entry = await fetchGateEntryLink();
      if (!entry) return;
      const qrDataUrl =
        gateEntryQr ??
        (await QRCode.toDataURL(entry.url, {
          width: 240,
          margin: 1,
          color: { dark: '#0f172a', light: '#ffffff' },
        }));
      setGateEntryQr(qrDataUrl);
      setGateEntryQrOpen(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '無法產生入口 QR Code');
    } finally {
      setGateQrBusy(false);
    }
  }

  async function handleRevokeSession(sessionId: string) {
    setDevicesBusy(true);
    try {
      await onEnsureStepUp();
      const res = await fetch(
        `/api/auth/sessions/${encodeURIComponent(sessionId)}`,
        { method: 'DELETE' }
      );
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '遠端登出失敗');
      }
      await Promise.all([loadMyDevices(), loadPushStatus()]);
      onNotify('已將該裝置登出');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '遠端登出失敗');
    } finally {
      setDevicesBusy(false);
    }
  }

  // Cross-trip Personal Card Prefs
  const fallbackFxFeeBps = activeTrip?.defaultFxFeeBps ?? 150;
  const fallbackCashbackBps = activeTrip?.defaultCashbackBps ?? 0;

  const [myFxFeePct, setMyFxFeePct] = useState<string>(() =>
    user.personalFxFeeBps !== null && user.personalFxFeeBps !== undefined
      ? formatBpsPercent(user.personalFxFeeBps)
      : ''
  );
  const [myCashbackPct, setMyCashbackPct] = useState<string>(() =>
    user.personalCashbackBps !== null && user.personalCashbackBps !== undefined
      ? formatBpsPercent(user.personalCashbackBps)
      : ''
  );
  const [myCashbackShared, setMyCashbackShared] = useState<boolean>(
    () => user.personalCashbackShared ?? false
  );
  const [savingMyCard, setSavingMyCard] = useState(false);

  useEffect(() => {
    setMyFxFeePct(
      user.personalFxFeeBps !== null && user.personalFxFeeBps !== undefined
        ? formatBpsPercent(user.personalFxFeeBps)
        : ''
    );
    setMyCashbackPct(
      user.personalCashbackBps !== null && user.personalCashbackBps !== undefined
        ? formatBpsPercent(user.personalCashbackBps)
        : ''
    );
    setMyCashbackShared(user.personalCashbackShared ?? false);
  }, [user.personalFxFeeBps, user.personalCashbackBps, user.personalCashbackShared]);

  async function handleSaveMyCardPrefs(resetToDefault = false) {
    setSavingMyCard(true);
    try {
      const nextFeeBps = resetToDefault
        ? null
        : myFxFeePct.trim() === ''
          ? null
          : Math.max(0, Math.round(Number(myFxFeePct) * 100));
      const nextCashbackBps = resetToDefault
        ? null
        : myCashbackPct.trim() === ''
          ? null
          : Math.max(0, Math.round(Number(myCashbackPct) * 100));
      const res = await fetch('/api/auth/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          personalFxFeeBps: nextFeeBps,
          personalCashbackBps: nextCashbackBps,
          personalCashbackShared: resetToDefault ? null : myCashbackShared,
        }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error || '更新個人刷卡預設失敗');
      }
      await onUpdated();
      popToRoot();
      onNotify(
        resetToDefault
          ? '已恢復跟隨各帳本預設手續費與回饋'
          : '已儲存跨帳本個人刷卡預設，新帳本將自動套用'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '儲存失敗');
    } finally {
      setSavingMyCard(false);
    }
  }

  async function handleDeleteAccount() {
    setDeletingAccount(true);
    setDeleteAccountError(null);
    try {
      const ok = await onEnsureStepUp();
      if (!ok) {
        setDeletingAccount(false);
        return;
      }
      const res = await fetch('/api/auth/account', {
        method: 'DELETE',
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '刪除帳號失敗');
      }
      devicePushCache.delete(user.id);
      devicePushPrefetchPromises.delete(user.id);
      clearPersonalAiCache(user.id);
      setConfirmState(null);
      await onAccountDeleted();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '刪除帳號失敗';
      setDeleteAccountError(msg);
      onNotify(msg);
    } finally {
      setDeletingAccount(false);
    }
  }

  async function runConfirmedAction() {
    if (!confirmState) return;
    setConfirmBusy(true);
    try {
      await confirmState.onConfirm();
      setConfirmState(null);
    } finally {
      setConfirmBusy(false);
    }
  }

  const aiStatus = activeTrip?.aiStatus;
  const activeAccentOption =
    ACCENT_THEMES.find((t) => t.id === accentTheme) ?? ACCENT_THEMES[0]!;
  const activeAccentSwatch = isDark
    ? activeAccentOption.swatchDark
    : activeAccentOption.swatch;

  const adminPausedCount =
    (maintenanceMode ? 1 : 0) +
    (joinChannelPaused ? 1 : 0) +
    (deviceBindPaused ? 1 : 0) +
    (loginPaused ? 1 : 0);
  const accessPausedCount =
    (joinChannelPaused ? 1 : 0) +
    (deviceBindPaused ? 1 : 0) +
    (loginPaused ? 1 : 0);
  const accessControlTotal = onToggleLoginPaused ? 3 : 2;
  const hasPersonalCardCustom =
    user.personalFxFeeBps !== null && user.personalFxFeeBps !== undefined
      ? true
      : user.personalCashbackBps !== null &&
          user.personalCashbackBps !== undefined
        ? true
        : Boolean(user.personalCashbackShared);

  const notifyPrefsExpanded = activeDeviceDisclosure === 'notify';
  const passkeysExpanded =
    activeDeviceDisclosure === 'passkeys' || Boolean(deviceAddLink);
  const hasActiveDeviceDisclosure = notifyPrefsExpanded || passkeysExpanded;

  const groupCardClass =
    'rounded-3xl overflow-hidden divide-y divide-[var(--border)] bg-white/95 dark:bg-white/[0.045]';
  const flatCardClass =
    'rounded-3xl bg-white/95 dark:bg-white/[0.045]';

  // Pair logged-in sessions with their bound push subscriptions (Primary first, then Current)
  const matchedPushIds = new Set<string>();
  const sortedSessions = [...mySessions].sort((a, b) => {
    const primaryDiff =
      Number(Boolean(b.is_primary)) - Number(Boolean(a.is_primary));
    if (primaryDiff !== 0) return primaryDiff;
    const currentDiff =
      Number(Boolean(b.is_current)) - Number(Boolean(a.is_current));
    if (currentDiff !== 0) return currentDiff;
    return b.rotated_at.localeCompare(a.rotated_at);
  });
  const boundSessionRows = sortedSessions.map((s) => {
    const matchedPush =
      pushSubs.find(
        (ps) =>
          !matchedPushIds.has(ps.id) &&
          ((ps.session_id && ps.session_id === s.id) ||
            (s.is_current && ps.is_current))
      ) ?? null;
    if (matchedPush) matchedPushIds.add(matchedPush.id);
    return { session: s, matchedPush };
  });
  const unmatchedPushSubs = pushSubs.filter((ps) => !matchedPushIds.has(ps.id));
  const totalBoundDeviceCount =
    boundSessionRows.length + unmatchedPushSubs.length;
  const hasSwipeableBoundDevice =
    currentIsPrimary &&
    (boundSessionRows.some(({ session: s }) => !s.is_current) ||
      unmatchedPushSubs.some((ps) => !ps.is_current));
  const hasRevocablePasskey =
    activeMyDevices.length > 1 &&
    activeMyDevices.some((d) => currentIsPrimary || !d.is_primary);
  const enabledNotifyCount =
    (syncPrefs.notifyNewExpense ? 1 : 0) +
    (syncPrefs.notifyUpdateExpense ? 1 : 0) +
    (syncPrefs.notifyNewMember ? 1 : 0);
  const devicesPushSummary =
    devicesLoaded || mySessions.length > 0
      ? `${pushSubscribed ? '此裝置推播已開' : '未開推播'} · ${mySessions.length} 台裝置`
      : `${pushSubscribed ? '此裝置推播已開' : '未開推播'} · 管理裝置與通行密鑰`;

  const swipePoppedRef = useRef(false);
  const { swipeRef: subViewSwipeRef, swipeBackTouchProps } = useEdgeSwipeBack({
    enabled: activeView !== 'root',
    onBack: () => {
      swipePoppedRef.current = true;
      popToRoot();
    },
    edgeWidthPx: 48,
    allowSurfaceSwipe: true,
  });

  const paneClass =
    'absolute inset-0 overflow-y-auto overflow-x-hidden overscroll-contain px-4 pt-3.5 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] sm:px-5 sm:pb-5';

  const slideVariants = {
    initial: (dir: 1 | -1) =>
      reducedMotion
        ? { opacity: 0 }
        : dir === 1
          ? { x: '100%', opacity: 1, zIndex: 2 }
          : { x: '-22%', opacity: 0.4, zIndex: 1 },
    animate: reducedMotion
      ? { opacity: 1 }
      : { x: '0%', opacity: 1, zIndex: 1 },
    exit: (dir: 1 | -1) => {
      const wasSwipePop = swipePoppedRef.current;
      swipePoppedRef.current = false;
      if (reducedMotion) return { opacity: 0 };
      if (dir === -1 && wasSwipePop) {
        return { opacity: 0, transition: { duration: 0.01 } };
      }
      return dir === 1
        ? { x: '-22%', opacity: 0.4, zIndex: 0 }
        : { x: '100%', opacity: 1, zIndex: 2 };
    },
  };

  const titleVariants = {
    initial: (dir: 1 | -1) =>
      reducedMotion ? { opacity: 0 } : { opacity: 0, x: dir * 14 },
    animate: reducedMotion ? { opacity: 1 } : { opacity: 1, x: 0 },
    exit: (dir: 1 | -1) =>
      reducedMotion ? { opacity: 0 } : { opacity: 0, x: -dir * 14 },
  };

  const navTransition = {
    duration: reducedMotion ? 0.01 : 0.28,
    ease: APPLE_EASE,
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Separate non-motion scrim backdrop owned by useSheetSwipeDismiss */}
      <div
        ref={backdropRef}
        className="absolute inset-x-0 -inset-y-24"
        onClick={(e) => {
          e.stopPropagation();
          dismiss();
        }}
      >
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: reducedMotion ? 0.01 : 0.22, ease: APPLE_EASE }}
          className="h-full w-full apple-sheet-scrim"
        />
      </div>

      {/* Swipe-dismiss transform wrapper */}
      <div
        ref={sheetRef}
        className="relative z-10 flex w-full justify-center will-change-transform sm:max-w-xl"
      >
        <motion.div
          ref={dialogPanelRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-labelledby={dialogTitleId}
          initial={
            reducedMotion
              ? { opacity: 0 }
              : isDesktop
                ? { opacity: 0, scale: 0.96 }
                : { y: '100%' }
          }
          animate={
            reducedMotion
              ? { opacity: 1 }
              : isDesktop
                ? { opacity: 1, scale: 1 }
                : { y: 0 }
          }
          transition={{
            duration: reducedMotion ? 0.01 : 0.28,
            ease: APPLE_EASE,
          }}
          onClick={(e) => e.stopPropagation()}
          className="apple-sheet-elevated apple-bottom-sheet flex h-[82dvh] max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-[28px] border-t outline-none sm:h-[620px] sm:rounded-[28px] sm:border"
          style={{
            background: 'var(--sheet-surface)',
            color: 'var(--ink)',
            borderColor: 'var(--border)',
          }}
        >
          {/* Swipe-down Grabber + Symmetric Animated Navigation Header */}
          <div
            className="shrink-0 border-b px-4 pt-2.5 pb-2.5 sm:px-5 sm:pt-3.5"
            style={{
              background: 'var(--sheet-surface)',
              borderColor: 'var(--border)',
            }}
            {...handleTouchProps}
          >
            <div
              className="flex justify-center pb-2.5 sm:hidden"
              aria-hidden="true"
            >
              <div className="apple-sheet-grabber" />
            </div>

            <div className="grid h-9 grid-cols-[72px_1fr_72px] items-center gap-1">
              <div className="flex items-center justify-start">
                <AnimatePresence initial={false}>
                  {activeView !== 'root' && (
                    <motion.button
                      key="settings-back"
                      type="button"
                      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, x: -8 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, x: -8 }}
                      transition={{
                        duration: reducedMotion ? 0.01 : 0.2,
                        ease: APPLE_EASE,
                      }}
                      onClick={popToRoot}
                      aria-label="返回個人設定主頁"
                      className="relative -ml-1.5 inline-flex h-8 shrink-0 items-center gap-0.5 rounded-xl px-1.5 text-sm font-semibold transition cursor-pointer hover:opacity-80 active:opacity-70 before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                      style={{ color: 'var(--brand-text)' }}
                    >
                      <ChevronLeft className="h-5 w-5" />
                      <span>返回</span>
                    </motion.button>
                  )}
                </AnimatePresence>
              </div>

              <div className="relative flex h-full min-w-0 items-center justify-center overflow-hidden">
                <AnimatePresence mode="popLayout" initial={false} custom={navDir}>
                  <motion.h2
                    key={activeView}
                    id={dialogTitleId}
                    custom={navDir}
                    variants={titleVariants}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    transition={{
                      duration: reducedMotion ? 0.01 : 0.22,
                      ease: APPLE_EASE,
                    }}
                    className="truncate text-center text-[15px] font-bold tracking-tight"
                  >
                    {VIEW_TITLES[activeView]}
                  </motion.h2>
                </AnimatePresence>
              </div>

              <div className="flex items-center justify-end">
                <button
                  type="button"
                  onClick={dismiss}
                  aria-label="關閉"
                  className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:scale-95 cursor-pointer hover:opacity-85 before:content-[''] before:absolute before:-inset-1.5"
                  style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Independently Scrollable Overlapping iOS Push/Pop Stack (supports interactive swipe-back) */}
          <div
            ref={subViewSwipeRef}
            {...swipeBackTouchProps}
            className="relative flex-1 overflow-hidden"
          >
            <AnimatePresence mode="popLayout" initial={false} custom={navDir}>
              {activeView === 'root' && (
                <motion.div
                  key="root"
                  custom={navDir}
                  variants={slideVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  transition={navTransition}
                  className={`${paneClass} space-y-3.5`}
                  style={{ background: 'var(--sheet-surface)' }}
                >
                  {/* Group 1: 個人檔案 */}
                  <section
                    className={`${flatCardClass} flex flex-wrap items-center justify-between gap-3 px-4 py-3`}
                    style={{ border: '1px solid var(--border)' }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <MemberAvatar
                        name={user.displayName}
                        avatar={user.avatar}
                        userId={user.id}
                        size="lg"
                      />
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-base font-bold leading-snug break-words">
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
                          {user.isOwner ? '系統管理員' : '一般帳號'}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={onOpenAvatarPicker}
                      className="btn-soft-brand relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                    >
                      <Camera className="h-3.5 w-3.5" />
                      <span>更換頭像</span>
                    </button>
                  </section>

                  {/* Group 2: 顯示與偏好 */}
                  <div className="space-y-1.5">
                    <p
                      className="px-2 text-xs font-semibold tracking-wide"
                      style={{ color: 'var(--muted)' }}
                    >
                      顯示與偏好
                    </p>
                    <section
                      className={groupCardClass}
                      style={{ border: '1px solid var(--border)' }}
                    >
                      <button
                        type="button"
                        onClick={() => pushView('appearance')}
                        className="flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition cursor-pointer hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                            style={{
                              background: 'var(--brand-soft)',
                              color: 'var(--brand-text)',
                            }}
                          >
                            <Palette className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold">外觀與字體</p>
                            <p
                              className="text-xs leading-snug"
                              style={{ color: 'var(--muted)' }}
                            >
                              {[
                                themeMode ? THEME_MODE_LABELS[themeMode] : null,
                                elderFont !== undefined
                                  ? elderFont
                                    ? '文字加大'
                                    : '標準字體'
                                  : null,
                                activeAccentOption.label,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className="h-4 w-4 rounded-full ring-2 ring-black/10 dark:ring-white/20"
                            style={{ background: activeAccentSwatch }}
                          />
                          <ChevronRight
                            className="h-4 w-4 shrink-0"
                            style={{ color: 'var(--muted)' }}
                          />
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => pushView('my_card')}
                        className="flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition cursor-pointer hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                            style={{
                              background: 'var(--pos-soft)',
                              color: 'var(--pos-text)',
                            }}
                          >
                            <CreditCard className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold">
                              跨帳本預設刷卡參數
                            </p>
                            <p
                              className="text-xs leading-snug tabular-nums"
                              style={{ color: 'var(--muted)' }}
                            >
                              手續費{' '}
                              {formatBpsPercent(
                                user.personalFxFeeBps ?? fallbackFxFeeBps
                              )}
                              % · 回饋{' '}
                              {formatBpsPercent(
                                user.personalCashbackBps ?? fallbackCashbackBps
                              )}
                              %
                            </p>
                          </div>
                        </div>
                        <ChevronRight
                          className="h-4 w-4 shrink-0"
                          style={{ color: 'var(--muted)' }}
                        />
                      </button>
                    </section>
                  </div>

                  {/* Group 3: AI 與裝置安全 */}
                  <div className="space-y-1.5">
                    <p
                      className="px-2 text-xs font-semibold tracking-wide"
                      style={{ color: 'var(--muted)' }}
                    >
                      AI 與裝置安全
                    </p>
                    <section
                      className={groupCardClass}
                      style={{ border: '1px solid var(--border)' }}
                    >
                      <button
                        type="button"
                        onClick={() => pushView('personal_ai')}
                        className="flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition cursor-pointer hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                            style={{
                              background: 'var(--brand-soft)',
                              color: 'var(--brand-text)',
                            }}
                          >
                            <KeyRound className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold">
                              AI 金鑰與親友租借
                            </p>
                            <p
                              className="text-xs leading-snug"
                              style={{ color: 'var(--muted)' }}
                            >
                              {aiStatus?.available
                                ? aiStatus.source === 'grant' &&
                                  aiStatus.lenderName
                                  ? `由 ${aiStatus.lenderName} 暫借 · ${
                                      aiStatus.provider === 'openai'
                                        ? 'OpenAI'
                                        : aiStatus.provider === 'anthropic'
                                          ? 'Claude'
                                          : 'Gemini'
                                    }`
                                  : `個人綁定 · ${
                                      aiStatus.provider === 'openai'
                                        ? 'OpenAI'
                                        : aiStatus.provider === 'anthropic'
                                          ? 'Claude'
                                          : 'Gemini'
                                    }`
                                : '管理個人金鑰或向親友暫借'}
                            </p>
                          </div>
                        </div>
                        <ChevronRight
                          className="h-4 w-4 shrink-0"
                          style={{ color: 'var(--muted)' }}
                        />
                      </button>

                      <button
                        type="button"
                        onClick={() => pushView('devices')}
                        className="flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition cursor-pointer hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                            style={{
                              background: 'var(--brand-soft)',
                              color: 'var(--brand-text)',
                            }}
                          >
                            <Smartphone className="h-4 w-4" />
                            {pushSubscribed && (
                              <span
                                className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-[#1f2430]"
                                style={{ background: 'var(--pos-fill)' }}
                                aria-hidden="true"
                              />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold">
                              裝置與推播通知
                            </p>
                            <p
                              className="text-xs leading-snug tabular-nums"
                              style={{ color: 'var(--muted)' }}
                            >
                              {devicesPushSummary}
                            </p>
                          </div>
                        </div>
                        <ChevronRight
                          className="h-4 w-4 shrink-0"
                          style={{ color: 'var(--muted)' }}
                        />
                      </button>

                      <button
                        type="button"
                        onClick={() => pushView('delete_account')}
                        className="flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition cursor-pointer hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                            style={{
                              background: 'var(--danger-soft)',
                              color: 'var(--danger)',
                            }}
                          >
                            <Trash2 className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <p
                              className="text-sm font-semibold"
                              style={{ color: 'var(--danger)' }}
                            >
                              刪除帳號
                            </p>
                            <p
                              className="text-xs leading-snug"
                              style={{ color: 'var(--muted)' }}
                            >
                              {user.isOwner
                                ? '系統管理員帳號無法自行刪除'
                                : '清除裝置與金鑰並匿名化歷史帳務'}
                            </p>
                          </div>
                        </div>
                        <ChevronRight
                          className="h-4 w-4 shrink-0"
                          style={{ color: 'var(--muted)' }}
                        />
                      </button>
                    </section>
                  </div>

                  {/* Group 5 (Global Initial Owner Only): Isolated Bottom Entry */}
                  {user.isOwner && (
                    <div className="space-y-1.5">
                      <p
                        className="px-2 text-xs font-semibold tracking-wide"
                        style={{ color: 'var(--muted)' }}
                      >
                        系統管理
                      </p>
                      <section
                        className={flatCardClass}
                        style={{ border: '1px solid var(--border)' }}
                      >
                        <button
                          type="button"
                          onClick={() => pushView('admin_console')}
                          className="flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition cursor-pointer hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                              style={{
                                background: maintenanceMode
                                  ? 'var(--danger-soft)'
                                  : 'var(--brand-soft)',
                                color: maintenanceMode
                                  ? 'var(--danger)'
                                  : 'var(--brand-text)',
                              }}
                            >
                              <Wrench className="h-4 w-4" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-semibold">
                                系統管理員主控台
                              </p>
                              <p
                                className="text-xs leading-snug"
                                style={{ color: 'var(--muted)' }}
                              >
                                {maintenanceMode
                                  ? '維護模式已開啟 · 僅管理員可存取'
                                  : adminPausedCount > 0
                                    ? `有 ${adminPausedCount} 項通道處於暫停狀態`
                                    : '管理註冊入口、存取權限與維護模式'}
                              </p>
                            </div>
                          </div>
                          <ChevronRight
                            className="h-4 w-4 shrink-0"
                            style={{ color: 'var(--muted)' }}
                          />
                        </button>
                      </section>
                    </div>
                  )}

                  {/* Subtle Version & Build Footer (Apple Settings style) */}
                  <div
                    className="flex items-center justify-between gap-2 px-2 pt-1 text-[11px] tabular-nums"
                    style={{ color: 'var(--muted)' }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        const buildId =
                          typeof __APP_BUILD_ID__ === 'string' && __APP_BUILD_ID__
                            ? __APP_BUILD_ID__
                            : 'dev';
                        const fullId = (workerVersionId || buildId).trim();
                        if (navigator.clipboard?.writeText) {
                          void navigator.clipboard
                            .writeText(fullId)
                            .then(() =>
                              onNotify(`已複製版本代碼 ${fullId.slice(0, 8)}`)
                            )
                            .catch(() =>
                              onNotify(`目前版本 ${fullId.slice(0, 8)}`)
                            );
                        } else {
                          onNotify(`目前版本 ${fullId.slice(0, 8)}`);
                        }
                      }}
                      className="relative inline-flex items-center gap-1.5 font-mono transition active:opacity-70 cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1"
                      aria-label="複製版本代碼"
                    >
                      <span>
                        版本 {formatShortVersionId(workerVersionId)} · 建置{' '}
                        {typeof __APP_BUILD_ID__ === 'string' && __APP_BUILD_ID__
                          ? __APP_BUILD_ID__
                          : 'dev'}
                      </span>
                      <Copy className="h-3 w-3 opacity-70" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => window.location.reload()}
                      className="relative inline-flex items-center gap-1 font-semibold transition active:opacity-70 cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1.5"
                      style={{ color: 'var(--brand-text, var(--brand))' }}
                    >
                      <RefreshCw className="h-3 w-3" aria-hidden="true" />
                      <span>重新載入</span>
                    </button>
                  </div>
                </motion.div>
              )}

              {/* Sub-view 1: 外觀與字體 (2 Focused Cards: Display + 12-Color Compact Grid) */}
              {activeView === 'appearance' && (
                <motion.div
                  key="appearance"
                  custom={navDir}
                  variants={slideVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  transition={navTransition}
                  className={`${paneClass} space-y-3.5`}
                  style={{ background: 'var(--sheet-surface)' }}
                >
                  {(onChangeThemeMode || onToggleElderFont) && (
                    <section
                      className={groupCardClass}
                      style={{ border: '1px solid var(--border)' }}
                    >
                      {onChangeThemeMode && (
                        <div
                          className="p-4 space-y-2.5"
                          style={{ borderColor: 'var(--border)' }}
                        >
                          <p className="text-sm font-semibold">外觀模式</p>
                          <div
                            role="radiogroup"
                            aria-label="外觀模式"
                            className="grid grid-cols-3 gap-0.5 rounded-[14px] p-[3px]"
                            style={{ background: 'var(--subtle)' }}
                          >
                            {(
                              [
                                { id: 'system', label: '跟隨系統', Icon: Monitor },
                                { id: 'light', label: '淺色', Icon: Sun },
                                { id: 'dark', label: '深色', Icon: Moon },
                              ] as const
                            ).map(({ id, label, Icon }) => {
                              const selected = (themeMode ?? 'system') === id;
                              return (
                                <button
                                  key={id}
                                  type="button"
                                  role="radio"
                                  aria-checked={selected}
                                  onClick={() => onChangeThemeMode(id)}
                                  className="relative inline-flex h-8 items-center justify-center gap-1.5 rounded-[11px] px-2 text-xs font-semibold transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
                                  style={{
                                    color: selected ? 'var(--ink)' : 'var(--muted)',
                                  }}
                                >
                                  {selected && (
                                    <motion.span
                                      layoutId="settings-theme-mode-pill"
                                      transition={
                                        reducedMotion
                                          ? { duration: 0.01 }
                                          : RAIL_SPRING
                                      }
                                      className="absolute inset-0 rounded-[11px] shadow-xs"
                                      style={{ background: 'var(--card)' }}
                                    />
                                  )}
                                  <Icon className="relative z-10 h-3.5 w-3.5 shrink-0" />
                                  <span className="relative z-10">{label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {onToggleElderFont && (
                        <div
                          className="flex items-center justify-between gap-3 px-4 py-3.5"
                          style={{ borderColor: 'var(--border)' }}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                              style={{
                                background: 'var(--brand-soft)',
                                color: 'var(--brand-text)',
                              }}
                            >
                              <Type className="h-4 w-4" />
                            </div>
                            <div className="min-w-0">
                              <label
                                id={elderLabelId}
                                htmlFor={elderSwitchId}
                                className="block text-sm font-semibold cursor-pointer"
                              >
                                文字加大模式
                              </label>
                              <p
                                className="text-xs leading-snug"
                                style={{ color: 'var(--muted)' }}
                              >
                                放大全站文字與按鈕尺寸，閱讀更輕鬆
                              </p>
                            </div>
                          </div>
                          <AppleSwitch
                            id={elderSwitchId}
                            ariaLabelledBy={elderLabelId}
                            checked={Boolean(elderFont)}
                            onChange={() => onToggleElderFont()}
                          />
                        </div>
                      )}
                    </section>
                  )}

                  <section
                    className={`${flatCardClass} p-4 space-y-3`}
                    style={{ border: '1px solid var(--border)' }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold">個人化主題色</p>
                        <p
                          className="mt-0.5 text-xs leading-snug"
                          style={{ color: 'var(--muted)' }}
                        >
                          即時套用於頂部卡片、按鈕與指示器，僅保存在此裝置
                        </p>
                      </div>
                      <span
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold"
                        style={{
                          background: 'var(--brand-soft)',
                          color: 'var(--brand-text)',
                        }}
                      >
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ background: activeAccentSwatch }}
                          aria-hidden="true"
                        />
                        {activeAccentOption.label}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                      {ACCENT_THEMES.map((theme) => {
                        const selected = accentTheme === theme.id;
                        const displaySwatch = isDark
                          ? theme.swatchDark
                          : theme.swatch;
                        return (
                          <button
                            key={theme.id}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => {
                              setAccentTheme(theme.id);
                              applyAccentTheme(theme.id);
                              onNotify(`已切換主題顏色為「${theme.label}」`);
                            }}
                            className="flex min-h-[66px] flex-col items-center justify-center gap-1.5 rounded-2xl px-2 py-2.5 text-center transition active:scale-[0.97] cursor-pointer"
                            style={
                              selected
                                ? {
                                    background: 'var(--brand-soft)',
                                    border: '1.5px solid var(--brand)',
                                  }
                                : {
                                    background: 'var(--subtle)',
                                    border: '1px solid var(--border)',
                                  }
                            }
                          >
                            <span
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-transform ${
                                selected
                                  ? 'scale-105 ring-2 ring-[var(--brand)] ring-offset-2 ring-offset-[var(--card)]'
                                  : ''
                              }`}
                              style={{
                                background: displaySwatch,
                                color: isDark ? '#0f172a' : '#ffffff',
                              }}
                            >
                              {selected && (
                                <Check className="h-3.5 w-3.5" strokeWidth={3} />
                              )}
                            </span>
                            <span
                              className="max-w-full truncate text-[11px] font-semibold leading-tight"
                              style={{
                                color: selected
                                  ? 'var(--brand-text)'
                                  : 'var(--ink)',
                              }}
                            >
                              {theme.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                </motion.div>
              )}

              {/* Sub-view 2: 跨帳本預設刷卡參數 */}
              {activeView === 'my_card' && (
                <motion.div
                  key="my_card"
                  custom={navDir}
                  variants={slideVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  transition={navTransition}
                  className={`${paneClass} space-y-3.5`}
                  style={{ background: 'var(--sheet-surface)' }}
                >
                  <section
                    className={`${flatCardClass} p-4 space-y-3.5 transition-opacity duration-200 ${
                      myCardTipExpanded ? 'opacity-80 hover:opacity-100' : ''
                    }`}
                    style={{ border: '1px solid var(--border)' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold">預設刷卡手續費與回饋</p>
                      <span
                        className="inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                        style={
                          hasPersonalCardCustom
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
                        {hasPersonalCardCustom ? '已自訂個人預設' : '跟隨帳本預設'}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <div className="flex min-h-[22px] items-center justify-between gap-2">
                          <label
                            htmlFor={cardFeeInputId}
                            className="text-xs font-semibold"
                            style={{ color: 'var(--muted)' }}
                          >
                            我的海外手續費
                          </label>
                          <button
                            type="button"
                            onClick={() => setMyFxFeePct('0')}
                            className="relative inline-flex h-6 items-center rounded-full px-1.5 text-[11px] font-semibold transition active:opacity-75 cursor-pointer before:content-[''] before:absolute before:-inset-y-2.5 before:-inset-x-2"
                            style={{ color: 'var(--brand-text)' }}
                          >
                            清零
                          </button>
                        </div>
                        <div
                          className="flex min-h-[44px] items-center rounded-xl px-3.5 transition-all focus-within:ring-2 focus-within:ring-[var(--brand)]/35 focus-within:border-[var(--brand)]"
                          style={{
                            background: 'var(--subtle)',
                            border: '1px solid var(--border)',
                          }}
                        >
                          <input
                            id={cardFeeInputId}
                            type="number"
                            step="0.1"
                            min={0}
                            value={myFxFeePct}
                            onChange={(e) => setMyFxFeePct(e.target.value)}
                            onBlur={() =>
                              setMyFxFeePct((v) =>
                                normalizeTrimmedNumericText(v)
                              )
                            }
                            placeholder={`預設 ${formatBpsPercent(fallbackFxFeeBps)}`}
                            className="min-w-0 flex-1 bg-transparent py-2.5 text-sm font-semibold tabular-nums focus:outline-none"
                            style={{ color: 'var(--ink)' }}
                          />
                          <span
                            className="ml-2 shrink-0 text-xs font-semibold"
                            style={{ color: 'var(--muted)' }}
                          >
                            %
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex min-h-[22px] items-center justify-between gap-2">
                          <label
                            htmlFor={cardCashbackInputId}
                            className="text-xs font-semibold"
                            style={{ color: 'var(--muted)' }}
                          >
                            我的刷卡回饋
                          </label>
                          <button
                            type="button"
                            onClick={() => setMyCashbackPct('0')}
                            className="relative inline-flex h-6 items-center rounded-full px-1.5 text-[11px] font-semibold transition active:opacity-75 cursor-pointer before:content-[''] before:absolute before:-inset-y-2.5 before:-inset-x-2"
                            style={{ color: 'var(--brand-text)' }}
                          >
                            清零
                          </button>
                        </div>
                        <div
                          className="flex min-h-[44px] items-center rounded-xl px-3.5 transition-all focus-within:ring-2 focus-within:ring-[var(--brand)]/35 focus-within:border-[var(--brand)]"
                          style={{
                            background: 'var(--subtle)',
                            border: '1px solid var(--border)',
                          }}
                        >
                          <input
                            id={cardCashbackInputId}
                            type="number"
                            step="0.1"
                            min={0}
                            value={myCashbackPct}
                            onChange={(e) => setMyCashbackPct(e.target.value)}
                            onBlur={() =>
                              setMyCashbackPct((v) =>
                                normalizeTrimmedNumericText(v)
                              )
                            }
                            placeholder={`預設 ${formatBpsPercent(fallbackCashbackBps)}`}
                            className="min-w-0 flex-1 bg-transparent py-2.5 text-sm font-semibold tabular-nums focus:outline-none"
                            style={{ color: 'var(--ink)' }}
                          />
                          <span
                            className="ml-2 shrink-0 text-xs font-semibold"
                            style={{ color: 'var(--muted)' }}
                          >
                            %
                          </span>
                        </div>
                      </div>
                    </div>

                    <div
                      className="flex items-center justify-between gap-3 rounded-2xl px-4 py-3"
                      style={{
                        background: 'var(--subtle)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <div className="min-w-0">
                        <label
                          id={cardSharedLabelId}
                          htmlFor={cardSharedSwitchId}
                          className="block text-sm font-semibold cursor-pointer"
                        >
                          回饋全團折抵
                        </label>
                        <p
                          className="text-xs leading-snug"
                          style={{ color: 'var(--muted)' }}
                        >
                          開啟後你墊付刷卡的回饋金額會自動折抵給所有分攤成員
                        </p>
                      </div>
                      <AppleSwitch
                        id={cardSharedSwitchId}
                        ariaLabelledBy={cardSharedLabelId}
                        checked={myCashbackShared}
                        onChange={setMyCashbackShared}
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        disabled={savingMyCard}
                        onClick={() => void handleSaveMyCardPrefs(true)}
                        className="min-h-[44px] rounded-xl px-4 py-2.5 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                        style={{
                          background: 'var(--subtle)',
                          color: 'var(--ink)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        恢復帳本預設
                      </button>
                      <button
                        type="button"
                        disabled={savingMyCard}
                        onClick={() => void handleSaveMyCardPrefs(false)}
                        className="btn-soft-brand min-h-[44px] flex-1 rounded-xl px-4 py-2.5 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                      >
                        {savingMyCard ? '儲存中…' : '儲存我的設定'}
                      </button>
                    </div>
                  </section>

                  {/* Tucked Secondary Helper: Per-Trip FX & Cash Rules */}
                  <section
                    className={`rounded-3xl overflow-hidden transition-all duration-200 ${
                      myCardTipExpanded
                        ? 'ring-1 ring-[var(--brand)]/35 shadow-sm'
                        : ''
                    }`}
                    style={{
                      background: myCardTipExpanded
                        ? 'var(--card)'
                        : undefined,
                      border: '1px solid var(--border)',
                    }}
                  >
                    <button
                      type="button"
                      aria-expanded={myCardTipExpanded}
                      aria-controls={myCardTipPanelId}
                      onClick={() => setMyCardTipExpanded((v) => !v)}
                      className={`flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors cursor-pointer ${
                        myCardTipExpanded
                          ? ''
                          : 'bg-white/95 dark:bg-white/[0.045] hover:bg-black/[0.02] dark:hover:bg-white/[0.03]'
                      }`}
                      style={
                        myCardTipExpanded
                          ? { background: 'var(--brand-soft)' }
                          : undefined
                      }
                    >
                      <span className="inline-flex min-w-0 items-center gap-2 text-xs font-semibold">
                        <HelpCircle
                          className="h-4 w-4 shrink-0"
                          style={{ color: 'var(--brand-text)' }}
                        />
                        <span className="truncate">單趟匯率與現金消費說明</span>
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {myCardTipExpanded && (
                          <span
                            className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold"
                            style={{
                              background: 'var(--card)',
                              color: 'var(--brand-text)',
                              border: '1px solid var(--border)',
                            }}
                          >
                            說明中
                          </span>
                        )}
                        <ChevronRight
                          className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                            myCardTipExpanded ? 'rotate-90' : ''
                          }`}
                          style={{
                            color: myCardTipExpanded
                              ? 'var(--brand-text)'
                              : 'var(--muted)',
                          }}
                        />
                      </div>
                    </button>

                    <AnimatePresence initial={false}>
                      {myCardTipExpanded && (
                        <motion.div
                          id={myCardTipPanelId}
                          initial={
                            reducedMotion
                              ? { opacity: 0 }
                              : { height: 0, opacity: 0 }
                          }
                          animate={
                            reducedMotion
                              ? { opacity: 1 }
                              : { height: 'auto', opacity: 1 }
                          }
                          exit={
                            reducedMotion
                              ? { opacity: 0 }
                              : { height: 0, opacity: 0 }
                          }
                          transition={{
                            duration: reducedMotion ? 0.01 : 0.2,
                            ease: APPLE_EASE,
                          }}
                          className="overflow-hidden border-t"
                          style={{ borderColor: 'var(--border)' }}
                        >
                          <ul
                            className="space-y-1.5 px-4 py-3 text-xs leading-relaxed"
                            style={{ color: 'var(--muted)' }}
                          >
                            <li>• 新建立的帳本會自動套用這裡儲存的個人預設刷卡參數。</li>
                            <li>• 現金消費一律自動套用 0% 海外手續費，不會被加上刷卡手續費。</li>
                            <li>• 若某趟行程需單獨調整個人匯率或刷卡費率，請至該帳本「設定 → 我在本趟的匯率與刷卡」。</li>
                          </ul>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </section>
                </motion.div>
              )}

              {/* Sub-view 3: AI 金鑰與親友租借 (Top-level PersonalAiPanel, zero accordion nesting!) */}
              {activeView === 'personal_ai' && (
                <motion.div
                  key="personal_ai"
                  custom={navDir}
                  variants={slideVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  transition={navTransition}
                  className={paneClass}
                  style={{ background: 'var(--sheet-surface)' }}
                >
                  <PersonalAiPanel
                    userId={user.id}
                    onEnsureStepUp={onEnsureStepUp}
                    onTripUpdated={onUpdated}
                    onNotify={onNotify}
                  />
                </motion.div>
              )}

              {/* Sub-view 4: 裝置與推播通知 (Focused & Breathable 3-Card Layout) */}
              {activeView === 'devices' && (
                <motion.div
                  key="devices"
                  custom={navDir}
                  variants={slideVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  transition={navTransition}
                  className={`${paneClass} space-y-4`}
                  style={{ background: 'var(--sheet-surface)' }}
                >
                  {/* Card 1: 這台裝置 · 推播與同步 */}
                  <div
                    className={`space-y-1.5 transition-opacity duration-200 ${
                      hasActiveDeviceDisclosure && !notifyPrefsExpanded
                        ? 'opacity-75 hover:opacity-100'
                        : ''
                    }`}
                  >
                    <p
                      className="px-2 text-xs font-semibold tracking-wide"
                      style={{ color: 'var(--muted)' }}
                    >
                      這台裝置 · 推播與同步
                    </p>
                    <section
                      className={`${groupCardClass} transition-all duration-200 ${
                        notifyPrefsExpanded
                          ? 'ring-1 ring-[var(--brand)]/35 shadow-md'
                          : ''
                      }`}
                      style={{
                        background: notifyPrefsExpanded
                          ? 'var(--card)'
                          : undefined,
                        border: '1px solid var(--border)',
                      }}
                    >
                      {/* Primary Toggle 1: 系統推播通知 */}
                      <div
                        className="flex min-h-[54px] items-center justify-between gap-3 px-4 py-3"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <div
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                            style={{
                              background: pushSubscribed
                                ? 'var(--pos-soft)'
                                : 'var(--brand-soft)',
                              color: pushSubscribed
                                ? 'var(--pos-text)'
                                : 'var(--brand-text)',
                            }}
                          >
                            <Bell className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <label
                              id={webPushLabelId}
                              htmlFor={webPushSwitchId}
                              className="block text-sm font-semibold cursor-pointer"
                            >
                              系統推播通知
                            </label>
                            <p
                              className="mt-0.5 text-xs leading-snug"
                              style={{ color: 'var(--muted)' }}
                            >
                              {pushSubscribed
                                ? pushSubCount > 1
                                  ? `已啟用 · 共 ${pushSubCount} 台裝置訂閱`
                                  : '此裝置已啟用'
                                : isIosNeedsPwa
                                  ? 'iPhone 請先點分享 → 加入主畫面後啟用'
                                  : !pushSupported
                                    ? '目前瀏覽器不支援系統推播'
                                    : pushConfigChecked && !pushConfigured
                                      ? '伺服器尚未完成推播通知設定'
                                      : '關閉網頁也能在通知列收到記帳動態'}
                            </p>
                          </div>
                        </div>
                        <AppleSwitch
                          id={webPushSwitchId}
                          ariaLabelledBy={webPushLabelId}
                          checked={pushSubscribed}
                          disabled={
                            pushBusy ||
                            !pushSupported ||
                            isIosNeedsPwa ||
                            (!pushSubscribed &&
                              pushConfigChecked &&
                              !pushConfigured)
                          }
                          onChange={() => void handleToggleWebPush()}
                        />
                      </div>

                      {/* Primary Toggle 2: 背景自動同步 */}
                      <div
                        className="flex min-h-[54px] items-center justify-between gap-3 px-4 py-3"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <div
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                            style={{
                              background: 'var(--subtle)',
                              color: 'var(--ink)',
                            }}
                          >
                            <RefreshCw className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <label
                              id={autoSyncLabelId}
                              htmlFor={autoSyncSwitchId}
                              className="block text-sm font-semibold cursor-pointer"
                            >
                              背景自動同步
                            </label>
                            <p
                              className="mt-0.5 text-xs leading-snug tabular-nums"
                              style={{ color: 'var(--muted)' }}
                            >
                              {syncPrefs.enabled
                                ? `每 ${syncPrefs.intervalSec} 秒檢查同帳本新紀錄`
                                : '開啟後定期檢查同帳本新紀錄'}
                            </p>
                          </div>
                        </div>
                        <AppleSwitch
                          id={autoSyncSwitchId}
                          ariaLabelledBy={autoSyncLabelId}
                          checked={syncPrefs.enabled}
                          onChange={(next) =>
                            onChangeSyncPrefs({
                              ...syncPrefs,
                              enabled: next,
                            })
                          }
                        />
                      </div>

                      {/* Collapsible Row: 提醒項目與同步頻率 (Mutually Exclusive + Elevated Focus!) */}
                      <div style={{ borderColor: 'var(--border)' }}>
                        <button
                          type="button"
                          aria-expanded={notifyPrefsExpanded}
                          aria-controls={notifyPrefsPanelId}
                          onClick={() => {
                            if (notifyPrefsExpanded) {
                              setActiveDeviceDisclosure(null);
                            } else {
                              setDeviceAddLink(null);
                              setActiveDeviceDisclosure('notify');
                            }
                          }}
                          className="flex min-h-[50px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-200 cursor-pointer hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                          style={
                            notifyPrefsExpanded
                              ? { background: 'var(--brand-soft)' }
                              : undefined
                          }
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <div
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                              style={{
                                background: notifyPrefsExpanded
                                  ? 'var(--card)'
                                  : 'var(--subtle)',
                                color: notifyPrefsExpanded
                                  ? 'var(--brand-text)'
                                  : 'var(--muted)',
                              }}
                            >
                              <SlidersHorizontal className="h-4 w-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="text-sm font-semibold">
                                  提醒項目與同步頻率
                                </p>
                                {notifyPrefsExpanded && (
                                  <span
                                    className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                    style={{
                                      background: 'var(--card)',
                                      color: 'var(--brand-text)',
                                      border: '1px solid var(--border)',
                                    }}
                                  >
                                    編輯中
                                  </span>
                                )}
                              </div>
                              <p
                                className="mt-0.5 truncate text-xs tabular-nums"
                                style={{ color: 'var(--muted)' }}
                              >
                                已開 {enabledNotifyCount} / 3 項提醒
                                {syncPrefs.enabled
                                  ? ` · 每 ${syncPrefs.intervalSec} 秒`
                                  : ''}
                              </p>
                            </div>
                          </div>
                          <ChevronRight
                            className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                              notifyPrefsExpanded ? 'rotate-90' : ''
                            }`}
                            style={{
                              color: notifyPrefsExpanded
                                ? 'var(--brand-text)'
                                : 'var(--muted)',
                            }}
                          />
                        </button>

                        <AnimatePresence initial={false}>
                          {notifyPrefsExpanded && (
                            <motion.div
                              id={notifyPrefsPanelId}
                              initial={
                                reducedMotion
                                  ? { opacity: 0 }
                                  : { height: 0, opacity: 0 }
                              }
                              animate={
                                reducedMotion
                                  ? { opacity: 1 }
                                  : { height: 'auto', opacity: 1 }
                              }
                              exit={
                                reducedMotion
                                  ? { opacity: 0 }
                                  : { height: 0, opacity: 0 }
                              }
                              transition={{
                                duration: reducedMotion ? 0.01 : 0.22,
                                ease: APPLE_EASE,
                              }}
                              className="overflow-hidden"
                            >
                              <div
                                className="border-t px-4 py-3.5 space-y-3.5"
                                style={{ borderColor: 'var(--border)' }}
                              >
                                {/* 3 Reminder Switches */}
                                <div className="space-y-1.5">
                                  <p
                                    className="text-xs font-semibold"
                                    style={{ color: 'var(--muted)' }}
                                  >
                                    通知提醒項目
                                  </p>
                                  <div
                                    className="rounded-2xl overflow-hidden divide-y divide-[var(--border)]"
                                    style={{
                                      background: 'var(--subtle)',
                                      border: '1px solid var(--border)',
                                    }}
                                  >
                                    <div
                                      className="flex min-h-[44px] items-center justify-between gap-3 px-3.5 py-2"
                                      style={{ borderColor: 'var(--border)' }}
                                    >
                                      <label
                                        id={notifyNewExpLabelId}
                                        htmlFor={notifyNewExpSwitchId}
                                        className="text-xs font-medium cursor-pointer"
                                      >
                                        有新增消費紀錄
                                      </label>
                                      <AppleSwitch
                                        id={notifyNewExpSwitchId}
                                        ariaLabelledBy={notifyNewExpLabelId}
                                        size="sm"
                                        checked={syncPrefs.notifyNewExpense}
                                        onChange={(next) =>
                                          onChangeSyncPrefs({
                                            ...syncPrefs,
                                            notifyNewExpense: next,
                                          })
                                        }
                                      />
                                    </div>
                                    <div
                                      className="flex min-h-[44px] items-center justify-between gap-3 px-3.5 py-2"
                                      style={{ borderColor: 'var(--border)' }}
                                    >
                                      <label
                                        id={notifyUpdateExpLabelId}
                                        htmlFor={notifyUpdateExpSwitchId}
                                        className="text-xs font-medium cursor-pointer"
                                      >
                                        有人更新消費、分帳或收款
                                      </label>
                                      <AppleSwitch
                                        id={notifyUpdateExpSwitchId}
                                        ariaLabelledBy={notifyUpdateExpLabelId}
                                        size="sm"
                                        checked={syncPrefs.notifyUpdateExpense}
                                        onChange={(next) =>
                                          onChangeSyncPrefs({
                                            ...syncPrefs,
                                            notifyUpdateExpense: next,
                                          })
                                        }
                                      />
                                    </div>
                                    <div
                                      className="flex min-h-[44px] items-center justify-between gap-3 px-3.5 py-2"
                                      style={{ borderColor: 'var(--border)' }}
                                    >
                                      <label
                                        id={notifyMemberLabelId}
                                        htmlFor={notifyMemberSwitchId}
                                        className="text-xs font-medium cursor-pointer"
                                      >
                                        有人申請加入帳本
                                      </label>
                                      <AppleSwitch
                                        id={notifyMemberSwitchId}
                                        ariaLabelledBy={notifyMemberLabelId}
                                        size="sm"
                                        checked={syncPrefs.notifyNewMember}
                                        onChange={(next) =>
                                          onChangeSyncPrefs({
                                            ...syncPrefs,
                                            notifyNewMember: next,
                                          })
                                        }
                                      />
                                    </div>
                                  </div>
                                </div>

                                {/* Sync Interval Pills */}
                                <div className="space-y-1.5">
                                  <div className="flex items-center justify-between gap-2">
                                    <p
                                      className="text-xs font-semibold"
                                      style={{ color: 'var(--muted)' }}
                                    >
                                      背景檢查頻率
                                    </p>
                                    {!syncPrefs.enabled && (
                                      <span
                                        className="text-[11px]"
                                        style={{ color: 'var(--muted)' }}
                                      >
                                        開啟背景自動同步後生效
                                      </span>
                                    )}
                                  </div>
                                  <div
                                    role="radiogroup"
                                    aria-label="背景檢查頻率"
                                    className={`grid grid-cols-2 gap-0.5 rounded-[14px] p-[3px] font-semibold tabular-nums transition-opacity ${
                                      syncPrefs.enabled ? '' : 'opacity-60'
                                    }`}
                                    style={{ background: 'var(--subtle)' }}
                                  >
                                    {([30, 60] as const).map((sec) => {
                                      const selected =
                                        syncPrefs.intervalSec === sec;
                                      return (
                                        <button
                                          key={sec}
                                          type="button"
                                          role="radio"
                                          aria-checked={selected}
                                          onClick={() =>
                                            onChangeSyncPrefs({
                                              ...syncPrefs,
                                              intervalSec: sec,
                                            })
                                          }
                                          className="relative flex h-8 items-center justify-center rounded-[11px] text-xs transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
                                          style={{
                                            color: selected
                                              ? 'var(--ink)'
                                              : 'var(--muted)',
                                          }}
                                        >
                                          {selected && (
                                            <motion.span
                                              layoutId="settings-sync-interval-pill"
                                              transition={
                                                reducedMotion
                                                  ? { duration: 0.01 }
                                                  : RAIL_SPRING
                                              }
                                              className="absolute inset-0 rounded-[11px] shadow-xs"
                                              style={{
                                                background: 'var(--card)',
                                              }}
                                            />
                                          )}
                                          <span className="relative z-10">
                                            每 {sec} 秒
                                          </span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>

                                {/* Test Push Button (Only when subscribed) */}
                                {pushSubscribed && (
                                  <button
                                    type="button"
                                    disabled={pushBusy}
                                    onClick={() => void handleSendTestPush()}
                                    className="min-h-[38px] w-full rounded-xl px-4 py-2 text-xs font-semibold transition active:scale-[0.99] cursor-pointer disabled:opacity-45"
                                    style={{
                                      background: 'var(--subtle)',
                                      color: 'var(--brand-text)',
                                      border: '1px solid var(--border)',
                                    }}
                                  >
                                    發送測試推播到此裝置
                                  </button>
                                )}
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </section>
                  </div>

                  {/* Card 2: 已綁定裝置 (Compact 1-line subtitle + LINE-style left swipe) */}
                  <div
                    className={`space-y-1.5 transition-opacity duration-200 ${
                      hasActiveDeviceDisclosure
                        ? 'opacity-75 hover:opacity-100'
                        : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 px-2">
                      <p
                        className="text-xs font-semibold tracking-wide tabular-nums"
                        style={{ color: 'var(--muted)' }}
                      >
                        {devicesLoaded || totalBoundDeviceCount > 0
                          ? `已綁定裝置 · ${totalBoundDeviceCount} 台`
                          : '已綁定裝置'}
                      </p>
                      {hasSwipeableBoundDevice && (
                        <span
                          className="text-[11px] font-medium"
                          style={{ color: 'var(--muted)' }}
                        >
                          左滑登出或移除
                        </span>
                      )}
                    </div>
                    <section
                      className={`${flatCardClass} overflow-hidden`}
                      style={{ border: '1px solid var(--border)' }}
                    >
                      {!devicesLoaded && totalBoundDeviceCount === 0 ? (
                        <p
                          className="px-4 py-4 text-center text-xs"
                          style={{ color: 'var(--muted)' }}
                        >
                          載入已綁定裝置中…
                        </p>
                      ) : totalBoundDeviceCount === 0 ? (
                        <p
                          className="px-4 py-4 text-center text-xs"
                          style={{ color: 'var(--muted)' }}
                        >
                          尚無已綁定的裝置紀錄
                        </p>
                      ) : (
                        <ul
                          className="divide-y divide-[var(--border)]"
                          style={{ borderColor: 'var(--border)' }}
                        >
                          {boundSessionRows.map(({ session: s, matchedPush }) => {
                            const deviceName = s.device_label || '已登入裝置';
                            const hasPush =
                              Boolean(matchedPush) ||
                              (s.is_current && pushSubscribed);
                            const canLogout =
                              !s.is_current && currentIsPrimary;
                            const canRemovePush = Boolean(
                              !s.is_current &&
                                currentIsPrimary &&
                                matchedPush &&
                                (matchedPush.can_remove ?? true)
                            );
                            const rowActions: SwipeActionItem[] = [];
                            if (canRemovePush && matchedPush) {
                              rowActions.push({
                                id: 'remove-push',
                                label: '停用推播',
                                icon: <BellOff className="h-4 w-4" />,
                                tone: canLogout ? 'warn' : 'danger',
                                disabled: pushBusy,
                                onClick: () =>
                                  setConfirmState({
                                    title: `移除「${deviceName}」的推播訂閱？`,
                                    description:
                                      '移除後該裝置將不再收到系統推播通知，隨時可於該裝置重新開啟。',
                                    confirmLabel: '確認移除',
                                    confirmTone: 'danger',
                                    onConfirm: () =>
                                      handleDeletePushSub(matchedPush.id),
                                  }),
                              });
                            }
                            if (canLogout) {
                              rowActions.push({
                                id: 'logout',
                                label: '登出',
                                icon: <LogOut className="h-4 w-4" />,
                                tone: 'danger',
                                disabled: devicesBusy,
                                onClick: () =>
                                  setConfirmState({
                                    title: `遠端登出「${deviceName}」？`,
                                    description:
                                      '登出後該裝置將立即中斷連線，若需再次使用必須重新透過 Passkey 登入。確認後需驗證 Passkey。',
                                    confirmLabel: '確認登出',
                                    confirmTone: 'danger',
                                    onConfirm: () => handleRevokeSession(s.id),
                                  }),
                              });
                            }
                            return (
                              <SwipeableSettingsRow
                                key={`session-${s.id}`}
                                actions={rowActions}
                              >
                                <div className="flex items-center gap-3 min-w-0 flex-1">
                                  <div
                                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                                    style={{
                                      background: hasPush
                                        ? 'var(--brand-soft)'
                                        : 'var(--subtle)',
                                      color: hasPush
                                        ? 'var(--brand-text)'
                                        : 'var(--muted)',
                                    }}
                                  >
                                    <Smartphone className="h-4 w-4" />
                                  </div>
                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <p className="text-sm font-semibold leading-snug break-words">
                                        {deviceName}
                                      </p>
                                      {s.is_primary && (
                                        <span
                                          className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                          style={{
                                            background: 'var(--brand-soft)',
                                            color: 'var(--brand-text)',
                                          }}
                                        >
                                          主要
                                        </span>
                                      )}
                                      {s.is_current && (
                                        <span
                                          className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                          style={{
                                            background: 'var(--pos-soft)',
                                            color: 'var(--pos-text)',
                                          }}
                                        >
                                          目前裝置
                                        </span>
                                      )}
                                    </div>
                                    <p
                                      className="truncate text-xs tabular-nums"
                                      style={{ color: 'var(--muted)' }}
                                    >
                                      {hasPush ? '推播已開' : '未開推播'} ·{' '}
                                      {s.rotated_at
                                        .slice(0, 16)
                                        .replace('T', ' ')}
                                    </p>
                                  </div>
                                </div>
                                {!s.is_current && rowActions.length === 0 && (
                                  <span
                                    className="shrink-0 text-[11px] font-medium"
                                    style={{ color: 'var(--muted)' }}
                                  >
                                    僅主要裝置可管理
                                  </span>
                                )}
                              </SwipeableSettingsRow>
                            );
                          })}

                          {unmatchedPushSubs.map((ps) => {
                            const canRemove =
                              !ps.is_current &&
                              currentIsPrimary &&
                              (ps.can_remove ?? true);
                            const rowActions: SwipeActionItem[] = canRemove
                              ? [
                                  {
                                    id: 'remove-push',
                                    label: '移除',
                                    icon: <Trash2 className="h-4 w-4" />,
                                    tone: 'danger',
                                    disabled: pushBusy,
                                    onClick: () =>
                                      setConfirmState({
                                        title: `移除「${ps.device_label}」的推播訂閱？`,
                                        description:
                                          '移除後該裝置將不再收到系統推播通知，隨時可於該裝置重新開啟。',
                                        confirmLabel: '確認移除',
                                        confirmTone: 'danger',
                                        onConfirm: () =>
                                          handleDeletePushSub(ps.id),
                                      }),
                                  },
                                ]
                              : [];
                            return (
                              <SwipeableSettingsRow
                                key={`push-${ps.id}`}
                                actions={rowActions}
                              >
                                <div className="flex items-center gap-3 min-w-0 flex-1">
                                  <div
                                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                                    style={{
                                      background: 'var(--brand-soft)',
                                      color: 'var(--brand-text)',
                                    }}
                                  >
                                    <Bell className="h-4 w-4" />
                                  </div>
                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <p className="text-sm font-semibold leading-snug break-words">
                                        {ps.device_label}
                                      </p>
                                      {ps.is_current && (
                                        <span
                                          className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                          style={{
                                            background: 'var(--pos-soft)',
                                            color: 'var(--pos-text)',
                                          }}
                                        >
                                          目前裝置
                                        </span>
                                      )}
                                    </div>
                                    <p
                                      className="truncate text-xs tabular-nums"
                                      style={{ color: 'var(--muted)' }}
                                    >
                                      推播已開 ·{' '}
                                      {ps.updated_at
                                        .slice(0, 16)
                                        .replace('T', ' ')}
                                    </p>
                                  </div>
                                </div>
                                {!ps.is_current && !canRemove && (
                                  <span
                                    className="shrink-0 text-[11px] font-medium"
                                    style={{ color: 'var(--muted)' }}
                                  >
                                    僅主要裝置可移除
                                  </span>
                                )}
                              </SwipeableSettingsRow>
                            );
                          })}
                        </ul>
                      )}
                    </section>
                  </div>

                  {/* Card 3: Passkey 通行密鑰 (Mutually Exclusive + Elevated Focus!) */}
                  <div
                    className={`space-y-1.5 transition-opacity duration-200 ${
                      hasActiveDeviceDisclosure && !passkeysExpanded
                        ? 'opacity-75 hover:opacity-100'
                        : ''
                    }`}
                  >
                    <p
                      className="px-2 text-xs font-semibold tracking-wide"
                      style={{ color: 'var(--muted)' }}
                    >
                      Passkey 通行密鑰
                    </p>
                    <section
                      className={`${flatCardClass} overflow-hidden transition-all duration-200 ${
                        passkeysExpanded
                          ? 'ring-1 ring-[var(--brand)]/35 shadow-md'
                          : ''
                      }`}
                      style={{
                        background: passkeysExpanded ? 'var(--card)' : undefined,
                        border: '1px solid var(--border)',
                      }}
                    >
                      <div
                        className="flex items-center justify-between gap-2 px-4 py-3 transition-colors duration-200"
                        style={
                          passkeysExpanded
                            ? { background: 'var(--brand-soft)' }
                            : undefined
                        }
                      >
                        <button
                          type="button"
                          aria-expanded={passkeysExpanded}
                          aria-controls={passkeysPanelId}
                          onClick={() => {
                            if (passkeysExpanded) {
                              setActiveDeviceDisclosure(null);
                              setDeviceAddLink(null);
                            } else {
                              setActiveDeviceDisclosure('passkeys');
                            }
                          }}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                        >
                          <div
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                            style={{
                              background: passkeysExpanded
                                ? 'var(--card)'
                                : 'var(--brand-soft)',
                              color: 'var(--brand-text)',
                            }}
                          >
                            <KeyRound className="h-4 w-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="text-sm font-semibold">
                                通行密鑰平台 · {activeMyDevices.length} /{' '}
                                {maxDevices}
                              </p>
                              {passkeysExpanded && (
                                <span
                                  className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                  style={{
                                    background: 'var(--card)',
                                    color: 'var(--brand-text)',
                                    border: '1px solid var(--border)',
                                  }}
                                >
                                  編輯中
                                </span>
                              )}
                            </div>
                            <p
                              className="mt-0.5 truncate text-xs"
                              style={{ color: 'var(--muted)' }}
                            >
                              {deviceBindPaused
                                ? '目前已暫停新增平台綁定'
                                : hasRevocablePasskey
                                  ? '點此查看已綁定平台 · 左滑可撤銷'
                                  : '支援跨系統登入與生物辨識驗證'}
                            </p>
                          </div>
                          <ChevronRight
                            className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                              passkeysExpanded ? 'rotate-90' : ''
                            }`}
                            style={{
                              color: passkeysExpanded
                                ? 'var(--brand-text)'
                                : 'var(--muted)',
                            }}
                          />
                        </button>

                        {!deviceBindPaused &&
                          activeMyDevices.length < maxDevices && (
                            <button
                              type="button"
                              disabled={devicesBusy}
                              onClick={() => void handleCreateMyDeviceLink()}
                              className="btn-soft-brand relative inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-xs font-semibold transition active:scale-95 cursor-pointer disabled:opacity-50 before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                            >
                              <QrCode className="h-3.5 w-3.5" />
                              <span>{devicesBusy ? '產生中' : '新增'}</span>
                            </button>
                          )}
                      </div>

                      <AnimatePresence initial={false}>
                        {passkeysExpanded && (
                          <motion.div
                            id={passkeysPanelId}
                            initial={
                              reducedMotion
                                ? { opacity: 0 }
                                : { height: 0, opacity: 0 }
                            }
                            animate={
                              reducedMotion
                                ? { opacity: 1 }
                                : { height: 'auto', opacity: 1 }
                            }
                            exit={
                              reducedMotion
                                ? { opacity: 0 }
                                : { height: 0, opacity: 0 }
                            }
                            transition={{
                              duration: reducedMotion ? 0.01 : 0.22,
                              ease: APPLE_EASE,
                            }}
                            className="overflow-hidden border-t"
                            style={{ borderColor: 'var(--border)' }}
                          >
                            {activeMyDevices.length > 0 && (
                              <ul
                                className="divide-y divide-[var(--border)]"
                                style={{ borderColor: 'var(--border)' }}
                              >
                                {activeMyDevices.map((d) => {
                                  const platformName =
                                    d.device_label || '已綁定平台';
                                  const canRevoke =
                                    activeMyDevices.length > 1 &&
                                    (currentIsPrimary || !d.is_primary);
                                  const rowActions: SwipeActionItem[] =
                                    canRevoke
                                      ? [
                                          {
                                            id: 'revoke-passkey',
                                            label: '撤銷',
                                            icon: (
                                              <Trash2 className="h-4 w-4" />
                                            ),
                                            tone: 'danger',
                                            disabled: devicesBusy,
                                            onClick: () =>
                                              setConfirmState({
                                                title: `撤銷「${platformName}」的 Passkey？`,
                                                description:
                                                  '撤銷後將無法再以該平台的 Passkey 登入此帳號。確認後需驗證目前的 Passkey。',
                                                confirmLabel: '確認撤銷',
                                                confirmTone: 'danger',
                                                onConfirm: () =>
                                                  handleRevokeMyDevice(d.id),
                                              }),
                                          },
                                        ]
                                      : [];
                                  return (
                                    <SwipeableSettingsRow
                                      key={d.id}
                                      actions={rowActions}
                                    >
                                      <div className="flex items-center gap-3 min-w-0 flex-1">
                                        <div
                                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                                          style={{
                                            background: 'var(--subtle)',
                                            color: 'var(--brand-text)',
                                          }}
                                        >
                                          <KeyRound className="h-4 w-4" />
                                        </div>
                                        <div className="min-w-0 flex-1 space-y-0.5">
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <p className="text-sm font-semibold leading-snug break-words">
                                              {platformName}
                                            </p>
                                            {d.is_primary && (
                                              <span
                                                className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                                style={{
                                                  background:
                                                    'var(--brand-soft)',
                                                  color: 'var(--brand-text)',
                                                }}
                                              >
                                                主要平台
                                              </span>
                                            )}
                                          </div>
                                          <p
                                            className="truncate text-xs tabular-nums"
                                            style={{ color: 'var(--muted)' }}
                                          >
                                            綁定於 {d.created_at.slice(0, 10)}
                                            {canRevoke ? ' · 左滑可撤銷' : ''}
                                          </p>
                                        </div>
                                      </div>
                                    </SwipeableSettingsRow>
                                  );
                                })}
                              </ul>
                            )}

                            <div
                              className={`p-3.5 ${activeMyDevices.length > 0 ? 'border-t' : ''}`}
                              style={{ borderColor: 'var(--border)' }}
                            >
                              {deviceBindPaused ? (
                                <ServicePausedCard
                                  kind="device_bind_paused"
                                  compact
                                />
                              ) : (
                                <button
                                  type="button"
                                  disabled={
                                    devicesBusy ||
                                    activeMyDevices.length >= maxDevices
                                  }
                                  onClick={() => void handleCreateMyDeviceLink()}
                                  className="btn-soft-brand inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                  <QrCode className="h-4 w-4" />
                                  {devicesBusy
                                    ? '驗證並產生 QR Code 中…'
                                    : activeMyDevices.length >= maxDevices
                                      ? `已達 ${maxDevices} 個平台上限 · 請先左滑撤銷舊平台`
                                      : '新增跨平台 Passkey · 30 秒 QR'}
                                </button>
                              )}

                              {deviceAddError && (
                                <p
                                  className="mt-2.5 rounded-xl px-3.5 py-2.5 text-xs font-medium"
                                  style={{
                                    background: 'var(--danger-soft)',
                                    color: 'var(--danger)',
                                  }}
                                >
                                  {deviceAddError}
                                </p>
                              )}

                              <AnimatePresence initial={false}>
                                {deviceAddLink && (
                                  <motion.div
                                    initial={
                                      reducedMotion
                                        ? { opacity: 0 }
                                        : { height: 0, opacity: 0 }
                                    }
                                    animate={
                                      reducedMotion
                                        ? { opacity: 1 }
                                        : { height: 'auto', opacity: 1 }
                                    }
                                    exit={
                                      reducedMotion
                                        ? { opacity: 0 }
                                        : { height: 0, opacity: 0 }
                                    }
                                    transition={{
                                      duration: reducedMotion ? 0.01 : 0.22,
                                      ease: APPLE_EASE,
                                    }}
                                    className="overflow-hidden"
                                  >
                                    <div className="pt-2.5">
                                      <div
                                        ref={deviceQrCardRef}
                                        className="relative rounded-2xl p-4 flex flex-col items-center gap-3 text-center"
                                        style={{
                                          background: 'var(--subtle)',
                                          border: '1px solid var(--border)',
                                        }}
                                      >
                                        <button
                                          type="button"
                                          aria-label="關閉新增平台 QR"
                                          onClick={() => setDeviceAddLink(null)}
                                          className="absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-full transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-2"
                                          style={{
                                            background: 'var(--card)',
                                            color: 'var(--muted)',
                                          }}
                                        >
                                          <X className="h-3.5 w-3.5" />
                                        </button>
                                        <div className="flex items-center gap-1.5 pt-1 text-xs font-semibold tabular-nums">
                                          <Clock
                                            className="h-4 w-4"
                                            style={{
                                              color:
                                                deviceAddRemainingSec <= 10
                                                  ? 'var(--warn)'
                                                  : 'var(--brand-text)',
                                            }}
                                          />
                                          <span>
                                            新增跨平台 QR · 剩餘{' '}
                                            {deviceAddRemainingSec} 秒
                                          </span>
                                        </div>
                                        {deviceAddQr && (
                                          <div className="rounded-2xl bg-white p-2.5 shadow-sm">
                                            <img
                                              src={deviceAddQr}
                                              alt="新增跨平台 Passkey QR Code"
                                              className="h-48 w-48 block"
                                            />
                                          </div>
                                        )}
                                        <p
                                          className="text-xs leading-relaxed"
                                          style={{ color: 'var(--muted)' }}
                                        >
                                          同 Apple ID 或 Google 帳號的裝置會優先直接登入；跨系統裝置如 iPhone 與 Android 則會自動引導建立新通行密鑰。
                                        </p>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            void navigator.clipboard.writeText(
                                              deviceAddLink.url
                                            );
                                            onNotify('已複製新增平台連結');
                                          }}
                                          className="relative inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                                          style={{
                                            background: 'var(--card)',
                                            color: 'var(--ink)',
                                            border: '1px solid var(--border)',
                                          }}
                                        >
                                          <Copy className="h-3.5 w-3.5" />
                                          複製連結
                                        </button>
                                      </div>
                                    </div>
                                  </motion.div>
                                )}
                              </AnimatePresence>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </section>
                  </div>
                </motion.div>
              )}

              {/* Sub-view 6: 刪除帳號 (Destructive Flow Collapsed Until Tapped!) */}
              {activeView === 'delete_account' && (
                <motion.div
                  key="delete_account"
                  custom={navDir}
                  variants={slideVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  transition={navTransition}
                  className={`${paneClass} space-y-3.5`}
                  style={{ background: 'var(--sheet-surface)' }}
                >
                  <section
                    className={`${flatCardClass} p-4 transition-opacity duration-200 ${
                      deleteAccountExpanded ? 'opacity-80 hover:opacity-100' : ''
                    }`}
                    style={{ border: '1px solid var(--border)' }}
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl"
                        style={{
                          background: 'var(--danger-soft)',
                          color: 'var(--danger)',
                        }}
                      >
                        <Trash2 className="h-5 w-5" />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-base font-bold">
                          永久刪除「{user.displayName}」
                        </p>
                        <p
                          className="text-xs leading-relaxed"
                          style={{ color: 'var(--muted)' }}
                        >
                          {user.isOwner
                            ? '系統管理員帳號無法自行刪除。'
                            : '刪除帳號會永久清除裝置與個人 AI 金鑰，並匿名化歷史分帳紀錄，操作無法復原。'}
                        </p>
                      </div>
                    </div>
                  </section>

                  {!user.isOwner && (
                    <section
                      className={`rounded-3xl overflow-hidden transition-all duration-200 ${
                        deleteAccountExpanded
                          ? 'ring-1 ring-[var(--danger)]/40 shadow-md'
                          : ''
                      }`}
                      style={{
                        background: deleteAccountExpanded
                          ? 'var(--card)'
                          : undefined,
                        border: '1px solid var(--border)',
                      }}
                    >
                      <button
                        type="button"
                        aria-expanded={deleteAccountExpanded}
                        aria-controls={deleteAccountPanelId}
                        onClick={() => setDeleteAccountExpanded((v) => !v)}
                        className={`flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors cursor-pointer ${
                          deleteAccountExpanded
                            ? ''
                            : 'bg-white/95 dark:bg-white/[0.045] hover:bg-black/[0.02] dark:hover:bg-white/[0.03]'
                        }`}
                        style={
                          deleteAccountExpanded
                            ? { background: 'var(--danger-soft)' }
                            : undefined
                        }
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p
                              className="text-sm font-semibold"
                              style={{ color: 'var(--danger)' }}
                            >
                              檢視影響範圍並刪除帳號
                            </p>
                            {deleteAccountExpanded && (
                              <span
                                className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                style={{
                                  background: 'var(--card)',
                                  color: 'var(--danger)',
                                  border: '1px solid var(--border)',
                                }}
                              >
                                危險操作
                              </span>
                            )}
                          </div>
                          <p
                            className="mt-0.5 text-xs leading-snug"
                            style={{ color: 'var(--muted)' }}
                          >
                            點此展開確認清單與 Passkey 驗證刪除按鈕
                          </p>
                        </div>
                        <ChevronRight
                          className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                            deleteAccountExpanded ? 'rotate-90' : ''
                          }`}
                          style={{
                            color: deleteAccountExpanded
                              ? 'var(--danger)'
                              : 'var(--muted)',
                          }}
                        />
                      </button>

                      <AnimatePresence initial={false}>
                        {deleteAccountExpanded && (
                          <motion.div
                            id={deleteAccountPanelId}
                            initial={
                              reducedMotion
                                ? { opacity: 0 }
                                : { height: 0, opacity: 0 }
                            }
                            animate={
                              reducedMotion
                                ? { opacity: 1 }
                                : { height: 'auto', opacity: 1 }
                            }
                            exit={
                              reducedMotion
                                ? { opacity: 0 }
                                : { height: 0, opacity: 0 }
                            }
                            transition={{
                              duration: reducedMotion ? 0.01 : 0.22,
                              ease: APPLE_EASE,
                            }}
                            className="overflow-hidden border-t"
                            style={{ borderColor: 'var(--border)' }}
                          >
                            <div className="p-4 space-y-3.5">
                              <ul
                                className="space-y-2 rounded-2xl p-4 text-xs leading-relaxed"
                                style={{
                                  background: 'var(--subtle)',
                                  border: '1px solid var(--border)',
                                  color: 'var(--ink)',
                                }}
                              >
                                <li>• 立即清除所有已登入裝置、Passkey 憑證與系統推播訂閱。</li>
                                <li>• 永久刪除個人加密 AI 金鑰，並撤銷所有進行中的借出授權。</li>
                                <li>
                                  • 若曾參與過帳本分帳，既有消費與結算紀錄將保留，並匿名化顯示為「已刪除使用者」以維持全團帳目正確。
                                </li>
                              </ul>

                              {deleteAccountError && (
                                <p
                                  className="rounded-xl px-3.5 py-2.5 text-xs font-medium"
                                  style={{
                                    background: 'var(--danger-soft)',
                                    color: 'var(--danger)',
                                  }}
                                >
                                  {deleteAccountError}
                                </p>
                              )}

                              <div className="flex flex-col gap-2.5 pt-0.5 sm:flex-row-reverse">
                                <button
                                  type="button"
                                  disabled={busy || deletingAccount}
                                  onClick={() =>
                                    setConfirmState({
                                      title: `確定要永久刪除帳號「${user.displayName}」？`,
                                      description:
                                        '此操作將立即清除裝置與金鑰並匿名化歷史帳務，確認後需重新驗證 Passkey，且無法復原。',
                                      confirmLabel: 'Passkey 驗證並永久刪除',
                                      confirmTone: 'danger',
                                      onConfirm: handleDeleteAccount,
                                    })
                                  }
                                  className="min-h-[46px] flex-1 rounded-2xl px-4 py-2.5 text-sm font-semibold transition cursor-pointer disabled:opacity-50"
                                  style={{
                                    background: 'var(--danger-soft)',
                                    color: 'var(--danger)',
                                  }}
                                >
                                  {deletingAccount
                                    ? '驗證並刪除中…'
                                    : '繼續刪除帳號'}
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingAccount}
                                  onClick={() => setDeleteAccountExpanded(false)}
                                  className="min-h-[46px] rounded-2xl px-5 py-2.5 text-sm font-semibold transition cursor-pointer disabled:opacity-50"
                                  style={{
                                    background: 'var(--subtle)',
                                    color: 'var(--ink)',
                                    border: '1px solid var(--border)',
                                  }}
                                >
                                  收合
                                </button>
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </section>
                  )}
                </motion.div>
              )}

              {/* Sub-view 7: 系統管理員主控台 (Secondary & Destructive Controls Collapsed Until Tapped!) */}
              {activeView === 'admin_console' && user.isOwner && (
                <motion.div
                  key="admin_console"
                  custom={navDir}
                  variants={slideVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  transition={navTransition}
                  className={`${paneClass} space-y-3.5`}
                  style={{ background: 'var(--sheet-surface)' }}
                >
                  {/* Primary Quick Action: 登入與註冊入口連結 (Copy + QR Code Coexisting) */}
                  <section
                    className={`${flatCardClass} px-4 py-3.5 transition-opacity duration-200 ${
                      activeAdminSection !== null
                        ? 'opacity-80 hover:opacity-100'
                        : ''
                    }`}
                    style={{ border: '1px solid var(--border)' }}
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <div
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                          style={{
                            background: entryLinkUnavailable
                              ? 'var(--subtle)'
                              : 'var(--brand-soft)',
                            color: entryLinkUnavailable
                              ? 'var(--muted)'
                              : 'var(--brand-text)',
                          }}
                        >
                          <KeyRound className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold">
                            {joinChannelPaused && !loginPaused
                              ? '登入入口連結'
                              : !joinChannelPaused && loginPaused
                                ? '註冊入口連結'
                                : '登入與註冊入口連結'}
                          </p>
                          <p
                            className="mt-0.5 text-xs leading-snug"
                            style={{ color: 'var(--muted)' }}
                          >
                            {entryLinkUnavailable
                              ? '新帳號註冊與其他帳號登入皆已暫停，目前無法發放連結'
                              : joinChannelPaused
                                ? '已開放既有帳號登入 · 驗證 Passkey 後可複製或顯示 QR Code'
                                : loginPaused
                                  ? '目前開放新帳號註冊 · 驗證 Passkey 後可複製或顯示 QR Code'
                                  : '含專屬通行驗證，驗證 Passkey 後可複製連結或顯示 QR Code'}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          disabled={
                            busy ||
                            gateCopyBusy ||
                            gateQrBusy ||
                            entryLinkUnavailable
                          }
                          onClick={() => void handleCopyGateEntryLink()}
                          className="btn-soft-brand relative inline-flex h-8 flex-1 sm:flex-initial shrink-0 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold transition active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-0.5"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          {gateCopyBusy ? '複製中…' : '複製連結'}
                        </button>
                        <button
                          type="button"
                          aria-expanded={gateEntryQrOpen}
                          disabled={
                            busy ||
                            gateCopyBusy ||
                            gateQrBusy ||
                            entryLinkUnavailable
                          }
                          onClick={() => void handleToggleGateEntryQr()}
                          className="relative inline-flex h-8 flex-1 sm:flex-initial shrink-0 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold transition active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-0.5"
                          style={
                            gateEntryQrOpen
                              ? {
                                  background: 'var(--brand-soft)',
                                  color: 'var(--brand-text)',
                                  border: '1px solid var(--brand)',
                                }
                              : {
                                  background: 'var(--subtle)',
                                  color: 'var(--ink)',
                                  border: '1px solid var(--border)',
                                }
                          }
                        >
                          <QrCode className="h-3.5 w-3.5" />
                          {gateQrBusy
                            ? '產生中…'
                            : gateEntryQrOpen
                              ? '收合 QR'
                              : 'QR Code'}
                        </button>
                      </div>
                    </div>

                    <AnimatePresence initial={false}>
                      {gateEntryQrOpen && gateEntryQr && gateEntryData && (
                        <motion.div
                          initial={
                            reducedMotion
                              ? { opacity: 0 }
                              : { height: 0, opacity: 0 }
                          }
                          animate={
                            reducedMotion
                              ? { opacity: 1 }
                              : { height: 'auto', opacity: 1 }
                          }
                          exit={
                            reducedMotion
                              ? { opacity: 0 }
                              : { height: 0, opacity: 0 }
                          }
                          transition={{
                            duration: reducedMotion ? 0.01 : 0.22,
                            ease: APPLE_EASE,
                          }}
                          className="overflow-hidden"
                        >
                          <div className="pt-3">
                            <div
                              className="relative flex flex-col items-center gap-3 rounded-2xl p-4 text-center"
                              style={{
                                background: 'var(--subtle)',
                                border: '1px solid var(--border)',
                              }}
                            >
                              <button
                                type="button"
                                aria-label="關閉入口 QR Code"
                                onClick={() => setGateEntryQrOpen(false)}
                                className="absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-full transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-2"
                                style={{
                                  background: 'var(--card)',
                                  color: 'var(--muted)',
                                }}
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                              <div className="rounded-2xl bg-white p-2.5 shadow-sm">
                                <img
                                  src={gateEntryQr}
                                  alt="登入與註冊入口 QR Code"
                                  className="block h-48 w-48"
                                />
                              </div>
                              <p
                                className="text-xs leading-relaxed"
                                style={{ color: 'var(--muted)' }}
                              >
                                {joinChannelPaused
                                  ? '請使用相機掃描開啟專屬登入入口'
                                  : loginPaused
                                    ? '請使用相機掃描開啟專屬註冊入口'
                                    : '請使用相機掃描開啟專屬登入或註冊入口'}
                              </p>
                              <button
                                type="button"
                                disabled={
                                  busy ||
                                  gateCopyBusy ||
                                  gateQrBusy ||
                                  entryLinkUnavailable
                                }
                                onClick={() => void handleCopyGateEntryLink()}
                                className="relative inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                                style={{
                                  background: 'var(--card)',
                                  color: 'var(--ink)',
                                  border: '1px solid var(--border)',
                                }}
                              >
                                <Copy className="h-3.5 w-3.5" />
                                {gateCopyBusy ? '複製中…' : '複製連結'}
                              </button>
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </section>

                  {/* Collapsible Card 1: 存取通道開關 */}
                  <section
                    className={`rounded-3xl overflow-hidden transition-all duration-200 ${
                      activeAdminSection === 'access'
                        ? 'ring-1 ring-[var(--brand)]/35 shadow-md'
                        : activeAdminSection !== null
                          ? 'opacity-75 hover:opacity-100'
                          : ''
                    }`}
                    style={{
                      background:
                        activeAdminSection === 'access'
                          ? 'var(--card)'
                          : undefined,
                      border: '1px solid var(--border)',
                    }}
                  >
                    <button
                      type="button"
                      aria-expanded={activeAdminSection === 'access'}
                      aria-controls={adminAccessPanelId}
                      onClick={() =>
                        setActiveAdminSection((prev) =>
                          prev === 'access' ? null : 'access'
                        )
                      }
                      className={`flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors cursor-pointer ${
                        activeAdminSection === 'access'
                          ? ''
                          : 'bg-white/95 dark:bg-white/[0.045] hover:bg-black/[0.02] dark:hover:bg-white/[0.03]'
                      }`}
                      style={
                        activeAdminSection === 'access'
                          ? { background: 'var(--brand-soft)' }
                          : undefined
                      }
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <div
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                          style={{
                            background:
                              activeAdminSection === 'access'
                                ? 'var(--card)'
                                : accessPausedCount > 0
                                  ? 'var(--warn-soft)'
                                  : 'var(--brand-soft)',
                            color:
                              accessPausedCount > 0
                                ? 'var(--warn)'
                                : 'var(--brand-text)',
                          }}
                        >
                          <Shield className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="text-sm font-semibold">存取通道開關</p>
                            {activeAdminSection === 'access' && (
                              <span
                                className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                style={{
                                  background: 'var(--card)',
                                  color: 'var(--brand-text)',
                                  border: '1px solid var(--border)',
                                }}
                              >
                                編輯中
                              </span>
                            )}
                          </div>
                          <p
                            className="mt-0.5 text-xs leading-snug tabular-nums"
                            style={{
                              color:
                                accessPausedCount > 0
                                  ? 'var(--warn)'
                                  : 'var(--muted)',
                            }}
                          >
                            {accessPausedCount > 0
                              ? `已暫停 ${accessPausedCount} / ${accessControlTotal} 項通道`
                              : `全數 ${accessControlTotal} 項通道開放中`}
                          </p>
                        </div>
                      </div>
                      <ChevronRight
                        className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                          activeAdminSection === 'access' ? 'rotate-90' : ''
                        }`}
                        style={{
                          color:
                            activeAdminSection === 'access'
                              ? 'var(--brand-text)'
                              : 'var(--muted)',
                        }}
                      />
                    </button>

                    <AnimatePresence initial={false}>
                      {activeAdminSection === 'access' && (
                        <motion.div
                          id={adminAccessPanelId}
                          initial={
                            reducedMotion
                              ? { opacity: 0 }
                              : { height: 0, opacity: 0 }
                          }
                          animate={
                            reducedMotion
                              ? { opacity: 1 }
                              : { height: 'auto', opacity: 1 }
                          }
                          exit={
                            reducedMotion
                              ? { opacity: 0 }
                              : { height: 0, opacity: 0 }
                          }
                          transition={{
                            duration: reducedMotion ? 0.01 : 0.22,
                            ease: APPLE_EASE,
                          }}
                          className="overflow-hidden border-t divide-y divide-[var(--border)]"
                          style={{ borderColor: 'var(--border)' }}
                        >
                          <div
                            className="flex items-center justify-between gap-3 px-4 py-3"
                            style={{ borderColor: 'var(--border)' }}
                          >
                            <div className="flex items-start gap-3 min-w-0 flex-1">
                              <div
                                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                                style={{
                                  background: joinChannelPaused
                                    ? 'var(--warn-soft)'
                                    : 'var(--brand-soft)',
                                  color: joinChannelPaused
                                    ? 'var(--warn)'
                                    : 'var(--brand-text)',
                                }}
                              >
                                <Lock className="h-4 w-4" />
                              </div>
                              <div className="min-w-0">
                                <label
                                  id={adminJoinLabelId}
                                  htmlFor={adminJoinSwitchId}
                                  className="block text-sm font-semibold cursor-pointer"
                                >
                                  開放新帳號註冊
                                </label>
                                <p
                                  className="mt-0.5 text-xs leading-relaxed"
                                  style={{ color: 'var(--muted)' }}
                                >
                                  {joinChannelPaused
                                    ? '已暫停 · 無法註冊新帳號，既有帳號不受影響'
                                    : '開放中 · 允許新成員透過入口連結建立 Passkey 帳號'}
                                </p>
                              </div>
                            </div>
                            <AppleSwitch
                              id={adminJoinSwitchId}
                              ariaLabelledBy={adminJoinLabelId}
                              checked={!joinChannelPaused}
                              disabled={busy}
                              onChange={(nextOpen) => {
                                const willPause = !nextOpen;
                                setConfirmState({
                                  title: willPause
                                    ? '暫停新帳號註冊通道？'
                                    : '重新開放新帳號註冊？',
                                  description: willPause
                                    ? '暫停後新使用者將無法註冊新帳號，既有帳號與帳本不受影響。'
                                    : '開放後取得專屬入口連結的使用者將可建立新 Passkey 帳號。',
                                  confirmLabel: willPause ? '確認暫停' : '確認開放',
                                  confirmTone: willPause ? 'danger' : 'primary',
                                  onConfirm: () => onToggleJoinChannel(willPause),
                                });
                              }}
                            />
                          </div>

                          <div
                            className="flex items-center justify-between gap-3 px-4 py-3"
                            style={{ borderColor: 'var(--border)' }}
                          >
                            <div className="flex items-start gap-3 min-w-0 flex-1">
                              <div
                                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                                style={{
                                  background: deviceBindPaused
                                    ? 'var(--warn-soft)'
                                    : 'var(--brand-soft)',
                                  color: deviceBindPaused
                                    ? 'var(--warn)'
                                    : 'var(--brand-text)',
                                }}
                              >
                                <Smartphone className="h-4 w-4" />
                              </div>
                              <div className="min-w-0">
                                <label
                                  id={adminBindLabelId}
                                  htmlFor={adminBindSwitchId}
                                  className="block text-sm font-semibold cursor-pointer"
                                >
                                  允許新增與換機綁定
                                </label>
                                <p
                                  className="mt-0.5 text-xs leading-relaxed"
                                  style={{ color: 'var(--muted)' }}
                                >
                                  {deviceBindPaused
                                    ? '已暫停 · 阻止任何人新增備用裝置或換機重綁 Passkey'
                                    : '開放中 · 允許成員綁定多台裝置或進行換機重綁'}
                                </p>
                              </div>
                            </div>
                            <AppleSwitch
                              id={adminBindSwitchId}
                              ariaLabelledBy={adminBindLabelId}
                              checked={!deviceBindPaused}
                              disabled={busy}
                              onChange={(nextOpen) => {
                                const willPause = !nextOpen;
                                setConfirmState({
                                  title: willPause
                                    ? '暫停新增與換機綁定？'
                                    : '重新開放新增與換機綁定？',
                                  description: willPause
                                    ? '暫停後所有成員將無法新增跨平台裝置或進行換機重綁，已登入的裝置不受影響。'
                                    : '開放後成員將可正常新增備用裝置與換機重綁 Passkey。',
                                  confirmLabel: willPause ? '確認暫停' : '確認開放',
                                  confirmTone: willPause ? 'danger' : 'primary',
                                  onConfirm: () => onToggleDeviceBind(willPause),
                                });
                              }}
                            />
                          </div>

                          {onToggleLoginPaused && (
                            <div
                              className="flex items-center justify-between gap-3 px-4 py-3"
                              style={{ borderColor: 'var(--border)' }}
                            >
                              <div className="flex items-start gap-3 min-w-0 flex-1">
                                <div
                                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                                  style={{
                                    background: loginPaused
                                      ? 'var(--warn-soft)'
                                      : 'var(--brand-soft)',
                                    color: loginPaused
                                      ? 'var(--warn)'
                                      : 'var(--brand-text)',
                                  }}
                                >
                                  <Shield className="h-4 w-4" />
                                </div>
                                <div className="min-w-0">
                                  <label
                                    id={adminLoginLabelId}
                                    htmlFor={adminLoginSwitchId}
                                    className="block text-sm font-semibold cursor-pointer"
                                  >
                                    允許其他帳號登入
                                  </label>
                                  <p
                                    className="mt-0.5 text-xs leading-relaxed"
                                    style={{ color: 'var(--muted)' }}
                                  >
                                    {loginPaused
                                      ? '已暫停 · 已登入裝置不受影響，但登出後將無法重新登入'
                                      : '關閉後僅系統管理員可新登入，已登入中的裝置不受影響'}
                                  </p>
                                </div>
                              </div>
                              <AppleSwitch
                                id={adminLoginSwitchId}
                                ariaLabelledBy={adminLoginLabelId}
                                checked={!loginPaused}
                                disabled={busy}
                                onChange={(nextOpen) => {
                                  const willPause = !nextOpen;
                                  setConfirmState({
                                    title: willPause
                                      ? '暫停其他帳號登入？'
                                      : '重新開放其他帳號登入？',
                                    description: willPause
                                      ? '暫停後僅系統管理員可以新登入，已登入中的成員裝置不受影響，但登出後將無法再登入。'
                                      : '開放後所有既有成員皆可重新使用 Passkey 登入。',
                                    confirmLabel: willPause ? '確認暫停' : '確認開放',
                                    confirmTone: willPause ? 'danger' : 'primary',
                                    onConfirm: () =>
                                      onToggleLoginPaused(willPause),
                                  });
                                }}
                              />
                            </div>
                          )}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </section>

                  {/* Collapsible Card 2: 緊急維護控制 */}
                  <section
                    className={`rounded-3xl overflow-hidden transition-all duration-200 ${
                      activeAdminSection === 'maintenance'
                        ? 'ring-1 ring-[var(--danger)]/40 shadow-md'
                        : activeAdminSection !== null
                          ? 'opacity-75 hover:opacity-100'
                          : ''
                    }`}
                    style={{
                      background:
                        activeAdminSection === 'maintenance'
                          ? 'var(--card)'
                          : undefined,
                      border: maintenanceMode
                        ? '1.5px solid var(--danger)'
                        : '1px solid var(--border)',
                    }}
                  >
                    <button
                      type="button"
                      aria-expanded={activeAdminSection === 'maintenance'}
                      aria-controls={adminMaintPanelId}
                      onClick={() =>
                        setActiveAdminSection((prev) =>
                          prev === 'maintenance' ? null : 'maintenance'
                        )
                      }
                      className={`flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors cursor-pointer ${
                        activeAdminSection === 'maintenance'
                          ? ''
                          : 'bg-white/95 dark:bg-white/[0.045] hover:bg-black/[0.02] dark:hover:bg-white/[0.03]'
                      }`}
                      style={
                        activeAdminSection === 'maintenance'
                          ? { background: 'var(--danger-soft)' }
                          : undefined
                      }
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <div
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                          style={{
                            background:
                              activeAdminSection === 'maintenance'
                                ? 'var(--card)'
                                : maintenanceMode
                                  ? 'var(--danger-soft)'
                                  : 'var(--subtle)',
                            color: maintenanceMode
                              ? 'var(--danger)'
                              : activeAdminSection === 'maintenance'
                                ? 'var(--danger)'
                                : 'var(--ink)',
                          }}
                        >
                          <Wrench className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p
                              className="text-sm font-semibold"
                              style={
                                maintenanceMode
                                  ? { color: 'var(--danger)' }
                                  : undefined
                              }
                            >
                              緊急維護控制
                            </p>
                            {(activeAdminSection === 'maintenance' ||
                              maintenanceMode) && (
                              <span
                                className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                style={{
                                  background:
                                    activeAdminSection === 'maintenance'
                                      ? 'var(--card)'
                                      : 'var(--danger-soft)',
                                  color: 'var(--danger)',
                                  border: '1px solid var(--border)',
                                }}
                              >
                                {maintenanceMode ? '維護中' : '編輯中'}
                              </span>
                            )}
                          </div>
                          <p
                            className="mt-0.5 text-xs leading-snug"
                            style={{
                              color: maintenanceMode
                                ? 'var(--danger)'
                                : 'var(--muted)',
                            }}
                          >
                            {maintenanceMode
                              ? '目前僅系統管理員可存取服務'
                              : '目前正常營運 · 系統檢修時可展開切換'}
                          </p>
                        </div>
                      </div>
                      <ChevronRight
                        className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                          activeAdminSection === 'maintenance'
                            ? 'rotate-90'
                            : ''
                        }`}
                        style={{
                          color:
                            activeAdminSection === 'maintenance'
                              ? 'var(--danger)'
                              : 'var(--muted)',
                        }}
                      />
                    </button>

                    <AnimatePresence initial={false}>
                      {activeAdminSection === 'maintenance' && (
                        <motion.div
                          id={adminMaintPanelId}
                          initial={
                            reducedMotion
                              ? { opacity: 0 }
                              : { height: 0, opacity: 0 }
                          }
                          animate={
                            reducedMotion
                              ? { opacity: 1 }
                              : { height: 'auto', opacity: 1 }
                          }
                          exit={
                            reducedMotion
                              ? { opacity: 0 }
                              : { height: 0, opacity: 0 }
                          }
                          transition={{
                            duration: reducedMotion ? 0.01 : 0.22,
                            ease: APPLE_EASE,
                          }}
                          className="overflow-hidden border-t"
                          style={{ borderColor: 'var(--border)' }}
                        >
                          <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                            <div className="min-w-0 flex-1">
                              <label
                                id={adminMaintLabelId}
                                htmlFor={adminMaintSwitchId}
                                className="block text-sm font-semibold cursor-pointer"
                              >
                                維護模式
                              </label>
                              <p
                                className="mt-0.5 text-xs leading-relaxed"
                                style={{ color: 'var(--muted)' }}
                              >
                                {maintenanceMode
                                  ? '已開啟 · 目前僅系統管理員可存取服務，其餘成員將看到維護畫面'
                                  : '開啟後僅管理員可存取，適合系統檢修時暫停一般存取'}
                              </p>
                            </div>
                            <AppleSwitch
                              id={adminMaintSwitchId}
                              ariaLabelledBy={adminMaintLabelId}
                              tone="danger"
                              checked={maintenanceMode}
                              disabled={busy}
                              onChange={(nextMaintenance) => {
                                setConfirmState({
                                  title: nextMaintenance
                                    ? '開啟系統維護模式？'
                                    : '關閉系統維護模式？',
                                  description: nextMaintenance
                                    ? '開啟後所有非管理員成員將暫時無法存取服務並看到維護通知，所有帳本資料皆安全保存。'
                                    : '關閉維護模式後，所有成員將立即恢復正常存取服務。',
                                  confirmLabel: nextMaintenance
                                    ? '開啟維護模式'
                                    : '恢復正常服務',
                                  confirmTone: nextMaintenance
                                    ? 'danger'
                                    : 'primary',
                                  onConfirm: () =>
                                    onToggleMaintenance(nextMaintenance),
                                });
                              }}
                            />
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </section>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
      </div>

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title ?? ''}
        description={confirmState?.description}
        confirmLabel={confirmState?.confirmLabel ?? '確認'}
        confirmTone={confirmState?.confirmTone ?? 'danger'}
        busy={confirmBusy || deletingAccount}
        onConfirm={() => void runConfirmedAction()}
        onCancel={() => {
          if (!confirmBusy && !deletingAccount) {
            setConfirmState(null);
          }
        }}
      />
    </div>
  );
}
