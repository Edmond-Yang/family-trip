/**
 * Pure accounting & split math engine for Family Trip 2027.
 *
 * Design invariants:
 * - All currency amounts are integer minor units (JPY = 1 yen, TWD = 1 NTD).
 * - Largest Remainder Method guarantees sum(allocations) === total exactly.
 * - Group settlement strictly excludes `pending_split` and `personal` expenses,
 *   and guarantees sum(netBalances) === 0.
 * - Exchange rate, FX fee (bps), cashback, tax refund, and manual TWD bill override
 *   are first-class editable fields that cleanly recompute all splits.
 */

export type ExpenseStatus = 'pending_split' | 'settled_split' | 'personal';
export type ExpenseVisibility = 'trip' | 'private';
export type SplitMode = 'equal' | 'itemized' | 'shares' | 'exact';
export type TaxRefundMode = 'proportional' | 'equal';
export type SettlementMode = 'minimal' | 'single_hub';

export interface MemberProfile {
  id: string;
  displayName: string;
}

export interface ExpenseLineItem {
  id: string;
  label: string;
  translatedLabel?: string | null;
  amountMinor: number;
  participantIds: string[];
}

export interface ExpenseInput {
  id: string;
  title: string;
  spentAt: string; // YYYY-MM-DD
  category?: string;
  note?: string;
  status: ExpenseStatus;
  visibility?: ExpenseVisibility;
  createdBy: string;
  paidBy: string | null;
  currency: string; // e.g. 'JPY'
  subtotalMinor: number;
  taxMinor?: number;
  tipMinor?: number;
  discountMinor?: number;
  taxRefundMinor?: number;
  taxRefundMode?: TaxRefundMode;
  fxRate: number; // e.g. 0.215 (1 JPY -> 0.215 TWD)
  fxFeeBps?: number; // e.g. 150 = 1.5%, 0 = cash
  cashbackBps?: number; // e.g. 300 = 3%
  cashbackFixedBase?: number; // fixed TWD cashback
  cashbackShared?: boolean; // true = reduce split total, false = payer keeps
  actualBaseBeforeFeeMinor?: number | null; // exact TWD billed principal from card SMS/statement
  actualFxFeeBaseMinor?: number | null; // exact TWD overseas fee from card statement
  overrideBaseTotalMinor?: number | null; // exact final TWD total override
  splitMode: SplitMode;
  participantIds?: string[]; // required for equal
  shares?: Record<string, number>; // required for shares
  exactForeignAmounts?: Record<string, number>; // required for exact
  items?: ExpenseLineItem[]; // required for itemized
}

export interface ParticipantSplit {
  userId: string;
  owedForeignMinor: number;
  owedBaseMinor: number;
}

export interface ExpenseBreakdown {
  expenseId: string;
  grossForeignMinor: number;
  netForeignMinor: number;
  effectiveFxRate: number;
  baseBeforeFeeMinor: number;
  fxFeeBaseMinor: number;
  cashbackBaseMinor: number;
  finalBaseTotalMinor: number;
  splits: ParticipantSplit[];
}

export interface MemberBalance {
  userId: string;
  displayName: string;
  totalPaidBase: number;
  totalOwedBase: number;
  netBalanceBase: number; // > 0 means owed money (creditor); < 0 means owes money (debtor)
}

export interface SettlementTransfer {
  fromUserId: string;
  toUserId: string;
  amountBaseMinor: number;
}

export interface TripSettlementResult {
  balances: MemberBalance[];
  transfers: SettlementTransfer[];
  pendingSplitCount: number;
  personalCount: number;
  totalGroupSpendBase: number;
}

export interface TripExportV1Record {
  extId: string;
  date: string;
  category: string;
  item: string;
  amount: number;
  note: string;
}

export interface TripExportV1Settlement {
  type: 'debt' | 'receivable';
  name: string;
  amount: number;
  date: string;
  note: string;
}

export interface TripExportV1Payload {
  format: 'trip_export_v1';
  batchId: string;
  tripName: string;
  defaultPayment: string;
  records: TripExportV1Record[];
  settlements: TripExportV1Settlement[];
}

