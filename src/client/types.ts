import type {
  ExpenseBreakdown,
  ExpenseLineItem,
  SplitMode,
  TaxRefundMode,
} from '../shared/ledger-math';

export type TargetLang = 'ja' | 'ko' | 'en';

export interface BackgroundSyncPrefs {
  enabled: boolean;
  intervalSec: 30 | 60;
  notifyNewMember: boolean;
  notifyNewExpense: boolean;
  notifyUpdateExpense: boolean;
}

export const DEFAULT_SYNC_PREFS: BackgroundSyncPrefs = {
  enabled: true,
  intervalSec: 30,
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
    personalFxFeeBps?: number | null;
    personalCashbackBps?: number | null;
    personalCashbackShared?: boolean | null;
    personalDefaultCurrency?: string | null;
    personalCashFxRate?: number | null;
  };
  stepUpActive?: boolean;
  stepUpExpiresAt?: string | null;
  joinChannelPaused?: boolean;
  deviceBindPaused?: boolean;
  maintenanceMode?: boolean;
  loginPaused?: boolean;
  workerVersionId?: string | null;
  workerVersionTimestamp?: string | null;
}

export function formatShortVersionId(versionId?: string | null): string {
  const clean = (versionId ?? '').trim();
  if (!clean) return 'dev';
  return clean.slice(0, 8);
}

export type AiThinkingLevel = 'off' | 'low' | 'medium' | 'high';
export type AiProvider = 'gemini' | 'openai' | 'anthropic';

export interface TripAiStatus {
  available: boolean;
  provider: AiProvider;
  model: string;
  source: 'personal_key' | 'grant' | 'none';
  lenderName: string | null;
  grantExpiresAt: string | null;
  grantRemainingCalls: number | null;
  supportsAudio: boolean;
}

export interface AiKeyGrantRecord {
  id: string;
  lender_user_id: string;
  lender_name: string;
  borrower_user_id: string;
  borrower_name: string;
  status: 'pending' | 'active' | 'revoked' | 'rejected';
  max_calls: number;
  used_calls: number;
  expires_at: string;
  note: string;
  created_at: string;
  approved_at: string | null;
}

export interface AiGrantContact {
  userId: string;
  displayName: string;
  hasPersonalKey: boolean;
  provider: AiProvider | null;
}

export interface AiModelConfig {
  chat: string;
  translate: string;
  voice: string;
  parseText: string;
  parseImage: string;
  thinkingLevel?: AiThinkingLevel;
  applyToTrip?: boolean;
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
  lockFxRate?: boolean;
  fxRateMode?: 'fixed' | 'live';
  defaultFxFeeBps: number;
  defaultCashbackBps: number;
  myFxRate?: number | null;
  myFxRateMode?: 'fixed' | 'live' | null;
  myFxFeeBps?: number | null;
  myCashbackBps?: number | null;
  myCashbackShared?: boolean | null;
  defaultCashbackShared: boolean;
  defaultTaxRefundBps: number;
  customCategories: string[];
  customPhrases: CustomPhrase[];
  aiModels?: AiModelConfig;
  aiStatus?: TripAiStatus;
  role: 'owner' | 'admin' | 'member';
  joinPaused?: boolean;
  startDate?: string | null;
}

export interface TripMember {
  user_id: string;
  display_name: string;
  avatar?: string;
  is_owner?: number;
  is_proxy?: number;
  proxy_is_public?: number;
  is_proxy_creator?: boolean;
  role: 'owner' | 'admin' | 'member';
  status: 'active' | 'pending_approval' | 'revoked';
  trip_fx_rate?: number | null;
  trip_fx_rate_mode?: 'fixed' | 'live' | null;
  effective_fx_fee_bps?: number | null;
  effective_cashback_bps?: number | null;
  effective_cashback_shared?: boolean | null;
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
  spentTimezone?: string | null;
  isPreTrip?: boolean;
  currency: string;
  subtotalMinor: number;
  taxMinor: number;
  includedTaxMinor?: number;
  tipMinor: number;
  discountMinor: number;
  taxRefundMinor: number;
  taxRefundBaseMinor?: number;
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
  createdAt?: string;
  updatedAt?: string;
}

export interface ReceiptMathCheckMeta {
  ok: boolean;
  computedNetMinor: number;
  receiptTotalMinor: number;
  mismatchMinor: number;
  retried?: boolean;
}

export interface ExpenseDraftPrefill {
  title?: string;
  merchant?: string;
  category?: string;
  currency?: string;
  fxRate?: number;
  spentAt?: string;
  spentTimezone?: string | null;
  isPreTrip?: boolean;
  subtotalMinor?: number;
  taxMinor?: number;
  includedTaxMinor?: number;
  discountMinor?: number;
  taxRefundMinor?: number;
  taxRefundBaseMinor?: number;
  isCash?: boolean;
  paidBy?: string | null;
  splitMode?: SplitMode;
  participantIds?: string[];
  items?: ExpenseLineItem[];
  receiptR2Keys?: string[];
  note?: string;
  status?: 'pending_split' | 'settled_split' | 'personal';
  aiMathCheck?: ReceiptMathCheckMeta | null;
}

export interface ProposedExpenseEdit {
  proposalId: string;
  expenseId: string;
  expectedUpdatedAt?: string;
  summary: string;
  before: ExpenseRecord;
  after: ExpenseRecord;
  patchPayload: Record<string, unknown>;
}

