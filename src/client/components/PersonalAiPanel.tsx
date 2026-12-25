import { useEffect, useId, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Check,
  ChevronRight,
  Clock,
  HelpCircle,
  KeyRound,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  UserPlus,
  X,
} from 'lucide-react';
import { APPLE_EASE, RAIL_SPRING } from '../lib/motion';
import type {
  AiGrantContact,
  AiKeyGrantRecord,
  AiProvider,
} from '../types';
import { ConfirmDialog } from './ConfirmDialog';

interface Props {
  userId?: string;
  onEnsureStepUp: () => Promise<boolean>;
  onTripUpdated: () => Promise<void>;
  onNotify: (msg: string) => void;
}

type KeyStatusState = {
  configured: boolean;
  provider: AiProvider;
  last4: string | null;
  updatedAt: string | null;
};

type PersonalAiCacheEntry = {
  keyStatus: KeyStatusState | null;
  incoming: AiKeyGrantRecord[];
  outgoing: AiKeyGrantRecord[];
  contacts: AiGrantContact[];
};

const personalAiCache = new Map<string, PersonalAiCacheEntry>();

export async function prefetchPersonalAiData(
  userId = 'default'
): Promise<void> {
  const existing = personalAiCache.get(userId) ?? {
    keyStatus: null,
    incoming: [],
    outgoing: [],
    contacts: [],
  };
  await Promise.all([
    fetch('/api/ai/api-key')
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as {
          configured: boolean;
          provider?: AiProvider;
          last4: string | null;
          updatedAt: string | null;
        };
        const nextEntry = personalAiCache.get(userId) ?? { ...existing };
        nextEntry.keyStatus = {
          configured: Boolean(data.configured),
          provider: data.provider ?? 'gemini',
          last4: data.last4 ?? null,
          updatedAt: data.updatedAt ?? null,
        };
        personalAiCache.set(userId, nextEntry);
      })
      .catch(() => {}),
    fetch('/api/ai/grants')
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as {
          incoming?: AiKeyGrantRecord[];
          outgoing?: AiKeyGrantRecord[];
          contacts?: AiGrantContact[];
        };
        const nextEntry = personalAiCache.get(userId) ?? { ...existing };
        nextEntry.incoming = data.incoming ?? [];
        nextEntry.outgoing = data.outgoing ?? [];
        nextEntry.contacts = data.contacts ?? [];
        personalAiCache.set(userId, nextEntry);
      })
      .catch(() => {}),
  ]);
}

export function clearPersonalAiCache(userId?: string): void {
  if (userId) {
    personalAiCache.delete(userId);
  } else {
    personalAiCache.clear();
  }
}

const PROVIDER_OPTIONS: Array<{
  id: AiProvider;
  label: string;
  placeholder: string;
  note: string;
}> = [
  {
    id: 'gemini',
    label: 'Gemini',
    placeholder: '貼上 Google AI Studio API Key',
    note: '完整支援文字、收據拍照與語音輸入',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    placeholder: '貼上 OpenAI API Key',
    note: '支援文字與收據拍照，不含語音',
  },
  {
    id: 'anthropic',
    label: 'Claude',
    placeholder: '貼上 Anthropic API Key',
    note: '支援文字與收據拍照，不含語音',
  },
];

const PROVIDER_NAME: Record<AiProvider, string> = {
  gemini: 'Gemini',
  openai: 'OpenAI',
  anthropic: 'Claude',
};

const DURATION_OPTIONS: Array<{ hours: 24 | 72 | 168; label: string }> = [
  { hours: 24, label: '24 小時' },
  { hours: 72, label: '3 天 · 72 小時' },
  { hours: 168, label: '7 天 · 168 小時' },
];

const CALL_LIMIT_OPTIONS: Array<{ calls: number; label: string }> = [
  { calls: 50, label: '上限 50 次' },
  { calls: 100, label: '上限 100 次' },
  { calls: 200, label: '上限 200 次' },
  { calls: 0, label: '不限次數' },
];

function formatExpiry(iso: string): string {
  const ms = Date.parse(iso) - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return '已到期';
  const hours = Math.ceil(ms / (60 * 60 * 1000));
  if (hours < 24) return `剩 ${hours} 小時`;
  return `剩 ${Math.ceil(hours / 24)} 天`;
}

function formatDurationLabel(hours: number): string {
  if (hours === 24) return '24 小時';
  if (hours === 72) return '3 天';
  if (hours === 168) return '7 天';
  return `${hours} 小時`;
}

function formatMaxCallsLabel(maxCalls: number): string {
  return maxCalls > 0 ? `上限 ${maxCalls} 次` : '不限次數';
}

type ConfirmAction =
  | { type: 'delete_key' }
  | {
      type: 'revoke_grant';
      grant: AiKeyGrantRecord;
      direction: 'outgoing' | 'incoming';
    };