/**
 * Largest Remainder Method (Hamilton method) for exact integer allocation.
 * Works for positive, zero, or negative integer totals.
 */
export function allocateByWeights(
  totalMinor: number,
  entries: Array<{ id: string; weight: number }>
): Record<string, number> {
  if (!Number.isInteger(totalMinor)) {
    throw new Error(`totalMinor must be an integer, received ${totalMinor}`);
  }
  const active = entries.filter((e) => e.weight > 0);
  if (active.length === 0) {
    if (totalMinor === 0) {
      return Object.fromEntries(entries.map((e) => [e.id, 0]));
    }
    throw new Error('Cannot allocate non-zero total across zero total weight');
  }

  const sign = totalMinor < 0 ? -1 : 1;
  const absTotal = Math.abs(totalMinor);
  const weightSum = active.reduce((acc, e) => acc + e.weight, 0);

  const exactParts = active.map((e, index) => {
    const exact = (absTotal * e.weight) / weightSum;
    const floorVal = Math.floor(exact);
    return {
      id: e.id,
      index,
      floorVal,
      remainder: exact - floorVal,
    };
  });

  let remainderUnits =
    absTotal - exactParts.reduce((acc, p) => acc + p.floorVal, 0);

  const ranked = [...exactParts].sort((a, b) => {
    if (b.remainder !== a.remainder) {
      return b.remainder - a.remainder;
    }
    return a.id.localeCompare(b.id);
  });

  const bonusById = new Map<string, number>();
  for (const part of ranked) {
    if (remainderUnits <= 0) break;
    bonusById.set(part.id, 1);
    remainderUnits -= 1;
  }

  const result: Record<string, number> = {};
  for (const e of entries) {
    result[e.id] = 0;
  }
  for (const part of exactParts) {
    const value = (part.floorVal + (bonusById.get(part.id) ?? 0)) * sign;
    result[part.id] = value === 0 ? 0 : value;
  }
  return result;
}

