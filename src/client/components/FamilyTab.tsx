import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Bell,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Fingerprint,
  FolderPlus,
  HelpCircle,
  QrCode,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserPlus,
  UserX,
} from 'lucide-react';
import { fetchLatestFxRate } from '../lib/fx-client';
import type {
  AiModelConfig,
  AiThinkingLevel,
  BackgroundSyncPrefs,
  TripDetail,
  TripMember,
} from '../types';
import { AvatarPickerModal } from './AvatarPickerModal';
import { MemberAvatar } from './MemberAvatar';
import {
  DESTINATION_CHIPS,
  HOME_COUNTRY_CHIPS,
  parseDestinations,
  toggleDestinationChip,
} from './TripSetupForm';

const DEFAULT_AI_MODEL_ID = 'gemini-helium';

const AI_MODEL_PRESETS = [
  {
    id: 'gemini-4-hydrogen',
    shortName: 'Gemini Hydrogen',
    label: 'Gemini Hydrogen · 平衡推理',
  },
  {
    id: 'gemini-helium',
    shortName: 'Gemini Helium',
    label: 'Gemini Helium · 預設推薦',
  },
  {
    id: 'gemini-4-neon',
    shortName: 'Gemini Neon',
    label: 'Gemini Neon · 深度旗艦',
  },
];

const DEFAULT_AI_MODELS: AiModelConfig = {
  chat: DEFAULT_AI_MODEL_ID,
  translate: DEFAULT_AI_MODEL_ID,
  voice: DEFAULT_AI_MODEL_ID,
  parseText: DEFAULT_AI_MODEL_ID,
  parseImage: DEFAULT_AI_MODEL_ID,
  thinkingLevel: 'off',
};

const THINKING_LEVEL_OPTIONS: Array<{
  id: AiThinkingLevel;
  label: string;
  desc: string;
}> = [
  { id: 'off', label: '最低／關閉', desc: '回應最快也最省費，適合日常翻譯、快記與問路' },
  { id: 'low', label: '輕量', desc: '稍微思考後作答，兼顧速度與收據計算準確度' },
  { id: 'medium', label: '中度', desc: '較仔細推理，回覆會稍等幾秒' },
  { id: 'high', label: '深度', desc: '最仔細分析複雜問題，等待時間最長' },
];

