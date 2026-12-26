import type { Hono } from 'hono';
import {
  calculateExpenseBreakdown,
  calculateTripSettlement,
  exportToTripExportV1,
  exportTripToCsv,
  type ExpenseBreakdown,
  type ExpenseInput,
  type ExpenseLineItem,
  type MemberProfile,
  type SettlementMode,
  type SplitMode,
  type TaxRefundMode,
  type TripPrepayment,
} from '../shared/ledger-math';
import { ensureTripContextColumns } from './app';
import { recordAuditLog } from './audit';
import { checkRateLimit } from './security';
import { isStepUpActive } from './session';
import type { AppDeps, AppVariables, Env } from './types';
import { isWebPushConfigured, notifyUsersPush } from './web-push';
import {
  decryptField,
  decryptNullableField,
  encryptField,
  encryptNullableField,
} from './crypto';

export interface ExpenseDbRow {
  id: string;
  trip_id: string;
  created_by: string;
  paid_by: string | null;
  status: 'pending_split' | 'settled_split' | 'personal';
  visibility: 'trip' | 'private';
  split_mode: SplitMode;
  title: string;
  merchant: string | null;
  category: string;
  note: string;
  spent_at: string;
  spent_timezone?: string | null;
  is_pre_trip?: number;
  currency: string;
  subtotal_minor: number;
  tax_minor: number;
  included_tax_minor?: number;
  tip_minor: number;
  discount_minor: number;
  tax_refund_minor: number;
  tax_refund_base_minor?: number;
  tax_refund_mode: TaxRefundMode;
  fx_rate: number;
  fx_source: 'auto' | 'cash_avg' | 'manual';
  fx_fee_bps: number;
  cashback_bps: number;
  cashback_fixed_base: number;
  cashback_shared: number;
  actual_base_before_fee_minor: number | null;
  actual_fx_fee_base_minor: number | null;
  override_base_total_minor: number | null;
  split_config_json: string;
  receipt_r2_keys_json: string;
  is_pinned?: number;
  created_at: string;
  updated_at: string;
}

interface ExpenseItemDbRow {
  id: string;
  expense_id: string;
  label: string;
  translated_label: string | null;
  amount_minor: number;
  participant_ids_json: string;
  sort_order: number;
}

