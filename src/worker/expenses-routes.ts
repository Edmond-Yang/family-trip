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
} from '../shared/ledger-math';
import { ensureTripContextColumns } from './app';
import type { AppDeps, AppVariables, Env } from './types';
import {
  decryptField,
  decryptNullableField,
  encryptField,
  encryptNullableField,
} from './crypto';

interface ExpenseDbRow {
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
  currency: string;
  subtotal_minor: number;
  tax_minor: number;
  tip_minor: number;
  discount_minor: number;
  tax_refund_minor: number;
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

interface SplitConfig {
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

function rowToExpenseInput(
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
    tipMinor: row.tip_minor,
    discountMinor: row.discount_minor,
    taxRefundMinor: row.tax_refund_minor,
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

function serializeExpenseWithBreakdown(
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
    currency: row.currency,
    subtotalMinor: row.subtotal_minor,
    taxMinor: row.tax_minor,
    tipMinor: row.tip_minor,
    discountMinor: row.discount_minor,
    taxRefundMinor: row.tax_refund_minor,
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
  tripId: string
): Promise<MemberProfile[]> {
  const rows = await db
    .prepare(
      `SELECT tm.user_id AS id, u.display_name AS displayName
       FROM trip_members tm
       JOIN users u ON u.id = tm.user_id
       WHERE tm.trip_id = ? AND tm.status = 'active'
       ORDER BY tm.joined_at ASC`
    )
    .bind(tripId)
    .all<MemberProfile>();
  return rows.results;
}

async function decryptExpenseRow(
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

async function loadItemsByExpenseIds(
  db: D1Database,
  tripId: string,
  expenseIds: string[],
  env: Env,
  reqUrl?: string
): Promise<Map<string, ExpenseLineItem[]>> {
  const map = new Map<string, ExpenseLineItem[]>();
  if (expenseIds.length === 0) return map;

  const placeholders = expenseIds.map(() => '?').join(',');
  const rows = await db
    .prepare(
      `SELECT id, expense_id, label, translated_label, amount_minor, participant_ids_json, sort_order
       FROM expense_items
       WHERE expense_id IN (${placeholders})
       ORDER BY sort_order ASC`
    )
    .bind(...expenseIds)
    .all<ExpenseItemDbRow>();

  const decryptedItems = await Promise.all(
    rows.results.map(async (r) => {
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

async function persistItemsAndSplits(
  db: D1Database,
  tripId: string,
  expenseId: string,
  items: ExpenseLineItem[],
  breakdown: ExpenseBreakdown | null,
  env: Env,
  reqUrl?: string
) {
  const statements: D1PreparedStatement[] = [
    db.prepare(`DELETE FROM expense_items WHERE expense_id = ?`).bind(expenseId),
    db.prepare(`DELETE FROM expense_splits WHERE expense_id = ?`).bind(expenseId),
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

  if (breakdown) {
    for (const s of breakdown.splits) {
      statements.push(
        db
          .prepare(
            `INSERT INTO expense_splits (id, expense_id, user_id, share_weight, owed_foreign_minor, owed_base_minor)
             VALUES (?, ?, ?, 1, ?, ?)`
          )
          .bind(
            crypto.randomUUID(),
            expenseId,
            s.userId,
            s.owedForeignMinor,
            s.owedBaseMinor
          )
      );
    }
  }

  await db.batch(statements);
}

function tryComputeBreakdown(input: ExpenseInput): ExpenseBreakdown | null {
  if (input.status === 'pending_split') {
    const netForeign = Math.max(
      0,
      input.subtotalMinor +
        (input.taxMinor ?? 0) +
        (input.tipMinor ?? 0) -
        (input.discountMinor ?? 0) -
        (input.taxRefundMinor ?? 0)
    );
    const baseBeforeFee =
      input.actualBaseBeforeFeeMinor !== undefined &&
      input.actualBaseBeforeFeeMinor !== null
        ? input.actualBaseBeforeFeeMinor
        : Math.round(netForeign * input.fxRate);
    const effectiveFxRate =
      netForeign > 0 &&
      input.actualBaseBeforeFeeMinor !== undefined &&
      input.actualBaseBeforeFeeMinor !== null
        ? Number((baseBeforeFee / netForeign).toFixed(4))
        : input.fxRate;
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
            baseBeforeFee + fxFee - (input.cashbackShared ? cashback : 0)
          );
    return {
      expenseId: input.id,
      grossForeignMinor:
        input.subtotalMinor +
        (input.taxMinor ?? 0) +
        (input.tipMinor ?? 0) -
        (input.discountMinor ?? 0),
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

const checkedPinDbs = new WeakSet<D1Database>();

async function ensureExpensePinColumn(db: D1Database): Promise<void> {
  if (checkedPinDbs.has(db)) return;
  try {
    await db
      .prepare(
        `ALTER TABLE expenses ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0`
      )
      .run();
  } catch {
    // Column already exists
  } finally {
    checkedPinDbs.add(db);
  }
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
      defaultForeignCurrency?: string;
      defaultFxRate?: number;
      defaultFxFeeBps?: number;
      defaultCashbackBps?: number;
      defaultCashbackShared?: boolean;
      defaultTaxRefundBps?: number;
      customCategories?: string[];
      customPhrases?: Array<{
        id: string;
        lang: 'ja' | 'ko';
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
      body.defaultForeignCurrency !== undefined ||
      body.defaultFxRate !== undefined ||
      body.defaultFxFeeBps !== undefined ||
      body.defaultCashbackBps !== undefined ||
      body.defaultCashbackShared !== undefined ||
      body.defaultTaxRefundBps !== undefined ||
      body.customCategories !== undefined;

    if (editingPresets && role !== 'owner' && role !== 'admin') {
      return c.json({ error: '僅限行程管理員可調整預設匯率與分類規則' }, 403);
    }

    await ensureTripContextColumns(c.env.DB);
    const current = await c.env.DB.prepare(
      `SELECT name, target_language, destination, home_country,
              default_foreign_currency, default_fx_rate,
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
        default_foreign_currency: string;
        default_fx_rate: number;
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

    const currentAiModels = parseJsonSafe<Record<string, string>>(
      current.ai_models_json,
      {}
    );
    let nextAiModelsJson = current.ai_models_json || '{}';
    if (body.aiModels !== undefined) {
      const MODEL_ID_REGEX = /^[a-zA-Z0-9._-]{2,64}$/;
      const merged: Record<string, string> = { ...currentAiModels };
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
      nextAiModelsJson = JSON.stringify(merged);
    }

    await c.env.DB.prepare(
      `UPDATE trips
       SET name = ?, target_language = ?, destination = ?, home_country = ?,
           default_foreign_currency = ?, default_fx_rate = ?, default_fx_fee_bps = ?,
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
        nextCurrency,
        nextFxRate,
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
        defaultForeignCurrency: nextCurrency,
        defaultFxRate: nextFxRate,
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
      tipMinor?: number;
      discountMinor?: number;
      taxRefundMinor?: number;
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
      note?: string;
      participantIds?: string[];
      shares?: Record<string, number>;
      exactForeignAmounts?: Record<string, number>;
      items?: ExpenseLineItem[];
      receiptR2Keys?: string[];
      idempotencyKey?: string;
    }>();

    if (body.idempotencyKey) {
      const existing = await c.env.DB.prepare(
        `SELECT * FROM expenses
         WHERE idempotency_key = ? AND trip_id = ? AND created_by = ?`
      )
        .bind(body.idempotencyKey, tripId, user.id)
        .first<ExpenseDbRow>();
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
    const defaultParticipantIds =
      status === 'personal'
        ? [user.id]
        : body.participantIds && body.participantIds.length > 0
          ? body.participantIds
          : members.map((m) => m.id);

    const items: ExpenseLineItem[] = (body.items ?? []).map((item) => ({
      id: item.id || crypto.randomUUID(),
      label: String(item.label || '').trim().slice(0, 80),
      translatedLabel: item.translatedLabel
        ? String(item.translatedLabel).trim().slice(0, 80)
        : null,
      amountMinor: Math.max(0, Math.round(item.amountMinor ?? 0)),
      participantIds: item.participantIds ?? [],
    }));

    const nowIso = deps.now().toISOString();
    const expenseId = crypto.randomUUID();
    const splitConfig: SplitConfig = {
      participantIds: defaultParticipantIds,
      shares: body.shares,
      exactForeignAmounts: body.exactForeignAmounts,
    };

    const row: ExpenseDbRow = {
      id: expenseId,
      trip_id: tripId,
      created_by: user.id,
      paid_by: body.paidBy === undefined ? user.id : body.paidBy,
      status,
      visibility,
      split_mode: splitMode,
      title,
      merchant: body.merchant ?? null,
      category: (body.category || '餐飲').trim().slice(0, 32),
      note: (body.note || '').slice(0, 300),
      spent_at: body.spentAt || nowIso.slice(0, 10),
      currency: (body.currency || tripRow.default_foreign_currency)
        .toUpperCase()
        .slice(0, 8),
      subtotal_minor: subtotalMinor,
      tax_minor: Math.max(0, Math.round(body.taxMinor ?? 0)),
      tip_minor: Math.max(0, Math.round(body.tipMinor ?? 0)),
      discount_minor: Math.max(0, Math.round(body.discountMinor ?? 0)),
      tax_refund_minor: Math.max(0, Math.round(body.taxRefundMinor ?? 0)),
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
      receipt_r2_keys_json: JSON.stringify(
        (body.receiptR2Keys ?? []).slice(0, 6)
      ),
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

    await c.env.DB.prepare(
      `INSERT INTO expenses (
         id, trip_id, created_by, paid_by, status, visibility, split_mode,
         title, merchant, category, note, spent_at, currency, subtotal_minor,
         tax_minor, tip_minor, discount_minor, tax_refund_minor, tax_refund_mode,
         fx_rate, fx_source, fx_fee_bps, cashback_bps, cashback_fixed_base,
         cashback_shared, actual_base_before_fee_minor, actual_fx_fee_base_minor,
         override_base_total_minor, split_config_json,
         receipt_r2_keys_json, idempotency_key, created_at, updated_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
        row.currency,
        row.subtotal_minor,
        row.tax_minor,
        row.tip_minor,
        row.discount_minor,
        row.tax_refund_minor,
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
        body.idempotencyKey ?? null,
        row.created_at,
        row.updated_at
      )
      .run();

    await persistItemsAndSplits(
      c.env.DB,
      tripId,
      row.id,
      items,
      breakdown,
      c.env,
      c.req.url
    );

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

    await ensureExpensePinColumn(c.env.DB);
    const rows = await c.env.DB.prepare(
      `SELECT * FROM expenses
       WHERE trip_id = ?
         AND deleted_at IS NULL
         AND (visibility = 'trip' OR created_by = ?)
       ORDER BY is_pinned DESC, spent_at DESC, created_at DESC`
    )
      .bind(tripId, user.id)
      .all<ExpenseDbRow>();

    const decryptedRows = await Promise.all(
      rows.results.map((r) => decryptExpenseRow(r, c.env, c.req.url))
    );

    const itemsMap = await loadItemsByExpenseIds(
      c.env.DB,
      tripId,
      decryptedRows.map((r) => r.id),
      c.env,
      c.req.url
    );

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
    const current = await decryptExpenseRow(rawCurrent, c.env, c.req.url);

    const body = await c.req.json<{
      title?: string;
      category?: string;
      note?: string;
      spentAt?: string;
      paidBy?: string | null;
      status?: 'pending_split' | 'settled_split' | 'personal';
      visibility?: 'trip' | 'private';
      splitMode?: SplitMode;
      currency?: string;
      subtotalMinor?: number;
      taxMinor?: number;
      tipMinor?: number;
      discountMinor?: number;
      taxRefundMinor?: number;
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
    }>();

    if (body.isPinned !== undefined) {
      await ensureExpensePinColumn(c.env.DB);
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

    const nextItems: ExpenseLineItem[] =
      body.items !== undefined
        ? body.items.map((item) => ({
            id: item.id || crypto.randomUUID(),
            label: String(item.label || '').trim().slice(0, 80),
            translatedLabel: item.translatedLabel
              ? String(item.translatedLabel).trim().slice(0, 80)
              : null,
            amountMinor: Math.max(0, Math.round(item.amountMinor ?? 0)),
            participantIds: item.participantIds ?? [],
          }))
        : (existingItemsMap.get(current.id) ?? []);

    const nextSplitConfig: SplitConfig = {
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
      paid_by: body.paidBy !== undefined ? body.paidBy : current.paid_by,
      status: body.status ?? current.status,
      visibility: body.visibility ?? current.visibility,
      split_mode: body.splitMode ?? current.split_mode,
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
      receipt_r2_keys_json:
        body.receiptR2Keys !== undefined
          ? JSON.stringify(body.receiptR2Keys.slice(0, 6))
          : current.receipt_r2_keys_json,
      is_pinned:
        body.isPinned !== undefined
          ? body.isPinned
            ? 1
            : 0
          : (current.is_pinned ?? 0),
      updated_at: nowIso,
    };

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

    await c.env.DB.prepare(
      `UPDATE expenses
       SET title = ?, category = ?, note = ?, spent_at = ?, paid_by = ?,
           status = ?, visibility = ?, split_mode = ?, currency = ?,
           subtotal_minor = ?, tax_minor = ?, tip_minor = ?, discount_minor = ?,
           tax_refund_minor = ?, tax_refund_mode = ?, fx_rate = ?, fx_source = ?,
           fx_fee_bps = ?, cashback_bps = ?, cashback_fixed_base = ?,
           cashback_shared = ?, actual_base_before_fee_minor = ?,
           actual_fx_fee_base_minor = ?, override_base_total_minor = ?,
           split_config_json = ?, receipt_r2_keys_json = ?, is_pinned = ?, updated_at = ?
       WHERE id = ? AND trip_id = ?`
    )
      .bind(
        encFields.title,
        updated.category,
        encFields.note,
        updated.spent_at,
        updated.paid_by,
        updated.status,
        updated.visibility,
        updated.split_mode,
        updated.currency,
        updated.subtotal_minor,
        updated.tax_minor,
        updated.tip_minor,
        updated.discount_minor,
        updated.tax_refund_minor,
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
        tripId
      )
      .run();

    await persistItemsAndSplits(
      c.env.DB,
      tripId,
      expenseId,
      nextItems,
      breakdown,
      c.env,
      c.req.url
    );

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
      `SELECT id, created_by, visibility FROM expenses WHERE id = ? AND trip_id = ? AND deleted_at IS NULL`
    )
      .bind(expenseId, tripId)
      .first<{ id: string; created_by: string; visibility: 'trip' | 'private' }>();
    if (!current) return c.json({ error: '找不到此筆帳目' }, 404);
    if (
      current.visibility === 'private' &&
      current.created_by !== user.id
    ) {
      return c.json({ error: '無權刪除其他成員的個人私帳' }, 403);
    }
    if (
      current.created_by !== user.id &&
      role !== 'owner' &&
      role !== 'admin'
    ) {
      return c.json({ error: '僅限建立者或管理員可刪除此筆帳目' }, 403);
    }

    await c.env.DB.prepare(
      `UPDATE expenses SET deleted_at = ?, updated_at = ? WHERE id = ?`
    )
      .bind(deps.now().toISOString(), deps.now().toISOString(), expenseId)
      .run();

    return c.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Settlement Engine & 1-Tap Paid Marks
  // -------------------------------------------------------------------------
  app.get('/api/trips/:tripId/settlement', async (c) => {
    const user = c.get('authUser');
    if (!user) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const role = await getTripRole(c.env.DB, tripId, user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    const mode: SettlementMode =
      c.req.query('mode') === 'single_hub' ? 'single_hub' : 'minimal';
    const hubUserId = c.req.query('hubUserId') || user.id;

    const members = await loadTripMembers(c.env.DB, tripId);
    const expenseRows = await c.env.DB.prepare(
      `SELECT * FROM expenses WHERE trip_id = ? AND deleted_at IS NULL`
    )
      .bind(tripId)
      .all<ExpenseDbRow>();

    const decryptedRows = await Promise.all(
      expenseRows.results.map((r) => decryptExpenseRow(r, c.env, c.req.url))
    );
    const itemsMap = await loadItemsByExpenseIds(
      c.env.DB,
      tripId,
      decryptedRows.map((r) => r.id),
      c.env,
      c.req.url
    );
    const inputs = decryptedRows.map((r) =>
      rowToExpenseInput(r, itemsMap.get(r.id) ?? [])
    );

    const settlement = calculateTripSettlement(inputs, members, {
      mode,
      hubUserId,
    });

    const marks = await c.env.DB.prepare(
      `SELECT id, from_user_id, to_user_id, amount_base_minor, note, marked_by, marked_at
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
        note: string;
        marked_by: string;
        marked_at: string;
      }>();

    const decryptedMarks = await Promise.all(
      marks.results.map(async (m) => ({
        ...m,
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
      hubUserId: mode === 'single_hub' ? hubUserId : null,
      ...settlement,
      marks: decryptedMarks,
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
      note?: string;
    }>();

    if (
      !body.fromUserId ||
      !body.toUserId ||
      !Number.isInteger(body.amountBaseMinor) ||
      (body.amountBaseMinor ?? 0) <= 0
    ) {
      return c.json({ error: '結清參數不正確' }, 400);
    }

    if (body.toUserId !== user.id) {
      return c.json(
        { error: '僅限收款本人可標記已收到款項', code: 'RECIPIENT_ONLY' },
        403
      );
    }

    const markId = crypto.randomUUID();
    const nowIso = deps.now().toISOString();
    const encryptedNote = await encryptField(
      (body.note || '').slice(0, 120),
      `mark:${tripId}:${markId}:note`,
      c.env,
      c.req.url
    );
    await c.env.DB.prepare(
      `INSERT INTO settlement_marks (id, trip_id, from_user_id, to_user_id, amount_base_minor, note, marked_by, marked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        markId,
        tripId,
        body.fromUserId,
        body.toUserId,
        body.amountBaseMinor,
        encryptedNote,
        user.id,
        nowIso
      )
      .run();

    return c.json({ id: markId, markedAt: nowIso }, 201);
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
  // Export (trip_export_v1 JSON or UTF-8 BOM safe CSV for current user)
  // -------------------------------------------------------------------------
  app.get('/api/trips/:tripId/export', async (c) => {
    const user = c.get('authUser');
    if (!user) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const role = await getTripRole(c.env.DB, tripId, user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    const trip = await c.env.DB.prepare(`SELECT id, name FROM trips WHERE id = ?`)
      .bind(tripId)
      .first<{ id: string; name: string }>();
    if (!trip) return c.json({ error: '找不到行程' }, 404);

    const members = await loadTripMembers(c.env.DB, tripId);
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
    const payload = exportToTripExportV1({
      batchId: `trip_${trip.id.slice(0, 8)}`,
      tripName: trip.name,
      settlementDate: deps.now().toISOString().slice(0, 10),
      targetUserId: user.id,
      members,
      expenses: inputs,
      settlementMode: mode,
      hubUserId: c.req.query('hubUserId') || user.id,
    });
    return c.json(payload);
  });
}