function isUnifiedModelConfig(cfg: AiModelConfig): boolean {
  return (
    cfg.chat === cfg.translate &&
    cfg.translate === cfg.voice &&
    cfg.voice === cfg.parseText &&
    cfg.parseText === cfg.parseImage
  );
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

type AiUsageSummary = {
  totals: { calls: number; promptTokens: number; outputTokens: number };
  byModel: Array<{
    model: string;
    calls: number;
    promptTokens: number;
    outputTokens: number;
  }>;
};

function getModelDisplayName(modelId: string): string {
  return (
    AI_MODEL_PRESETS.find((p) => p.id === modelId)?.shortName ||
    modelId ||
    '自訂模型'
  );
}

const AI_FEATURE_SLOTS: Array<{
  key: keyof AiModelConfig;
  label: string;
}> = [
  { key: 'chat', label: 'AI 推薦或詢問' },
  { key: 'translate', label: '雙向文字翻譯' },
  { key: 'voice', label: '語音功能 · 翻譯、快記與對話' },
  { key: 'parseText', label: '文字快記' },
  { key: 'parseImage', label: '拍菜單、商品與收據' },
];

interface Props {
  trip: TripDetail;
  trips: TripDetail[];
  isGlobalOwner: boolean;
  members: TripMember[];
  currentUserId: string;
  stepUpActive: boolean;
  elderFont: boolean;
  onSelectTrip: (tripId: string) => void;
  onOpenCreateTrip: () => void;
  onStartTour: () => void;
  onCreateInvite: (
    purpose: 'join_trip' | 'rebind_passkey',
    targetUserId?: string,
    expiresInSeconds?: number
  ) => Promise<void>;
  onMemberAction: (
    userId: string,
    action: 'approve' | 'revoke'
  ) => Promise<void>;
  onPurgeReceipts: () => Promise<void>;
  latestInvite: {
    url: string;
    expiresAt: string;
    purpose: 'join_trip' | 'rebind_passkey';
  } | null;
  syncPrefs: BackgroundSyncPrefs;
  onChangeSyncPrefs: (next: BackgroundSyncPrefs) => void;
  onTripUpdated: () => Promise<void>;
  onNotify: (msg: string) => void;
  busy: boolean;
}

export function FamilyTab({
  trip,
  trips,
  isGlobalOwner,
  members,
  currentUserId,
  stepUpActive,
  elderFont,
  onSelectTrip,
  onOpenCreateTrip,
  onStartTour,
  onCreateInvite,
  onMemberAction,
  onPurgeReceipts,
  latestInvite,
  syncPrefs,
  onChangeSyncPrefs,
  onTripUpdated,
  onNotify,
  busy,
}: Props) {
  const isOwner = trip.role === 'owner';
  const isAdmin = trip.role === 'owner' || trip.role === 'admin';

  // Clean progressive-disclosure accordion state (all collapsed by default)
  const [openSection, setOpenSection] = useState<
    'invite' | 'sync' | 'presets' | 'ai' | null
  >(latestInvite ? 'invite' : null);

  const [inviteSeconds, setInviteSeconds] = useState<30 | 60>(30);
  const [inviteQrDataUrl, setInviteQrDataUrl] = useState<string | null>(null);
  const [inviteRemainingSec, setInviteRemainingSec] = useState<number>(0);

  useEffect(() => {
    if (!latestInvite) {
      setInviteQrDataUrl(null);
      setInviteRemainingSec(0);
      return;
    }
    setOpenSection('invite');
    let active = true;
    QRCode.toDataURL(latestInvite.url, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((dataUrl) => {
        if (active) setInviteQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (active) setInviteQrDataUrl(null);
      });

    const calcRemaining = () =>
      Math.max(
        0,
        Math.ceil((Date.parse(latestInvite.expiresAt) - Date.now()) / 1000)
      );
    setInviteRemainingSec(calcRemaining());
    const timer = window.setInterval(() => {
      setInviteRemainingSec(calcRemaining());
    }, 500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [latestInvite]);
  const initialAiModels = trip.aiModels ?? DEFAULT_AI_MODELS;
  const [aiModels, setAiModels] = useState<AiModelConfig>(initialAiModels);
  const [aiAssignMode, setAiAssignMode] = useState<'unified' | 'per_feature'>(
    isUnifiedModelConfig(initialAiModels) ? 'unified' : 'per_feature'
  );
  const [savingAiModels, setSavingAiModels] = useState(false);
  const [aiUsage, setAiUsage] = useState<AiUsageSummary | null>(null);
  const [aiUsageLoading, setAiUsageLoading] = useState(false);

  async function loadAiUsage() {
    setAiUsageLoading(true);
    try {
      const res = await fetch(`/api/trips/${trip.id}/ai/usage`);
      if (res.ok) setAiUsage((await res.json()) as AiUsageSummary);
    } catch {
      // Usage stats are informational only
    } finally {
      setAiUsageLoading(false);
    }
  }

  useEffect(() => {
    if (isOwner && openSection === 'ai') void loadAiUsage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOwner, openSection, trip.id]);

  useEffect(() => {
    if (isOwner && trip.aiModels) {
      setAiModels(trip.aiModels);
      setAiAssignMode(
        isUnifiedModelConfig(trip.aiModels) ? 'unified' : 'per_feature'
      );
    }
  }, [isOwner, trip.aiModels]);

  function applyUnifiedModel(modelId: string) {
    setAiModels((prev) => ({
      chat: modelId,
      translate: modelId,
      voice: modelId,
      parseText: modelId,
      parseImage: modelId,
      thinkingLevel: prev.thinkingLevel ?? 'off',
    }));
  }

  const [targetLanguage, setTargetLanguage] = useState(trip.targetLanguage);
  const [destination, setDestination] = useState(trip.destination ?? '');
  const [homeCountry, setHomeCountry] = useState(trip.homeCountry || '台灣');
  const [defaultCurrency, setDefaultCurrency] = useState(
    trip.defaultForeignCurrency
  );
  const [defaultFxRate, setDefaultFxRate] = useState(trip.defaultFxRate);
  const [defaultFxFeePct, setDefaultFxFeePct] = useState(
    Number((trip.defaultFxFeeBps / 100).toFixed(2))
  );
  const [defaultCashbackPct, setDefaultCashbackPct] = useState(
    Number((trip.defaultCashbackBps / 100).toFixed(2))
  );
  const [defaultCashbackShared, setDefaultCashbackShared] = useState(
    trip.defaultCashbackShared
  );
  const [defaultTaxRefundPct, setDefaultTaxRefundPct] = useState(
    Number((trip.defaultTaxRefundBps / 100).toFixed(2))
  );
  const [categoriesText, setCategoriesText] = useState(
    trip.customCategories.join('、')
  );
  const [savingSettings, setSavingSettings] = useState(false);
  const [fetchingFx, setFetchingFx] = useState(false);
  const [avatarTarget, setAvatarTarget] = useState<TripMember | null>(null);
  const [savingAvatar, setSavingAvatar] = useState(false);

  async function handleSaveMemberAvatar(nextAvatar: string) {
    if (!avatarTarget) return;
    setSavingAvatar(true);
    try {
      const res = await fetch(
        `/api/trips/${trip.id}/members/${avatarTarget.user_id}/avatar`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ avatar: nextAvatar }),
        }
      );
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error || '更新頭像失敗');
      }
      const targetName =
        avatarTarget.user_id === currentUserId
          ? '我的'
          : `${avatarTarget.display_name}的`;
      setAvatarTarget(null);
      await onTripUpdated();
      onNotify(`已更新${targetName}專屬頭像`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '更新頭像失敗');
    } finally {
      setSavingAvatar(false);
    }
  }

  useEffect(() => {
    setTargetLanguage(trip.targetLanguage);
    setDestination(trip.destination ?? '');
    setHomeCountry(trip.homeCountry || '台灣');
    setDefaultCurrency(trip.defaultForeignCurrency);
    setDefaultFxRate(trip.defaultFxRate);
    setDefaultFxFeePct(Number((trip.defaultFxFeeBps / 100).toFixed(2)));
    setDefaultCashbackPct(Number((trip.defaultCashbackBps / 100).toFixed(2)));
    setDefaultCashbackShared(trip.defaultCashbackShared);
    setDefaultTaxRefundPct(Number((trip.defaultTaxRefundBps / 100).toFixed(2)));
    setCategoriesText(trip.customCategories.join('、'));
  }, [trip]);

  async function handleFetchLiveFx(curOverride?: string) {
    const cur = curOverride ?? defaultCurrency;
    if (cur === 'TWD') {
      setDefaultFxRate(1);
      return;
    }
    setFetchingFx(true);
    try {
      const quote = await fetchLatestFxRate(cur, 'TWD');
      setDefaultFxRate(quote.rate);
      onNotify(`已更新 ${cur} 即時匯率 ${quote.rate} · ${quote.date}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '無法抓取即時匯率');
    } finally {
      setFetchingFx(false);
    }
  }

  function toggleSection(section: 'invite' | 'sync' | 'presets' | 'ai') {
    setOpenSection((prev) => (prev === section ? null : section));
  }

  async function handleSavePresets() {
    setSavingSettings(true);
    try {
      const customCategories = categoriesText
        .split(/[、,，\n]/)
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await fetch(`/api/trips/${trip.id}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetLanguage,
          destination: destination.trim(),
          homeCountry: homeCountry.trim() || '台灣',
          defaultForeignCurrency: defaultCurrency,
          defaultFxRate,
          defaultFxFeeBps: Math.max(0, Math.round(defaultFxFeePct * 100)),
          defaultCashbackBps: Math.max(0, Math.round(defaultCashbackPct * 100)),
          defaultCashbackShared,
          defaultTaxRefundBps: Math.max(0, Math.round(defaultTaxRefundPct * 100)),
          customCategories:
            customCategories.length > 0
              ? customCategories
              : trip.customCategories,
        }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error || '更新預設規則失敗');
      }
      await onTripUpdated();
      setOpenSection(null);
      onNotify('已更新本趟行程預設規則');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '儲存失敗');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleSaveAiModels() {
    if (!isOwner) return;
    setSavingAiModels(true);
    try {
      const payloadAiModels: AiModelConfig =
        aiAssignMode === 'unified'
          ? {
              chat: aiModels.chat,
              translate: aiModels.chat,
              voice: aiModels.chat,
              parseText: aiModels.chat,
              parseImage: aiModels.chat,
              thinkingLevel: aiModels.thinkingLevel ?? 'off',
            }
          : {
              ...aiModels,
              thinkingLevel: aiModels.thinkingLevel ?? 'off',
            };

      const res = await fetch(`/api/trips/${trip.id}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aiModels: payloadAiModels }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error || '更新 AI 模型設定失敗');
      }
      await onTripUpdated();
      setOpenSection(null);
      onNotify('已更新各功能 AI 模型');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '儲存失敗');
    } finally {
      setSavingAiModels(false);
    }
  }

  const textMain = elderFont ? 'text-base' : 'text-sm';
  const activeCount = members.filter((m) => m.status !== 'revoked').length;

  return (
    <div className="space-y-5">
      {/* Ledger Switcher & Create New Ledger Bar */}
      {(trips.length > 1 || isGlobalOwner) && (
        <section
          className="flex flex-wrap items-center justify-between gap-3 rounded-3xl px-5 py-4"
          style={{
            background: 'var(--card)',
            border: '1px solid var(--border)',
          }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="text-xs font-semibold mr-1"
              style={{ color: 'var(--muted)' }}
            >
              目前帳本
            </span>
            {trips.map((t) => {
              const active = t.id === trip.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onSelectTrip(t.id)}
                  className="rounded-full px-3.5 py-1.5 text-xs font-semibold transition"
                  style={
                    active
                      ? { background: 'var(--brand)', color: '#ffffff' }
                      : { background: 'var(--subtle)', color: 'var(--ink)' }
                  }
                >
                  {t.name}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onStartTour}
              className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold"
              style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
            >
              <HelpCircle
                className="h-3.5 w-3.5"
                style={{ color: 'var(--brand)' }}
              />
              新手導覽
            </button>
            {isGlobalOwner && (
              <button
                type="button"
                onClick={onOpenCreateTrip}
                className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-white"
                style={{ background: 'var(--brand)' }}
              >
                <FolderPlus className="h-3.5 w-3.5" />
                建立新帳本
              </button>
            )}
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 xl:gap-7 lg:items-start">
      {/* 1. Clean Family Roster Card with Initial Avatars & Compact Invite Trigger */}
      <section
        className="rounded-3xl overflow-hidden lg:col-span-6"
        style={{
          background: 'var(--card)',
          border: '1px solid var(--border)',
        }}
      >
        <div
          className="flex items-center justify-between gap-2 px-5 py-4 border-b"
          style={{ borderColor: 'var(--border)' }}
        >
          <div>
            <p className="text-sm font-bold">行程成員</p>
            <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
              共 {activeCount} 位 ·{' '}
              {isAdmin
                ? stepUpActive
                  ? '管理驗證有效'
                  : '管理操作需 Passkey 驗證'
                : '帳號由 Passkey 保護'}
            </p>
          </div>

          {isAdmin && (
            <button
              type="button"
              onClick={() => toggleSection('invite')}
              className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold text-white"
              style={{ background: 'var(--brand)' }}
            >
              <UserPlus className="h-3.5 w-3.5" />
              邀請家人
            </button>
          )}
        </div>

        {/* Inline Expandable 30s / 1min One-Time QR Invite Panel */}
        {isAdmin && openSection === 'invite' && (
          <div
            className="px-5 py-4 space-y-3 border-b"
            style={{
              background: 'var(--subtle)',
              borderColor: 'var(--border)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div
                className="grid grid-cols-2 gap-1 rounded-xl p-1 text-xs font-semibold"
                style={{ background: 'var(--card)' }}
              >
                {(
                  [
                    { sec: 30, label: '30 秒' },
                    { sec: 60, label: '1 分鐘' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.sec}
                    type="button"
                    onClick={() => setInviteSeconds(opt.sec)}
                    className="rounded-lg px-3 py-1.5"
                    style={
                      inviteSeconds === opt.sec
                        ? { background: 'var(--brand)', color: '#ffffff' }
                        : { color: 'var(--muted)' }
                    }
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onCreateInvite('join_trip', undefined, inviteSeconds)
                }
                className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                style={{ background: 'var(--brand)' }}
              >
                <QrCode className="h-3.5 w-3.5" />
                產生邀請 QR Code
              </button>
            </div>

            {latestInvite && (
              <div
                className="rounded-2xl p-4 flex flex-col items-center gap-3 text-center"
                style={{
                  background: 'var(--card)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold tabular-nums">
                  <Clock
                    className="h-3.5 w-3.5"
                    style={{
                      color:
                        inviteRemainingSec === 0
                          ? 'var(--danger)'
                          : inviteRemainingSec <= 10
                            ? 'var(--warn)'
                            : 'var(--brand)',
                    }}
                  />
                  <span
                    style={{
                      color:
                        inviteRemainingSec === 0
                          ? 'var(--danger)'
                          : inviteRemainingSec <= 10
                            ? 'var(--warn)'
                            : 'var(--ink)',
                    }}
                  >
                    {inviteRemainingSec === 0
                      ? 'QR Code 已過期 · 請重新產生'
                      : `${
                          latestInvite.purpose === 'rebind_passkey'
                            ? '換機重綁 QR · '
                            : '限次邀請 QR · '
                        }剩餘 ${Math.floor(inviteRemainingSec / 60)}:${String(
                          inviteRemainingSec % 60
                        ).padStart(2, '0')}`}
                  </span>
                </div>

                {inviteQrDataUrl && (
                  <div
                    className={`relative rounded-2xl bg-white p-2.5 shadow-sm transition ${
                      inviteRemainingSec === 0 ? 'opacity-25 blur-[2px]' : ''
                    }`}
                  >
                    <img
                      src={inviteQrDataUrl}
                      alt="一次性行程邀請 QR Code"
                      className="h-52 w-52 block"
                    />
                  </div>
                )}

                <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                  請家人直接用 iPhone 相機掃描即可開 Safari 綁定 Passkey
                </p>

                <button
                  type="button"
                  disabled={inviteRemainingSec === 0}
                  onClick={() => {
                    void navigator.clipboard.writeText(latestInvite.url);
                    onNotify('已複製一次性邀請連結');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-40"
                  style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  備用 · 複製連結
                </button>
              </div>
            )}
          </div>
        )}

        {/* Member List Rows */}
        <ul className="divide-y" style={{ borderColor: 'var(--border)' }}>
          {members.map((m) => {
            const canEditAvatar =
              m.status !== 'revoked' && m.user_id === currentUserId;
            return (
              <li
                key={m.user_id}
                className="flex items-center justify-between gap-3 px-5 py-3.5"
                style={{ borderColor: 'var(--border)' }}
              >
                <div className="flex items-center gap-3 min-w-0">
                  {canEditAvatar ? (
                    <button
                      type="button"
                      onClick={() => setAvatarTarget(m)}
                      title="更換專屬頭像"
                      className="group relative shrink-0 rounded-full"
                    >
                      <MemberAvatar
                        name={m.display_name}
                        avatar={m.avatar}
                        userId={m.user_id}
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
                  ) : (
                    <MemberAvatar
                      name={m.display_name}
                      avatar={m.avatar}
                      userId={m.user_id}
                      size="lg"
                    />
                  )}
                  <div className="min-w-0">
                    <p className={`truncate font-semibold ${textMain}`}>
                      {m.display_name}
                      {m.user_id === currentUserId ? ' · 本人' : ''}
                    </p>
                    <p
                      className="text-xs"
                      style={{
                        color:
                          m.status === 'pending_approval'
                            ? 'var(--warn)'
                            : 'var(--muted)',
                      }}
                    >
                      {m.status === 'pending_approval'
                        ? '等待核准'
                        : m.status === 'revoked'
                          ? '已撤銷'
                          : m.role === 'owner'
                            ? '管理員'
                            : m.role === 'admin'
                              ? '共同管理員'
                              : '成員'}
                      {canEditAvatar ? ' · 點頭像可更換' : ''}
                    </p>
                  </div>
                </div>

                {isAdmin &&
                  m.user_id !== currentUserId &&
                  m.status !== 'revoked' && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      {m.status === 'pending_approval' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onMemberAction(m.user_id, 'approve')}
                          title="核准前會要求 Face ID / Touch ID 確認"
                          className="inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold text-white"
                          style={{ background: 'var(--pos)' }}
                        >
                          <Fingerprint className="h-3.5 w-3.5" />
                          核准
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          onCreateInvite(
                            'rebind_passkey',
                            m.user_id,
                            inviteSeconds
                          )
                        }
                        aria-label="換機重綁"
                        className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium"
                        style={{
                          background: 'var(--subtle)',
                          color: 'var(--ink)',
                        }}
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        重綁
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onMemberAction(m.user_id, 'revoke')}
                        aria-label="撤銷權限"
                        className="inline-flex items-center justify-center rounded-xl p-1.5"
                        style={{
                          background: 'var(--danger-soft)',
                          color: 'var(--danger)',
                        }}
                      >
                        <UserX className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
              </li>
            );
          })}
        </ul>
      </section>

      {/* 2. iOS Settings-Style Grouped Panel (Sync for Everyone + Admin Controls) */}
      <div className="space-y-4 lg:col-span-6">
        <section
          className="rounded-3xl overflow-hidden divide-y"
          style={{
            background: 'var(--card)',
            border: '1px solid var(--border)',
          }}
        >
          {/* Row 0 (Everyone): Background Auto-Sync & Live Update Alerts */}
          <div style={{ borderColor: 'var(--border)' }}>
            <button
              type="button"
              onClick={() => toggleSection('sync')}
              className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                  style={{
                    background: 'var(--brand-soft)',
                    color: 'var(--brand)',
                  }}
                >
                  <Bell className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold">背景自動更新與提醒</p>
                  <p
                    className="truncate text-xs tabular-nums"
                    style={{ color: 'var(--muted)' }}
                  >
                    {syncPrefs.enabled
                      ? `每 ${syncPrefs.intervalSec} 秒自動同步 · 切回畫面即更新`
                      : '已暫停背景更新 · 僅手動重整'}
                  </p>
                </div>
              </div>
              {openSection === 'sync' ? (
                <ChevronDown
                  className="h-4 w-4 shrink-0"
                  style={{ color: 'var(--muted)' }}
                />
              ) : (
                <ChevronRight
                  className="h-4 w-4 shrink-0"
                  style={{ color: 'var(--muted)' }}
                />
              )}
            </button>

            {openSection === 'sync' && (
              <div
                className="px-5 pb-5 pt-3 space-y-3 text-xs border-t"
                style={{ borderColor: 'var(--border)' }}
              >
                <label
                  className="flex cursor-pointer items-center justify-between rounded-2xl px-3.5 py-3"
                  style={{ background: 'var(--subtle)' }}
                >
                  <div>
                    <p className="font-semibold">啟用背景自動更新</p>
                    <p
                      className="mt-0.5 text-[11px]"
                      style={{ color: 'var(--muted)' }}
                    >
                      有新動態自動更新畫面，不需手動下拉重整
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={syncPrefs.enabled}
                    onChange={(e) =>
                      onChangeSyncPrefs({
                        ...syncPrefs,
                        enabled: e.target.checked,
                      })
                    }
                    className="h-4 w-4 shrink-0 accent-[#2b5cd9]"
                  />
                </label>

                {syncPrefs.enabled && (
                  <>
                    <div className="space-y-1.5">
                      <span style={{ color: 'var(--muted)' }}>背景檢查頻率</span>
                      <div
                        className="grid grid-cols-4 gap-1 rounded-xl p-1 font-semibold tabular-nums"
                        style={{ background: 'var(--subtle)' }}
                      >
                        {([5, 10, 30, 60] as const).map((sec) => (
                          <button
                            key={sec}
                            type="button"
                            onClick={() =>
                              onChangeSyncPrefs({
                                ...syncPrefs,
                                intervalSec: sec,
                              })
                            }
                            className="rounded-lg py-2 transition"
                            style={
                              syncPrefs.intervalSec === sec
                                ? {
                                    background: 'var(--card)',
                                    color: 'var(--ink)',
                                  }
                                : { color: 'var(--muted)' }
                            }
                          >
                            {sec} 秒
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <span style={{ color: 'var(--muted)' }}>
                        自動更新時顯示浮動提醒
                      </span>
                      <label
                        className="flex cursor-pointer items-center justify-between rounded-xl px-3.5 py-2.5"
                        style={{ background: 'var(--subtle)' }}
                      >
                        <span>有人申請加入行程</span>
                        <input
                          type="checkbox"
                          checked={syncPrefs.notifyNewMember}
                          onChange={(e) =>
                            onChangeSyncPrefs({
                              ...syncPrefs,
                              notifyNewMember: e.target.checked,
                            })
                          }
                          className="h-4 w-4 accent-[#2b5cd9]"
                        />
                      </label>
                      <label
                        className="flex cursor-pointer items-center justify-between rounded-xl px-3.5 py-2.5"
                        style={{ background: 'var(--subtle)' }}
                      >
                        <span>有新增消費紀錄</span>
                        <input
                          type="checkbox"
                          checked={syncPrefs.notifyNewExpense}
                          onChange={(e) =>
                            onChangeSyncPrefs({
                              ...syncPrefs,
                              notifyNewExpense: e.target.checked,
                            })
                          }
                          className="h-4 w-4 accent-[#2b5cd9]"
                        />
                      </label>
                      <label
                        className="flex cursor-pointer items-center justify-between rounded-xl px-3.5 py-2.5"
                        style={{ background: 'var(--subtle)' }}
                      >
                        <span>有人更新消費、分帳或收款</span>
                        <input
                          type="checkbox"
                          checked={syncPrefs.notifyUpdateExpense}
                          onChange={(e) =>
                            onChangeSyncPrefs({
                              ...syncPrefs,
                              notifyUpdateExpense: e.target.checked,
                            })
                          }
                          className="h-4 w-4 accent-[#2b5cd9]"
                        />
                      </label>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Admin-only Rows */}
          {isAdmin && (
            <>
              {/* Row A: Trip Defaults */}
          <div style={{ borderColor: 'var(--border)' }}>
            <button
              type="button"
              onClick={() => toggleSection('presets')}
              className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                  style={{
                    background: 'var(--brand-soft)',
                    color: 'var(--brand)',
                  }}
                >
                  <SlidersHorizontal className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold">地點、匯率與分類規則</p>
                  <p
                    className="truncate text-xs tabular-nums"
                    style={{ color: 'var(--muted)' }}
                  >
                    {[
                      trip.destination || null,
                      `帶回${trip.homeCountry || '台灣'}`,
                      `${trip.defaultForeignCurrency} ${trip.defaultFxRate}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
              </div>
              {openSection === 'presets' ? (
                <ChevronDown
                  className="h-4 w-4 shrink-0"
                  style={{ color: 'var(--muted)' }}
                />
              ) : (
                <ChevronRight
                  className="h-4 w-4 shrink-0"
                  style={{ color: 'var(--muted)' }}
                />
              )}
            </button>

            {openSection === 'presets' && (
              <div
                className="px-5 pb-5 pt-2 space-y-3 text-xs border-t"
                style={{ borderColor: 'var(--border)' }}
              >
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span style={{ color: 'var(--muted)' }}>主要語言</span>
                    <div
                      className="mt-1 grid grid-cols-2 gap-1 rounded-xl p-1 font-semibold"
                      style={{ background: 'var(--subtle)' }}
                    >
                      {[
                        { id: 'ja', label: '日文', cur: 'JPY', fx: 0.215, tax: 10 },
                        { id: 'ko', label: '韓文', cur: 'KRW', fx: 0.0235, tax: 7 },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setTargetLanguage(opt.id as 'ja' | 'ko');
                            setDefaultCurrency(opt.cur);
                            setDefaultFxRate(opt.fx);
                            setDefaultTaxRefundPct(opt.tax);
                          }}
                          className="rounded-lg py-1.5"
                          style={
                            targetLanguage === opt.id
                              ? { background: 'var(--card)', color: 'var(--ink)' }
                              : { color: 'var(--muted)' }
                          }
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="block">
                    <span style={{ color: 'var(--muted)' }}>預設外幣</span>
                    <select
                      value={defaultCurrency}
                      onChange={(e) => setDefaultCurrency(e.target.value)}
                      className="mt-1 w-full rounded-xl px-3 py-2 text-sm font-semibold"
                      style={{ background: 'var(--subtle)' }}
                    >
                      <option value="JPY">JPY 日圓</option>
                      <option value="KRW">KRW 韓元</option>
                      <option value="TWD">TWD 台幣</option>
                    </select>
                  </label>

                  <div className="col-span-2 space-y-1.5">
                    <span style={{ color: 'var(--muted)' }}>
                      主要旅遊地點 · 可複選或以頓號輸入多個地區
                    </span>
                    <input
                      type="text"
                      value={destination}
                      onChange={(e) => setDestination(e.target.value)}
                      placeholder={
                        targetLanguage === 'ko'
                          ? '例如 首爾・明洞、聖水洞、釜山'
                          : '例如 大阪・心齋橋、京都'
                      }
                      className="w-full rounded-xl px-3 py-2 text-sm"
                      style={{ background: 'var(--subtle)' }}
                    />
                    <div className="flex flex-wrap gap-1">
                      {DESTINATION_CHIPS[
                        targetLanguage === 'ko'
                          ? 'ko'
                          : targetLanguage === 'other'
                            ? 'other'
                            : 'ja'
                      ].map((city) => {
                        const selected =
                          parseDestinations(destination).includes(city);
                        return (
                          <button
                            key={city}
                            type="button"
                            onClick={() =>
                              setDestination((prev) =>
                                toggleDestinationChip(prev, city)
                              )
                            }
                            className="rounded-full px-2.5 py-1 text-[11px] font-medium transition"
                            style={
                              selected
                                ? {
                                    background: 'var(--brand)',
                                    color: '#ffffff',
                                  }
                                : {
                                    background: 'var(--subtle)',
                                    color: 'var(--muted)',
                                  }
                            }
                          >
                            {city}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="col-span-2 space-y-1.5">
                    <span style={{ color: 'var(--muted)' }}>
                      回程帶回國家 · AI 判斷海關檢疫規定用
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="text"
                        value={homeCountry}
                        onChange={(e) => setHomeCountry(e.target.value)}
                        placeholder="台灣"
                        className="w-32 rounded-xl px-3 py-1.5 text-sm"
                        style={{ background: 'var(--subtle)' }}
                      />
                      {HOME_COUNTRY_CHIPS.map((hc) => (
                        <button
                          key={hc}
                          type="button"
                          onClick={() => setHomeCountry(hc)}
                          className="rounded-full px-2.5 py-1 text-[11px] font-medium transition"
                          style={
                            homeCountry === hc
                              ? { background: 'var(--brand)', color: '#ffffff' }
                              : {
                                  background: 'var(--subtle)',
                                  color: 'var(--muted)',
                                }
                          }
                        >
                          {hc}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="block">
                    <div className="flex items-center justify-between gap-1">
                      <span style={{ color: 'var(--muted)' }}>預設匯率</span>
                      {defaultCurrency !== 'TWD' && (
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
                          {fetchingFx ? '抓取中…' : '抓即時匯率'}
                        </button>
                      )}
                    </div>
                    <input
                      type="number"
                      step="0.0005"
                      min={0.001}
                      value={defaultFxRate}
                      onChange={(e) => setDefaultFxRate(Number(e.target.value))}
                      className="mt-1 w-full rounded-xl px-3 py-2 text-sm tabular-nums"
                      style={{ background: 'var(--subtle)' }}
                    />
                  </div>

                  <label className="block">
                    <span style={{ color: 'var(--muted)' }}>海外手續費 %</span>
                    <input
                      type="number"
                      step="0.1"
                      min={0}
                      value={defaultFxFeePct}
                      onChange={(e) =>
                        setDefaultFxFeePct(Number(e.target.value))
                      }
                      className="mt-1 w-full rounded-xl px-3 py-2 text-sm tabular-nums"
                      style={{ background: 'var(--subtle)' }}
                    />
                  </label>

                  <label className="block">
                    <span style={{ color: 'var(--muted)' }}>刷卡回饋 %</span>
                    <input
                      type="number"
                      step="0.1"
                      min={0}
                      value={defaultCashbackPct}
                      onChange={(e) =>
                        setDefaultCashbackPct(Number(e.target.value))
                      }
                      className="mt-1 w-full rounded-xl px-3 py-2 text-sm tabular-nums"
                      style={{ background: 'var(--subtle)' }}
                    />
                  </label>

                  <label className="block">
                    <span style={{ color: 'var(--muted)' }}>免稅或退稅 %</span>
                    <input
                      type="number"
                      step="0.5"
                      min={0}
                      value={defaultTaxRefundPct}
                      onChange={(e) =>
                        setDefaultTaxRefundPct(Number(e.target.value))
                      }
                      className="mt-1 w-full rounded-xl px-3 py-2 text-sm tabular-nums"
                      style={{ background: 'var(--subtle)' }}
                    />
                  </label>

                  <label
                    className="col-span-2 flex items-center justify-between rounded-xl px-3 py-2.5"
                    style={{ background: 'var(--subtle)' }}
                  >
                    <span>刷卡回饋折抵給全體分攤成員</span>
                    <input
                      type="checkbox"
                      checked={defaultCashbackShared}
                      onChange={(e) =>
                        setDefaultCashbackShared(e.target.checked)
                      }
                      className="h-4 w-4 accent-[#2b5cd9]"
                    />
                  </label>

                  <label className="col-span-2 block">
                    <span style={{ color: 'var(--muted)' }}>
                      消費分類 · 頓號或逗號分隔
                    </span>
                    <input
                      type="text"
                      value={categoriesText}
                      onChange={(e) => setCategoriesText(e.target.value)}
                      className="mt-1 w-full rounded-xl px-3 py-2 text-sm"
                      style={{ background: 'var(--subtle)' }}
                    />
                  </label>
                </div>

                <button
                  type="button"
                  disabled={savingSettings}
                  onClick={handleSavePresets}
                  className="w-full rounded-xl py-2.5 text-xs font-semibold text-white disabled:opacity-50"
                  style={{ background: 'var(--brand)' }}
                >
                  {savingSettings ? '儲存中…' : '儲存預設規則'}
                </button>
              </div>
            )}
          </div>

          {/* Row B: Owner Per-Feature AI Models */}
          {isOwner && (
            <div style={{ borderColor: 'var(--border)' }}>
              <button
                type="button"
                onClick={() => toggleSection('ai')}
                className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                    style={{
                      background: 'var(--pos-soft)',
                      color: 'var(--pos-text)',
                    }}
                  >
                    <Sparkles className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">AI 模型與思考設定</p>
                    <p
                      className="truncate text-xs"
                      style={{ color: 'var(--muted)' }}
                    >
                      {trip.aiModels && isUnifiedModelConfig(trip.aiModels)
                        ? `統一 ${getModelDisplayName(trip.aiModels.chat)}`
                        : '按功能分開'}{' '}
                      · 思考{' '}
                      {THINKING_LEVEL_OPTIONS.find(
                        (o) => o.id === (trip.aiModels?.thinkingLevel ?? 'off')
                      )?.label ?? '最低／關閉'}
                    </p>
                  </div>
                </div>
                {openSection === 'ai' ? (
                  <ChevronDown
                    className="h-4 w-4 shrink-0"
                    style={{ color: 'var(--muted)' }}
                  />
                ) : (
                  <ChevronRight
                    className="h-4 w-4 shrink-0"
                    style={{ color: 'var(--muted)' }}
                  />
                )}
              </button>

              {openSection === 'ai' && (
                <div
                  className="px-5 pb-5 pt-4 space-y-4 text-sm border-t"
                  style={{ borderColor: 'var(--border)' }}
                >
                  {/* Owner-Only Live AI Usage Stats for this trip */}
                  <div
                    className="rounded-2xl p-3.5 space-y-2.5"
                    style={{ background: 'var(--subtle)' }}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className="text-xs font-semibold"
                        style={{ color: 'var(--muted)' }}
                      >
                        本趟 AI 用量統計
                      </span>
                      <button
                        type="button"
                        onClick={() => void loadAiUsage()}
                        disabled={aiUsageLoading}
                        aria-label="重新整理 AI 用量"
                        className="flex h-7 w-7 items-center justify-center rounded-full"
                        style={{ color: 'var(--muted)' }}
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${aiUsageLoading ? 'animate-spin' : ''}`}
                        />
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-center">
                      {[
                        { label: '呼叫次數', value: String(aiUsage?.totals.calls ?? 0) },
                        { label: '輸入 tokens', value: formatTokens(aiUsage?.totals.promptTokens ?? 0) },
                        { label: '輸出含思考', value: formatTokens(aiUsage?.totals.outputTokens ?? 0) },
                      ].map((s) => (
                        <div
                          key={s.label}
                          className="rounded-xl py-2"
                          style={{ background: 'var(--card)' }}
                        >
                          <p className="text-base font-bold tabular-nums">{s.value}</p>
                          <p className="text-[10px]" style={{ color: 'var(--muted)' }}>
                            {s.label}
                          </p>
                        </div>
                      ))}
                    </div>
                    {aiUsage && aiUsage.byModel.length > 0 && (
                      <ul className="space-y-1 text-[11px]" style={{ color: 'var(--muted)' }}>
                        {aiUsage.byModel.map((m) => (
                          <li key={m.model} className="flex items-center justify-between gap-2">
                            <span className="truncate">{getModelDisplayName(m.model)}</span>
                            <span className="tabular-nums shrink-0">
                              {m.calls} 次 · 入 {formatTokens(m.promptTokens)} · 出 {formatTokens(m.outputTokens)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="text-[11px] leading-relaxed" style={{ color: 'var(--muted)' }}>
                      思考 tokens 以輸出價格計費。建議統一使用 Gemini Helium 並維持思考最低，品質與費用最平衡。
                    </p>
                  </div>

                  {/* Owner-Only AI Thinking Depth Control (Default: Off / Minimal) */}
                  <div className="space-y-2">
                    <span
                      className="block text-xs font-semibold"
                      style={{ color: 'var(--muted)' }}
                    >
                      AI 思考程度 · 預設最低最快
                    </span>
                    <div
                      className="grid grid-cols-4 gap-1 rounded-2xl p-1 text-[11px] font-semibold"
                      style={{ background: 'var(--subtle)' }}
                    >
                      {THINKING_LEVEL_OPTIONS.map((opt) => {
                        const active =
                          (aiModels.thinkingLevel ?? 'off') === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              setAiModels((prev) => ({
                                ...prev,
                                thinkingLevel: opt.id,
                              }))
                            }
                            className="rounded-xl py-2 transition"
                            style={
                              active
                                ? {
                                    background: 'var(--card)',
                                    color: 'var(--ink)',
                                  }
                                : { color: 'var(--muted)' }
                            }
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                    <p className="px-1 text-[11px]" style={{ color: 'var(--muted)' }}>
                      {
                        THINKING_LEVEL_OPTIONS.find(
                          (o) => o.id === (aiModels.thinkingLevel ?? 'off')
                        )?.desc
                      }
                    </p>
                  </div>

                  {/* Unified vs Per-Feature Mode Toggle */}
                  <div
                    className="grid grid-cols-2 gap-1 rounded-2xl p-1 text-xs font-semibold"
                    style={{ background: 'var(--subtle)' }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setAiAssignMode('unified');
                        applyUnifiedModel(aiModels.chat || DEFAULT_AI_MODEL_ID);
                      }}
                      className="rounded-xl py-2.5 transition"
                      style={
                        aiAssignMode === 'unified'
                          ? { background: 'var(--card)', color: 'var(--ink)' }
                          : { color: 'var(--muted)' }
                      }
                    >
                      統一指定
                    </button>
                    <button
                      type="button"
                      onClick={() => setAiAssignMode('per_feature')}
                      className="rounded-xl py-2.5 transition"
                      style={
                        aiAssignMode === 'per_feature'
                          ? { background: 'var(--card)', color: 'var(--ink)' }
                          : { color: 'var(--muted)' }
                      }
                    >
                      按功能分開
                    </button>
                  </div>

                  {aiAssignMode === 'unified' ? (
                    (() => {
                      const currentVal = aiModels.chat;
                      const isPreset = AI_MODEL_PRESETS.some(
                        (p) => p.id === currentVal
                      );
                      return (
                        <div className="space-y-2.5">
                          <label className="block space-y-2">
                            <span
                              className="block text-xs font-semibold"
                              style={{ color: 'var(--muted)' }}
                            >
                              全功能共用模型
                            </span>
                            <div className="relative">
                              <select
                                value={isPreset ? currentVal : '__custom__'}
                                onChange={(e) => {
                                  const v = e.target.value;
                                  applyUnifiedModel(v === '__custom__' ? '' : v);
                                }}
                                className="h-[52px] w-full appearance-none rounded-2xl px-4 pr-10 text-sm font-semibold focus:outline-none cursor-pointer"
                                style={{
                                  background: 'var(--subtle)',
                                  border: '1px solid var(--border)',
                                }}
                              >
                                {AI_MODEL_PRESETS.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.label}
                                  </option>
                                ))}
                                <option value="__custom__">自訂模型</option>
                              </select>
                              <ChevronDown
                                className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2"
                                style={{ color: 'var(--muted)' }}
                              />
                            </div>
                          </label>
                          {!isPreset ? (
                            <input
                              type="text"
                              value={currentVal}
                              onChange={(e) => applyUnifiedModel(e.target.value)}
                              placeholder="輸入 Gemini 模型代號"
                              className="h-[52px] w-full rounded-2xl px-4 font-mono text-sm focus:outline-none"
                              style={{
                                background: 'var(--subtle)',
                                border: '1px solid var(--border)',
                              }}
                            />
                          ) : (
                            <p
                              className="px-1 font-mono text-xs"
                              style={{ color: 'var(--muted)' }}
                            >
                              實際代號 {currentVal}
                            </p>
                          )}
                        </div>
                      );
                    })()
                  ) : (
                    <div className="space-y-3.5">
                      {AI_FEATURE_SLOTS.map((slot) => {
                        const currentVal = aiModels[slot.key];
                        const isPreset = AI_MODEL_PRESETS.some(
                          (p) => p.id === currentVal
                        );
                        return (
                          <div key={slot.key} className="space-y-2">
                            <label className="block space-y-1.5">
                              <span
                                className="block text-xs font-semibold"
                                style={{ color: 'var(--muted)' }}
                              >
                                {slot.label}
                              </span>
                              <div className="relative">
                                <select
                                  value={isPreset ? currentVal : '__custom__'}
                                  onChange={(e) => {
                                    const v = e.target.value;
                                    setAiModels((prev) => ({
                                      ...prev,
                                      [slot.key]: v === '__custom__' ? '' : v,
                                    }));
                                  }}
                                  className="h-[52px] w-full appearance-none rounded-2xl px-4 pr-10 text-sm font-semibold focus:outline-none cursor-pointer"
                                  style={{
                                    background: 'var(--subtle)',
                                    border: '1px solid var(--border)',
                                  }}
                                >
                                  {AI_MODEL_PRESETS.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.label}
                                    </option>
                                  ))}
                                  <option value="__custom__">自訂模型</option>
                                </select>
                                <ChevronDown
                                  className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2"
                                  style={{ color: 'var(--muted)' }}
                                />
                              </div>
                            </label>
                            {!isPreset && (
                              <input
                                type="text"
                                value={currentVal}
                                onChange={(e) =>
                                  setAiModels((prev) => ({
                                    ...prev,
                                    [slot.key]: e.target.value,
                                  }))
                                }
                                placeholder="輸入 Gemini 模型代號"
                                className="h-[52px] w-full rounded-2xl px-4 font-mono text-sm focus:outline-none"
                                style={{
                                  background: 'var(--subtle)',
                                  border: '1px solid var(--border)',
                                }}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={savingAiModels}
                    onClick={handleSaveAiModels}
                    className="mt-1 h-12 w-full rounded-2xl text-sm font-semibold text-white disabled:opacity-50"
                    style={{ background: 'var(--brand)' }}
                  >
                    {savingAiModels ? '儲存中…' : '套用模型配置'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Row C: Purge R2 Receipts */}
          <div
            className="flex items-center justify-between gap-3 px-5 py-4"
            style={{ borderColor: 'var(--border)' }}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                style={{
                  background: 'var(--danger-soft)',
                  color: 'var(--danger)',
                }}
              >
                <Trash2 className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold">清理本趟收據原圖</p>
                <p className="text-xs" style={{ color: 'var(--muted)' }}>
                  結算完成後一鍵刪除 R2 照片
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={onPurgeReceipts}
              className="shrink-0 rounded-xl px-3 py-1.5 text-xs font-semibold"
              style={{
                background: 'var(--danger-soft)',
                color: 'var(--danger)',
              }}
            >
              清空
            </button>
          </div>
            </>
          )}
        </section>

        {!isAdmin && (
          <div
            className="flex items-center justify-between gap-2.5 rounded-2xl px-4 py-3.5 text-xs"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
              color: 'var(--muted)',
            }}
          >
            <span className="inline-flex items-center gap-2">
              <ShieldCheck
                className="h-4 w-4 shrink-0"
                style={{ color: 'var(--pos-text)' }}
              />
              <span>你的帳號以 Passkey 保護，右上角可調整字級與深淺色。</span>
            </span>
            <button
              type="button"
              onClick={onStartTour}
              className="inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 font-semibold"
              style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
            >
              <HelpCircle
                className="h-3.5 w-3.5"
                style={{ color: 'var(--brand)' }}
              />
              新手導覽
            </button>
          </div>
        )}
      </div>
      </div>
      {avatarTarget && (
        <AvatarPickerModal
          title="更換我的專屬頭像"
          displayName={avatarTarget.display_name}
          userId={avatarTarget.user_id}
          initialAvatar={avatarTarget.avatar ?? ''}
          saving={savingAvatar}
          onClose={() => setAvatarTarget(null)}
          onSave={handleSaveMemberAvatar}
        />
      )}
    </div>
  );
}