export function PersonalAiPanel({
  userId = 'default',
  onEnsureStepUp,
  onTripUpdated,
  onNotify,
}: Props) {
  const cached = personalAiCache.get(userId);
  const reducedMotion = useReducedMotion();
  const apiKeyId = useId();
  const guidePanelId = useId();
  const grantFormPanelId = useId();
  const reqLenderId = useId();
  const reqNoteId = useId();
  const pushBorrowerSelectId = useId();
  const pushHoursId = useId();
  const pushMaxCallsId = useId();
  const pushNoteId = useId();
  const approveHoursId = useId();
  const approveMaxCallsId = useId();

  const [subTab, setSubTab] = useState<'key' | 'grants'>('key');
  const [keyStatus, setKeyStatus] = useState<KeyStatusState | null>(
    () => cached?.keyStatus ?? null
  );
  const [provider, setProvider] = useState<AiProvider>(
    () => cached?.keyStatus?.provider ?? 'gemini'
  );
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [showKeyGuide, setShowKeyGuide] = useState(false);

  const [incoming, setIncoming] = useState<AiKeyGrantRecord[]>(
    () => cached?.incoming ?? []
  );
  const [outgoing, setOutgoing] = useState<AiKeyGrantRecord[]>(
    () => cached?.outgoing ?? []
  );
  const [contacts, setContacts] = useState<AiGrantContact[]>(
    () => cached?.contacts ?? []
  );
  const [grantsLoading, setGrantsLoading] = useState(false);
  const [grantBusyId, setGrantBusyId] = useState<string | null>(null);
  const [activeGrantForm, setActiveGrantForm] = useState<
    'request' | 'push' | null
  >(null);

  // Pull request form
  const [requestLenderId, setRequestLenderId] = useState(
    () => cached?.contacts.find((c) => c.hasPersonalKey)?.userId ?? ''
  );
  const [requestNote, setRequestNote] = useState('');

  // Push grant form
  const [pushBorrowerId, setPushBorrowerId] = useState(
    () => cached?.contacts[0]?.userId ?? ''
  );
  const [pushHours, setPushHours] = useState<24 | 72 | 168>(72);
  const [pushMaxCalls, setPushMaxCalls] = useState<number>(100);
  const [pushNote, setPushNote] = useState('');

  // Inline approval configuration for incoming borrow requests (outgoing pending)
  const [approvingGrantId, setApprovingGrantId] = useState<string | null>(null);
  const [approveHours, setApproveHours] = useState<24 | 72 | 168>(72);
  const [approveMaxCalls, setApproveMaxCalls] = useState<number>(100);

  // Unified ConfirmDialog state
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);

  function patchCache(partial: Partial<PersonalAiCacheEntry>) {
    const prev = personalAiCache.get(userId) ?? {
      keyStatus: null,
      incoming: [],
      outgoing: [],
      contacts: [],
    };
    personalAiCache.set(userId, { ...prev, ...partial });
  }

  async function loadKeyStatus() {
    try {
      const res = await fetch('/api/ai/api-key');
      if (!res.ok) return;
      const data = (await res.json()) as {
        configured: boolean;
        provider?: AiProvider;
        last4: string | null;
        updatedAt: string | null;
      };
      const resolvedProvider: AiProvider = data.provider ?? 'gemini';
      const nextStatus: KeyStatusState = {
        configured: Boolean(data.configured),
        provider: resolvedProvider,
        last4: data.last4 ?? null,
        updatedAt: data.updatedAt ?? null,
      };
      setKeyStatus(nextStatus);
      setProvider(resolvedProvider);
      patchCache({ keyStatus: nextStatus });
    } catch {
      // ignore
    }
  }

  async function loadGrants() {
    setGrantsLoading(true);
    try {
      const res = await fetch('/api/ai/grants');
      if (!res.ok) return;
      const data = (await res.json()) as {
        incoming?: AiKeyGrantRecord[];
        outgoing?: AiKeyGrantRecord[];
        contacts?: AiGrantContact[];
      };
      const nextIncoming = data.incoming ?? [];
      const nextOutgoing = data.outgoing ?? [];
      const list = data.contacts ?? [];
      setIncoming(nextIncoming);
      setOutgoing(nextOutgoing);
      setContacts(list);
      patchCache({
        incoming: nextIncoming,
        outgoing: nextOutgoing,
        contacts: list,
      });
      const firstLender = list.find((c) => c.hasPersonalKey);
      if (firstLender && !requestLenderId) setRequestLenderId(firstLender.userId);
      if (list[0] && !pushBorrowerId) setPushBorrowerId(list[0].userId);
    } catch {
      // ignore
    } finally {
      setGrantsLoading(false);
    }
  }

  useEffect(() => {
    void Promise.all([loadKeyStatus(), loadGrants()]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  async function handleSaveKey() {
    const trimmed = apiKeyInput.trim();
    if (trimmed.length < 10) return;
    setKeyBusy(true);
    try {
      const okStepUp = await onEnsureStepUp();
      if (!okStepUp) return;
      const res = await fetch('/api/ai/api-key', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: trimmed, provider }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        configured?: boolean;
        provider?: AiProvider;
        last4?: string | null;
        updatedAt?: string | null;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '儲存個人 API Key 失敗');
      }
      const nextStatus: KeyStatusState = {
        configured: Boolean(data.configured),
        provider: data.provider ?? provider,
        last4: data.last4 ?? null,
        updatedAt: data.updatedAt ?? null,
      };
      setApiKeyInput('');
      setKeyStatus(nextStatus);
      patchCache({ keyStatus: nextStatus });
      await onTripUpdated();
      onNotify(`已加密綁定個人 ${PROVIDER_NAME[data.provider ?? provider]} API Key`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '儲存失敗');
    } finally {
      setKeyBusy(false);
    }
  }

  async function executeDeleteKey() {
    setKeyBusy(true);
    try {
      const okStepUp = await onEnsureStepUp();
      if (!okStepUp) return;
      const res = await fetch('/api/ai/api-key', { method: 'DELETE' });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '移除個人 API Key 失敗');
      }
      const clearedStatus: KeyStatusState = {
        configured: false,
        provider: 'gemini',
        last4: null,
        updatedAt: null,
      };
      setKeyStatus(clearedStatus);
      patchCache({ keyStatus: clearedStatus });
      setConfirmAction(null);
      await Promise.all([loadGrants(), onTripUpdated()]);
      onNotify('已移除個人 API Key，並撤銷所有進行中的借出授權');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '移除失敗');
    } finally {
      setKeyBusy(false);
    }
  }

  async function handleRequestGrant() {
    if (!requestLenderId) return;
    setGrantBusyId('request');
    try {
      const res = await fetch('/api/ai/grants/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lenderUserId: requestLenderId,
          note: requestNote.trim() || undefined,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '送出請求失敗');
      }
      setRequestNote('');
      setActiveGrantForm(null);
      await loadGrants();
      onNotify('已送出暫時借用請求，等待對方核准');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '送出請求失敗');
    } finally {
      setGrantBusyId(null);
    }
  }

  async function handlePushGrant() {
    if (!pushBorrowerId) return;
    setGrantBusyId('push');
    try {
      const okStepUp = await onEnsureStepUp();
      if (!okStepUp) return;
      const res = await fetch('/api/ai/grants/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          borrowerUserId: pushBorrowerId,
          durationHours: pushHours,
          maxCalls: pushMaxCalls,
          note: pushNote.trim() || undefined,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '借出授權失敗');
      }
      setPushNote('');
      setActiveGrantForm(null);
      await loadGrants();
      onNotify('已暫時借出 AI 額度，對方無法讀取你的金鑰');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '借出失敗');
    } finally {
      setGrantBusyId(null);
    }
  }

  async function handleApproveGrant(
    grantId: string,
    durationHours: 24 | 72 | 168,
    maxCalls: number
  ) {
    setGrantBusyId(grantId);
    try {
      const okStepUp = await onEnsureStepUp();
      if (!okStepUp) return;
      const res = await fetch(`/api/ai/grants/${encodeURIComponent(grantId)}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ durationHours, maxCalls }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '核准失敗');
      }
      setApprovingGrantId(null);
      await loadGrants();
      onNotify(
        `已核准暫時借用 · ${formatDurationLabel(durationHours)} · ${formatMaxCallsLabel(maxCalls)}`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '核准失敗');
    } finally {
      setGrantBusyId(null);
    }
  }

  async function executeRevokeGrant(grantId: string, actionLabel: string) {
    setGrantBusyId(grantId);
    try {
      const res = await fetch(`/api/ai/grants/${encodeURIComponent(grantId)}/revoke`, {
        method: 'POST',
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `${actionLabel}失敗`);
      }
      setConfirmAction(null);
      if (approvingGrantId === grantId) setApprovingGrantId(null);
      await Promise.all([loadGrants(), onTripUpdated()]);
      onNotify(`已${actionLabel}該筆 AI 借用`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : `${actionLabel}失敗`);
    } finally {
      setGrantBusyId(null);
    }
  }

  const activeProviderMeta =
    PROVIDER_OPTIONS.find((p) => p.id === provider) ?? PROVIDER_OPTIONS[0]!;
  const lendersWithKey = contacts.filter((c) => c.hasPersonalKey);
  const pendingOutgoingCount = outgoing.filter((g) => g.status === 'pending').length;
  const activeOutgoingCount = outgoing.filter((g) => g.status === 'active').length;
  const activeIncomingGrant =
    incoming.find((g) => g.status === 'active') ?? null;
  const pendingIncomingGrant =
    incoming.find((g) => g.status === 'pending') ?? null;
  const trimmedKeyLen = apiKeyInput.trim().length;
  const keyTooShort = trimmedKeyLen > 0 && trimmedKeyLen < 10;
  const hasGrantFocusDrawer =
    activeGrantForm !== null || approvingGrantId !== null;

  function switchSubTab(next: 'key' | 'grants') {
    setSubTab(next);
    setShowKeyGuide(false);
    setActiveGrantForm(null);
    setApprovingGrantId(null);
    if (next === 'grants') {
      void loadGrants();
    }
  }

  function toggleGrantForm(form: 'request' | 'push') {
    setShowKeyGuide(false);
    setApprovingGrantId(null);
    setActiveGrantForm((prev) => (prev === form ? null : form));
  }

  function openApproveGrant(grantId: string) {
    setShowKeyGuide(false);
    setActiveGrantForm(null);
    setApprovingGrantId(grantId);
    setApproveHours(72);
    setApproveMaxCalls(100);
  }

  const confirmDialogConfig = (() => {
    if (!confirmAction) return null;
    if (confirmAction.type === 'delete_key') {
      return {
        title: '移除個人 AI 金鑰？',
        description:
          activeOutgoingCount > 0
            ? `移除後將停用你的個人 AI 金鑰，並同時立即撤銷目前進行中的 ${activeOutgoingCount} 筆親友借出授權。確認後需驗證 Passkey。`
            : '移除後將停用你的個人 AI 金鑰，目前沒有進行中的親友借出授權。確認後需驗證 Passkey。',
        confirmLabel: '確認移除金鑰',
        confirmTone: 'danger' as const,
        busy: keyBusy,
        onConfirm: executeDeleteKey,
      };
    }
    const { grant, direction } = confirmAction;
    if (direction === 'outgoing' && grant.status === 'active') {
      return {
        title: `撤銷借給「${grant.borrower_name}」的授權？`,
        description:
          '撤銷後對方將立即無法再使用你的 AI 額度，且不會影響你本人的金鑰設定。',
        confirmLabel: '立即撤銷',
        confirmTone: 'danger' as const,
        busy: grantBusyId === grant.id,
        onConfirm: () => executeRevokeGrant(grant.id, '撤銷'),
      };
    }
    if (direction === 'outgoing' && grant.status === 'pending') {
      return {
        title: `拒絕「${grant.borrower_name}」的借用申請？`,
        description: '拒絕後對方將無法使用你的 AI 金鑰。',
        confirmLabel: '確認拒絕',
        confirmTone: 'danger' as const,
        busy: grantBusyId === grant.id,
        onConfirm: () => executeRevokeGrant(grant.id, '拒絕'),
      };
    }
    if (direction === 'incoming' && grant.status === 'active') {
      return {
        title: `提早歸還「${grant.lender_name}」的 AI 授權？`,
        description:
          '歸還後將立即結束這次暫時借用，後續如需使用需重新提出申請。',
        confirmLabel: '確認歸還',
        confirmTone: 'danger' as const,
        busy: grantBusyId === grant.id,
        onConfirm: () => executeRevokeGrant(grant.id, '歸還'),
      };
    }
    return {
      title: `取消向「${grant.lender_name}」提出的借用申請？`,
      description: '取消後將撤回這筆待審核申請。',
      confirmLabel: '取消申請',
      confirmTone: 'danger' as const,
      busy: grantBusyId === grant.id,
      onConfirm: () => executeRevokeGrant(grant.id, '取消'),
    };
  })();

  return (
    <div className="space-y-3.5 text-xs">
      {/* Single Primary Status Card: Active Personal Key or Borrowed Quota */}
      <div
        className="flex items-center justify-between gap-3 rounded-3xl px-4 py-3"
        style={{
          background: 'var(--card)',
          border: '1px solid var(--border)',
        }}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl"
            style={
              keyStatus?.configured
                ? { background: 'var(--pos-soft)', color: 'var(--pos-text)' }
                : activeIncomingGrant
                  ? {
                      background: 'var(--brand-soft)',
                      color: 'var(--brand-text)',
                    }
                  : pendingIncomingGrant
                    ? { background: 'var(--warn-soft)', color: 'var(--warn)' }
                    : { background: 'var(--subtle)', color: 'var(--muted)' }
            }
          >
            {keyStatus?.configured ? (
              <KeyRound className="h-4 w-4" />
            ) : activeIncomingGrant ? (
              <Sparkles className="h-4 w-4" />
            ) : pendingIncomingGrant ? (
              <Clock className="h-4 w-4" />
            ) : (
              <KeyRound className="h-4 w-4" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold leading-snug">
              {keyStatus?.configured
                ? '個人金鑰啟用中'
                : activeIncomingGrant
                  ? '親友暫借額度啟用中'
                  : pendingIncomingGrant
                    ? '等待親友核准借用'
                    : '尚未啟用個人 AI'}
            </p>
            <p
              className="mt-0.5 truncate text-xs tabular-nums"
              style={{ color: 'var(--muted)' }}
            >
              {keyStatus?.configured
                ? `${PROVIDER_NAME[keyStatus.provider]} · ••••${keyStatus.last4 || ''}${
                    activeOutgoingCount > 0
                      ? ` · 已借出 ${activeOutgoingCount} 筆`
                      : ' · 跨帳本通用'
                  }`
                : activeIncomingGrant
                  ? `由 ${activeIncomingGrant.lender_name} 借出 · 已用 ${activeIncomingGrant.used_calls}${
                      activeIncomingGrant.max_calls
                        ? ` / ${activeIncomingGrant.max_calls} 次`
                        : ' 次'
                    } · ${formatExpiry(activeIncomingGrant.expires_at)}`
                  : pendingIncomingGrant
                    ? `已向 ${pendingIncomingGrant.lender_name} 送出暫時借用申請`
                    : '綁定個人 API Key，或向同帳本親友暫時借用'}
            </p>
          </div>
        </div>
        <span
          className="inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-[11px] font-semibold"
          style={
            keyStatus?.configured
              ? { background: 'var(--pos-soft)', color: 'var(--pos-text)' }
              : activeIncomingGrant
                ? {
                    background: 'var(--brand-soft)',
                    color: 'var(--brand-text)',
                  }
                : pendingIncomingGrant
                  ? { background: 'var(--warn-soft)', color: 'var(--warn)' }
                  : { background: 'var(--subtle)', color: 'var(--muted)' }
          }
        >
          {keyStatus?.configured
            ? '使用中'
            : activeIncomingGrant
              ? '暫借中'
              : pendingIncomingGrant
                ? '審核中'
                : '未設定'}
        </span>
      </div>

      {/* Mode Switcher */}
      <div
        role="tablist"
        aria-label="個人 AI 金鑰與租借切換"
        className="grid grid-cols-2 gap-0.5 rounded-[14px] p-[3px] font-semibold"
        style={{
          background: 'var(--subtle)',
          border: '1px solid var(--border)',
        }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'key'}
          onClick={() => switchSubTab('key')}
          className="relative flex h-8 items-center justify-center rounded-[11px] px-3 text-xs font-semibold transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
          style={{ color: subTab === 'key' ? 'var(--ink)' : 'var(--muted)' }}
        >
          {subTab === 'key' && (
            <motion.span
              layoutId="personal-ai-subtab-pill"
              transition={reducedMotion ? { duration: 0.01 } : RAIL_SPRING}
              className="absolute inset-0 rounded-[11px] shadow-xs"
              style={{ background: 'var(--card)' }}
            />
          )}
          <span className="relative z-10">個人 AI 金鑰</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'grants'}
          onClick={() => switchSubTab('grants')}
          className="relative inline-flex h-8 items-center justify-center gap-1.5 rounded-[11px] px-3 text-xs font-semibold transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
          style={{ color: subTab === 'grants' ? 'var(--ink)' : 'var(--muted)' }}
        >
          {subTab === 'grants' && (
            <motion.span
              layoutId="personal-ai-subtab-pill"
              transition={reducedMotion ? { duration: 0.01 } : RAIL_SPRING}
              className="absolute inset-0 rounded-[11px] shadow-xs"
              style={{ background: 'var(--card)' }}
            />
          )}
          <span className="relative z-10">暫時租借</span>
          {pendingOutgoingCount > 0 && (
            <span
              className="relative z-10 inline-flex min-w-[18px] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums"
              style={{
                background: 'var(--danger-fill)',
                color: '#ffffff',
              }}
            >
              {pendingOutgoingCount}
            </span>
          )}
        </button>
      </div>

      {subTab === 'key' ? (
        <motion.div
          key="ai-panel-key"
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{
            duration: reducedMotion ? 0.01 : 0.14,
            ease: APPLE_EASE,
          }}
          className="space-y-3"
        >
          <div
            className={`rounded-3xl p-4 space-y-3 transition-opacity duration-200 ${
              showKeyGuide
                ? 'opacity-75 focus-within:opacity-100 hover:opacity-100'
                : ''
            }`}
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
                <KeyRound className="h-4 w-4" style={{ color: 'var(--brand-text)' }} />
                {keyStatus?.configured ? '更新或移除個人金鑰' : '綁定個人金鑰'}
              </span>
              <span
                className="text-[11px] font-semibold"
                style={{ color: 'var(--muted)' }}
              >
                選擇供應商
              </span>
            </div>

            <div
              role="tablist"
              aria-label="選擇 AI 供應商"
              className="grid grid-cols-3 gap-0.5 rounded-[14px] p-[3px] font-semibold"
              style={{ background: 'var(--subtle)' }}
            >
              {PROVIDER_OPTIONS.map((opt) => {
                const active = provider === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setProvider(opt.id)}
                    className="relative flex h-8 items-center justify-center rounded-[11px] px-2 text-xs font-semibold transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
                    style={{ color: active ? 'var(--ink)' : 'var(--muted)' }}
                  >
                    {active && (
                      <motion.span
                        layoutId="personal-ai-provider-pill"
                        transition={
                          reducedMotion ? { duration: 0.01 } : RAIL_SPRING
                        }
                        className="absolute inset-0 rounded-[11px] shadow-xs"
                        style={{ background: 'var(--card)' }}
                      />
                    )}
                    <span className="relative z-10">{opt.label}</span>
                  </button>
                );
              })}
            </div>

            <p className="text-xs leading-relaxed" style={{ color: 'var(--muted)' }}>
              {activeProviderMeta.note}
            </p>

            <div className="space-y-1.5">
              <label
                htmlFor={apiKeyId}
                className="block text-xs font-semibold"
                style={{ color: 'var(--muted)' }}
              >
                {PROVIDER_NAME[provider]} API Key
              </label>
              <input
                id={apiKeyId}
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder={activeProviderMeta.placeholder}
                className={`min-h-[44px] w-full rounded-xl px-3.5 py-2.5 leading-5 transition-all focus:outline-none focus:ring-2 focus:ring-[var(--brand)]/35 ${
                  apiKeyInput
                    ? 'text-sm tracking-[0.14em]'
                    : 'text-xs tracking-normal'
                }`}
                style={{
                  background: 'var(--subtle)',
                  border: keyTooShort
                    ? '1px solid var(--warn)'
                    : '1px solid var(--border)',
                  color: 'var(--ink)',
                }}
              />
              {keyTooShort ? (
                <p className="text-[11px] font-medium" style={{ color: 'var(--warn)' }}>
                  API Key 長度不足，至少需 10 個字元，請貼上完整金鑰。
                </p>
              ) : trimmedKeyLen === 0 ? (
                <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                  貼上至少 10 個字元的完整 API Key 後，即可透過 Passkey 驗證儲存。
                </p>
              ) : null}
            </div>

            <div className="flex items-center gap-2 pt-0.5">
              {keyStatus?.configured && (
                <button
                  type="button"
                  disabled={keyBusy}
                  onClick={() => setConfirmAction({ type: 'delete_key' })}
                  className="min-h-[44px] rounded-xl px-4 py-2.5 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                  style={{
                    background: 'var(--danger-soft)',
                    color: 'var(--danger)',
                  }}
                >
                  移除
                </button>
              )}
              <button
                type="button"
                disabled={keyBusy || trimmedKeyLen < 10}
                onClick={() => void handleSaveKey()}
                className="btn-soft-brand min-h-[44px] flex-1 rounded-xl px-4 py-2.5 text-xs font-semibold transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {keyBusy
                  ? '驗證並加密中…'
                  : keyStatus?.configured
                    ? 'Passkey 驗證並更新'
                    : 'Passkey 驗證並加密綁定'}
              </button>
            </div>

            <p
              className="flex items-start gap-2 text-[11px] leading-relaxed"
              style={{ color: 'var(--muted)' }}
            >
              <ShieldCheck
                className="mt-0.5 h-4 w-4 shrink-0"
                style={{ color: 'var(--pos-text)' }}
              />
              <span>
                金鑰會全程加密保存於雲端，設定後不會再顯示於裝置上，且跨所有帳本通用。
              </span>
            </p>
          </div>

          {/* Separate Guide Drawer with Distinct Elevated Focus When Open */}
          <div
            className={`rounded-3xl overflow-hidden transition-all duration-200 ${
              showKeyGuide
                ? 'ring-1 ring-[var(--brand)]/35 shadow-md'
                : ''
            }`}
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <button
              type="button"
              aria-expanded={showKeyGuide}
              aria-controls={guidePanelId}
              onClick={() => {
                setActiveGrantForm(null);
                setApprovingGrantId(null);
                setShowKeyGuide((v) => !v);
              }}
              className="flex min-h-[48px] w-full items-center justify-between gap-2 px-4 py-3 text-left text-xs font-semibold transition-colors cursor-pointer"
              style={
                showKeyGuide
                  ? { background: 'var(--brand-soft)', color: 'var(--ink)' }
                  : { color: 'var(--ink)' }
              }
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <HelpCircle
                  className="h-4 w-4 shrink-0"
                  style={{ color: 'var(--brand-text)' }}
                />
                <span className="truncate">如何取得 API Key</span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                {showKeyGuide && (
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
                  className={`h-4 w-4 shrink-0 transition-transform duration-200 ${showKeyGuide ? 'rotate-90' : ''}`}
                  style={{
                    color: showKeyGuide ? 'var(--brand-text)' : 'var(--muted)',
                  }}
                />
              </span>
            </button>
            <AnimatePresence initial={false}>
              {showKeyGuide && (
                <motion.div
                  id={guidePanelId}
                  initial={
                    reducedMotion ? { opacity: 0 } : { height: 0, opacity: 0 }
                  }
                  animate={
                    reducedMotion
                      ? { opacity: 1 }
                      : { height: 'auto', opacity: 1 }
                  }
                  exit={
                    reducedMotion ? { opacity: 0 } : { height: 0, opacity: 0 }
                  }
                  transition={{
                    duration: reducedMotion ? 0.01 : 0.22,
                    ease: APPLE_EASE,
                  }}
                  className="overflow-hidden"
                >
                  <ol
                    className="list-decimal space-y-2 border-t px-4 py-3.5 pl-8 text-xs leading-relaxed"
                    style={{
                      borderColor: 'var(--border)',
                      color: 'var(--muted)',
                    }}
                  >
                    <li>
                      <strong style={{ color: 'var(--ink)' }}>取得金鑰：</strong>
                      Gemini 請至 Google AI Studio 建立 API Key；OpenAI 請至 platform.openai.com/api-keys；Claude 請至 console.anthropic.com。
                    </li>
                    <li>
                      <strong style={{ color: 'var(--ink)' }}>貼上與綁定：</strong>
                      選擇對應供應商並貼上完整金鑰，點擊上方按鈕完成 Passkey 驗證即可啟用。
                    </li>
                    <li>
                      <strong style={{ color: 'var(--ink)' }}>安全與租借：</strong>
                      金鑰會全程加密保存於雲端、設定後不再顯示於裝置上；若暫無金鑰，可切換至「暫時租借」向同帳本親友借用。
                    </li>
                  </ol>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
      ) : (
        <motion.div
          key="ai-panel-grants"
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{
            duration: reducedMotion ? 0.01 : 0.14,
            ease: APPLE_EASE,
          }}
          className="space-y-3.5"
        >
            <div className="flex items-center justify-between gap-2 px-1">
              <span className="text-xs font-semibold leading-relaxed" style={{ color: 'var(--muted)' }}>
                雲端代理借用 · 對方絕無法取得你的金鑰
              </span>
              <button
                type="button"
                onClick={() => void loadGrants()}
                disabled={grantsLoading}
                aria-label="重新整理租借清單"
                className="relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:scale-95 cursor-pointer hover:opacity-80 before:content-[''] before:absolute before:-inset-1.5"
                style={{
                  background: 'var(--card)',
                  color: 'var(--muted)',
                  border: '1px solid var(--border)',
                }}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${grantsLoading ? 'animate-spin' : ''}`}
                />
              </button>
            </div>

          {/* Active & Pending Grants List */}
          {(incoming.length > 0 || outgoing.length > 0) && (
            <div className="space-y-2.5">
              {outgoing.map((g) => {
                const isApproving = approvingGrantId === g.id;
                return (
                  <div
                    key={g.id}
                    className={`rounded-2xl p-4 space-y-2.5 transition-all duration-200 ${
                      isApproving
                        ? 'ring-1 ring-[var(--brand)]/35 shadow-md'
                        : hasGrantFocusDrawer
                          ? 'opacity-70 hover:opacity-100'
                          : ''
                    }`}
                    style={{
                      background: 'var(--card)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold">
                          借給 {g.borrower_name}
                        </span>
                        {isApproving && (
                          <span
                            className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold"
                            style={{
                              background: 'var(--brand-soft)',
                              color: 'var(--brand-text)',
                            }}
                          >
                            審核中
                          </span>
                        )}
                      </div>
                      <span
                        className="rounded-full px-2.5 py-1 text-[11px] font-semibold"
                        style={
                          g.status === 'active'
                            ? { background: 'var(--pos-soft)', color: 'var(--pos-text)' }
                            : g.status === 'pending'
                              ? { background: 'var(--warn-soft)', color: 'var(--warn)' }
                              : { background: 'var(--subtle)', color: 'var(--muted)' }
                        }
                      >
                        {g.status === 'active'
                          ? `進行中 · ${formatExpiry(g.expires_at)}`
                          : g.status === 'pending'
                            ? '對方請求中'
                            : g.status === 'rejected'
                              ? '已拒絕'
                              : '已撤銷'}
                      </span>
                    </div>

                    <div
                      className="flex flex-wrap items-center justify-between gap-2.5 text-xs"
                      style={{ color: 'var(--muted)' }}
                    >
                      <span className="leading-relaxed">
                        {g.status === 'active'
                          ? `已用 ${g.used_calls}${g.max_calls ? ` / ${g.max_calls} 次` : ' 次'}`
                          : g.note || '向你申請暫時使用 AI 功能'}
                      </span>
                      {(g.status === 'pending' || g.status === 'active') && !isApproving && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {g.status === 'pending' && (
                            <button
                              type="button"
                              disabled={grantBusyId === g.id}
                              onClick={() => openApproveGrant(g.id)}
                              className="btn-soft-pos relative inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold transition active:scale-95 cursor-pointer disabled:opacity-50 before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                            >
                              <Check className="h-3.5 w-3.5" />
                              核准
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={grantBusyId === g.id}
                            onClick={() =>
                              setConfirmAction({
                                type: 'revoke_grant',
                                grant: g,
                                direction: 'outgoing',
                              })
                            }
                            className="relative inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold transition active:scale-95 cursor-pointer disabled:opacity-50 before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                            style={{
                              background: 'var(--danger-soft)',
                              color: 'var(--danger)',
                            }}
                          >
                            <X className="h-3.5 w-3.5" />
                            {g.status === 'pending' ? '拒絕' : '撤銷'}
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Animated inline approval duration & call limit drawer */}
                    <AnimatePresence initial={false}>
                      {g.status === 'pending' && isApproving && (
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
                          className="!mt-0 overflow-hidden"
                        >
                          <div className="pt-2.5">
                            <div
                              className="rounded-2xl p-3.5 space-y-3"
                              style={{
                                background: 'var(--subtle)',
                                border: '1px solid var(--border)',
                              }}
                            >
                              <p className="text-xs font-semibold" style={{ color: 'var(--ink)' }}>
                                設定借給「{g.borrower_name}」的效期與次數上限
                              </p>
                              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                                <div className="space-y-1">
                                  <label
                                    htmlFor={`${approveHoursId}-${g.id}`}
                                    className="block text-[11px] font-semibold"
                                    style={{ color: 'var(--muted)' }}
                                  >
                                    授權效期
                                  </label>
                                  <select
                                    id={`${approveHoursId}-${g.id}`}
                                    value={approveHours}
                                    onChange={(e) =>
                                      setApproveHours(Number(e.target.value) as 24 | 72 | 168)
                                    }
                                    className="min-h-[42px] w-full rounded-xl px-3 py-2 text-xs font-semibold focus:outline-none"
                                    style={{
                                      background: 'var(--card)',
                                      border: '1px solid var(--border)',
                                      color: 'var(--ink)',
                                    }}
                                  >
                                    {DURATION_OPTIONS.map((opt) => (
                                      <option key={opt.hours} value={opt.hours}>
                                        {opt.label}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div className="space-y-1">
                                  <label
                                    htmlFor={`${approveMaxCallsId}-${g.id}`}
                                    className="block text-[11px] font-semibold"
                                    style={{ color: 'var(--muted)' }}
                                  >
                                    使用次數上限
                                  </label>
                                  <select
                                    id={`${approveMaxCallsId}-${g.id}`}
                                    value={approveMaxCalls}
                                    onChange={(e) => setApproveMaxCalls(Number(e.target.value))}
                                    className="min-h-[42px] w-full rounded-xl px-3 py-2 text-xs font-semibold focus:outline-none"
                                    style={{
                                      background: 'var(--card)',
                                      border: '1px solid var(--border)',
                                      color: 'var(--ink)',
                                    }}
                                  >
                                    {CALL_LIMIT_OPTIONS.map((opt) => (
                                      <option key={opt.calls} value={opt.calls}>
                                        {opt.label}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  disabled={grantBusyId === g.id}
                                  onClick={() => setApprovingGrantId(null)}
                                  className="min-h-[40px] rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
                                  style={{
                                    background: 'var(--card)',
                                    color: 'var(--ink)',
                                    border: '1px solid var(--border)',
                                  }}
                                >
                                  取消
                                </button>
                                <button
                                  type="button"
                                  disabled={grantBusyId === g.id}
                                  onClick={() =>
                                    void handleApproveGrant(g.id, approveHours, approveMaxCalls)
                                  }
                                  className="btn-soft-pos inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  {grantBusyId === g.id ? '驗證並核准中…' : 'Passkey 驗證並核准'}
                                </button>
                              </div>
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}

              {incoming.map((g) => (
                <div
                  key={g.id}
                  className={`rounded-2xl p-4 space-y-2 transition-opacity duration-200 ${
                    hasGrantFocusDrawer ? 'opacity-70 hover:opacity-100' : ''
                  }`}
                  style={{
                    background: 'var(--card)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
                      <Sparkles
                        className="h-3.5 w-3.5"
                        style={{ color: 'var(--brand-text)' }}
                      />
                      向 {g.lender_name} 借用
                    </span>
                    <span
                      className="rounded-full px-2.5 py-1 text-[11px] font-semibold"
                      style={
                        g.status === 'active'
                          ? { background: 'var(--pos-soft)', color: 'var(--pos-text)' }
                          : g.status === 'pending'
                            ? { background: 'var(--warn-soft)', color: 'var(--warn)' }
                            : { background: 'var(--subtle)', color: 'var(--muted)' }
                      }
                    >
                      {g.status === 'active'
                        ? `可用 · ${formatExpiry(g.expires_at)}`
                        : g.status === 'pending'
                          ? '等待核准'
                          : '已結束'}
                    </span>
                  </div>
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 text-xs"
                    style={{ color: 'var(--muted)' }}
                  >
                    <span className="tabular-nums">
                      已用 {g.used_calls}
                      {g.max_calls ? ` / ${g.max_calls} 次` : ' 次'}
                    </span>
                    {(g.status === 'pending' || g.status === 'active') && (
                      <button
                        type="button"
                        disabled={grantBusyId === g.id}
                        onClick={() =>
                          setConfirmAction({
                            type: 'revoke_grant',
                            grant: g,
                            direction: 'incoming',
                          })
                        }
                        className="relative inline-flex h-8 items-center rounded-full px-3 text-xs font-semibold transition active:scale-95 cursor-pointer disabled:opacity-50 before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                        style={
                          g.status === 'active'
                            ? {
                                background: 'var(--danger-soft)',
                                color: 'var(--danger)',
                              }
                            : {
                                background: 'var(--subtle)',
                                color: 'var(--ink)',
                              }
                        }
                      >
                        {g.status === 'pending' ? '取消請求' : '歸還'}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Action Launcher: 2 Sleek Mutually-Exclusive Drawer Launchers */}
          <div
            className={`transition-opacity duration-200 ${
              approvingGrantId !== null ? 'opacity-70 hover:opacity-100' : ''
            }`}
          >
            <div className="grid grid-cols-2 gap-2.5">
              {(
                [
                  {
                    id: 'request' as const,
                    label: '申請借用',
                    Icon: Send,
                  },
                  {
                    id: 'push' as const,
                    label: '借出額度',
                    Icon: UserPlus,
                  },
                ] as const
              ).map(({ id, label, Icon }) => {
                const selected = activeGrantForm === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-expanded={selected}
                    aria-controls={grantFormPanelId}
                    onClick={() => toggleGrantForm(id)}
                    className={`flex min-h-[44px] items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-left text-xs font-semibold transition active:scale-[0.98] cursor-pointer ${
                      activeGrantForm !== null && !selected
                        ? 'opacity-70 hover:opacity-100'
                        : ''
                    }`}
                    style={
                      selected
                        ? {
                            background: 'var(--brand-soft)',
                            color: 'var(--brand-text)',
                            border: '1px solid var(--brand)',
                          }
                        : {
                            background: 'var(--card)',
                            color: 'var(--ink)',
                            border: '1px solid var(--border)',
                          }
                    }
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <Icon
                        className="h-4 w-4 shrink-0"
                        style={{ color: 'var(--brand-text)' }}
                      />
                      <span className="truncate">{label}</span>
                    </span>
                    <ChevronRight
                      className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${
                        selected ? 'rotate-90' : ''
                      }`}
                      style={{
                        color: selected ? 'var(--brand-text)' : 'var(--muted)',
                      }}
                    />
                  </button>
                );
              })}
            </div>

            <AnimatePresence initial={false}>
              {activeGrantForm && (
                <motion.div
                  id={grantFormPanelId}
                  initial={
                    reducedMotion ? { opacity: 0 } : { height: 0, opacity: 0 }
                  }
                  animate={
                    reducedMotion
                      ? { opacity: 1 }
                      : { height: 'auto', opacity: 1 }
                  }
                  exit={
                    reducedMotion ? { opacity: 0 } : { height: 0, opacity: 0 }
                  }
                  transition={{
                    duration: reducedMotion ? 0.01 : 0.22,
                    ease: APPLE_EASE,
                  }}
                  className="overflow-hidden"
                >
                  <div className="pt-3 px-1 pb-2">
                    <div
                      className="rounded-3xl p-4 ring-1 ring-[var(--brand)]/35 shadow-md"
                      style={{
                        background: 'var(--card)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <motion.div
                        key={activeGrantForm}
                        initial={
                          reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }
                        }
                        animate={{ opacity: 1, y: 0 }}
                        transition={{
                          duration: reducedMotion ? 0.01 : 0.16,
                          ease: APPLE_EASE,
                        }}
                        className="space-y-3"
                      >
                        {activeGrantForm === 'request' ? (
                          <>
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                <p className="inline-flex items-center gap-1.5 text-sm font-semibold">
                                  <Send
                                    className="h-4 w-4 shrink-0"
                                    style={{ color: 'var(--brand-text)' }}
                                  />
                                  向同帳本親友申請暫時借用
                                </p>
                                <span
                                  className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                  style={{
                                    background: 'var(--brand-soft)',
                                    color: 'var(--brand-text)',
                                  }}
                                >
                                  編輯中
                                </span>
                              </div>
                              <button
                                type="button"
                                aria-label="收合申請借用表單"
                                onClick={() => setActiveGrantForm(null)}
                                className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition active:scale-95 cursor-pointer hover:opacity-80 before:content-[''] before:absolute before:-inset-2"
                                style={{
                                  background: 'var(--subtle)',
                                  color: 'var(--muted)',
                                }}
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                            {lendersWithKey.length === 0 ? (
                              <p
                                className="text-xs leading-relaxed"
                                style={{ color: 'var(--muted)' }}
                              >
                                目前同帳本成員尚未綁定個人 AI 金鑰。
                              </p>
                            ) : (
                              <div className="space-y-3">
                                <div className="space-y-1.5">
                                  <label
                                    htmlFor={reqLenderId}
                                    className="block text-xs font-semibold"
                                    style={{ color: 'var(--muted)' }}
                                  >
                                    借用對象
                                  </label>
                                  <select
                                    id={reqLenderId}
                                    value={requestLenderId}
                                    onChange={(e) =>
                                      setRequestLenderId(e.target.value)
                                    }
                                    className="min-h-[44px] w-full rounded-xl px-3.5 py-2.5 text-xs font-semibold focus:outline-none"
                                    style={{
                                      background: 'var(--subtle)',
                                      border: '1px solid var(--border)',
                                      color: 'var(--ink)',
                                    }}
                                  >
                                    {lendersWithKey.map((c) => (
                                      <option key={c.userId} value={c.userId}>
                                        {c.displayName} ·{' '}
                                        {PROVIDER_NAME[c.provider ?? 'gemini']}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div className="space-y-1.5">
                                  <label
                                    htmlFor={reqNoteId}
                                    className="block text-xs font-semibold"
                                    style={{ color: 'var(--muted)' }}
                                  >
                                    借用備註 · 選填
                                  </label>
                                  <input
                                    id={reqNoteId}
                                    type="text"
                                    value={requestNote}
                                    onChange={(e) =>
                                      setRequestNote(e.target.value)
                                    }
                                    placeholder="例如：這趟旅行拍收據用"
                                    className="min-h-[44px] w-full rounded-xl px-3.5 py-2.5 text-xs focus:outline-none"
                                    style={{
                                      background: 'var(--subtle)',
                                      border: '1px solid var(--border)',
                                      color: 'var(--ink)',
                                    }}
                                  />
                                </div>
                                <button
                                  type="button"
                                  disabled={
                                    grantBusyId === 'request' ||
                                    !requestLenderId
                                  }
                                  onClick={() => void handleRequestGrant()}
                                  className="btn-soft-brand min-h-[44px] w-full rounded-xl px-4 py-2.5 text-xs font-semibold transition cursor-pointer disabled:opacity-45"
                                >
                                  {grantBusyId === 'request'
                                    ? '送出中…'
                                    : '送出暫時借用請求'}
                                </button>
                              </div>
                            )}
                          </>
                        ) : (
                          <>
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                <p className="inline-flex items-center gap-1.5 text-sm font-semibold">
                                  <UserPlus
                                    className="h-4 w-4 shrink-0"
                                    style={{ color: 'var(--brand-text)' }}
                                  />
                                  主動借出我的 AI 給同帳本親友
                                </p>
                                <span
                                  className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                  style={{
                                    background: 'var(--brand-soft)',
                                    color: 'var(--brand-text)',
                                  }}
                                >
                                  編輯中
                                </span>
                              </div>
                              <button
                                type="button"
                                aria-label="收合借出額度表單"
                                onClick={() => setActiveGrantForm(null)}
                                className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition active:scale-95 cursor-pointer hover:opacity-80 before:content-[''] before:absolute before:-inset-2"
                                style={{
                                  background: 'var(--subtle)',
                                  color: 'var(--muted)',
                                }}
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                            {!keyStatus?.configured ? (
                              <div className="space-y-2.5">
                                <p
                                  className="text-xs leading-relaxed"
                                  style={{ color: 'var(--muted)' }}
                                >
                                  需先在「個人 AI 金鑰」綁定你的 API Key，才能借出額度給同帳本親友。
                                </p>
                                <button
                                  type="button"
                                  onClick={() => switchSubTab('key')}
                                  className="btn-soft-brand relative inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                                >
                                  <KeyRound className="h-3.5 w-3.5" />
                                  前往綁定金鑰
                                </button>
                              </div>
                            ) : contacts.length === 0 ? (
                              <p
                                className="text-xs leading-relaxed"
                                style={{ color: 'var(--muted)' }}
                              >
                                尚無同帳本的其他成員可借出。
                              </p>
                            ) : (
                              <div className="space-y-3">
                                <div className="space-y-1.5">
                                  <label
                                    htmlFor={pushBorrowerSelectId}
                                    className="block text-xs font-semibold"
                                    style={{ color: 'var(--muted)' }}
                                  >
                                    借出對象
                                  </label>
                                  <select
                                    id={pushBorrowerSelectId}
                                    value={pushBorrowerId}
                                    onChange={(e) =>
                                      setPushBorrowerId(e.target.value)
                                    }
                                    className="min-h-[44px] w-full rounded-xl px-3.5 py-2.5 text-xs font-semibold focus:outline-none"
                                    style={{
                                      background: 'var(--subtle)',
                                      border: '1px solid var(--border)',
                                      color: 'var(--ink)',
                                    }}
                                  >
                                    {contacts.map((c) => (
                                      <option key={c.userId} value={c.userId}>
                                        {c.displayName}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                                  <div className="space-y-1.5">
                                    <label
                                      htmlFor={pushHoursId}
                                      className="block text-xs font-semibold"
                                      style={{ color: 'var(--muted)' }}
                                    >
                                      效期
                                    </label>
                                    <select
                                      id={pushHoursId}
                                      value={pushHours}
                                      onChange={(e) =>
                                        setPushHours(
                                          Number(e.target.value) as
                                            | 24
                                            | 72
                                            | 168
                                        )
                                      }
                                      className="min-h-[44px] w-full rounded-xl px-3.5 py-2.5 text-xs font-semibold focus:outline-none"
                                      style={{
                                        background: 'var(--subtle)',
                                        border: '1px solid var(--border)',
                                        color: 'var(--ink)',
                                      }}
                                    >
                                      {DURATION_OPTIONS.map((opt) => (
                                        <option
                                          key={opt.hours}
                                          value={opt.hours}
                                        >
                                          {opt.label}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                  <div className="space-y-1.5">
                                    <label
                                      htmlFor={pushMaxCallsId}
                                      className="block text-xs font-semibold"
                                      style={{ color: 'var(--muted)' }}
                                    >
                                      次數上限
                                    </label>
                                    <select
                                      id={pushMaxCallsId}
                                      value={pushMaxCalls}
                                      onChange={(e) =>
                                        setPushMaxCalls(Number(e.target.value))
                                      }
                                      className="min-h-[44px] w-full rounded-xl px-3.5 py-2.5 text-xs font-semibold focus:outline-none"
                                      style={{
                                        background: 'var(--subtle)',
                                        border: '1px solid var(--border)',
                                        color: 'var(--ink)',
                                      }}
                                    >
                                      {CALL_LIMIT_OPTIONS.map((opt) => (
                                        <option
                                          key={opt.calls}
                                          value={opt.calls}
                                        >
                                          {opt.label}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                </div>
                                <div className="space-y-1.5">
                                  <label
                                    htmlFor={pushNoteId}
                                    className="block text-xs font-semibold"
                                    style={{ color: 'var(--muted)' }}
                                  >
                                    借出備註 · 選填
                                  </label>
                                  <input
                                    id={pushNoteId}
                                    type="text"
                                    value={pushNote}
                                    onChange={(e) =>
                                      setPushNote(e.target.value)
                                    }
                                    placeholder="例如：釜山旅途期間共用"
                                    className="min-h-[44px] w-full rounded-xl px-3.5 py-2.5 text-xs focus:outline-none"
                                    style={{
                                      background: 'var(--subtle)',
                                      border: '1px solid var(--border)',
                                      color: 'var(--ink)',
                                    }}
                                  />
                                </div>
                                <button
                                  type="button"
                                  disabled={
                                    grantBusyId === 'push' || !pushBorrowerId
                                  }
                                  onClick={() => void handlePushGrant()}
                                  className="btn-soft-brand min-h-[44px] w-full rounded-xl px-4 py-2.5 text-xs font-semibold transition cursor-pointer disabled:opacity-45"
                                >
                                  {grantBusyId === 'push'
                                    ? 'Passkey 驗證中…'
                                    : 'Passkey 驗證並立即借出'}
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </motion.div>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
      )}

      <ConfirmDialog
        open={Boolean(confirmDialogConfig)}
        title={confirmDialogConfig?.title ?? ''}
        description={confirmDialogConfig?.description}
        confirmLabel={confirmDialogConfig?.confirmLabel ?? '確認'}
        confirmTone={confirmDialogConfig?.confirmTone ?? 'danger'}
        busy={confirmDialogConfig?.busy ?? false}
        onConfirm={() => {
          if (confirmDialogConfig) {
            void confirmDialogConfig.onConfirm();
          }
        }}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}
