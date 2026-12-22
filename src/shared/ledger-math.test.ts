import { describe, expect, it } from 'vitest';
import {
  allocateByWeights,
  calculateExpenseBreakdown,
  calculateTripSettlement,
  escapeCsvCell,
  exportToTripExportV1,
  exportTripToCsv,
  type ExpenseInput,
  type MemberProfile,
} from './ledger-math';

const FAMILY: MemberProfile[] = [
  { id: 'u1', displayName: '我' },
  { id: 'u2', displayName: '爸爸' },
  { id: 'u3', displayName: '媽媽' },
  { id: 'u4', displayName: '妹妹' },
  { id: 'u5', displayName: '弟弟' },
  { id: 'u6', displayName: '阿嬤' },
];

describe('allocateByWeights (Largest Remainder Method)', () => {
  it('distributes uneven totals with exact integer sum', () => {
    const res = allocateByWeights(1000, [
      { id: 'a', weight: 1 },
      { id: 'b', weight: 1 },
      { id: 'c', weight: 1 },
    ]);
    expect(res).toEqual({ a: 334, b: 333, c: 333 });
    expect(Object.values(res).reduce((a, b) => a + b, 0)).toBe(1000);
  });

  it('handles negative adjustments accurately', () => {
    const res = allocateByWeights(-100, [
      { id: 'a', weight: 1 },
      { id: 'b', weight: 2 },
    ]);
    expect(res).toEqual({ a: -33, b: -67 });
    expect(Object.values(res).reduce((a, b) => a + b, 0)).toBe(-100);
  });
});

describe('calculateExpenseBreakdown', () => {
  it('calculates JPY + FX rate + 1.5% overseas fee and supports later edit', () => {
    const initial: ExpenseInput = {
      id: 'exp-1',
      title: '一蘭拉麵',
      spentAt: '2027-05-10',
      status: 'settled_split',
      createdBy: 'u1',
      paidBy: 'u1',
      currency: 'JPY',
      subtotalMinor: 10000,
      fxRate: 0.215,
      fxFeeBps: 150, // 1.5%
      splitMode: 'equal',
      participantIds: ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'],
    };

    const first = calculateExpenseBreakdown(initial);
    // 10000 * 0.215 = 2150; 1.5% fee = 32; total = 2182
    expect(first.baseBeforeFeeMinor).toBe(2150);
    expect(first.fxFeeBaseMinor).toBe(32);
    expect(first.finalBaseTotalMinor).toBe(2182);
    expect(
      first.splits.reduce((acc, s) => acc + s.owedBaseMinor, 0)
    ).toBe(2182);

    // Later edited after actual credit card statement arrives (rate 0.211, cash/no fee 0%)
    const edited = calculateExpenseBreakdown({
      ...initial,
      fxRate: 0.211,
      fxFeeBps: 0,
    });
    expect(edited.finalBaseTotalMinor).toBe(2110);
    expect(
      edited.splits.reduce((acc, s) => acc + s.owedBaseMinor, 0)
    ).toBe(2110);

    // Or directly entering exact TWD principal, NT$ fee & NT$ cashback from card statement
    const fromBill = calculateExpenseBreakdown({
      ...initial,
      actualBaseBeforeFeeMinor: 2115,
      actualFxFeeBaseMinor: 32,
      cashbackBps: 0,
      cashbackFixedBase: 64,
      cashbackShared: true,
    });
    expect(fromBill.effectiveFxRate).toBe(0.2115);
    expect(fromBill.baseBeforeFeeMinor).toBe(2115);
    expect(fromBill.fxFeeBaseMinor).toBe(32);
    expect(fromBill.cashbackBaseMinor).toBe(64);
    expect(fromBill.finalBaseTotalMinor).toBe(2083);
    expect(
      fromBill.splits.reduce((acc, s) => acc + s.owedBaseMinor, 0)
    ).toBe(2083);

    // Or directly overriding exact TWD amount from statement
    const overridden = calculateExpenseBreakdown({
      ...initial,
      overrideBaseTotalMinor: 2145,
    });
    expect(overridden.finalBaseTotalMinor).toBe(2145);
    expect(
      overridden.splits.reduce((acc, s) => acc + s.owedBaseMinor, 0)
    ).toBe(2145);
  });

  it('allocates itemized orders, proportional tax, and proportional tax refund', () => {
    const exp: ExpenseInput = {
      id: 'exp-donki',
      title: '唐吉訶德採買',
      spentAt: '2027-05-11',
      status: 'settled_split',
      createdBy: 'u2',
      paidBy: 'u1',
      currency: 'JPY',
      subtotalMinor: 10000,
      taxMinor: 1000,
      discountMinor: 0,
      taxRefundMinor: 1000,
      taxRefundMode: 'proportional',
      fxRate: 0.22,
      fxFeeBps: 150,
      splitMode: 'itemized',
      items: [
        { id: 'i1', label: '藥妝', amountMinor: 6000, participantIds: ['u3'] },
        {
          id: 'i2',
          label: '伴手禮',
          amountMinor: 4000,
          participantIds: ['u1', 'u4'],
        },
      ],
    };

    const res = calculateExpenseBreakdown(exp);
    expect(res.grossForeignMinor).toBe(11000);
    expect(res.netForeignMinor).toBe(10000);
    const byUser = Object.fromEntries(
      res.splits.map((s) => [s.userId, s.owedForeignMinor])
    );
    expect(byUser).toEqual({ u1: 2000, u3: 6000, u4: 2000 });
    expect(
      res.splits.reduce((acc, s) => acc + s.owedBaseMinor, 0)
    ).toBe(res.finalBaseTotalMinor);
  });
});

