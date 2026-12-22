import type {
  ExpenseBreakdown,
  ExpenseLineItem,
  SplitMode,
  TaxRefundMode,
} from '../shared/ledger-math';

export type TargetLang = 'ja' | 'ko';

export interface BackgroundSyncPrefs {
  enabled: boolean;
  intervalSec: 5 | 10 | 30 | 60;
  notifyNewMember: boolean;
  notifyNewExpense: boolean;
  notifyUpdateExpense: boolean;
}

export const DEFAULT_SYNC_PREFS: BackgroundSyncPrefs = {
  enabled: true,
  intervalSec: 10,
  notifyNewMember: true,
  notifyNewExpense: true,
  notifyUpdateExpense: true,
};

export interface CustomPhrase {
  id: string;
  lang: TargetLang;
  title: string;
  targetText: string;
  zhText: string;
}

export interface AuthStatus {
  initialized: boolean;
  authenticated: boolean;
  user?: {
    id: string;
    displayName: string;
    avatar: string;
    isOwner: boolean;
  };
  stepUpActive?: boolean;
}

export type AiThinkingLevel = 'off' | 'low' | 'medium' | 'high';

export interface AiModelConfig {
  chat: string;
  translate: string;
  voice: string;
  parseText: string;
  parseImage: string;
  thinkingLevel?: AiThinkingLevel;
}

export interface TripDetail {
  id: string;
  name: string;
  targetLanguage: 'ja' | 'ko' | 'en' | 'other';
  destination: string;
  homeCountry: string;
  baseCurrency: string;
  defaultForeignCurrency: string;
  defaultFxRate: number;
  defaultFxFeeBps: number;
  defaultCashbackBps: number;
  defaultCashbackShared: boolean;
  defaultTaxRefundBps: number;
  customCategories: string[];
  customPhrases: CustomPhrase[];
  aiModels?: AiModelConfig;
  role: 'owner' | 'admin' | 'member';
}

export interface TripMember {
  user_id: string;
  display_name: string;
  avatar?: string;
  role: 'owner' | 'admin' | 'member';
  status: 'active' | 'pending_approval' | 'revoked';
}

export interface ExpenseRecord {
  id: string;
  tripId: string;
  createdBy: string;
  paidBy: string | null;
  status: 'pending_split' | 'settled_split' | 'personal';
  visibility: 'trip' | 'private';
  splitMode: SplitMode;
  title: string;
  merchant: string | null;
  category: string;
  note: string;
  spentAt: string;
  currency: string;
  subtotalMinor: number;
  taxMinor: number;
  tipMinor: number;
  discountMinor: number;
  taxRefundMinor: number;
  taxRefundMode: TaxRefundMode;
  fxRate: number;
  fxSource: 'auto' | 'cash_avg' | 'manual';
  fxFeeBps: number;
  cashbackBps: number;
  cashbackFixedBase: number;
  cashbackShared: boolean;
  actualBaseBeforeFeeMinor: number | null;
  actualFxFeeBaseMinor: number | null;
  overrideBaseTotalMinor: number | null;
  participantIds: string[];
  shares: Record<string, number>;
  exactForeignAmounts: Record<string, number>;
  items: ExpenseLineItem[];
  receiptR2Keys: string[];
  isPinned: boolean;
  breakdown: ExpenseBreakdown | null;
}

export interface ExpenseDraftPrefill {
  title?: string;
  merchant?: string;
  category?: string;
  currency?: string;
  spentAt?: string;
  subtotalMinor?: number;
  taxMinor?: number;
  discountMinor?: number;
  taxRefundMinor?: number;
  isCash?: boolean;
  paidBy?: string | null;
  splitMode?: SplitMode;
  participantIds?: string[];
  items?: ExpenseLineItem[];
  receiptR2Keys?: string[];
  note?: string;
  status?: 'pending_split' | 'settled_split' | 'personal';
}

export interface SettlementMark {
  id: string;
  from_user_id: string;
  to_user_id: string;
  amount_base_minor: number;
  note: string;
  marked_by: string;
  marked_at: string;
}

export interface SettlementResponse {
  mode: 'minimal' | 'single_hub';
  hubUserId: string | null;
  balances: Array<{
    userId: string;
    displayName: string;
    totalPaidBase: number;
    totalOwedBase: number;
    netBalanceBase: number;
  }>;
  transfers: Array<{
    fromUserId: string;
    toUserId: string;
    amountBaseMinor: number;
  }>;
  pendingSplitCount: number;
  personalCount: number;
  totalGroupSpendBase: number;
  marks: SettlementMark[];
}

export function formatForeign(currency: string, amountMinor: number): string {
  const num = amountMinor.toLocaleString('en-US');
  if (currency === 'JPY') return `¥${num}`;
  if (currency === 'KRW') return `₩${num}`;
  if (currency === 'TWD') return `NT$${num}`;
  return `${currency} ${num}`;
}

export function formatTwd(amount: number): string {
  return `NT$${amount.toLocaleString('en-US')}`;
}

export function receiptKeyToUrl(tripId: string, r2Key: string): string {
  const receiptId = r2Key.split('/').pop() || r2Key;
  return `/api/trips/${encodeURIComponent(tripId)}/receipts/${encodeURIComponent(receiptId)}`;
}

export function formatMemberLabel(
  userId: string | null | undefined,
  currentUserId: string | undefined,
  memberNameMap: Map<string, string>,
  fallback = '成員'
): string {
  if (!userId) return '待確認';
  if (currentUserId && userId === currentUserId) return '我';
  return memberNameMap.get(userId) ?? fallback;
}

export function toLocalDateTimeInput(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function normalizeDateTimeInput(raw: string | undefined): string {
  if (!raw) return toLocalDateTimeInput();
  const cleaned = raw.trim().replace(' ', 'T');
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(cleaned)) {
    return cleaned.slice(0, 16);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    return `${cleaned}T${hh}:${mm}`;
  }
  return toLocalDateTimeInput();
}

export function formatShortDateTime(spentAt: string): string {
  const cleaned = (spentAt || '').trim().replace(' ', 'T');
  const [datePart, timePart] = cleaned.split('T');
  const dp = (datePart || '').split('-');
  const md = dp.length === 3 ? `${dp[1]}/${dp[2]}` : datePart || '';
  const hm = timePart && timePart.length >= 5 ? timePart.slice(0, 5) : '';
  return [md, hm].filter(Boolean).join(' ');
}

export function formatFullDateTime(spentAt: string): string {
  const cleaned = (spentAt || '').trim().replace('T', ' ');
  return cleaned.length >= 16 ? cleaned.slice(0, 16) : cleaned;
}

export function formatTimeOnly(spentAt: string): string {
  const cleaned = (spentAt || '').trim().replace(' ', 'T');
  const timePart = cleaned.split('T')[1];
  return timePart && timePart.length >= 5 ? timePart.slice(0, 5) : '';
}