function assertNonNegativeInt(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative integer, received ${value}`);
  }
}

export function calculateExpenseBreakdown(
  expense: ExpenseInput
): ExpenseBreakdown {
  assertNonNegativeInt('subtotalMinor', expense.subtotalMinor);
  const taxMinor = expense.taxMinor ?? 0;
  const tipMinor = expense.tipMinor ?? 0;
  const discountMinor = expense.discountMinor ?? 0;
  const taxRefundMinor = expense.taxRefundMinor ?? 0;
  const fxFeeBps = expense.fxFeeBps ?? 0;
  const cashbackBps = expense.cashbackBps ?? 0;
  const cashbackFixedBase = expense.cashbackFixedBase ?? 0;
  const cashbackShared = expense.cashbackShared ?? false;
  const taxRefundMode = expense.taxRefundMode ?? 'proportional';

  assertNonNegativeInt('taxMinor', taxMinor);
  assertNonNegativeInt('tipMinor', tipMinor);
  assertNonNegativeInt('discountMinor', discountMinor);
  assertNonNegativeInt('taxRefundMinor', taxRefundMinor);
  assertNonNegativeInt('fxFeeBps', fxFeeBps);
  assertNonNegativeInt('cashbackBps', cashbackBps);
  assertNonNegativeInt('cashbackFixedBase', cashbackFixedBase);

  if (!(expense.fxRate > 0) || !Number.isFinite(expense.fxRate)) {
    throw new Error(`fxRate must be a positive finite number, received ${expense.fxRate}`);
  }

  const grossForeignMinor =
    expense.subtotalMinor + taxMinor + tipMinor - discountMinor;
  if (grossForeignMinor < 0) {
    throw new Error('Discount cannot exceed subtotal + tax + tip');
  }
  const netForeignMinor = grossForeignMinor - taxRefundMinor;
  if (netForeignMinor < 0) {
    throw new Error('Tax refund cannot exceed gross foreign amount');
  }

  let baseBeforeFeeMinor: number;
  let effectiveFxRate = expense.fxRate;
  if (
    expense.actualBaseBeforeFeeMinor !== undefined &&
    expense.actualBaseBeforeFeeMinor !== null
  ) {
    assertNonNegativeInt(
      'actualBaseBeforeFeeMinor',
      expense.actualBaseBeforeFeeMinor
    );
    baseBeforeFeeMinor = expense.actualBaseBeforeFeeMinor;
    if (netForeignMinor > 0) {
      effectiveFxRate = Number(
        (baseBeforeFeeMinor / netForeignMinor).toFixed(4)
      );
    }
  } else {
    baseBeforeFeeMinor = Math.round(netForeignMinor * expense.fxRate);
  }

  let fxFeeBaseMinor: number;
  if (
    expense.actualFxFeeBaseMinor !== undefined &&
    expense.actualFxFeeBaseMinor !== null
  ) {
    assertNonNegativeInt('actualFxFeeBaseMinor', expense.actualFxFeeBaseMinor);
    fxFeeBaseMinor = expense.actualFxFeeBaseMinor;
  } else {
    fxFeeBaseMinor = Math.round((baseBeforeFeeMinor * fxFeeBps) / 10000);
  }

  const cashbackBaseMinor =
    Math.round((baseBeforeFeeMinor * cashbackBps) / 10000) + cashbackFixedBase;

  let finalBaseTotalMinor: number;
  if (
    expense.overrideBaseTotalMinor !== undefined &&
    expense.overrideBaseTotalMinor !== null
  ) {
    assertNonNegativeInt(
      'overrideBaseTotalMinor',
      expense.overrideBaseTotalMinor
    );
    finalBaseTotalMinor = expense.overrideBaseTotalMinor;
  } else {
    const computed =
      baseBeforeFeeMinor +
      fxFeeBaseMinor -
      (cashbackShared ? cashbackBaseMinor : 0);
    finalBaseTotalMinor = Math.max(0, computed);
  }

  let foreignAllocation: Record<string, number> = {};

  if (expense.splitMode === 'equal') {
    const participants = Array.from(new Set(expense.participantIds ?? []));
    if (participants.length === 0) {
      throw new Error('equal split requires at least one participant');
    }
    foreignAllocation = allocateByWeights(
      netForeignMinor,
      participants.map((id) => ({ id, weight: 1 }))
    );
  } else if (expense.splitMode === 'shares') {
    const entries = Object.entries(expense.shares ?? {})
      .filter(([, w]) => w > 0)
      .map(([id, weight]) => ({ id, weight }));
    if (entries.length === 0) {
      throw new Error('shares split requires at least one positive share');
    }
    foreignAllocation = allocateByWeights(netForeignMinor, entries);
  } else if (expense.splitMode === 'exact') {
    const exactMap = expense.exactForeignAmounts ?? {};
    const entries = Object.entries(exactMap);
    if (entries.length === 0) {
      throw new Error('exact split requires participant amounts');
    }
    let sum = 0;
    for (const [id, amt] of entries) {
      assertNonNegativeInt(`exactForeignAmounts[${id}]`, amt);
      sum += amt;
    }
    if (sum !== netForeignMinor) {
      throw new Error(
        `exact split sum (${sum}) must equal netForeignMinor (${netForeignMinor})`
      );
    }
    foreignAllocation = { ...exactMap };
  } else if (expense.splitMode === 'itemized') {
    const items = expense.items ?? [];
    if (items.length === 0) {
      throw new Error('itemized split requires at least one item');
    }
    const itemSubtotalByUser: Record<string, number> = {};
    let itemsSum = 0;

    for (const item of items) {
      assertNonNegativeInt(`item[${item.id}].amountMinor`, item.amountMinor);
      const participants = Array.from(new Set(item.participantIds));
      if (participants.length === 0) {
        throw new Error(`item[${item.id}] requires at least one participant`);
      }
      itemsSum += item.amountMinor;
      const alloc = allocateByWeights(
        item.amountMinor,
        participants.map((id) => ({ id, weight: 1 }))
      );
      for (const [uid, amt] of Object.entries(alloc)) {
        itemSubtotalByUser[uid] = (itemSubtotalByUser[uid] ?? 0) + amt;
      }
    }

    if (itemsSum !== expense.subtotalMinor) {
      throw new Error(
        `Sum of itemized lines (${itemsSum}) must equal subtotalMinor (${expense.subtotalMinor})`
      );
    }

    const userIds = Object.keys(itemSubtotalByUser).sort();
    const proportionalWeights = userIds.map((id) => ({
      id,
      weight: itemSubtotalByUser[id] ?? 0,
    }));

    // Tax + tip - discount allocated proportionally to each member's item subtotal
    const adjustmentForeign = taxMinor + tipMinor - discountMinor;
    const adjustmentAlloc = allocateByWeights(
      adjustmentForeign,
      proportionalWeights
    );

    const grossByUser: Record<string, number> = {};
    for (const uid of userIds) {
      grossByUser[uid] =
        (itemSubtotalByUser[uid] ?? 0) + (adjustmentAlloc[uid] ?? 0);
    }

    // Tax refund allocated either proportionally or equally across participants
    const refundWeights =
      taxRefundMode === 'equal'
        ? userIds.map((id) => ({ id, weight: 1 }))
        : userIds.map((id) => ({ id, weight: Math.max(0, grossByUser[id] ?? 0) }));
    const refundAlloc = allocateByWeights(taxRefundMinor, refundWeights);

    for (const uid of userIds) {
      foreignAllocation[uid] = Math.max(
        0,
        (grossByUser[uid] ?? 0) - (refundAlloc[uid] ?? 0)
      );
    }
  } else {
    throw new Error(`Unsupported splitMode: ${String(expense.splitMode)}`);
  }

  const orderedUsers = Object.keys(foreignAllocation).sort();
  const baseAllocation = allocateByWeights(
    finalBaseTotalMinor,
    orderedUsers.map((id) => ({
      id,
      weight:
        netForeignMinor === 0 ? 1 : (foreignAllocation[id] ?? 0),
    }))
  );

  const splits: ParticipantSplit[] = orderedUsers.map((userId) => ({
    userId,
    owedForeignMinor: foreignAllocation[userId] ?? 0,
    owedBaseMinor: baseAllocation[userId] ?? 0,
  }));

  return {
    expenseId: expense.id,
    grossForeignMinor,
    netForeignMinor,
    effectiveFxRate,
    baseBeforeFeeMinor,
    fxFeeBaseMinor,
    cashbackBaseMinor,
    finalBaseTotalMinor,
    splits,
  };
}

export function calculateTripSettlement(
  expenses: ExpenseInput[],
  members: MemberProfile[],
  options?: {
    mode?: SettlementMode;
    hubUserId?: string;
  }
): TripSettlementResult {
  const mode = options?.mode ?? 'minimal';
  const paidByUser = new Map<string, number>();
  const owedByUser = new Map<string, number>();

  for (const m of members) {
    paidByUser.set(m.id, 0);
    owedByUser.set(m.id, 0);
  }

  let pendingSplitCount = 0;
  let personalCount = 0;
  let totalGroupSpendBase = 0;

  for (const exp of expenses) {
    if (exp.status === 'pending_split') {
      pendingSplitCount += 1;
      continue;
    }
    if (exp.status === 'personal') {
      personalCount += 1;
      continue;
    }
    if (!exp.paidBy) {
      // Settled split without confirmed payer cannot enter group debt yet
      pendingSplitCount += 1;
      continue;
    }

    const breakdown = calculateExpenseBreakdown(exp);
    totalGroupSpendBase += breakdown.finalBaseTotalMinor;

    paidByUser.set(
      exp.paidBy,
      (paidByUser.get(exp.paidBy) ?? 0) + breakdown.finalBaseTotalMinor
    );

    for (const split of breakdown.splits) {
      owedByUser.set(
        split.userId,
        (owedByUser.get(split.userId) ?? 0) + split.owedBaseMinor
      );
    }
  }

  const memberNameMap = new Map(members.map((m) => [m.id, m.displayName]));
  const allUserIds = Array.from(
    new Set([...paidByUser.keys(), ...owedByUser.keys()])
  ).sort();

  const balances: MemberBalance[] = allUserIds.map((userId) => {
    const totalPaidBase = paidByUser.get(userId) ?? 0;
    const totalOwedBase = owedByUser.get(userId) ?? 0;
    return {
      userId,
      displayName: memberNameMap.get(userId) ?? userId,
      totalPaidBase,
      totalOwedBase,
      netBalanceBase: totalPaidBase - totalOwedBase,
    };
  });

  const netSum = balances.reduce((acc, b) => acc + b.netBalanceBase, 0);
  if (netSum !== 0) {
    throw new Error(`Ledger imbalance detected: sum(netBalances) = ${netSum}`);
  }

  const transfers: SettlementTransfer[] = [];

  if (mode === 'single_hub') {
    const hubUserId = options?.hubUserId;
    if (!hubUserId) {
      throw new Error('single_hub settlement mode requires hubUserId');
    }
    for (const b of balances) {
      if (b.userId === hubUserId || b.netBalanceBase === 0) continue;
      if (b.netBalanceBase < 0) {
        transfers.push({
          fromUserId: b.userId,
          toUserId: hubUserId,
          amountBaseMinor: -b.netBalanceBase,
        });
      } else {
        transfers.push({
          fromUserId: hubUserId,
          toUserId: b.userId,
          amountBaseMinor: b.netBalanceBase,
        });
      }
    }
  } else {
    const creditors = balances
      .filter((b) => b.netBalanceBase > 0)
      .map((b) => ({ userId: b.userId, amount: b.netBalanceBase }));
    const debtors = balances
      .filter((b) => b.netBalanceBase < 0)
      .map((b) => ({ userId: b.userId, amount: -b.netBalanceBase }));

    while (creditors.length > 0 && debtors.length > 0) {
      creditors.sort(
        (a, b) => b.amount - a.amount || a.userId.localeCompare(b.userId)
      );
      debtors.sort(
        (a, b) => b.amount - a.amount || a.userId.localeCompare(b.userId)
      );

      const creditor = creditors[0]!;
      const debtor = debtors[0]!;
      const transferAmount = Math.min(creditor.amount, debtor.amount);

      transfers.push({
        fromUserId: debtor.userId,
        toUserId: creditor.userId,
        amountBaseMinor: transferAmount,
      });

      creditor.amount -= transferAmount;
      debtor.amount -= transferAmount;

      if (creditor.amount === 0) creditors.shift();
      if (debtor.amount === 0) debtors.shift();
    }
  }

  return {
    balances,
    transfers,
    pendingSplitCount,
    personalCount,
    totalGroupSpendBase,
  };
}

/**
 * Exports a user's personal share of trip expenses & remaining settlements
 * in `trip_export_v1` JSON format (compatible with Scriptable tracker;
 * kept behind an adapter so future ledger schema fields can be mapped cleanly).
 */
export function exportToTripExportV1(params: {
  batchId: string;
  tripName: string;
  defaultPayment?: string;
  settlementDate: string;
  targetUserId: string;
  members: MemberProfile[];
  expenses: ExpenseInput[];
  settlementMode?: SettlementMode;
  hubUserId?: string;
}): TripExportV1Payload {
  const memberNameMap = new Map(
    params.members.map((m) => [m.id, m.displayName])
  );

  const records: TripExportV1Record[] = [];
  for (const exp of params.expenses) {
    if (exp.status === 'pending_split') continue;
    if (exp.status === 'personal' && exp.createdBy !== params.targetUserId) {
      continue;
    }

    const breakdown = calculateExpenseBreakdown(exp);
    const mySplit = breakdown.splits.find(
      (s) => s.userId === params.targetUserId
    );
    if (!mySplit || mySplit.owedBaseMinor === 0) continue;

    const feeSuffix =
      (exp.fxFeeBps ?? 0) > 0
        ? `（含手續費 ${((exp.fxFeeBps ?? 0) / 100).toFixed(1)}%）`
        : '';
    const currencyPrefix =
      exp.currency === 'JPY'
        ? '¥'
        : exp.currency === 'KRW'
          ? '₩'
          : `${exp.currency} `;
    const noteParts = [
      `我的份額 ${currencyPrefix}${mySplit.owedForeignMinor.toLocaleString('en-US')}${feeSuffix}`,
    ];
    if (exp.note) noteParts.push(exp.note);

    records.push({
      extId: exp.id,
      date: exp.spentAt,
      category: exp.category ?? '旅遊',
      item: exp.title,
      amount: mySplit.owedBaseMinor,
      note: noteParts.join('｜'),
    });
  }

  const settlementResult = calculateTripSettlement(
    params.expenses,
    params.members,
    {
      mode: params.settlementMode,
      hubUserId: params.hubUserId,
    }
  );

  const settlements: TripExportV1Settlement[] = [];
  for (const t of settlementResult.transfers) {
    if (t.fromUserId === params.targetUserId) {
      settlements.push({
        type: 'debt',
        name: memberNameMap.get(t.toUserId) ?? t.toUserId,
        amount: t.amountBaseMinor,
        date: params.settlementDate,
        note: `${params.tripName}結算`,
      });
    } else if (t.toUserId === params.targetUserId) {
      settlements.push({
        type: 'receivable',
        name: memberNameMap.get(t.fromUserId) ?? t.fromUserId,
        amount: t.amountBaseMinor,
        date: params.settlementDate,
        note: `${params.tripName}結算`,
      });
    }
  }

  return {
    format: 'trip_export_v1',
    batchId: params.batchId,
    tripName: params.tripName,
    defaultPayment: params.defaultPayment ?? '旅遊結算',
    records,
    settlements,
  };
}

/**
 * Escapes CSV cell value with RFC 4180 quoting and CSV Formula Injection guard.
 */
export function escapeCsvCell(raw: string | number): string {
  let str = String(raw);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportTripToCsv(params: {
  tripName: string;
  targetUserId: string;
  members: MemberProfile[];
  expenses: ExpenseInput[];
}): string {
  const memberNameMap = new Map(
    params.members.map((m) => [m.id, m.displayName])
  );
  const headers = [
    '日期',
    '行程',
    '狀態',
    '分類',
    '品項',
    '原幣別',
    '原幣實付',
    '匯率',
    '手續費(%)',
    '台幣總額',
    '付款人',
    '本人應付(台幣)',
    '備註',
  ];

  const rows: string[] = [headers.map(escapeCsvCell).join(',')];

  for (const exp of params.expenses) {
    if (exp.status === 'personal' && exp.createdBy !== params.targetUserId) {
      continue;
    }
    const breakdown =
      exp.status === 'pending_split' ? null : calculateExpenseBreakdown(exp);
    const mySplit = breakdown?.splits.find(
      (s) => s.userId === params.targetUserId
    );
    const netForeign =
      exp.subtotalMinor +
      (exp.taxMinor ?? 0) +
      (exp.tipMinor ?? 0) -
      (exp.discountMinor ?? 0) -
      (exp.taxRefundMinor ?? 0);

    const cells = [
      exp.spentAt,
      params.tripName,
      exp.status,
      exp.category ?? '旅遊',
      exp.title,
      exp.currency,
      netForeign,
      exp.fxRate,
      ((exp.fxFeeBps ?? 0) / 100).toFixed(2),
      breakdown?.finalBaseTotalMinor ?? '',
      exp.paidBy ? (memberNameMap.get(exp.paidBy) ?? exp.paidBy) : '待確認',
      mySplit?.owedBaseMinor ?? 0,
      exp.note ?? '',
    ];
    rows.push(cells.map(escapeCsvCell).join(','));
  }

  // UTF-8 BOM for clean Excel CJK display
  return `\uFEFF${rows.join('\r\n')}\r\n`;
}