export interface SettlementMark {
  id: string;
  from_user_id: string;
  to_user_id: string;
  amount_base_minor: number;
  status?: 'paid' | 'owed';
  note: string;
  marked_by: string;
  marked_at: string;
}

export interface TripPrepaymentRecord {
  id: string;
  from_user_id: string;
  to_user_id: string;
  amount_base_minor: number;
  note: string;
  paid_at: string;
  created_by: string;
  created_at: string;
}

export interface SettlementResponse {
  mode: 'minimal' | 'single_hub';
  hubUserId: string | null;
  balances: Array<{
    userId: string;
    displayName: string;
    totalPaidBase: number;
    totalOwedBase: number;
    prepaidNetBase?: number;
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
  prepayments?: TripPrepaymentRecord[];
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

export function getDeviceTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Taipei';
  } catch {
    return 'Asia/Taipei';
  }
}

const KNOWN_TZ_NAMES: Record<string, string> = {
  'Asia/Taipei': '台灣',
  'Asia/Tokyo': '日本',
  'Asia/Seoul': '韓國',
  'Asia/Hong_Kong': '香港',
  'Asia/Singapore': '新加坡',
  'Asia/Bangkok': '泰國',
  'Asia/Ho_Chi_Minh': '越南',
  'Asia/Manila': '菲律賓',
  'Asia/Kuala_Lumpur': '馬來西亞',
  'Asia/Shanghai': '中國',
  'Australia/Sydney': '雪梨',
  'Australia/Melbourne': '墨爾本',
  'Pacific/Auckland': '紐西蘭',
  'Europe/London': '英國',
  'Europe/Paris': '法國',
  'Europe/Berlin': '德國',
  'Europe/Rome': '義大利',
  'Europe/Zurich': '瑞士',
  'America/Los_Angeles': '美西',
  'America/New_York': '美東',
  'America/Vancouver': '溫哥華',
  'America/Toronto': '多倫多',
};

const CURRENCY_DEFAULT_TZ: Record<string, string> = {
  TWD: 'Asia/Taipei',
  JPY: 'Asia/Tokyo',
  KRW: 'Asia/Seoul',
  HKD: 'Asia/Hong_Kong',
  SGD: 'Asia/Singapore',
  THB: 'Asia/Bangkok',
  VND: 'Asia/Ho_Chi_Minh',
  PHP: 'Asia/Manila',
  MYR: 'Asia/Kuala_Lumpur',
  CNY: 'Asia/Shanghai',
  AUD: 'Australia/Sydney',
  NZD: 'Pacific/Auckland',
  GBP: 'Europe/London',
  EUR: 'Europe/Paris',
  CHF: 'Europe/Zurich',
  USD: 'America/Los_Angeles',
  CAD: 'America/Vancouver',
};

export function inferTimezoneFromCurrency(currency?: string | null): string {
  const code = (currency || '').trim().toUpperCase();
  return CURRENCY_DEFAULT_TZ[code] || 'Asia/Taipei';
}

function getTimezoneOffsetMinutes(tz: string): number | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      timeZoneName: 'shortOffset',
    }).formatToParts(new Date());
    const raw = parts.find((p) => p.type === 'timeZoneName')?.value ?? '';
    if (raw === 'GMT' || raw === 'UTC') return 0;
    const match = raw.match(/^(?:GMT|UTC)([+-])(\d{1,2})(?::?(\d{2}))?$/);
    if (!match) return null;
    const sign = match[1] === '-' ? -1 : 1;
    const hours = Number(match[2]);
    const mins = match[3] ? Number(match[3]) : 0;
    return sign * (hours * 60 + mins);
  } catch {
    return null;
  }
}

export function formatTimezoneLabel(tz?: string | null): string {
  if (!tz) return '';
  const trimmed = tz.trim();
  if (!trimmed) return '';
  if (trimmed === 'Asia/Taipei') return '台灣';

  const friendly =
    KNOWN_TZ_NAMES[trimmed] ||
    trimmed.split('/').pop()?.replace(/_/g, ' ') ||
    trimmed;
  return friendly;
}

export function isExpensePreTrip(
  exp: { spentAt?: string; isPreTrip?: boolean },
  tripStartDate?: string | null
): boolean {
  if (exp.isPreTrip) return true;
  if (tripStartDate && /^\d{4}-\d{2}-\d{2}$/.test(tripStartDate)) {
    const dateKey = (exp.spentAt || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateKey) && dateKey < tripStartDate) {
      return true;
    }
  }
  return false;
}

/**
 * Format a non-negative decimal cleanly without trailing `.0` zeros:
 * 0 -> "0", 12.0 -> "12", 1.50 -> "1.5", 1.25 -> "1.25".
 */
export function formatTrimmedDecimal(value: number, maxDecimals = 2): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Number(Math.max(0, value).toFixed(maxDecimals));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

/**
 * Format basis points as a clean percentage string (e.g. 0 -> "0", 150 -> "1.5", 200 -> "2").
 */
export function formatBpsPercent(bps: number, maxDecimals = 2): string {
  return formatTrimmedDecimal(bps / 100, maxDecimals);
}

/**
 * Normalize a numeric text input on blur/commit so "12.0" -> "12", "0.0" -> "0", "1.50" -> "1.5",
 * while preserving empty string "" when the input is optional/inherited.
 */
export function normalizeTrimmedNumericText(
  raw: string,
  maxDecimals = 2
): string {
  const trimmed = raw.trim();
  if (trimmed === '') return '';
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return trimmed;
  return formatTrimmedDecimal(parsed, maxDecimals);
}
