import { describe, expect, it } from 'vitest';
import {
  allocateByWeights,
  allocateByWeightsWithCaps,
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

  it('eliminates IEEE-754 remainder tie-breaking drift for exact integer weights', () => {
    // True exact remainders for 100 across weights (1, 1, 4) are all 2/3.
    // Floating-point subtraction 400/6 - 66 slightly exceeds 100/6 - 16 due to ULP loss;
    // exact BigInt Euclidean division preserves lexicographical tie-breaking (a, b win).
    const res = allocateByWeights(100, [
      { id: 'a', weight: 1 },
      { id: 'b', weight: 1 },
      { id: 'c', weight: 4 },
    ]);
    expect(res).toEqual({ a: 17, b: 17, c: 66 });
    expect(Object.values(res).reduce((a, b) => a + b, 0)).toBe(100);
  });

  it('performs exact capped water-filling without incremental drift', () => {
    const res = allocateByWeightsWithCaps(302, [
      { id: 'a', weight: 1, cap: 100 },
      { id: 'b', weight: 1, cap: 1000 },
      { id: 'c', weight: 1, cap: 1000 },
    ]);
    // After capping a at 100, remaining 202 splits evenly across b and c (101, 101).
    expect(res).toEqual({ a: 100, b: 101, c: 101 });
    expect(Object.values(res).reduce((a, b) => a + b, 0)).toBe(302);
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

  it('deducts foreign tax refund and adds fee proportionally when actual billed TWD is provided', () => {
    const exp: ExpenseInput = {
      id: 'exp-kr-olive',
      title: 'Olive Young',
      spentAt: '2027-05-12',
      status: 'settled_split',
      createdBy: 'u1',
      paidBy: 'u1',
      currency: 'KRW',
      subtotalMinor: 100000,
      taxRefundMinor: 10000,
      fxRate: 0.023,
      actualBaseBeforeFeeMinor: 2400,
      actualFxFeeBaseMinor: 36,
      cashbackFixedBase: 72,
      cashbackShared: true,
      splitMode: 'itemized',
      items: [
        { id: 'i1', label: '保養品', amountMinor: 75000, participantIds: ['u3'] },
        { id: 'i2', label: '面膜', amountMinor: 25000, participantIds: ['u4'] },
      ],
    };

    const res = calculateExpenseBreakdown(exp);
    expect(res.grossForeignMinor).toBe(100000);
    expect(res.netForeignMinor).toBe(90000);
    expect(res.effectiveFxRate).toBe(0.024);
    expect(res.finalBaseTotalMinor).toBe(2124);
    const byUserBase = Object.fromEntries(
      res.splits.map((s) => [s.userId, s.owedBaseMinor])
    );
    expect(byUserBase).toEqual({ u3: 1593, u4: 531 });
  });

  it('records includedTaxMinor as informational without double-counting into total', () => {
    const res = calculateExpenseBreakdown({
      id: 'exp-included-tax',
      title: '釜山烤肉',
      spentAt: '2027-05-12',
      status: 'settled_split',
      createdBy: 'u1',
      paidBy: 'u1',
      currency: 'KRW',
      subtotalMinor: 110000,
      includedTaxMinor: 10000,
      taxMinor: 0,
      fxRate: 0.023,
      fxFeeBps: 0,
      splitMode: 'equal',
      participantIds: ['u1', 'u2'],
    });
    expect(res.grossForeignMinor).toBe(110000);
    expect(res.netForeignMinor).toBe(110000);
    expect(res.finalBaseTotalMinor).toBe(2530);
  });

  it('conserves exact foreign and base sums for itemized + equal tax refund with asymmetric items', () => {
    const res = calculateExpenseBreakdown({
      id: 'exp-asym-equal-refund',
      title: 'Bic Camera 免稅採買',
      spentAt: '2027-05-13',
      status: 'settled_split',
      createdBy: 'u1',
      paidBy: 'u1',
      currency: 'JPY',
      subtotalMinor: 10000,
      taxMinor: 0,
      taxRefundMinor: 900,
      taxRefundMode: 'equal',
      fxRate: 0.215,
      fxFeeBps: 150,
      splitMode: 'itemized',
      items: [
        { id: 'i1', label: '電池', amountMinor: 100, participantIds: ['u1'] },
        { id: 'i2', label: '吹風機', amountMinor: 9900, participantIds: ['u2'] },
      ],
    });

    expect(res.grossForeignMinor).toBe(10000);
    expect(res.netForeignMinor).toBe(9100);
    const foreignByUser = Object.fromEntries(
      res.splits.map((s) => [s.userId, s.owedForeignMinor])
    );
    // u1 is capped at 100 refund (owes 0), remaining 800 refund goes to u2 (9900 - 800 = 9100)
    expect(foreignByUser).toEqual({ u1: 0, u2: 9100 });
    expect(res.splits.every((s) => s.owedForeignMinor >= 0)).toBe(true);
    expect(
      res.splits.reduce((acc, s) => acc + s.owedForeignMinor, 0)
    ).toBe(res.netForeignMinor);
    expect(
      res.splits.reduce((acc, s) => acc + s.owedBaseMinor, 0)
    ).toBe(res.finalBaseTotalMinor);
  });

  it('handles multi-round cascading capped water-filling for itemized + equal tax refund', () => {
    const res = calculateExpenseBreakdown({
      id: 'exp-cascade-equal-refund',
      title: '百貨免稅大採買',
      spentAt: '2027-05-13',
      status: 'settled_split',
      createdBy: 'u1',
      paidBy: 'u1',
      currency: 'JPY',
      subtotalMinor: 10000,
      taxRefundMinor: 901,
      taxRefundMode: 'equal',
      fxRate: 0.21,
      fxFeeBps: 0,
      splitMode: 'itemized',
      items: [
        { id: 'i1', label: '貼紙', amountMinor: 100, participantIds: ['u1'] },
        { id: 'i2', label: '護唇膏', amountMinor: 350, participantIds: ['u2'] },
        { id: 'i3', label: '外套', amountMinor: 4550, participantIds: ['u3'] },
        { id: 'i4', label: '包包', amountMinor: 5000, participantIds: ['u4'] },
      ],
    });

    // Iter 1: 901 / 4 -> (226, 225, 225, 225) -> u1 capped at 100, remaining 801
    // Iter 2: 801 / 3 -> (267, 267, 267) -> none overflow!
    // Wait: check exact values: u2 has 350 >= 267, so u2 is NOT capped!
    // Let's also verify a 2-round cascade where u2 IS capped in Iter 2:
    expect(res.netForeignMinor).toBe(9099);
    expect(res.splits.every((s) => s.owedForeignMinor >= 0)).toBe(true);
    expect(
      res.splits.reduce((acc, s) => acc + s.owedForeignMinor, 0)
    ).toBe(9099);
    expect(
      res.splits.reduce((acc, s) => acc + s.owedBaseMinor, 0)
    ).toBe(res.finalBaseTotalMinor);

    // True 2-round cascade: u1=100, u2=350, u3=4550, u4=5000, refund=1101
    // Iter 1: 1101/4 -> (276, 275, 275, 275): only u1 overflows (>100); rem = 1001
    // Iter 2: 1001/3 -> (334, 334, 333): u2=350 still >= 334; use refund=1161:
    // Iter 1: 1161/4 -> (291, 290, 290, 290): ONLY u1 overflows (>100); rem = 1061
    // Iter 2: 1061/3 -> (354, 354, 353): NOW u2 overflows (>350); rem = 711
    // Iter 3: 711/2 -> (356, 355): u3 & u4 uncapped -> refund = (100, 350, 356, 355)
    const cascade = calculateExpenseBreakdown({
      id: 'exp-cascade-2round',
      title: '百貨免稅二階段水填充',
      spentAt: '2027-05-13',
      status: 'settled_split',
      createdBy: 'u1',
      paidBy: 'u1',
      currency: 'JPY',
      subtotalMinor: 10000,
      taxRefundMinor: 1161,
      taxRefundMode: 'equal',
      fxRate: 0.21,
      fxFeeBps: 0,
      splitMode: 'itemized',
      items: [
        { id: 'i1', label: '貼紙', amountMinor: 100, participantIds: ['u1'] },
        { id: 'i2', label: '護唇膏', amountMinor: 350, participantIds: ['u2'] },
        { id: 'i3', label: '外套', amountMinor: 4550, participantIds: ['u3'] },
        { id: 'i4', label: '包包', amountMinor: 5000, participantIds: ['u4'] },
      ],
    });
    const cascadeForeign = Object.fromEntries(
      cascade.splits.map((s) => [s.userId, s.owedForeignMinor])
    );
    expect(cascadeForeign).toEqual({
      u1: 0,
      u2: 0,
      u3: 4550 - 356,
      u4: 5000 - 355,
    });
    expect(
      cascade.splits.reduce((acc, s) => acc + s.owedForeignMinor, 0)
    ).toBe(cascade.netForeignMinor);
    expect(
      cascade.splits.reduce((acc, s) => acc + s.owedBaseMinor, 0)
    ).toBe(cascade.finalBaseTotalMinor);
  });

  it('allocates itemized expenses with subtotalMinor = 0 and positive tax/tip cleanly', () => {
    const res = calculateExpenseBreakdown({
      id: 'exp-zero-subtotal-tip',
      title: '招待甜點加服務費與稅金',
      spentAt: '2027-05-14',
      status: 'settled_split',
      createdBy: 'u1',
      paidBy: 'u1',
      currency: 'JPY',
      subtotalMinor: 0,
      taxMinor: 100,
      tipMinor: 400,
      fxRate: 0.2,
      fxFeeBps: 0,
      splitMode: 'itemized',
      items: [
        { id: 'i1', label: '招待茶點', amountMinor: 0, participantIds: ['u1'] },
        {
          id: 'i2',
          label: '招待布丁',
          amountMinor: 0,
          participantIds: ['u2', 'u3'],
        },
      ],
    });

    expect(res.grossForeignMinor).toBe(500);
    expect(res.netForeignMinor).toBe(500);
    expect(res.finalBaseTotalMinor).toBe(100);
    const foreignByUser = Object.fromEntries(
      res.splits.map((s) => [s.userId, s.owedForeignMinor])
    );
    expect(foreignByUser).toEqual({ u1: 167, u2: 167, u3: 166 });
    expect(
      res.splits.reduce((acc, s) => acc + s.owedForeignMinor, 0)
    ).toBe(500);
    expect(
      res.splits.reduce((acc, s) => acc + s.owedBaseMinor, 0)
    ).toBe(100);
  });

  it('handles full-order discounts cleanly without negative gross shares in itemized mode', () => {
    const res = calculateExpenseBreakdown({
      id: 'exp-full-discount',
      title: '點數全額折抵',
      spentAt: '2027-05-14',
      status: 'settled_split',
      createdBy: 'u1',
      paidBy: 'u1',
      currency: 'JPY',
      subtotalMinor: 1000,
      discountMinor: 1000,
      fxRate: 0.2,
      splitMode: 'itemized',
      items: [
        { id: 'i1', label: '飲品', amountMinor: 333, participantIds: ['u1'] },
        { id: 'i2', label: '零食', amountMinor: 667, participantIds: ['u2'] },
      ],
    });

    expect(res.grossForeignMinor).toBe(0);
    expect(res.netForeignMinor).toBe(0);
    expect(res.finalBaseTotalMinor).toBe(0);
    expect(res.splits).toEqual([
      { userId: 'u1', owedForeignMinor: 0, owedBaseMinor: 0 },
      { userId: 'u2', owedForeignMinor: 0, owedBaseMinor: 0 },
    ]);
  });

  it('reconciles combined card bill, foreign & TWD tax refunds, shared vs payer-kept cashback', () => {
    const baseInput: ExpenseInput = {
      id: 'exp-combined-fx',
      title: '百貨精品＋雙重退稅',
      spentAt: '2027-05-14',
      status: 'settled_split',
      createdBy: 'u1',
      paidBy: 'u1',
      currency: 'JPY',
      subtotalMinor: 50000,
      taxMinor: 5000,
      discountMinor: 5000, // gross = 50000
      taxRefundMinor: 5000, // net = 45000
      taxRefundBaseMinor: 120, // additional direct TWD refund
      fxRate: 0.21,
      actualBaseBeforeFeeMinor: 10800, // effectiveFxRate = 10800/50000 = 0.216, foreignRefundBase = round(10800*5000/50000) = 1080
      fxFeeBps: 150, // round(10800 * 150 / 10000) = 162
      cashbackBps: 300, // round(10800 * 300 / 10000) = 324
      cashbackFixedBase: 50, // total cashback = 374
      cashbackShared: true,
      splitMode: 'shares',
      shares: { u1: 2, u2: 3, u3: 5 },
    };

    const sharedRes = calculateExpenseBreakdown(baseInput);
    expect(sharedRes.grossForeignMinor).toBe(50000);
    expect(sharedRes.netForeignMinor).toBe(45000);
    expect(sharedRes.effectiveFxRate).toBe(0.216);
    expect(sharedRes.fxFeeBaseMinor).toBe(162);
    expect(sharedRes.cashbackBaseMinor).toBe(374);
    // 10800 + 162 - 1080 - 120 - 374 = 9388
    expect(sharedRes.finalBaseTotalMinor).toBe(9388);
    expect(
      sharedRes.splits.reduce((acc, s) => acc + s.owedForeignMinor, 0)
    ).toBe(45000);
    expect(
      sharedRes.splits.reduce((acc, s) => acc + s.owedBaseMinor, 0)
    ).toBe(9388);

    // When cashbackShared = false, payer keeps the 374 TWD cashback
    const keptRes = calculateExpenseBreakdown({
      ...baseInput,
      cashbackShared: false,
    });
    expect(keptRes.cashbackBaseMinor).toBe(374);
    expect(keptRes.finalBaseTotalMinor).toBe(9388 + 374);
    expect(
      keptRes.splits.reduce((acc, s) => acc + s.owedBaseMinor, 0)
    ).toBe(keptRes.finalBaseTotalMinor);
  });

  it('satisfies exact non-negativity and conservation theorems across 200 randomized asymmetric itemized cases', () => {
    // Deterministic LCG PRNG for reproducible exhaustive verification
    let seed = 20270510;
    const nextInt = (maxInclusive: number): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return maxInclusive === 0 ? 0 : seed % (maxInclusive + 1);
    };

    const userPool = FAMILY.map((m) => m.id);
    for (let t = 0; t < 200; t += 1) {
      const itemCount = 1 + nextInt(5);
      const forceZeroSubtotal = t % 20 === 0;
      const items = Array.from({ length: itemCount }, (_, idx) => {
        const pCount = 1 + nextInt(userPool.length - 1);
        const participants = Array.from(
          new Set(
            Array.from(
              { length: pCount },
              () => userPool[nextInt(userPool.length - 1)]!
            )
          )
        );
        const amountMinor = forceZeroSubtotal
          ? 0
          : idx === 0
            ? nextInt(150) // deliberately create tiny items alongside large ones
            : nextInt(15000);
        return {
          id: `item-${t}-${idx}`,
          label: `Item ${idx}`,
          amountMinor,
          participantIds: participants,
        };
      });

      const subtotalMinor = items.reduce((acc, it) => acc + it.amountMinor, 0);
      const taxMinor = nextInt(2000);
      const tipMinor = nextInt(1500);
      const maxDiscount = subtotalMinor + taxMinor + tipMinor;
      const discountMinor = nextInt(maxDiscount);
      const gross = subtotalMinor + taxMinor + tipMinor - discountMinor;
      const taxRefundMinor = nextInt(gross);
      const taxRefundMode = t % 2 === 0 ? 'equal' : 'proportional';
      const useStatement = t % 3 === 0;

      const res = calculateExpenseBreakdown({
        id: `fuzz-${t}`,
        title: `Fuzz ${t}`,
        spentAt: '2027-05-15',
        status: 'settled_split',
        createdBy: 'u1',
        paidBy: 'u1',
        currency: 'JPY',
        subtotalMinor,
        taxMinor,
        tipMinor,
        discountMinor,
        taxRefundMinor,
        taxRefundBaseMinor: nextInt(200),
        taxRefundMode,
        fxRate: 0.215,
        fxFeeBps: 150,
        cashbackBps: 300,
        cashbackFixedBase: nextInt(50),
        cashbackShared: t % 4 === 0,
        actualBaseBeforeFeeMinor: useStatement ? nextInt(5000) : null,
        splitMode: 'itemized',
        items,
      });

      expect(res.grossForeignMinor).toBe(gross);
      expect(res.netForeignMinor).toBe(gross - taxRefundMinor);
      for (const s of res.splits) {
        expect(Number.isInteger(s.owedForeignMinor)).toBe(true);
        expect(Number.isInteger(s.owedBaseMinor)).toBe(true);
        expect(s.owedForeignMinor).toBeGreaterThanOrEqual(0);
        expect(s.owedBaseMinor).toBeGreaterThanOrEqual(0);
      }
      expect(
        res.splits.reduce((acc, s) => acc + s.owedForeignMinor, 0)
      ).toBe(res.netForeignMinor);
      expect(
        res.splits.reduce((acc, s) => acc + s.owedBaseMinor, 0)
      ).toBe(res.finalBaseTotalMinor);
    }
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

  it('deducts upfront prepayments from settlement without inflating group spend', () => {
    const expenses: ExpenseInput[] = [
      {
        id: 'e-flight',
        title: '機票與飯店',
        spentAt: '2027-05-01',
        status: 'settled_split',
        createdBy: 'u1',
        paidBy: 'u1',
        currency: 'TWD',
        subtotalMinor: 60000,
        fxRate: 1,
        fxFeeBps: 0,
        splitMode: 'equal',
        participantIds: ['u1', 'u2', 'u3'],
      },
    ];
    const res = calculateTripSettlement(expenses, FAMILY.slice(0, 3), {
      prepayments: [
        {
          id: 'p1',
          fromUserId: 'u2',
          toUserId: 'u1',
          amountBaseMinor: 15000,
          note: '機票預付',
        },
        {
          id: 'p2',
          fromUserId: 'u3',
          toUserId: 'u1',
          amountBaseMinor: 20000,
          note: '機票飯店預付',
        },
      ],
    });
    expect(res.totalGroupSpendBase).toBe(60000);
    const netSum = res.balances.reduce((acc, b) => acc + b.netBalanceBase, 0);
    expect(netSum).toBe(0);
    expect(res.transfers).toEqual([
      { fromUserId: 'u2', toUserId: 'u1', amountBaseMinor: 5000 },
    ]);
  });

  it('conserves zero-sum balances and settles every creditor & debtor to 0 across all split modes and prepayments', () => {
    const expenses: ExpenseInput[] = [
      // 1. Card bill override + foreign tax refund + TWD refund + shared cashback + shares
      {
        id: 'm1',
        title: '百貨免稅採買',
        spentAt: '2027-05-10',
        status: 'settled_split',
        createdBy: 'u1',
        paidBy: 'u1',
        currency: 'JPY',
        subtotalMinor: 40000,
        taxMinor: 4000,
        discountMinor: 4000,
        taxRefundMinor: 4000,
        taxRefundBaseMinor: 80,
        fxRate: 0.21,
        actualBaseBeforeFeeMinor: 8600,
        fxFeeBps: 150,
        cashbackBps: 250,
        cashbackFixedBase: 30,
        cashbackShared: true,
        splitMode: 'shares',
        shares: { u1: 1, u2: 2, u3: 2, u4: 1 },
      },
      // 2. Itemized + equal tax refund (asymmetric water-filling) + payer-kept cashback
      {
        id: 'm2',
        title: '藥妝與電器',
        spentAt: '2027-05-11',
        status: 'settled_split',
        createdBy: 'u2',
        paidBy: 'u2',
        currency: 'JPY',
        subtotalMinor: 15000,
        taxRefundMinor: 1500,
        taxRefundMode: 'equal',
        fxRate: 0.215,
        fxFeeBps: 150,
        cashbackBps: 300,
        cashbackShared: false,
        splitMode: 'itemized',
        items: [
          { id: 'a1', label: '口紅', amountMinor: 200, participantIds: ['u5'] },
          { id: 'a2', label: '保養組', amountMinor: 9800, participantIds: ['u3', 'u4'] },
          { id: 'a3', label: '吹風機', amountMinor: 5000, participantIds: ['u2', 'u6'] },
        ],
      },
      // 3. Exact foreign split
      {
        id: 'm3',
        title: '燒肉聚餐',
        spentAt: '2027-05-12',
        status: 'settled_split',
        createdBy: 'u3',
        paidBy: 'u3',
        currency: 'JPY',
        subtotalMinor: 21000,
        fxRate: 0.212,
        fxFeeBps: 0,
        splitMode: 'exact',
        exactForeignAmounts: {
          u1: 3500,
          u2: 4000,
          u3: 4500,
          u4: 3000,
          u5: 3000,
          u6: 3000,
        },
      },
      // 4. Equal split with ¥0 itemized tip edge case
      {
        id: 'm4',
        title: '包車小費',
        spentAt: '2027-05-13',
        status: 'settled_split',
        createdBy: 'u4',
        paidBy: 'u4',
        currency: 'JPY',
        subtotalMinor: 0,
        tipMinor: 3000,
        fxRate: 0.21,
        splitMode: 'itemized',
        items: [
          { id: 't1', label: '贈送接送', amountMinor: 0, participantIds: ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'] },
        ],
      },
      // 5. Excluded: pending_split & personal
      {
        id: 'm5',
        title: '待確認伴手禮',
        spentAt: '2027-05-13',
        status: 'pending_split',
        createdBy: 'u1',
        paidBy: 'u1',
        currency: 'JPY',
        subtotalMinor: 10000,
        fxRate: 0.21,
        splitMode: 'equal',
        participantIds: ['u1', 'u2'],
      },
      {
        id: 'm6',
        title: '個人模型',
        spentAt: '2027-05-13',
        status: 'personal',
        visibility: 'private',
        createdBy: 'u5',
        paidBy: 'u5',
        currency: 'JPY',
        subtotalMinor: 8000,
        fxRate: 0.21,
        splitMode: 'equal',
        participantIds: ['u5'],
      },
    ];

    const prepayments = [
      { id: 'pp1', fromUserId: 'u5', toUserId: 'u1', amountBaseMinor: 2000 },
      { id: 'pp2', fromUserId: 'u6', toUserId: 'u2', amountBaseMinor: 1500 },
      { id: 'pp3', fromUserId: 'u4', toUserId: 'u1', amountBaseMinor: 500 },
    ];

    const res = calculateTripSettlement(expenses, FAMILY, {
      mode: 'minimal',
      prepayments,
    });

    expect(res.pendingSplitCount).toBe(1);
    expect(res.personalCount).toBe(1);

    // Theorem: sum(netBalanceBase) === 0
    const netSum = res.balances.reduce((acc, b) => acc + b.netBalanceBase, 0);
    expect(netSum).toBe(0);

    // Theorem: transfer count <= |C| + |D| - 1 <= |M| - 1
    const nonZeroCount = res.balances.filter(
      (b) => b.netBalanceBase !== 0
    ).length;
    expect(res.transfers.length).toBeLessThanOrEqual(
      Math.max(0, nonZeroCount - 1)
    );
    expect(res.transfers.length).toBeLessThanOrEqual(FAMILY.length - 1);

    // Theorem: applying all transfers settles every member's balance to exactly 0
    const postTransferBalance = new Map<string, number>(
      res.balances.map((b) => [b.userId, b.netBalanceBase])
    );
    for (const t of res.transfers) {
      expect(t.amountBaseMinor).toBeGreaterThan(0);
      expect(t.fromUserId).not.toBe(t.toUserId);
      // Debtor pays (balance increases toward 0), creditor receives (balance decreases toward 0)
      postTransferBalance.set(
        t.fromUserId,
        (postTransferBalance.get(t.fromUserId) ?? 0) + t.amountBaseMinor
      );
      postTransferBalance.set(
        t.toUserId,
        (postTransferBalance.get(t.toUserId) ?? 0) - t.amountBaseMinor
      );
    }
    for (const [, bal] of postTransferBalance) {
      expect(bal).toBe(0);
    }

    // Also verify single_hub mode settles every member (including the hub) to exactly 0
    const hubRes = calculateTripSettlement(expenses, FAMILY, {
      mode: 'single_hub',
      hubUserId: 'u1',
      prepayments,
    });
    const hubPost = new Map<string, number>(
      hubRes.balances.map((b) => [b.userId, b.netBalanceBase])
    );
    for (const t of hubRes.transfers) {
      expect(t.amountBaseMinor).toBeGreaterThan(0);
      expect(t.fromUserId === 'u1' || t.toUserId === 'u1').toBe(true);
      hubPost.set(t.fromUserId, (hubPost.get(t.fromUserId) ?? 0) + t.amountBaseMinor);
      hubPost.set(t.toUserId, (hubPost.get(t.toUserId) ?? 0) - t.amountBaseMinor);
    }
    for (const [, bal] of hubPost) {
      expect(bal).toBe(0);
    }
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

  it('guards against CSV formula injection (including leading whitespace) and includes UTF-8 BOM', () => {
    expect(escapeCsvCell('=CMD()')).toBe("'=CMD()");
    expect(escapeCsvCell('  =CMD()')).toBe("'  =CMD()");
    expect(escapeCsvCell('\t@SUM(1,2)')).toBe(`"'\t@SUM(1,2)"`);
    expect(escapeCsvCell('+1+1')).toBe("'+1+1");
    expect(escapeCsvCell('普通,品項')).toBe('"普通,品項"');

    // Decimal shares use exact scaled BigInt Euclidean division without IEEE-754 remainder drift
    const decimalShares = allocateByWeights(100, [
      { id: 'a', weight: 0.5 },
      { id: 'b', weight: 0.5 },
      { id: 'c', weight: 2.0 },
    ]);
    expect(decimalShares).toEqual({ a: 17, b: 17, c: 66 });

    // Small-unit currencies like KRW preserve 6-decimal effectiveFxRate precision
    const krwBill = calculateExpenseBreakdown({
      id: 'krw-prec',
      title: '首爾超市',
      spentAt: '2027-05-12',
      status: 'settled_split',
      createdBy: 'u1',
      paidBy: 'u1',
      currency: 'KRW',
      subtotalMinor: 100000,
      fxRate: 0.024,
      actualBaseBeforeFeeMinor: 2385,
      splitMode: 'equal',
      participantIds: ['u1', 'u2'],
    });
    expect(krwBill.effectiveFxRate).toBe(0.02385);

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