export interface SplitConfig {
  participantIds?: string[];
  shares?: Record<string, number>;
  exactForeignAmounts?: Record<string, number>;
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function canonicalizeSplitConfig(config: SplitConfig): string {
  const participantIds = Array.from(
    new Set(config.participantIds ?? [])
  ).sort();
  const shares = Object.entries(config.shares ?? {})
    .map(([uid, w]) => [uid, Number(w)] as const)
    .filter(([, w]) => Number.isFinite(w) && w > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  const exactForeignAmounts = Object.entries(config.exactForeignAmounts ?? {})
    .map(([uid, amt]) => [uid, Math.round(Number(amt))] as const)
    .filter(([, amt]) => Number.isFinite(amt) && amt > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify({ participantIds, shares, exactForeignAmounts });
}

function canonicalizeReceiptKeys(rawJson: string | null | undefined): string {
  return JSON.stringify(parseJsonSafe<string[]>(rawJson, []));
}

function canonicalizeExpenseItems(items: ExpenseLineItem[]): string {
  return JSON.stringify(
    items.map((item) => ({
      id: item.id,
      label: String(item.label || '').trim().slice(0, 80),
      translatedLabel: item.translatedLabel
        ? String(item.translatedLabel).trim().slice(0, 80) || null
        : null,
      amountMinor: Math.max(0, Math.round(item.amountMinor ?? 0)),
      participantIds: Array.from(new Set(item.participantIds ?? [])).sort(),
    }))
  );
}

export function hasExpenseChanged(
  current: ExpenseDbRow,
  updated: ExpenseDbRow,
  existingSplitConfig: SplitConfig,
  nextSplitConfig: SplitConfig,
  currentItems: ExpenseLineItem[],
  nextItems: ExpenseLineItem[]
): boolean {
  if (
    current.title !== updated.title ||
    current.category !== updated.category ||
    current.note !== updated.note ||
    current.spent_at !== updated.spent_at ||
    (current.spent_timezone ?? null) !== (updated.spent_timezone ?? null) ||
    (current.is_pre_trip ?? 0) !== (updated.is_pre_trip ?? 0) ||
    (current.paid_by ?? null) !== (updated.paid_by ?? null) ||
    current.status !== updated.status ||
    current.visibility !== updated.visibility ||
    current.split_mode !== updated.split_mode ||
    current.currency !== updated.currency ||
    current.subtotal_minor !== updated.subtotal_minor ||
    current.tax_minor !== updated.tax_minor ||
    (current.included_tax_minor ?? 0) !== (updated.included_tax_minor ?? 0) ||
    current.tip_minor !== updated.tip_minor ||
    current.discount_minor !== updated.discount_minor ||
    current.tax_refund_minor !== updated.tax_refund_minor ||
    (current.tax_refund_base_minor ?? 0) !==
      (updated.tax_refund_base_minor ?? 0) ||
    current.tax_refund_mode !== updated.tax_refund_mode ||
    Math.abs(current.fx_rate - updated.fx_rate) > 1e-9 ||
    current.fx_source !== updated.fx_source ||
    current.fx_fee_bps !== updated.fx_fee_bps ||
    current.cashback_bps !== updated.cashback_bps ||
    current.cashback_fixed_base !== updated.cashback_fixed_base ||
    (current.cashback_shared ? 1 : 0) !== (updated.cashback_shared ? 1 : 0) ||
    (current.actual_base_before_fee_minor ?? null) !==
      (updated.actual_base_before_fee_minor ?? null) ||
    (current.actual_fx_fee_base_minor ?? null) !==
      (updated.actual_fx_fee_base_minor ?? null) ||
    (current.override_base_total_minor ?? null) !==
      (updated.override_base_total_minor ?? null) ||
    (current.is_pinned ?? 0) !== (updated.is_pinned ?? 0)
  ) {
    return true;
  }

  if (
    canonicalizeSplitConfig(existingSplitConfig) !==
    canonicalizeSplitConfig(nextSplitConfig)
  ) {
    return true;
  }

  if (
    canonicalizeReceiptKeys(current.receipt_r2_keys_json) !==
    canonicalizeReceiptKeys(updated.receipt_r2_keys_json)
  ) {
    return true;
  }

  if (
    canonicalizeExpenseItems(currentItems) !==
    canonicalizeExpenseItems(nextItems)
  ) {
    return true;
  }

  return false;
}

export function rowToExpenseInput(
  row: ExpenseDbRow,
  items: ExpenseLineItem[]
): ExpenseInput {
  const splitConfig = parseJsonSafe<SplitConfig>(row.split_config_json, {});
  return {
    id: row.id,
    title: row.title,
    spentAt: row.spent_at,
    category: row.category,
    note: row.note,
    status: row.status,
    visibility: row.visibility,
    createdBy: row.created_by,
    paidBy: row.paid_by,
    currency: row.currency,
    subtotalMinor: row.subtotal_minor,
    taxMinor: row.tax_minor,
    includedTaxMinor: row.included_tax_minor ?? 0,
    tipMinor: row.tip_minor,
    discountMinor: row.discount_minor,
    taxRefundMinor: row.tax_refund_minor,
    taxRefundBaseMinor: row.tax_refund_base_minor ?? 0,
    taxRefundMode: row.tax_refund_mode,
    fxRate: row.fx_rate,
    fxFeeBps: row.fx_fee_bps,
    cashbackBps: row.cashback_bps,
    cashbackFixedBase: row.cashback_fixed_base,
    cashbackShared: row.cashback_shared === 1,
    actualBaseBeforeFeeMinor: row.actual_base_before_fee_minor,
    actualFxFeeBaseMinor: row.actual_fx_fee_base_minor,
    overrideBaseTotalMinor: row.override_base_total_minor,
    splitMode: row.split_mode,
    participantIds: splitConfig.participantIds,
    shares: splitConfig.shares,
    exactForeignAmounts: splitConfig.exactForeignAmounts,
    items,
  };
}

export function serializeExpenseWithBreakdown(
  row: ExpenseDbRow,
  items: ExpenseLineItem[],
  breakdown: ExpenseBreakdown | null
) {
  const splitConfig = parseJsonSafe<SplitConfig>(row.split_config_json, {});
  return {
    id: row.id,
    tripId: row.trip_id,
    createdBy: row.created_by,
    paidBy: row.paid_by,
    status: row.status,
    visibility: row.visibility,
    splitMode: row.split_mode,
    title: row.title,
    merchant: row.merchant,
    category: row.category,
    note: row.note,
    spentAt: row.spent_at,
    spentTimezone: row.spent_timezone ?? null,
    isPreTrip: row.is_pre_trip === 1,
    currency: row.currency,
    subtotalMinor: row.subtotal_minor,
    taxMinor: row.tax_minor,
    includedTaxMinor: row.included_tax_minor ?? 0,
    tipMinor: row.tip_minor,
    discountMinor: row.discount_minor,
    taxRefundMinor: row.tax_refund_minor,
    taxRefundBaseMinor: row.tax_refund_base_minor ?? 0,
    taxRefundMode: row.tax_refund_mode,
    fxRate: row.fx_rate,
    fxSource: row.fx_source,
    fxFeeBps: row.fx_fee_bps,
    cashbackBps: row.cashback_bps,
    cashbackFixedBase: row.cashback_fixed_base,
    cashbackShared: row.cashback_shared === 1,
    actualBaseBeforeFeeMinor: row.actual_base_before_fee_minor,
    actualFxFeeBaseMinor: row.actual_fx_fee_base_minor,
    overrideBaseTotalMinor: row.override_base_total_minor,
    participantIds: splitConfig.participantIds ?? [],
    shares: splitConfig.shares ?? {},
    exactForeignAmounts: splitConfig.exactForeignAmounts ?? {},
    items,
    receiptR2Keys: parseJsonSafe<string[]>(row.receipt_r2_keys_json, []),
    isPinned: row.is_pinned === 1,
    breakdown,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function getTripRole(
  db: D1Database,
  tripId: string,
  userId: string
): Promise<'owner' | 'admin' | 'member' | null> {
  const row = await db
    .prepare(
      `SELECT role FROM trip_members
       WHERE trip_id = ? AND user_id = ? AND status = 'active'`
    )
    .bind(tripId, userId)
    .first<{ role: 'owner' | 'admin' | 'member' }>();
  return row?.role ?? null;
}

async function loadTripMembers(
  db: D1Database,
  tripId: string,
  includeRevoked = false
): Promise<MemberProfile[]> {
  const rows = await db
    .prepare(
      includeRevoked
        ? `SELECT tm.user_id AS id, u.display_name AS displayName
           FROM trip_members tm
           JOIN users u ON u.id = tm.user_id
           WHERE tm.trip_id = ? AND tm.status IN ('active', 'revoked')
           ORDER BY tm.joined_at ASC`
        : `SELECT tm.user_id AS id, u.display_name AS displayName
           FROM trip_members tm
           JOIN users u ON u.id = tm.user_id
           WHERE tm.trip_id = ? AND tm.status = 'active'
           ORDER BY tm.joined_at ASC`
    )
    .bind(tripId)
    .all<MemberProfile>();
  return rows.results;
}

async function validateAndNormalizeReceiptR2Keys(params: {
  db: D1Database;
  bucket: R2Bucket | undefined;
  tripId: string;
  userId: string;
  incomingKeys: unknown;
  existingKeys?: string[];
  currentExpenseId?: string;
}): Promise<{ keys: string[]; error?: string; status?: 400 | 403 }> {
  if (!Array.isArray(params.incomingKeys)) {
    return { keys: [] };
  }
  const prefix = `trips/${params.tripId}/`;
  const keyPattern = /^trips\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9._-]+$/;
  const existingSet = new Set(params.existingKeys ?? []);
  const deduped: string[] = [];
  for (const raw of params.incomingKeys) {
    if (typeof raw !== 'string') continue;
    const rawTrimmed = raw.trim();
    if (!rawTrimmed) continue;
    const trimmed = /^[a-zA-Z0-9._-]+$/.test(rawTrimmed)
      ? `${prefix}${rawTrimmed}`
      : rawTrimmed;
    if (!trimmed.startsWith(prefix) || !keyPattern.test(trimmed)) {
      return {
        keys: [],
        error: '收據圖檔路徑無效或不屬於本行程',
        status: 400,
      };
    }
    if (!deduped.includes(trimmed)) {
      deduped.push(trimmed);
    }
    if (deduped.length >= 6) break;
  }

  for (const r2Key of deduped) {
    if (existingSet.has(r2Key)) continue;
    const receiptId = r2Key.slice(prefix.length);
    const privConflict = await params.db
      .prepare(
        `SELECT id, created_by, receipt_r2_keys_json
         FROM expenses
         WHERE trip_id = ? AND visibility = 'private' AND created_by != ?
           AND receipt_r2_keys_json LIKE ?`
      )
      .bind(params.tripId, params.userId, `%${receiptId}%`)
      .all<{ id: string; created_by: string; receipt_r2_keys_json: string }>();
    const hasConflict = (privConflict.results ?? []).some((row) => {
      if (params.currentExpenseId && row.id === params.currentExpenseId) {
        return false;
      }
      const rowKeys = parseJsonSafe<string[]>(row.receipt_r2_keys_json, []);
      return rowKeys.includes(r2Key) || rowKeys.includes(receiptId);
    });
    if (hasConflict) {
      return {
        keys: [],
        error: '無權綁定其他成員的私帳收據',
        status: 403,
      };
    }

    if (params.bucket) {
      const metaObj =
        typeof params.bucket.head === 'function'
          ? await params.bucket.head(r2Key)
          : await params.bucket.get(r2Key);
      const uploadedBy = metaObj?.customMetadata?.uploadedBy;
      if (uploadedBy && uploadedBy !== params.userId) {
        const sharedRows = await params.db
          .prepare(
            `SELECT receipt_r2_keys_json
             FROM expenses
             WHERE trip_id = ? AND visibility = 'trip' AND deleted_at IS NULL
               AND receipt_r2_keys_json LIKE ?`
          )
          .bind(params.tripId, `%${receiptId}%`)
          .all<{ receipt_r2_keys_json: string }>();
        const isPublicInTrip = (sharedRows.results ?? []).some((r) =>
          parseJsonSafe<string[]>(r.receipt_r2_keys_json, []).includes(r2Key)
        );
        if (!isPublicInTrip) {
          return {
            keys: [],
            error: '無權綁定其他成員尚未公開的收據原圖',
            status: 403,
          };
        }
      }
    }
  }

  return { keys: deduped };
}

export async function decryptExpenseRow(
  row: ExpenseDbRow,
  env: Env,
  reqUrl?: string
): Promise<ExpenseDbRow> {
  const [title, merchant, note] = await Promise.all([
    decryptField(row.title, `expense:${row.trip_id}:${row.id}:title`, env, reqUrl),
    decryptNullableField(
      row.merchant,
      `expense:${row.trip_id}:${row.id}:merchant`,
      env,
      reqUrl
    ),
    decryptField(row.note, `expense:${row.trip_id}:${row.id}:note`, env, reqUrl),
  ]);
  return { ...row, title, merchant, note };
}

async function encryptExpenseFields(
  row: ExpenseDbRow,
  env: Env,
  reqUrl?: string
): Promise<{ title: string; merchant: string | null; note: string }> {
  const [title, merchant, note] = await Promise.all([
    encryptField(row.title, `expense:${row.trip_id}:${row.id}:title`, env, reqUrl),
    encryptNullableField(
      row.merchant,
      `expense:${row.trip_id}:${row.id}:merchant`,
      env,
      reqUrl
    ),
    encryptField(row.note, `expense:${row.trip_id}:${row.id}:note`, env, reqUrl),
  ]);
  return { title, merchant, note };
}

async function decryptExpenseItemsRows(
  itemRows: ExpenseItemDbRow[],
  tripId: string,
  env: Env,
  reqUrl?: string
): Promise<Map<string, ExpenseLineItem[]>> {
  const map = new Map<string, ExpenseLineItem[]>();
  if (itemRows.length === 0) return map;

  const decryptedItems = await Promise.all(
    itemRows.map(async (r) => {
      const [label, translatedLabel] = await Promise.all([
        decryptField(
          r.label,
          `item:${tripId}:${r.expense_id}:${r.id}:label`,
          env,
          reqUrl
        ),
        decryptNullableField(
          r.translated_label,
          `item:${tripId}:${r.expense_id}:${r.id}:translated_label`,
          env,
          reqUrl
        ),
      ]);
      return {
        expenseId: r.expense_id,
        item: {
          id: r.id,
          label,
          translatedLabel,
          amountMinor: r.amount_minor,
          participantIds: parseJsonSafe<string[]>(r.participant_ids_json, []),
        } satisfies ExpenseLineItem,
      };
    })
  );

  for (const entry of decryptedItems) {
    const list = map.get(entry.expenseId) ?? [];
    list.push(entry.item);
    map.set(entry.expenseId, list);
  }
  return map;
}

export async function loadItemsByExpenseIds(
  db: D1Database,
  tripId: string,
  expenseIds: string[],
  env: Env,
  reqUrl?: string
): Promise<Map<string, ExpenseLineItem[]>> {
  if (expenseIds.length === 0) return new Map();

  // Chunk into batches of <= 80 IDs to stay well below Cloudflare D1's 100-bind-parameter ceiling
  const CHUNK_SIZE = 80;
  const batches: ExpenseItemDbRow[][] = [];
  for (let i = 0; i < expenseIds.length; i += CHUNK_SIZE) {
    const slice = expenseIds.slice(i, i + CHUNK_SIZE);
    const placeholders = slice.map(() => '?').join(',');
    const rows = await db
      .prepare(
        `SELECT id, expense_id, label, translated_label, amount_minor, participant_ids_json, sort_order
         FROM expense_items
         WHERE expense_id IN (${placeholders})
         ORDER BY sort_order ASC`
      )
      .bind(...slice)
      .all<ExpenseItemDbRow>();
    batches.push(rows.results);
  }

  return decryptExpenseItemsRows(batches.flat(), tripId, env, reqUrl);
}

async function persistExpenseItems(
  db: D1Database,
  tripId: string,
  expenseId: string,
  items: ExpenseLineItem[],
  env: Env,
  reqUrl?: string
) {
  const statements: D1PreparedStatement[] = [
    db.prepare(`DELETE FROM expense_items WHERE expense_id = ?`).bind(expenseId),
  ];

  const encryptedItems = await Promise.all(
    items.map(async (item) => {
      const itemId = item.id || crypto.randomUUID();
      const plainLabel = item.label.trim().slice(0, 80);
      const plainTranslated = item.translatedLabel
        ? item.translatedLabel.trim().slice(0, 80)
        : null;
      const [encLabel, encTranslated] = await Promise.all([
        encryptField(
          plainLabel,
          `item:${tripId}:${expenseId}:${itemId}:label`,
          env,
          reqUrl
        ),
        encryptNullableField(
          plainTranslated,
          `item:${tripId}:${expenseId}:${itemId}:translated_label`,
          env,
          reqUrl
        ),
      ]);
      return {
        itemId,
        encLabel,
        encTranslated,
        amountMinor: item.amountMinor,
        participantIds: item.participantIds,
      };
    })
  );

  for (let i = 0; i < encryptedItems.length; i += 1) {
    const item = encryptedItems[i]!;
    statements.push(
      db
        .prepare(
          `INSERT INTO expense_items (id, expense_id, label, translated_label, amount_minor, participant_ids_json, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          item.itemId,
          expenseId,
          item.encLabel,
          item.encTranslated,
          item.amountMinor,
          JSON.stringify(item.participantIds),
          i
        )
    );
  }

  await db.batch(statements);
}

export function tryComputeBreakdown(input: ExpenseInput): ExpenseBreakdown | null {
  if (input.status === 'pending_split') {
    const grossForeignRaw =
      input.subtotalMinor +
      (input.taxMinor ?? 0) +
      (input.tipMinor ?? 0) -
      (input.discountMinor ?? 0);
    if (grossForeignRaw < 0) {
      throw new Error('折扣金額不可超過小計與稅金總和');
    }
    const taxRefundForeign = Math.max(0, input.taxRefundMinor ?? 0);
    const netForeignRaw = grossForeignRaw - taxRefundForeign;
    if (netForeignRaw < 0) {
      throw new Error('退稅金額不可超過消費總額');
    }
    const grossForeign = grossForeignRaw;
    const netForeign = netForeignRaw;
    const hasActualBase =
      input.actualBaseBeforeFeeMinor !== undefined &&
      input.actualBaseBeforeFeeMinor !== null;
    const baseBeforeFee = hasActualBase
      ? input.actualBaseBeforeFeeMinor!
      : Math.round(netForeign * input.fxRate);
    const effectiveFxRate =
      grossForeign > 0 && hasActualBase
        ? Number((baseBeforeFee / grossForeign).toFixed(6))
        : input.fxRate;
    const foreignTaxRefundBaseMinor =
      hasActualBase && grossForeign > 0 && taxRefundForeign > 0
        ? Math.round((baseBeforeFee * taxRefundForeign) / grossForeign)
        : 0;
    const fxFee =
      input.actualFxFeeBaseMinor !== undefined &&
      input.actualFxFeeBaseMinor !== null
        ? input.actualFxFeeBaseMinor
        : Math.round((baseBeforeFee * (input.fxFeeBps ?? 0)) / 10000);
    const cashback =
      Math.round((baseBeforeFee * (input.cashbackBps ?? 0)) / 10000) +
      (input.cashbackFixedBase ?? 0);
    const finalBase =
      input.overrideBaseTotalMinor !== undefined &&
      input.overrideBaseTotalMinor !== null
        ? input.overrideBaseTotalMinor
        : Math.max(
            0,
            baseBeforeFee +
              fxFee -
              (input.cashbackShared ? cashback : 0) -
              foreignTaxRefundBaseMinor -
              (input.taxRefundBaseMinor ?? 0)
          );
    return {
      expenseId: input.id,
      grossForeignMinor: grossForeign,
      netForeignMinor: netForeign,
      effectiveFxRate,
      baseBeforeFeeMinor: baseBeforeFee,
      fxFeeBaseMinor: fxFee,
      cashbackBaseMinor: cashback,
      finalBaseTotalMinor: finalBase,
      splits: [],
    };
  }
  return calculateExpenseBreakdown(input);
}

const checkedExtraColDbs = new WeakSet<D1Database>();

async function ensureExpenseExtraColumns(db: D1Database): Promise<void> {
  if (checkedExtraColDbs.has(db)) return;
  const [expColsRes, prepayColsRes] = await Promise.all([
    db
      .prepare(`PRAGMA table_info(expenses)`)
      .all<{ name: string }>()
      .catch(() => ({ results: [] as Array<{ name: string }> })),
    db
      .prepare(`PRAGMA table_info(trip_prepayments)`)
      .all<{ name: string }>()
      .catch(() => ({ results: [] as Array<{ name: string }> })),
  ]);
  const expCols = new Set((expColsRes.results ?? []).map((c) => c.name));
  const prepayCols = new Set((prepayColsRes.results ?? []).map((c) => c.name));

  const alters: string[] = [];
  if (expCols.size > 0) {
    if (!expCols.has('is_pinned')) {
      alters.push(
        `ALTER TABLE expenses ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0`
      );
    }
    if (!expCols.has('tax_refund_base_minor')) {
      alters.push(
        `ALTER TABLE expenses ADD COLUMN tax_refund_base_minor INTEGER NOT NULL DEFAULT 0`
      );
    }
    if (!expCols.has('included_tax_minor')) {
      alters.push(
        `ALTER TABLE expenses ADD COLUMN included_tax_minor INTEGER NOT NULL DEFAULT 0`
      );
    }
    if (!expCols.has('spent_timezone')) {
      alters.push(`ALTER TABLE expenses ADD COLUMN spent_timezone TEXT`);
    }
    if (!expCols.has('is_pre_trip')) {
      alters.push(
        `ALTER TABLE expenses ADD COLUMN is_pre_trip INTEGER NOT NULL DEFAULT 0`
      );
    }
  }
  if (prepayCols.size === 0) {
    alters.push(
      `CREATE TABLE IF NOT EXISTS trip_prepayments (
         id TEXT PRIMARY KEY,
         trip_id TEXT NOT NULL,
         from_user_id TEXT NOT NULL,
         to_user_id TEXT NOT NULL,
         amount_base_minor INTEGER NOT NULL,
         note TEXT NOT NULL DEFAULT '',
         paid_at TEXT NOT NULL,
         created_by TEXT NOT NULL,
         created_at TEXT NOT NULL,
         idempotency_key TEXT
       )`
    );
  } else if (!prepayCols.has('idempotency_key')) {
    alters.push(`ALTER TABLE trip_prepayments ADD COLUMN idempotency_key TEXT`);
  }
  alters.push(
    `CREATE INDEX IF NOT EXISTS idx_trip_prepayments_trip
       ON trip_prepayments(trip_id, paid_at DESC)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_trip_prepayments_idem
       ON trip_prepayments(idempotency_key) WHERE idempotency_key IS NOT NULL`
  );

  for (const sql of alters) {
    try {
      await db.prepare(sql).run();
    } catch {
      // Column or index already exists
    }
  }
  checkedExtraColDbs.add(db);
}

interface TripPrepaymentDbRow {
  id: string;
  from_user_id: string;
  to_user_id: string;
  amount_base_minor: number;
  note: string;
  paid_at: string;
  created_by: string;
  created_at: string;
}

async function loadTripPrepayments(
  db: D1Database,
  tripId: string,
  env: Env,
  reqUrl?: string
): Promise<TripPrepaymentDbRow[]> {
  await ensureExpenseExtraColumns(db);
  const rows = await db
    .prepare(
      `SELECT id, from_user_id, to_user_id, amount_base_minor, note, paid_at, created_by, created_at
       FROM trip_prepayments
       WHERE trip_id = ?
       ORDER BY paid_at DESC, created_at DESC`
    )
    .bind(tripId)
    .all<TripPrepaymentDbRow>();
  return Promise.all(
    rows.results.map(async (r) => ({
      ...r,
      note: await decryptField(
        r.note,
        `prepay:${tripId}:${r.id}:note`,
        env,
        reqUrl
      ),
    }))
  );
}

export function registerExpenseAndSettlementRoutes(
  app: Hono<{ Bindings: Env; Variables: AppVariables }>,
  deps: AppDeps
) {
  // -------------------------------------------------------------------------
  // Trip Customizable Settings (JP/KR Language, Currency, FX/Fee/Cashback/Tax/Categories)
  // -------------------------------------------------------------------------
  app.patch('/api/trips/:tripId/settings', async (c) => {
    const user = c.get('authUser');
    if (!user) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const role = await getTripRole(c.env.DB, tripId, user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    const body = await c.req.json<{
      name?: string;
      targetLanguage?: 'ja' | 'ko' | 'en' | 'other';
      destination?: string;
      homeCountry?: string;
      startDate?: string | null;
      defaultForeignCurrency?: string;
      defaultFxRate?: number;
      lockFxRate?: boolean;
      fxRateMode?: 'fixed' | 'live';
      defaultFxFeeBps?: number;
      defaultCashbackBps?: number;
      defaultCashbackShared?: boolean;
      defaultTaxRefundBps?: number;
      customCategories?: string[];
      customPhrases?: Array<{
        id: string;
        lang: 'ja' | 'ko' | 'en';
        title: string;
        targetText: string;
        zhText: string;
      }>;
      aiModels?: {
        chat?: string;
        translate?: string;
        voice?: string;
        parseText?: string;
        parseImage?: string;
        thinkingLevel?: 'off' | 'low' | 'medium' | 'high';
        applyToTrip?: boolean;
      };
    }>();

    if (body.aiModels !== undefined && role !== 'owner') {
      return c.json({ error: '僅限行程擁有者可選擇各功能 AI 模型' }, 403);
    }

    // Regular members may only update customPhrases; preset financial settings require owner/admin
    const editingPresets =
      body.name !== undefined ||
      body.targetLanguage !== undefined ||
      body.destination !== undefined ||
      body.homeCountry !== undefined ||
      body.startDate !== undefined ||
      body.defaultForeignCurrency !== undefined ||
      body.defaultFxRate !== undefined ||
      body.lockFxRate !== undefined ||
      body.fxRateMode !== undefined ||
      body.defaultFxFeeBps !== undefined ||
      body.defaultCashbackBps !== undefined ||
      body.defaultCashbackShared !== undefined ||
      body.defaultTaxRefundBps !== undefined ||
      body.customCategories !== undefined;

    if (editingPresets && role !== 'owner' && role !== 'admin') {
      return c.json({ error: '僅限行程管理員可調整預設匯率與分類規則' }, 403);
    }

    await ensureTripContextColumns(c.env.DB);
    for (const ddl of [
      `ALTER TABLE trips ADD COLUMN lock_fx_rate INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE trips ADD COLUMN fx_rate_mode TEXT NOT NULL DEFAULT 'fixed'`,
    ]) {
      try {
        await c.env.DB.prepare(ddl).run();
      } catch {
        // column already exists
      }
    }
    const current = await c.env.DB.prepare(
      `SELECT name, target_language, destination, home_country, start_date,
              default_foreign_currency, default_fx_rate,
              COALESCE(lock_fx_rate, 0) AS lock_fx_rate,
              COALESCE(fx_rate_mode, 'fixed') AS fx_rate_mode,
              default_fx_fee_bps, default_cashback_bps, default_cashback_shared,
              default_tax_refund_bps, custom_categories_json, custom_phrases_json,
              ai_models_json
       FROM trips WHERE id = ?`
    )
      .bind(tripId)
      .first<{
        name: string;
        target_language: string;
        destination: string;
        home_country: string;
        start_date: string | null;
        default_foreign_currency: string;
        default_fx_rate: number;
        lock_fx_rate: number;
        fx_rate_mode: string;
        default_fx_fee_bps: number;
        default_cashback_bps: number;
        default_cashback_shared: number;
        default_tax_refund_bps: number;
        custom_categories_json: string;
        custom_phrases_json: string;
        ai_models_json: string;
      }>();

    if (!current) return c.json({ error: '找不到行程' }, 404);

    const nextName =
      body.name !== undefined
        ? body.name.trim().slice(0, 48) || current.name
        : current.name;
    const nextLang =
      body.targetLanguage &&
      ['ja', 'ko', 'en', 'other'].includes(body.targetLanguage)
        ? body.targetLanguage
        : current.target_language;
    const nextDestination =
      body.destination !== undefined
        ? body.destination.trim().slice(0, 120)
        : (current.destination ?? '');
    const nextHomeCountry =
      body.homeCountry !== undefined
        ? body.homeCountry.trim().slice(0, 32) || '台灣'
        : current.home_country || '台灣';
    const nextStartDate =
      body.startDate !== undefined
        ? typeof body.startDate === 'string' &&
          /^\d{4}-\d{2}-\d{2}$/.test(body.startDate.trim())
          ? body.startDate.trim()
          : null
        : (current.start_date ?? null);
    const nextCurrency =
      body.defaultForeignCurrency !== undefined
        ? body.defaultForeignCurrency.trim().toUpperCase().slice(0, 8) ||
          current.default_foreign_currency
        : current.default_foreign_currency;
    const nextFxRate =
      body.defaultFxRate !== undefined &&
      Number.isFinite(body.defaultFxRate) &&
      body.defaultFxRate > 0
        ? body.defaultFxRate
        : current.default_fx_rate;
    const nextLockFxRate =
      body.lockFxRate !== undefined
        ? body.lockFxRate
          ? 1
          : 0
        : current.lock_fx_rate;
    const nextFxRateMode: 'fixed' | 'live' =
      body.fxRateMode === 'live'
        ? 'live'
        : body.fxRateMode === 'fixed'
          ? 'fixed'
          : current.fx_rate_mode === 'live'
            ? 'live'
            : 'fixed';
    const nextFeeBps =
      body.defaultFxFeeBps !== undefined
        ? Math.max(0, Math.round(body.defaultFxFeeBps))
        : current.default_fx_fee_bps;
    const nextCashbackBps =
      body.defaultCashbackBps !== undefined
        ? Math.max(0, Math.round(body.defaultCashbackBps))
        : current.default_cashback_bps;
    const nextCashbackShared =
      body.defaultCashbackShared !== undefined
        ? body.defaultCashbackShared
          ? 1
          : 0
        : current.default_cashback_shared;
    const nextTaxRefundBps =
      body.defaultTaxRefundBps !== undefined
        ? Math.max(0, Math.round(body.defaultTaxRefundBps))
        : current.default_tax_refund_bps;

    const nextCategoriesJson = Array.isArray(body.customCategories)
      ? JSON.stringify(
          body.customCategories
            .map((s) => String(s).trim().slice(0, 20))
            .filter(Boolean)
            .slice(0, 20)
        )
      : current.custom_categories_json;

    const nextPhrasesPlainJson = Array.isArray(body.customPhrases)
      ? JSON.stringify(body.customPhrases.slice(0, 30))
      : await decryptField(
          current.custom_phrases_json,
          `trip:${tripId}:custom_phrases`,
          c.env,
          c.req.url
        );
    const nextPhrasesStored = Array.isArray(body.customPhrases)
      ? await encryptField(
          nextPhrasesPlainJson,
          `trip:${tripId}:custom_phrases`,
          c.env,
          c.req.url
        )
      : current.custom_phrases_json;

    const currentAiModels = parseJsonSafe<Record<string, unknown>>(
      current.ai_models_json,
      {}
    );
    let nextAiModelsJson = current.ai_models_json || '{}';
    if (body.aiModels !== undefined) {
      const MODEL_ID_REGEX = /^[a-zA-Z0-9._-]{2,64}$/;
      const merged: Record<string, unknown> = { ...currentAiModels };
      for (const slot of [
        'chat',
        'translate',
        'voice',
        'parseText',
        'parseImage',
      ] as const) {
        const val = body.aiModels[slot];
        if (val !== undefined) {
          const trimmed = val.trim();
          if (trimmed && !MODEL_ID_REGEX.test(trimmed)) {
            return c.json(
              { error: `AI 模型代號格式不正確：${slot}` },
              400
            );
          }
          if (trimmed) {
            merged[slot] = trimmed;
          } else {
            delete merged[slot];
          }
        }
      }
      if (body.aiModels.thinkingLevel !== undefined) {
        const tl = body.aiModels.thinkingLevel;
        if (tl !== 'off' && tl !== 'low' && tl !== 'medium' && tl !== 'high') {
          return c.json({ error: '思考程度設定無效' }, 400);
        }
        merged.thinkingLevel = tl;
      }
      if (body.aiModels.applyToTrip !== undefined) {
        merged.applyToTrip = Boolean(body.aiModels.applyToTrip);
      }
      nextAiModelsJson = JSON.stringify(merged);
    }

    await c.env.DB.prepare(
      `UPDATE trips
       SET name = ?, target_language = ?, destination = ?, home_country = ?, start_date = ?,
           default_foreign_currency = ?, default_fx_rate = ?, lock_fx_rate = ?, fx_rate_mode = ?, default_fx_fee_bps = ?,
           default_cashback_bps = ?, default_cashback_shared = ?,
           default_tax_refund_bps = ?, custom_categories_json = ?,
           custom_phrases_json = ?, ai_models_json = ?
       WHERE id = ?`
    )
      .bind(
        nextName,
        nextLang,
        nextDestination,
        nextHomeCountry,
        nextStartDate,
        nextCurrency,
        nextFxRate,
        nextLockFxRate,
        nextFxRateMode,
        nextFeeBps,
        nextCashbackBps,
        nextCashbackShared,
        nextTaxRefundBps,
        nextCategoriesJson,
        nextPhrasesStored,
        nextAiModelsJson,
        tripId
      )
      .run();

    const defaultModel = c.env.GEMINI_MODEL || 'gemini-helium';
    const parsedAiModels = parseJsonSafe<Record<string, string>>(
      nextAiModelsJson,
      {}
    );
    return c.json({
      trip: {
        id: tripId,
        name: nextName,
        targetLanguage: nextLang,
        destination: nextDestination,
        homeCountry: nextHomeCountry,
        startDate: nextStartDate,
        defaultForeignCurrency: nextCurrency,
        defaultFxRate: nextFxRate,
        lockFxRate: nextLockFxRate === 1,
        fxRateMode: nextFxRateMode,
        defaultFxFeeBps: nextFeeBps,
        defaultCashbackBps: nextCashbackBps,
        defaultCashbackShared: nextCashbackShared === 1,
        defaultTaxRefundBps: nextTaxRefundBps,
        customCategories: parseJsonSafe<string[]>(nextCategoriesJson, []),
        customPhrases: parseJsonSafe(nextPhrasesPlainJson, []),
        ...(role === 'owner'
          ? {
              aiModels: {
                chat: parsedAiModels.chat || defaultModel,
                translate: parsedAiModels.translate || defaultModel,
                voice: parsedAiModels.voice || defaultModel,
                parseText: parsedAiModels.parseText || defaultModel,
                parseImage: parsedAiModels.parseImage || defaultModel,
                thinkingLevel:
                  parsedAiModels.thinkingLevel === 'low' ||
                  parsedAiModels.thinkingLevel === 'medium' ||
                  parsedAiModels.thinkingLevel === 'high'
                    ? parsedAiModels.thinkingLevel
                    : 'off',
              },
            }
          : {}),
      },
    });
  });

  // -------------------------------------------------------------------------
  // Create Expense (inherits trip presets if omitted, supports idempotency)
  // -------------------------------------------------------------------------
  app.post('/api/trips/:tripId/expenses', async (c) => {
    const user = c.get('authUser');
    if (!user) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const role = await getTripRole(c.env.DB, tripId, user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    const tripRow = await c.env.DB.prepare(
      `SELECT default_foreign_currency, default_fx_rate, default_fx_fee_bps,
              default_cashback_bps, default_cashback_shared
       FROM trips WHERE id = ?`
    )
      .bind(tripId)
      .first<{
        default_foreign_currency: string;
        default_fx_rate: number;
        default_fx_fee_bps: number;
        default_cashback_bps: number;
        default_cashback_shared: number;
      }>();
    if (!tripRow) return c.json({ error: '找不到行程' }, 404);

    await Promise.all([
      ensureExpenseExtraColumns(c.env.DB),
      ensureSettlementMarkStatusColumn(c.env.DB),
    ]);

    const body = await c.req.json<{
      title?: string;
      merchant?: string | null;
      category?: string;
      status?: 'pending_split' | 'settled_split' | 'personal';
      visibility?: 'trip' | 'private';
      splitMode?: SplitMode;
      currency?: string;
      subtotalMinor?: number;
      taxMinor?: number;
      includedTaxMinor?: number;
      tipMinor?: number;
      discountMinor?: number;
      taxRefundMinor?: number;
      taxRefundBaseMinor?: number;
      taxRefundMode?: TaxRefundMode;
      fxRate?: number;
      fxSource?: 'auto' | 'cash_avg' | 'manual';
      fxFeeBps?: number;
      cashbackBps?: number;
      cashbackFixedBase?: number;
      cashbackShared?: boolean;
      actualBaseBeforeFeeMinor?: number | null;
      actualFxFeeBaseMinor?: number | null;
      overrideBaseTotalMinor?: number | null;
      paidBy?: string | null;
      spentAt?: string;
      spentTimezone?: string | null;
      isPreTrip?: boolean;
      note?: string;
      participantIds?: string[];
      shares?: Record<string, number>;
      exactForeignAmounts?: Record<string, number>;
      items?: ExpenseLineItem[];
      receiptR2Keys?: string[];
      idempotencyKey?: string;
    }>();

    const rawIdempotencyKey =
      typeof body.idempotencyKey === 'string'
        ? body.idempotencyKey.trim().slice(0, 128)
        : '';
    const scopedIdempotencyKey = rawIdempotencyKey
      ? `${tripId}:${user.id}:${rawIdempotencyKey}`
      : null;

    const findExistingByIdempotency = async (): Promise<ExpenseDbRow | null> => {
      if (!scopedIdempotencyKey) return null;
      const found = await c.env.DB.prepare(
        `SELECT * FROM expenses
         WHERE idempotency_key IN (?, ?)
           AND trip_id = ?
           AND created_by = ?
           AND deleted_at IS NULL
         LIMIT 1`
      )
        .bind(scopedIdempotencyKey, rawIdempotencyKey, tripId, user.id)
        .first<ExpenseDbRow>();
      return found ?? null;
    };

    if (scopedIdempotencyKey) {
      const existing = await findExistingByIdempotency();
      if (existing) {
        const decryptedExisting = await decryptExpenseRow(
          existing,
          c.env,
          c.req.url
        );
        const itemsMap = await loadItemsByExpenseIds(
          c.env.DB,
          tripId,
          [decryptedExisting.id],
          c.env,
          c.req.url
        );
        const items = itemsMap.get(decryptedExisting.id) ?? [];
        const breakdown = tryComputeBreakdown(
          rowToExpenseInput(decryptedExisting, items)
        );
        return c.json(
          {
            expense: serializeExpenseWithBreakdown(
              decryptedExisting,
              items,
              breakdown
            ),
            deduplicated: true,
          },
          200
        );
      }
    }

    const title = (body.title || '').trim().slice(0, 80);
    if (!title) return c.json({ error: '請輸入消費品項名稱' }, 400);

    const subtotalMinor = Math.round(body.subtotalMinor ?? -1);
    if (!Number.isInteger(subtotalMinor) || subtotalMinor < 0) {
      return c.json({ error: '金額必須為非負整數' }, 400);
    }

    const fxRate = Number(body.fxRate ?? tripRow.default_fx_rate);
    if (!Number.isFinite(fxRate) || fxRate <= 0) {
      return c.json({ error: '匯率必須為正數' }, 400);
    }

    const status =
      body.status === 'settled_split' || body.status === 'personal'
        ? body.status
        : 'pending_split';
    const visibility =
      body.visibility === 'private'
        ? 'private'
        : status === 'personal' && body.visibility !== 'trip'
          ? 'private'
          : 'trip';
    const splitMode: SplitMode =
      body.splitMode === 'itemized' ||
      body.splitMode === 'shares' ||
      body.splitMode === 'exact'
        ? body.splitMode
        : 'equal';

    const members = await loadTripMembers(c.env.DB, tripId);
    let regularMemberIds = members.map((m) => m.id);
    try {
      const nonProxy = await c.env.DB.prepare(
        `SELECT tm.user_id AS id
         FROM trip_members tm
         JOIN users u ON u.id = tm.user_id
         WHERE tm.trip_id = ? AND tm.status = 'active' AND COALESCE(u.is_proxy, 0) = 0
         ORDER BY tm.joined_at ASC`
      )
        .bind(tripId)
        .all<{ id: string }>();
      if (nonProxy.results.length > 0) {
        regularMemberIds = nonProxy.results.map((r) => r.id);
      }
    } catch {
      // fallback if is_proxy column not yet migrated
    }
    const isPersonalOrPrivate =
      status === 'personal' || visibility === 'private';
    const resolvedPaidBy = isPersonalOrPrivate
      ? user.id
      : body.paidBy === undefined
        ? user.id
        : body.paidBy || null;

    if (status === 'settled_split' && !resolvedPaidBy) {
      return c.json(
        { error: '已分帳消費必須指定付款人，或先存為待分帳' },
        400
      );
    }

    const allMemberIds = new Set(members.map((m) => m.id));
    if (resolvedPaidBy && !allMemberIds.has(resolvedPaidBy)) {
      return c.json({ error: '指定的付款人並非本行程有效成員' }, 400);
    }

    const defaultParticipantIds = isPersonalOrPrivate
      ? [user.id]
      : body.participantIds && body.participantIds.length > 0
        ? body.participantIds
        : regularMemberIds;

    const items: ExpenseLineItem[] = (body.items ?? []).map((item) => ({
      id: item.id || crypto.randomUUID(),
      label: String(item.label || '').trim().slice(0, 80),
      translatedLabel: item.translatedLabel
        ? String(item.translatedLabel).trim().slice(0, 80)
        : null,
      amountMinor: Math.max(0, Math.round(item.amountMinor ?? 0)),
      participantIds: isPersonalOrPrivate
        ? [user.id]
        : (item.participantIds ?? []),
    }));

    const receiptKeysCheck = await validateAndNormalizeReceiptR2Keys({
      db: c.env.DB,
      bucket: c.env.RECEIPTS_BUCKET,
      tripId,
      userId: user.id,
      incomingKeys: body.receiptR2Keys,
    });
    if (receiptKeysCheck.error) {
      return c.json(
        { error: receiptKeysCheck.error },
        receiptKeysCheck.status ?? 400
      );
    }

    const nowIso = deps.now().toISOString();
    const expenseId = crypto.randomUUID();
    const splitConfig: SplitConfig = isPersonalOrPrivate
      ? { participantIds: [user.id] }
      : {
          participantIds: defaultParticipantIds,
          shares: body.shares,
          exactForeignAmounts: body.exactForeignAmounts,
        };

    const row: ExpenseDbRow = {
      id: expenseId,
      trip_id: tripId,
      created_by: user.id,
      paid_by: resolvedPaidBy,
      status,
      visibility,
      split_mode: isPersonalOrPrivate && splitMode !== 'itemized' ? 'equal' : splitMode,
      title,
      merchant: body.merchant ?? null,
      category: (body.category || '餐飲').trim().slice(0, 32),
      note: (body.note || '').slice(0, 300),
      spent_at:
        body.spentAt ||
        (() => {
          const tz =
            typeof body.spentTimezone === 'string' && body.spentTimezone.trim()
              ? body.spentTimezone.trim()
              : 'Asia/Taipei';
          try {
            const parts = new Intl.DateTimeFormat('en-CA', {
              timeZone: tz,
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
            }).formatToParts(deps.now());
            const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
            return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}`;
          } catch {
            return nowIso.slice(0, 10);
          }
        })(),
      spent_timezone:
        typeof body.spentTimezone === 'string' && body.spentTimezone.trim()
          ? body.spentTimezone.trim().slice(0, 64)
          : null,
      is_pre_trip: body.isPreTrip ? 1 : 0,
      currency: (body.currency || tripRow.default_foreign_currency)
        .toUpperCase()
        .slice(0, 8),
      subtotal_minor: subtotalMinor,
      tax_minor: Math.max(0, Math.round(body.taxMinor ?? 0)),
      included_tax_minor: Math.max(0, Math.round(body.includedTaxMinor ?? 0)),
      tip_minor: Math.max(0, Math.round(body.tipMinor ?? 0)),
      discount_minor: Math.max(0, Math.round(body.discountMinor ?? 0)),
      tax_refund_minor: Math.max(0, Math.round(body.taxRefundMinor ?? 0)),
      tax_refund_base_minor: Math.max(
        0,
        Math.round(body.taxRefundBaseMinor ?? 0)
      ),
      tax_refund_mode:
        body.taxRefundMode === 'equal' ? 'equal' : 'proportional',
      fx_rate: fxRate,
      fx_source:
        body.fxSource === 'cash_avg' || body.fxSource === 'manual'
          ? body.fxSource
          : 'auto',
      fx_fee_bps: Math.max(
        0,
        Math.round(body.fxFeeBps ?? tripRow.default_fx_fee_bps)
      ),
      cashback_bps: Math.max(
        0,
        Math.round(body.cashbackBps ?? tripRow.default_cashback_bps)
      ),
      cashback_fixed_base: Math.max(0, Math.round(body.cashbackFixedBase ?? 0)),
      cashback_shared:
        (body.cashbackShared ?? tripRow.default_cashback_shared === 1) ? 1 : 0,
      actual_base_before_fee_minor:
        body.actualBaseBeforeFeeMinor !== undefined &&
        body.actualBaseBeforeFeeMinor !== null
          ? Math.max(0, Math.round(body.actualBaseBeforeFeeMinor))
          : null,
      actual_fx_fee_base_minor:
        body.actualFxFeeBaseMinor !== undefined &&
        body.actualFxFeeBaseMinor !== null
          ? Math.max(0, Math.round(body.actualFxFeeBaseMinor))
          : null,
      override_base_total_minor:
        body.overrideBaseTotalMinor !== undefined &&
        body.overrideBaseTotalMinor !== null
          ? Math.max(0, Math.round(body.overrideBaseTotalMinor))
          : null,
      split_config_json: JSON.stringify(splitConfig),
      receipt_r2_keys_json: JSON.stringify(receiptKeysCheck.keys),
      is_pinned: 0,
      created_at: nowIso,
      updated_at: nowIso,
    };

    let breakdown: ExpenseBreakdown | null;
    try {
      breakdown = tryComputeBreakdown(rowToExpenseInput(row, items));
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : '分帳計算驗證失敗' },
        400
      );
    }

    const encFields = await encryptExpenseFields(row, c.env, c.req.url);

    try {
      await c.env.DB.prepare(
        `INSERT INTO expenses (
           id, trip_id, created_by, paid_by, status, visibility, split_mode,
           title, merchant, category, note, spent_at, spent_timezone, is_pre_trip, currency, subtotal_minor,
           tax_minor, included_tax_minor, tip_minor, discount_minor, tax_refund_minor, tax_refund_base_minor, tax_refund_mode,
           fx_rate, fx_source, fx_fee_bps, cashback_bps, cashback_fixed_base,
           cashback_shared, actual_base_before_fee_minor, actual_fx_fee_base_minor,
           override_base_total_minor, split_config_json,
           receipt_r2_keys_json, idempotency_key, created_at, updated_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          row.id,
          row.trip_id,
          row.created_by,
          row.paid_by,
          row.status,
          row.visibility,
          row.split_mode,
          encFields.title,
          encFields.merchant,
          row.category,
          encFields.note,
          row.spent_at,
          row.spent_timezone ?? null,
          row.is_pre_trip ?? 0,
          row.currency,
          row.subtotal_minor,
          row.tax_minor,
          row.included_tax_minor ?? 0,
          row.tip_minor,
          row.discount_minor,
          row.tax_refund_minor,
          row.tax_refund_base_minor ?? 0,
          row.tax_refund_mode,
          row.fx_rate,
          row.fx_source,
          row.fx_fee_bps,
          row.cashback_bps,
          row.cashback_fixed_base,
          row.cashback_shared,
          row.actual_base_before_fee_minor,
          row.actual_fx_fee_base_minor,
          row.override_base_total_minor,
          row.split_config_json,
          row.receipt_r2_keys_json,
          scopedIdempotencyKey,
          row.created_at,
          row.updated_at
        )
        .run();
    } catch (insertErr) {
      if (scopedIdempotencyKey && /unique/i.test(String(insertErr))) {
        const winner = await findExistingByIdempotency();
        if (winner) {
          const decryptedWinner = await decryptExpenseRow(
            winner,
            c.env,
            c.req.url
          );
          const itemsMap = await loadItemsByExpenseIds(
            c.env.DB,
            tripId,
            [decryptedWinner.id],
            c.env,
            c.req.url
          );
          const winnerItems = itemsMap.get(decryptedWinner.id) ?? [];
          const winnerBreakdown = tryComputeBreakdown(
            rowToExpenseInput(decryptedWinner, winnerItems)
          );
          return c.json(
            {
              expense: serializeExpenseWithBreakdown(
                decryptedWinner,
                winnerItems,
                winnerBreakdown
              ),
              deduplicated: true,
            },
            200
          );
        }
      }
      throw insertErr;
    }

    await persistExpenseItems(
      c.env.DB,
      tripId,
      row.id,
      items,
      c.env,
      c.req.url
    );

    if (row.visibility !== 'private') {
      try {
        const cat = row.category.trim().slice(0, 20);
        if (cat) {
          const tripCatRow = await c.env.DB.prepare(
            `SELECT custom_categories_json FROM trips WHERE id = ?`
          )
            .bind(tripId)
            .first<{ custom_categories_json: string }>();
          const existingCats = parseJsonSafe<string[]>(
            tripCatRow?.custom_categories_json ?? '[]',
            []
          )
            .map((s) => String(s).trim())
            .filter(Boolean);
          if (!existingCats.includes(cat) && existingCats.length < 20) {
            existingCats.push(cat);
            await c.env.DB.prepare(
              `UPDATE trips SET custom_categories_json = ? WHERE id = ?`
            )
              .bind(JSON.stringify(existingCats), tripId)
              .run();
          }
        }
      } catch {
        // Non-critical: expense is already saved
      }
    }

    if (row.visibility !== 'private') {
      await recordAuditLog(c.env.DB, {
        tripId,
        actorUserId: user.id,
        actorName: user.displayName,
        action: 'expense_create',
        targetId: row.id,
        summary: `新增消費「${row.title}」· ${row.currency} ${row.subtotal_minor}`,
        nowIso,
        env: c.env,
      });
    }

    if (row.visibility !== 'private' && isWebPushConfigured(c.env)) {
      const pushTask = (async () => {
        const peers = await c.env.DB.prepare(
          `SELECT user_id FROM trip_members WHERE trip_id = ? AND status = 'active' AND user_id != ?`
        )
          .bind(tripId, user.id)
          .all<{ user_id: string }>();
        const targetIds = (peers.results ?? []).map((p) => p.user_id);
        if (targetIds.length === 0) return;
        await notifyUsersPush(c.env.DB, c.env, targetIds, {
          title: '帳本新增一筆消費',
          body: `${user.displayName} 記錄了「${row.title}」`,
          url: '/',
          tag: `expense-${tripId}`,
        });
      })();
      try {
        c.executionCtx.waitUntil(pushTask);
      } catch {
        void pushTask;
      }
    }

    return c.json(
      { expense: serializeExpenseWithBreakdown(row, items, breakdown) },
      201
    );
  });

  // -------------------------------------------------------------------------
  // List & Inspect Expenses (Strict trip & private visibility isolation)
  // -------------------------------------------------------------------------
  app.get('/api/trips/:tripId/expenses', async (c) => {
    const user = c.get('authUser');
    if (!user) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const role = await getTripRole(c.env.DB, tripId, user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    await Promise.all([
      ensureExpenseExtraColumns(c.env.DB),
      ensureSettlementMarkStatusColumn(c.env.DB),
    ]);
    const [rows, itemRows] = await Promise.all([
      c.env.DB.prepare(
        `SELECT * FROM expenses
         WHERE trip_id = ?
           AND deleted_at IS NULL
           AND (visibility = 'trip' OR created_by = ?)
         ORDER BY is_pinned DESC, spent_at DESC, created_at DESC`
      )
        .bind(tripId, user.id)
        .all<ExpenseDbRow>(),
      c.env.DB.prepare(
        `SELECT ei.id, ei.expense_id, ei.label, ei.translated_label, ei.amount_minor, ei.participant_ids_json, ei.sort_order
         FROM expense_items ei
         JOIN expenses e ON e.id = ei.expense_id
         WHERE e.trip_id = ?
           AND e.deleted_at IS NULL
           AND (e.visibility = 'trip' OR e.created_by = ?)
         ORDER BY ei.sort_order ASC`
      )
        .bind(tripId, user.id)
        .all<ExpenseItemDbRow>(),
    ]);

    const [decryptedRows, itemsMap] = await Promise.all([
      Promise.all(
        rows.results.map((r) => decryptExpenseRow(r, c.env, c.req.url))
      ),
      decryptExpenseItemsRows(itemRows.results, tripId, c.env, c.req.url),
    ]);

    const expenses = decryptedRows.map((row) => {
      const items = itemsMap.get(row.id) ?? [];
      const breakdown = tryComputeBreakdown(rowToExpenseInput(row, items));
      return serializeExpenseWithBreakdown(row, items, breakdown);
    });

    return c.json({ expenses });
  });

  app.get('/api/trips/:tripId/expenses/:expenseId', async (c) => {
    const user = c.get('authUser');
    if (!user) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const expenseId = c.req.param('expenseId');
    const role = await getTripRole(c.env.DB, tripId, user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    const row = await c.env.DB.prepare(
      `SELECT * FROM expenses WHERE id = ? AND trip_id = ? AND deleted_at IS NULL`
    )
      .bind(expenseId, tripId)
      .first<ExpenseDbRow>();

    if (!row) return c.json({ error: '找不到此筆帳目' }, 404);
    if (row.visibility === 'private' && row.created_by !== user.id) {
      return c.json({ error: '無權查看其他成員的個人私帳' }, 403);
    }

    const decryptedRow = await decryptExpenseRow(row, c.env, c.req.url);
    const itemsMap = await loadItemsByExpenseIds(
      c.env.DB,
      tripId,
      [decryptedRow.id],
      c.env,
      c.req.url
    );
    const items = itemsMap.get(decryptedRow.id) ?? [];
    const breakdown = tryComputeBreakdown(rowToExpenseInput(decryptedRow, items));
    return c.json({
      expense: serializeExpenseWithBreakdown(decryptedRow, items, breakdown),
    });
  });

  // -------------------------------------------------------------------------
  // Update Expense (post-purchase edit of FX rate, fee, cashback, tax refund, splits)
  // -------------------------------------------------------------------------
  app.patch('/api/trips/:tripId/expenses/:expenseId', async (c) => {
    const user = c.get('authUser');
    if (!user) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const expenseId = c.req.param('expenseId');
    const role = await getTripRole(c.env.DB, tripId, user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    const rawCurrent = await c.env.DB.prepare(
      `SELECT * FROM expenses WHERE id = ? AND trip_id = ? AND deleted_at IS NULL`
    )
      .bind(expenseId, tripId)
      .first<ExpenseDbRow>();
    if (!rawCurrent) return c.json({ error: '找不到此筆帳目' }, 404);
    if (rawCurrent.visibility === 'private' && rawCurrent.created_by !== user.id) {
      return c.json({ error: '無權修改其他成員的個人私帳' }, 403);
    }
    const canModify =
      rawCurrent.created_by === user.id ||
      rawCurrent.paid_by === user.id ||
      role === 'owner' ||
      role === 'admin';
    if (!canModify) {
      return c.json({ error: '僅限付款人、建立者或管理員可修改此筆帳目' }, 403);
    }
    const current = await decryptExpenseRow(rawCurrent, c.env, c.req.url);

    await Promise.all([
      ensureExpenseExtraColumns(c.env.DB),
      ensureSettlementMarkStatusColumn(c.env.DB),
    ]);

    const body = await c.req.json<{
      title?: string;
      category?: string;
      note?: string;
      spentAt?: string;
      spentTimezone?: string | null;
      isPreTrip?: boolean;
      paidBy?: string | null;
      status?: 'pending_split' | 'settled_split' | 'personal';
      visibility?: 'trip' | 'private';
      splitMode?: SplitMode;
      currency?: string;
      subtotalMinor?: number;
      taxMinor?: number;
      includedTaxMinor?: number;
      tipMinor?: number;
      discountMinor?: number;
      taxRefundMinor?: number;
      taxRefundBaseMinor?: number;
      taxRefundMode?: TaxRefundMode;
      fxRate?: number;
      fxSource?: 'auto' | 'cash_avg' | 'manual';
      fxFeeBps?: number;
      cashbackBps?: number;
      cashbackFixedBase?: number;
      cashbackShared?: boolean;
      actualBaseBeforeFeeMinor?: number | null;
      actualFxFeeBaseMinor?: number | null;
      overrideBaseTotalMinor?: number | null;
      participantIds?: string[];
      shares?: Record<string, number>;
      exactForeignAmounts?: Record<string, number>;
      items?: ExpenseLineItem[];
      receiptR2Keys?: string[];
      isPinned?: boolean;
      expectedUpdatedAt?: string;
    }>();

    const expectedUpdatedAt =
      typeof body.expectedUpdatedAt === 'string' && body.expectedUpdatedAt.trim()
        ? body.expectedUpdatedAt.trim()
        : null;
    if (expectedUpdatedAt && rawCurrent.updated_at !== expectedUpdatedAt) {
      return c.json(
        {
          error: '此筆帳目剛被其他成員更新，請重新開啟後再修改',
          code: 'CONFLICT_UPDATED',
        },
        409
      );
    }

    const existingItemsMap = await loadItemsByExpenseIds(
      c.env.DB,
      tripId,
      [current.id],
      c.env,
      c.req.url
    );
    const existingSplitConfig = parseJsonSafe<SplitConfig>(
      current.split_config_json,
      {}
    );

    const currentItems = existingItemsMap.get(current.id) ?? [];

    const nextStatus = body.status ?? current.status;
    const nextVisibility =
      body.visibility ??
      (nextStatus === 'personal' && current.visibility === 'private'
        ? 'private'
        : current.visibility);
    const nextIsPersonalOrPrivate =
      nextStatus === 'personal' || nextVisibility === 'private';

    if (nextVisibility === 'private' && current.created_by !== user.id) {
      return c.json({ error: '僅建立者本人可將帳目設為個人私帳' }, 403);
    }

    let normalizedReceiptJson = current.receipt_r2_keys_json;
    if (body.receiptR2Keys !== undefined) {
      const existingReceiptKeys = parseJsonSafe<string[]>(
        current.receipt_r2_keys_json,
        []
      );
      const check = await validateAndNormalizeReceiptR2Keys({
        db: c.env.DB,
        bucket: c.env.RECEIPTS_BUCKET,
        tripId,
        userId: user.id,
        incomingKeys: body.receiptR2Keys,
        existingKeys: existingReceiptKeys,
        currentExpenseId: current.id,
      });
      if (check.error) {
        return c.json({ error: check.error }, check.status ?? 400);
      }
      normalizedReceiptJson = JSON.stringify(check.keys);
    }

    const rawNextItems: ExpenseLineItem[] =
      body.items !== undefined
        ? body.items.map((item) => ({
            id: item.id || crypto.randomUUID(),
            label: String(item.label || '').trim().slice(0, 80),
            translatedLabel: item.translatedLabel
              ? String(item.translatedLabel).trim().slice(0, 80) || null
              : null,
            amountMinor: Math.max(0, Math.round(item.amountMinor ?? 0)),
            participantIds: item.participantIds ?? [],
          }))
        : currentItems;
    const nextItems: ExpenseLineItem[] = nextIsPersonalOrPrivate
      ? rawNextItems.map((it) => ({ ...it, participantIds: [current.created_by] }))
      : rawNextItems;

    const nextSplitConfig: SplitConfig = nextIsPersonalOrPrivate
      ? { participantIds: [current.created_by] }
      : {
          participantIds:
            body.participantIds !== undefined
              ? body.participantIds
              : existingSplitConfig.participantIds,
          shares:
            body.shares !== undefined ? body.shares : existingSplitConfig.shares,
          exactForeignAmounts:
            body.exactForeignAmounts !== undefined
              ? body.exactForeignAmounts
              : existingSplitConfig.exactForeignAmounts,
        };

    const nextPaidBy = nextIsPersonalOrPrivate
      ? current.created_by
      : body.paidBy !== undefined
        ? body.paidBy || null
        : current.paid_by;

    if (nextStatus === 'settled_split' && !nextPaidBy) {
      return c.json(
        { error: '已分帳消費必須指定付款人，或先存為待分帳' },
        400
      );
    }
    if (nextPaidBy && nextPaidBy !== current.paid_by) {
      const membersAll = await loadTripMembers(c.env.DB, tripId, true);
      if (!membersAll.some((m) => m.id === nextPaidBy)) {
        return c.json({ error: '指定的付款人並非本行程成員' }, 400);
      }
    }

    const nowIso = deps.now().toISOString();
    const updated: ExpenseDbRow = {
      ...current,
      title:
        body.title !== undefined
          ? body.title.trim().slice(0, 80) || current.title
          : current.title,
      category:
        body.category !== undefined
          ? body.category.trim().slice(0, 32) || current.category
          : current.category,
      note: body.note !== undefined ? body.note.slice(0, 300) : current.note,
      spent_at: body.spentAt ?? current.spent_at,
      spent_timezone:
        body.spentTimezone !== undefined
          ? typeof body.spentTimezone === 'string' && body.spentTimezone.trim()
            ? body.spentTimezone.trim().slice(0, 64)
            : null
          : (current.spent_timezone ?? null),
      is_pre_trip:
        body.isPreTrip !== undefined
          ? body.isPreTrip
            ? 1
            : 0
          : (current.is_pre_trip ?? 0),
      paid_by: nextPaidBy,
      status: nextStatus,
      visibility: nextVisibility,
      split_mode:
        nextIsPersonalOrPrivate && (body.splitMode ?? current.split_mode) !== 'itemized'
          ? 'equal'
          : (body.splitMode ?? current.split_mode),
      currency:
        body.currency !== undefined
          ? body.currency.toUpperCase().slice(0, 8)
          : current.currency,
      subtotal_minor:
        body.subtotalMinor !== undefined
          ? Math.max(0, Math.round(body.subtotalMinor))
          : current.subtotal_minor,
      tax_minor:
        body.taxMinor !== undefined
          ? Math.max(0, Math.round(body.taxMinor))
          : current.tax_minor,
      included_tax_minor:
        body.includedTaxMinor !== undefined
          ? Math.max(0, Math.round(body.includedTaxMinor))
          : (current.included_tax_minor ?? 0),
      tip_minor:
        body.tipMinor !== undefined
          ? Math.max(0, Math.round(body.tipMinor))
          : current.tip_minor,
      discount_minor:
        body.discountMinor !== undefined
          ? Math.max(0, Math.round(body.discountMinor))
          : current.discount_minor,
      tax_refund_minor:
        body.taxRefundMinor !== undefined
          ? Math.max(0, Math.round(body.taxRefundMinor))
          : current.tax_refund_minor,
      tax_refund_base_minor:
        body.taxRefundBaseMinor !== undefined
          ? Math.max(0, Math.round(body.taxRefundBaseMinor))
          : (current.tax_refund_base_minor ?? 0),
      tax_refund_mode: body.taxRefundMode ?? current.tax_refund_mode,
      fx_rate:
        body.fxRate !== undefined && Number.isFinite(body.fxRate) && body.fxRate > 0
          ? body.fxRate
          : current.fx_rate,
      fx_source: body.fxSource ?? current.fx_source,
      fx_fee_bps:
        body.fxFeeBps !== undefined
          ? Math.max(0, Math.round(body.fxFeeBps))
          : current.fx_fee_bps,
      cashback_bps:
        body.cashbackBps !== undefined
          ? Math.max(0, Math.round(body.cashbackBps))
          : current.cashback_bps,
      cashback_fixed_base:
        body.cashbackFixedBase !== undefined
          ? Math.max(0, Math.round(body.cashbackFixedBase))
          : current.cashback_fixed_base,
      cashback_shared:
        body.cashbackShared !== undefined
          ? body.cashbackShared
            ? 1
            : 0
          : current.cashback_shared,
      actual_base_before_fee_minor:
        body.actualBaseBeforeFeeMinor !== undefined
          ? body.actualBaseBeforeFeeMinor === null
            ? null
            : Math.max(0, Math.round(body.actualBaseBeforeFeeMinor))
          : current.actual_base_before_fee_minor,
      actual_fx_fee_base_minor:
        body.actualFxFeeBaseMinor !== undefined
          ? body.actualFxFeeBaseMinor === null
            ? null
            : Math.max(0, Math.round(body.actualFxFeeBaseMinor))
          : current.actual_fx_fee_base_minor,
      override_base_total_minor:
        body.overrideBaseTotalMinor !== undefined
          ? body.overrideBaseTotalMinor === null
            ? null
            : Math.max(0, Math.round(body.overrideBaseTotalMinor))
          : current.override_base_total_minor,
      split_config_json: JSON.stringify(nextSplitConfig),
      receipt_r2_keys_json: normalizedReceiptJson,
      is_pinned:
        body.isPinned !== undefined
          ? body.isPinned
            ? 1
            : 0
          : (current.is_pinned ?? 0),
      updated_at: nowIso,
    };

    if (
      !hasExpenseChanged(
        current,
        updated,
        existingSplitConfig,
        nextSplitConfig,
        currentItems,
        nextItems
      )
    ) {
      let currentBreakdown: ExpenseBreakdown | null = null;
      try {
        currentBreakdown = tryComputeBreakdown(
          rowToExpenseInput(current, currentItems)
        );
      } catch {
        currentBreakdown = null;
      }
      return c.json({
        expense: serializeExpenseWithBreakdown(
          current,
          currentItems,
          currentBreakdown
        ),
        unchanged: true,
      });
    }

    let breakdown: ExpenseBreakdown | null;
    try {
      breakdown = tryComputeBreakdown(rowToExpenseInput(updated, nextItems));
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : '更新後分帳計算無效' },
        400
      );
    }

    const encFields = await encryptExpenseFields(updated, c.env, c.req.url);

    const updateSql = expectedUpdatedAt
      ? `UPDATE expenses
         SET title = ?, category = ?, note = ?, spent_at = ?, spent_timezone = ?, is_pre_trip = ?, paid_by = ?,
             status = ?, visibility = ?, split_mode = ?, currency = ?,
             subtotal_minor = ?, tax_minor = ?, included_tax_minor = ?, tip_minor = ?, discount_minor = ?,
             tax_refund_minor = ?, tax_refund_base_minor = ?, tax_refund_mode = ?, fx_rate = ?, fx_source = ?,
             fx_fee_bps = ?, cashback_bps = ?, cashback_fixed_base = ?,
             cashback_shared = ?, actual_base_before_fee_minor = ?,
             actual_fx_fee_base_minor = ?, override_base_total_minor = ?,
             split_config_json = ?, receipt_r2_keys_json = ?, is_pinned = ?, updated_at = ?
         WHERE id = ? AND trip_id = ? AND deleted_at IS NULL AND updated_at = ?`
      : `UPDATE expenses
         SET title = ?, category = ?, note = ?, spent_at = ?, spent_timezone = ?, is_pre_trip = ?, paid_by = ?,
             status = ?, visibility = ?, split_mode = ?, currency = ?,
             subtotal_minor = ?, tax_minor = ?, included_tax_minor = ?, tip_minor = ?, discount_minor = ?,
             tax_refund_minor = ?, tax_refund_base_minor = ?, tax_refund_mode = ?, fx_rate = ?, fx_source = ?,
             fx_fee_bps = ?, cashback_bps = ?, cashback_fixed_base = ?,
             cashback_shared = ?, actual_base_before_fee_minor = ?,
             actual_fx_fee_base_minor = ?, override_base_total_minor = ?,
             split_config_json = ?, receipt_r2_keys_json = ?, is_pinned = ?, updated_at = ?
         WHERE id = ? AND trip_id = ? AND deleted_at IS NULL`;

    const baseBinds = [
      encFields.title,
      updated.category,
      encFields.note,
      updated.spent_at,
      updated.spent_timezone ?? null,
      updated.is_pre_trip ?? 0,
      updated.paid_by,
      updated.status,
      updated.visibility,
      updated.split_mode,
      updated.currency,
      updated.subtotal_minor,
      updated.tax_minor,
      updated.included_tax_minor ?? 0,
      updated.tip_minor,
      updated.discount_minor,
      updated.tax_refund_minor,
      updated.tax_refund_base_minor ?? 0,
      updated.tax_refund_mode,
      updated.fx_rate,
      updated.fx_source,
      updated.fx_fee_bps,
      updated.cashback_bps,
      updated.cashback_fixed_base,
      updated.cashback_shared,
      updated.actual_base_before_fee_minor,
      updated.actual_fx_fee_base_minor,
      updated.override_base_total_minor,
      updated.split_config_json,
      updated.receipt_r2_keys_json,
      updated.is_pinned ?? 0,
      updated.updated_at,
      expenseId,
      tripId,
    ];
    const updRes = await c.env.DB.prepare(updateSql)
      .bind(...(expectedUpdatedAt ? [...baseBinds, expectedUpdatedAt] : baseBinds))
      .run();
    if (expectedUpdatedAt && (updRes.meta.changes ?? 0) === 0) {
      return c.json(
        {
          error: '此筆帳目剛被其他成員更新，請重新開啟後再修改',
          code: 'CONFLICT_UPDATED',
        },
        409
      );
    }

    await persistExpenseItems(
      c.env.DB,
      tripId,
      expenseId,
      nextItems,
      c.env,
      c.req.url
    );

    if (updated.visibility !== 'private') {
      await recordAuditLog(c.env.DB, {
        tripId,
        actorUserId: user.id,
        actorName: user.displayName,
        action: 'expense_update',
        targetId: expenseId,
        summary: `修改消費「${updated.title}」`,
        nowIso,
        env: c.env,
      });
    }

    return c.json({
      expense: serializeExpenseWithBreakdown(updated, nextItems, breakdown),
    });
  });

  app.delete('/api/trips/:tripId/expenses/:expenseId', async (c) => {
    const user = c.get('authUser');
    if (!user) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const expenseId = c.req.param('expenseId');
    const role = await getTripRole(c.env.DB, tripId, user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    const current = await c.env.DB.prepare(
      `SELECT id, created_by, paid_by, visibility, receipt_r2_keys_json
       FROM expenses
       WHERE id = ? AND trip_id = ? AND deleted_at IS NULL`
    )
      .bind(expenseId, tripId)
      .first<{
        id: string;
        created_by: string;
        paid_by: string | null;
        visibility: 'trip' | 'private';
        receipt_r2_keys_json: string;
      }>();
    if (!current) return c.json({ error: '找不到此筆帳目' }, 404);
    if (
      current.visibility === 'private' &&
      current.created_by !== user.id
    ) {
      return c.json({ error: '無權刪除其他成員的個人私帳' }, 403);
    }
    if (
      current.created_by !== user.id &&
      current.paid_by !== user.id &&
      role !== 'owner' &&
      role !== 'admin'
    ) {
      return c.json({ error: '僅限付款人、建立者或管理員可刪除此筆帳目' }, 403);
    }

    const delIso = deps.now().toISOString();
    await c.env.DB.prepare(
      `UPDATE expenses SET deleted_at = ?, idempotency_key = NULL, updated_at = ? WHERE id = ?`
    )
      .bind(delIso, delIso, expenseId)
      .run();

    if (current.visibility === 'private' && c.env.RECEIPTS_BUCKET) {
      const privKeys = parseJsonSafe<string[]>(current.receipt_r2_keys_json, []);
      if (privKeys.length > 0) {
        await c.env.RECEIPTS_BUCKET.delete(privKeys).catch(() => null);
      }
    }

    if (current.visibility !== 'private') {
      await recordAuditLog(c.env.DB, {
        tripId,
        actorUserId: user.id,
        actorName: user.displayName,
        action: 'expense_delete',
        targetId: expenseId,
        summary: '刪除一筆帳本消費',
        nowIso: delIso,
        env: c.env,
      });
    }

    return c.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Settlement Engine & 1-Tap Paid / Owed (已收款 / 已借款) Marks
  // -------------------------------------------------------------------------
  const checkedSettlementMarkStatusDbs = new WeakSet<D1Database>();
  async function ensureSettlementMarkStatusColumn(
    db: D1Database
  ): Promise<void> {
    if (checkedSettlementMarkStatusDbs.has(db)) return;
    try {
      await db
        .prepare(
          `ALTER TABLE settlement_marks ADD COLUMN status TEXT NOT NULL DEFAULT 'paid'`
        )
        .run();
    } catch {
      // column already exists
    }
    checkedSettlementMarkStatusDbs.add(db);
  }

  app.get('/api/trips/:tripId/settlement', async (c) => {
    const user = c.get('authUser');
    if (!user) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const role = await getTripRole(c.env.DB, tripId, user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    const mode: SettlementMode =
      c.req.query('mode') === 'single_hub' ? 'single_hub' : 'minimal';
    const hubUserId = c.req.query('hubUserId') || user.id;

    await Promise.all([
      ensureExpenseExtraColumns(c.env.DB),
      ensureSettlementMarkStatusColumn(c.env.DB),
    ]);
    // Execute all 5 D1 reads in 1 parallel round-trip (cuts 6 sequential D1 awaits down to 1!)
    const [memberRows, expenseRows, rawItems, prepayments, marks] =
      await Promise.all([
        c.env.DB.prepare(
          `SELECT tm.user_id AS id, u.display_name AS displayName, tm.status AS status
           FROM trip_members tm
           JOIN users u ON u.id = tm.user_id
           WHERE tm.trip_id = ? AND tm.status IN ('active', 'revoked')
           ORDER BY tm.joined_at ASC`
        )
          .bind(tripId)
          .all<{ id: string; displayName: string; status: string }>(),
        c.env.DB.prepare(
          `SELECT * FROM expenses
           WHERE trip_id = ?
             AND deleted_at IS NULL
             AND (visibility = 'trip' OR created_by = ?)`
        )
          .bind(tripId, user.id)
          .all<ExpenseDbRow>(),
        c.env.DB.prepare(
          `SELECT ei.id, ei.expense_id, ei.amount_minor, ei.participant_ids_json
           FROM expense_items ei
           JOIN expenses e ON e.id = ei.expense_id
           WHERE e.trip_id = ?
             AND e.deleted_at IS NULL
             AND e.split_mode = 'itemized'
             AND (e.visibility = 'trip' OR e.created_by = ?)
           ORDER BY ei.sort_order ASC`
        )
          .bind(tripId, user.id)
          .all<{
            id: string;
            expense_id: string;
            amount_minor: number;
            participant_ids_json: string;
          }>(),
        loadTripPrepayments(c.env.DB, tripId, c.env, c.req.url),
        c.env.DB.prepare(
          `SELECT id, from_user_id, to_user_id, amount_base_minor, status, note, marked_by, marked_at
           FROM settlement_marks
           WHERE trip_id = ?
           ORDER BY marked_at DESC`
        )
          .bind(tripId)
          .all<{
            id: string;
            from_user_id: string;
            to_user_id: string;
            amount_base_minor: number;
            status?: string | null;
            note: string;
            marked_by: string;
            marked_at: string;
          }>(),
      ]);

    const members: MemberProfile[] = memberRows.results.map((m) => ({
      id: m.id,
      displayName: m.displayName,
    }));
    const activeMembers: MemberProfile[] = memberRows.results
      .filter((m) => m.status === 'active')
      .map((m) => ({ id: m.id, displayName: m.displayName }));
    const validHubIds = new Set(members.map((m) => m.id));
    const resolvedHubUserId = validHubIds.has(hubUserId) ? hubUserId : user.id;

    // Settlement only uses numeric/split fields; skip AES-GCM decryption of text fields.
    const itemsMap = new Map<string, ExpenseLineItem[]>();
    for (const r of rawItems.results) {
      const list = itemsMap.get(r.expense_id) ?? [];
      list.push({
        id: r.id,
        label: '',
        translatedLabel: null,
        amountMinor: r.amount_minor,
        participantIds: parseJsonSafe<string[]>(r.participant_ids_json, []),
      });
      itemsMap.set(r.expense_id, list);
    }
    const inputs = expenseRows.results.map((r) =>
      rowToExpenseInput(r, itemsMap.get(r.id) ?? [])
    );

    const prepaymentsForCalc: TripPrepayment[] = prepayments.map((p) => ({
      id: p.id,
      fromUserId: p.from_user_id,
      toUserId: p.to_user_id,
      amountBaseMinor: p.amount_base_minor,
      note: p.note,
      paidAt: p.paid_at,
    }));

    const activeMemberSet = new Set(activeMembers.map((m) => m.id));
    const referencedUsers = new Set<string>(activeMemberSet);
    for (const inp of inputs) {
      if (inp.paidBy) referencedUsers.add(inp.paidBy);
      for (const pid of inp.participantIds ?? []) referencedUsers.add(pid);
      for (const pid of Object.keys(inp.shares ?? {})) referencedUsers.add(pid);
      for (const pid of Object.keys(inp.exactForeignAmounts ?? {})) referencedUsers.add(pid);
      for (const it of inp.items ?? []) {
        for (const pid of it.participantIds) referencedUsers.add(pid);
      }
    }
    for (const p of prepaymentsForCalc) {
      referencedUsers.add(p.fromUserId);
      referencedUsers.add(p.toUserId);
    }
    const settlementMembers = members.filter((m) => referencedUsers.has(m.id));

    const settlement = calculateTripSettlement(inputs, settlementMembers, {
      mode,
      hubUserId: resolvedHubUserId,
      prepayments: prepaymentsForCalc,
    });

    const decryptedMarks = await Promise.all(
      marks.results.map(async (m) => ({
        ...m,
        status: (m.status === 'owed' ? 'owed' : 'paid') as 'paid' | 'owed',
        note: await decryptField(
          m.note,
          `mark:${tripId}:${m.id}:note`,
          c.env,
          c.req.url
        ),
      }))
    );

    return c.json({
      mode,
      hubUserId: mode === 'single_hub' ? resolvedHubUserId : null,
      ...settlement,
      marks: decryptedMarks,
      prepayments,
    });
  });

  app.post('/api/trips/:tripId/settlement/marks', async (c) => {
    const user = c.get('authUser');
    if (!user) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const role = await getTripRole(c.env.DB, tripId, user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    const body = await c.req.json<{
      fromUserId?: string;
      toUserId?: string;
      amountBaseMinor?: number;
      status?: 'paid' | 'owed';
      note?: string;
    }>();

    if (
      !body.fromUserId ||
      !body.toUserId ||
      body.fromUserId === body.toUserId ||
      !Number.isInteger(body.amountBaseMinor) ||
      (body.amountBaseMinor ?? 0) <= 0
    ) {
      return c.json({ error: '結清參數不正確' }, 400);
    }

    if (body.toUserId !== user.id) {
      return c.json(
        { error: '僅限收款本人可標記收款或借款狀態', code: 'RECIPIENT_ONLY' },
        403
      );
    }

    const markMembers = await loadTripMembers(c.env.DB, tripId, true);
    if (!markMembers.some((m) => m.id === body.fromUserId)) {
      return c.json({ error: '付款對象並非本行程成員' }, 400);
    }

    const markStatus: 'paid' | 'owed' =
      body.status === 'owed' ? 'owed' : 'paid';
    await ensureSettlementMarkStatusColumn(c.env.DB);

    const markId = crypto.randomUUID();
    const nowIso = deps.now().toISOString();
    const encryptedNote = await encryptField(
      (body.note || '').slice(0, 120),
      `mark:${tripId}:${markId}:note`,
      c.env,
      c.req.url
    );
    await c.env.DB.batch([
      c.env.DB.prepare(
        `DELETE FROM settlement_marks
         WHERE trip_id = ? AND from_user_id = ? AND to_user_id = ?`
      ).bind(tripId, body.fromUserId, body.toUserId),
      c.env.DB.prepare(
        `INSERT INTO settlement_marks (id, trip_id, from_user_id, to_user_id, amount_base_minor, status, note, marked_by, marked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        markId,
        tripId,
        body.fromUserId,
        body.toUserId,
        body.amountBaseMinor,
        markStatus,
        encryptedNote,
        user.id,
        nowIso
      ),
    ]);

    return c.json({ id: markId, status: markStatus, markedAt: nowIso }, 201);
  });

  app.delete('/api/trips/:tripId/settlement/marks/:markId', async (c) => {
    const user = c.get('authUser');
    if (!user) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const markId = c.req.param('markId');
    const role = await getTripRole(c.env.DB, tripId, user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    const existing = await c.env.DB.prepare(
      `SELECT id, to_user_id FROM settlement_marks WHERE id = ? AND trip_id = ?`
    )
      .bind(markId, tripId)
      .first<{ id: string; to_user_id: string }>();

    if (!existing) {
      return c.json({ error: '找不到此筆收款標記' }, 404);
    }
    if (existing.to_user_id !== user.id) {
      return c.json(
        { error: '僅限收款本人可取消收款標記', code: 'RECIPIENT_ONLY' },
        403
      );
    }

    await c.env.DB.prepare(
      `DELETE FROM settlement_marks WHERE id = ? AND trip_id = ?`
    )
      .bind(markId, tripId)
      .run();

    return c.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Upfront Prepayments (e.g. flight/hotel deposits before trip)
  // -------------------------------------------------------------------------
  app.post('/api/trips/:tripId/prepayments', async (c) => {
    const user = c.get('authUser');
    if (!user) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const role = await getTripRole(c.env.DB, tripId, user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    await Promise.all([
      ensureExpenseExtraColumns(c.env.DB),
      ensureSettlementMarkStatusColumn(c.env.DB),
    ]);
    const body = await c.req.json<{
      fromUserId?: string;
      toUserId?: string;
      amountBaseMinor?: number;
      note?: string;
      paidAt?: string;
      idempotencyKey?: string;
    }>();

    const rawPrepayIdem =
      typeof body.idempotencyKey === 'string'
        ? body.idempotencyKey.trim().slice(0, 128)
        : '';
    const scopedPrepayIdem = rawPrepayIdem
      ? `${tripId}:${user.id}:${rawPrepayIdem}`
      : null;

    if (scopedPrepayIdem) {
      const existingPrepay = await c.env.DB.prepare(
        `SELECT id, paid_at, created_at FROM trip_prepayments
         WHERE idempotency_key = ? AND trip_id = ?`
      )
        .bind(scopedPrepayIdem, tripId)
        .first<{ id: string; paid_at: string; created_at: string }>();
      if (existingPrepay) {
        return c.json(
          {
            id: existingPrepay.id,
            paidAt: existingPrepay.paid_at,
            createdAt: existingPrepay.created_at,
            deduplicated: true,
          },
          200
        );
      }
    }

    const amount = Math.round(body.amountBaseMinor ?? 0);
    if (
      !body.fromUserId ||
      !body.toUserId ||
      body.fromUserId === body.toUserId ||
      !Number.isInteger(amount) ||
      amount <= 0
    ) {
      return c.json({ error: '預付款項的付款人、收款人與金額不正確' }, 400);
    }

    const members = await loadTripMembers(c.env.DB, tripId);
    const memberIds = new Set(members.map((m) => m.id));
    if (!memberIds.has(body.fromUserId) || !memberIds.has(body.toUserId)) {
      return c.json({ error: '付款人與收款人皆須為本行程成員' }, 400);
    }

    const prepayId = crypto.randomUUID();
    const nowIso = deps.now().toISOString();
    const paidAt = (body.paidAt || nowIso.slice(0, 10)).trim().slice(0, 16);
    const notePlain = (body.note || '').trim().slice(0, 120);
    const encNote = await encryptField(
      notePlain,
      `prepay:${tripId}:${prepayId}:note`,
      c.env,
      c.req.url
    );

    try {
      await c.env.DB.prepare(
        `INSERT INTO trip_prepayments (id, trip_id, from_user_id, to_user_id, amount_base_minor, note, paid_at, created_by, created_at, idempotency_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          prepayId,
          tripId,
          body.fromUserId,
          body.toUserId,
          amount,
          encNote,
          paidAt,
          user.id,
          nowIso,
          scopedPrepayIdem
        )
        .run();
    } catch (insertErr) {
      if (scopedPrepayIdem && /unique/i.test(String(insertErr))) {
        const winner = await c.env.DB.prepare(
          `SELECT id, paid_at, created_at FROM trip_prepayments
           WHERE idempotency_key = ? AND trip_id = ?`
        )
          .bind(scopedPrepayIdem, tripId)
          .first<{ id: string; paid_at: string; created_at: string }>();
        if (winner) {
          return c.json(
            {
              id: winner.id,
              paidAt: winner.paid_at,
              createdAt: winner.created_at,
              deduplicated: true,
            },
            200
          );
        }
      }
      throw insertErr;
    }

    return c.json({ id: prepayId, paidAt, createdAt: nowIso }, 201);
  });

  app.delete('/api/trips/:tripId/prepayments/:prepaymentId', async (c) => {
    const user = c.get('authUser');
    if (!user) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const prepaymentId = c.req.param('prepaymentId');
    const role = await getTripRole(c.env.DB, tripId, user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    await Promise.all([
      ensureExpenseExtraColumns(c.env.DB),
      ensureSettlementMarkStatusColumn(c.env.DB),
    ]);
    const existing = await c.env.DB.prepare(
      `SELECT id, from_user_id, to_user_id, created_by FROM trip_prepayments WHERE id = ? AND trip_id = ?`
    )
      .bind(prepaymentId, tripId)
      .first<{
        id: string;
        from_user_id: string;
        to_user_id: string;
        created_by: string;
      }>();
    if (!existing) {
      return c.json({ error: '找不到此筆預付紀錄' }, 404);
    }
    const canDelete =
      existing.created_by === user.id ||
      existing.from_user_id === user.id ||
      existing.to_user_id === user.id ||
      role === 'owner' ||
      role === 'admin';
    if (!canDelete) {
      return c.json({ error: '僅限當事人、建立者或管理員可刪除此筆預付紀錄' }, 403);
    }

    await c.env.DB.prepare(
      `DELETE FROM trip_prepayments WHERE id = ? AND trip_id = ?`
    )
      .bind(prepaymentId, tripId)
      .run();

    return c.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Export (trip_export_v1 JSON or UTF-8 BOM safe CSV for current user)
  // -------------------------------------------------------------------------
  app.get('/api/trips/:tripId/export', async (c) => {
    const user = c.get('authUser');
    if (!user) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const role = await getTripRole(c.env.DB, tripId, user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    const now = deps.now();
    if (!isStepUpActive(c.get('authSession'), now)) {
      return c.json(
        {
          error: '匯出完整帳本前請先驗證 Passkey（Face ID / Touch ID）',
          code: 'STEP_UP_REQUIRED',
        },
        403
      );
    }
    const exportLimit = await checkRateLimit(
      c.env.DB,
      `trip_export:${user.id}`,
      15,
      60,
      now
    );
    if (!exportLimit.allowed) {
      return c.json({ error: '匯出請求過於頻繁，請稍候再試' }, 429);
    }

    const trip = await c.env.DB.prepare(`SELECT id, name FROM trips WHERE id = ?`)
      .bind(tripId)
      .first<{ id: string; name: string }>();
    if (!trip) return c.json({ error: '找不到行程' }, 404);

    const members = await loadTripMembers(c.env.DB, tripId, true);
    const expenseRows = await c.env.DB.prepare(
      `SELECT * FROM expenses
       WHERE trip_id = ?
         AND deleted_at IS NULL
         AND (visibility = 'trip' OR created_by = ?)
       ORDER BY spent_at ASC`
    )
      .bind(tripId, user.id)
      .all<ExpenseDbRow>();

    const decryptedExportRows = await Promise.all(
      expenseRows.results.map((r) => decryptExpenseRow(r, c.env, c.req.url))
    );
    const itemsMap = await loadItemsByExpenseIds(
      c.env.DB,
      tripId,
      decryptedExportRows.map((r) => r.id),
      c.env,
      c.req.url
    );
    const inputs = decryptedExportRows.map((r) =>
      rowToExpenseInput(r, itemsMap.get(r.id) ?? [])
    );

    const format = c.req.query('format') === 'csv' ? 'csv' : 'trip_export_v1';
    if (format === 'csv') {
      const csv = exportTripToCsv({
        tripName: trip.name,
        targetUserId: user.id,
        members,
        expenses: inputs,
      });
      return new Response(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="trip-export-${trip.id.slice(0, 8)}.csv"`,
        },
      });
    }

    const mode: SettlementMode =
      c.req.query('mode') === 'single_hub' ? 'single_hub' : 'minimal';
    const prepayments = await loadTripPrepayments(
      c.env.DB,
      tripId,
      c.env,
      c.req.url
    );
    const rawHubId = c.req.query('hubUserId') || user.id;
    const validExportHubId = members.some((m) => m.id === rawHubId)
      ? rawHubId
      : user.id;
    const payload = exportToTripExportV1({
      batchId: `trip_${trip.id.slice(0, 8)}`,
      tripName: trip.name,
      settlementDate: now.toISOString().slice(0, 10),
      targetUserId: user.id,
      members,
      expenses: inputs,
      prepayments: prepayments.map((p) => ({
        id: p.id,
        fromUserId: p.from_user_id,
        toUserId: p.to_user_id,
        amountBaseMinor: p.amount_base_minor,
        note: p.note,
        paidAt: p.paid_at,
      })),
      settlementMode: mode,
      hubUserId: validExportHubId,
    });
    return c.json(payload);
  });
}