describe('calculateTripSettlement', () => {
  it('excludes pending_split and personal expenses and guarantees zero-sum settlement', () => {
    const expenses: ExpenseInput[] = [
      {
        id: 'e1',
        title: '居酒屋晚餐',
        spentAt: '2027-05-10',
        status: 'settled_split',
        createdBy: 'u1',
        paidBy: 'u1',
        currency: 'JPY',
        subtotalMinor: 12000,
        fxRate: 0.2,
        fxFeeBps: 0,
        splitMode: 'equal',
        participantIds: ['u1', 'u2', 'u3'],
      },
      {
        id: 'e2',
        title: '甜點（u2 代墊給 u1、u2）',
        spentAt: '2027-05-10',
        status: 'settled_split',
        createdBy: 'u2',
        paidBy: 'u2',
        currency: 'JPY',
        subtotalMinor: 4000,
        fxRate: 0.2,
        fxFeeBps: 0,
        splitMode: 'equal',
        participantIds: ['u1', 'u2'],
      },
      {
        id: 'e3',
        title: '待回飯店再分的藥妝',
        spentAt: '2027-05-11',
        status: 'pending_split',
        createdBy: 'u1',
        paidBy: 'u1',
        currency: 'JPY',
        subtotalMinor: 30000,
        fxRate: 0.2,
        splitMode: 'equal',
        participantIds: ['u1', 'u2'],
      },
      {
        id: 'e4',
        title: '個人私帳耳機',
        spentAt: '2027-05-11',
        status: 'personal',
        visibility: 'private',
        createdBy: 'u1',
        paidBy: 'u1',
        currency: 'JPY',
        subtotalMinor: 25000,
        fxRate: 0.2,
        splitMode: 'equal',
        participantIds: ['u1'],
      },
    ];

    const res = calculateTripSettlement(expenses, FAMILY.slice(0, 3));
    expect(res.pendingSplitCount).toBe(1);
    expect(res.personalCount).toBe(1);
    expect(res.totalGroupSpendBase).toBe(3200);

    // u1 paid 2400, owes 800+400 = 1200 -> +1200
    // u2 paid 800, owes 800+400 = 1200 -> -400
    // u3 paid 0, owes 800 -> -800
    const netSum = res.balances.reduce((acc, b) => acc + b.netBalanceBase, 0);
    expect(netSum).toBe(0);
    expect(res.transfers).toEqual([
      { fromUserId: 'u3', toUserId: 'u1', amountBaseMinor: 800 },
      { fromUserId: 'u2', toUserId: 'u1', amountBaseMinor: 400 },
    ]);
  });

  it('supports single_hub settlement mode', () => {
    const expenses: ExpenseInput[] = [
      {
        id: 'e1',
        title: '門票',
        spentAt: '2027-05-10',
        status: 'settled_split',
        createdBy: 'u2',
        paidBy: 'u2',
        currency: 'JPY',
        subtotalMinor: 15000,
        fxRate: 0.2,
        splitMode: 'equal',
        participantIds: ['u1', 'u2', 'u3'],
      },
    ];

    const res = calculateTripSettlement(expenses, FAMILY.slice(0, 3), {
      mode: 'single_hub',
      hubUserId: 'u1',
    });
    // u2 net +2000, u3 net -1000, u1 (hub) net -1000
    expect(res.transfers).toEqual([
      { fromUserId: 'u1', toUserId: 'u2', amountBaseMinor: 2000 },
      { fromUserId: 'u3', toUserId: 'u1', amountBaseMinor: 1000 },
    ]);
  });
});

describe('Exporters (trip_export_v1 & CSV safety)', () => {
  it('generates trip_export_v1 JSON matching Scriptable format', () => {
    const expenses: ExpenseInput[] = [
      {
        id: 'e01',
        title: '一蘭拉麵',
        spentAt: '2027-05-10',
        status: 'settled_split',
        createdBy: 'u1',
        paidBy: 'u2',
        currency: 'JPY',
        subtotalMinor: 3000,
        fxRate: 0.2,
        fxFeeBps: 150,
        splitMode: 'equal',
        participantIds: ['u1', 'u2'],
      },
    ];

    const payload = exportToTripExportV1({
      batchId: 'japan_202705',
      tripName: '2027 日本家族旅',
      settlementDate: '2027-05-15',
      targetUserId: 'u1',
      members: FAMILY.slice(0, 2),
      expenses,
    });

    expect(payload.format).toBe('trip_export_v1');
    expect(payload.records).toHaveLength(1);
    expect(payload.records[0]?.extId).toBe('e01');
    expect(payload.records[0]?.category).toBe('旅遊');
    expect(payload.records[0]?.amount).toBe(305);
    expect(payload.settlements).toEqual([
      {
        type: 'debt',
        name: '爸爸',
        amount: 305,
        date: '2027-05-15',
        note: '2027 日本家族旅結算',
      },
    ]);
  });

  it('guards against CSV formula injection and includes UTF-8 BOM', () => {
    expect(escapeCsvCell('=CMD()')).toBe("'=CMD()");
    expect(escapeCsvCell('+1+1')).toBe("'+1+1");
    expect(escapeCsvCell('普通,品項')).toBe('"普通,品項"');

    const csv = exportTripToCsv({
      tripName: '2027 日本家族旅',
      targetUserId: 'u1',
      members: FAMILY.slice(0, 2),
      expenses: [
        {
          id: 'e1',
          title: '=HYPERLINK("evil")',
          spentAt: '2027-05-10',
          status: 'settled_split',
          createdBy: 'u1',
          paidBy: 'u1',
          currency: 'JPY',
          subtotalMinor: 1000,
          fxRate: 0.2,
          splitMode: 'equal',
          participantIds: ['u1'],
        },
      ],
    });
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""evil"")"`);
  });
});
