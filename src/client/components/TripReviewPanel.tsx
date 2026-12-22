import { useMemo, useState } from 'react';
import {
  BarChart3,
  Calendar,
  ChevronRight,
  Clock,
  Lock,
  PieChart,
  TrendingUp,
  Users,
} from 'lucide-react';
import {
  formatForeign,
  formatMemberLabel,
  formatTimeOnly,
  formatTwd,
  type ExpenseRecord,
  type SettlementResponse,
  type TripMember,
} from '../types';
import { MemberAvatar } from './MemberAvatar';

interface Props {
  expenses: ExpenseRecord[];
  members: TripMember[];
  currentUserId: string;
  settlement: SettlementResponse | null;
  elderFont: boolean;
  onSelectExpense: (exp: ExpenseRecord) => void;
}

interface DayBucket {
  date: string;
  dayNumber: number;
  expenses: ExpenseRecord[];
  totalBase: number;
  pendingCount: number;
  foreignTotals: Array<{ currency: string; amount: number }>;
  memberSpend: Array<{ userId: string; owedBase: number; paidBase: number }>;
  categories: Array<{ category: string; amountBase: number; count: number }>;
}

function shortDateLabel(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length === 3) {
    return `${parts[1]}/${parts[2]}`;
  }
  return isoDate;
}

export function TripReviewPanel({
  expenses,
  members,
  currentUserId,
  settlement,
  elderFont,
  onSelectExpense,
}: Props) {
  const [scope, setScope] = useState<'trip' | 'daily'>('trip');
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const memberNameMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.display_name])),
    [members]
  );
  const memberAvatarMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.avatar ?? ''])),
    [members]
  );

  const activeMembers = useMemo(
    () => members.filter((m) => m.status === 'active'),
    [members]
  );

  const {
    groupExpenses,
    privateExpenses,
    privateTotalBase,
    days,
    totalBase,
    totalPendingCount,
    avgPerDay,
    avgPerMember,
    peakDay,
    memberRanking,
    categoryRanking,
  } = useMemo(() => {
    const groupExps = expenses.filter((e) => e.visibility !== 'private');
    const privExps = expenses.filter((e) => e.visibility === 'private');
    const privTotal = privExps.reduce(
      (sum, e) => sum + (e.breakdown?.finalBaseTotalMinor ?? 0),
      0
    );

    const byDate = new Map<string, ExpenseRecord[]>();
    for (const exp of groupExps) {
      const dateKey = (exp.spentAt || '').slice(0, 10) || '未填日期';
      const list = byDate.get(dateKey) ?? [];
      list.push(exp);
      byDate.set(dateKey, list);
    }

    const sortedDates = Array.from(byDate.keys()).sort((a, b) =>
      a.localeCompare(b)
    );

    const tripMemberOwed = new Map<string, number>();
    const tripMemberPaid = new Map<string, number>();
    for (const m of activeMembers) {
      tripMemberOwed.set(m.user_id, 0);
      tripMemberPaid.set(m.user_id, 0);
    }

    const tripCategoryMap = new Map<string, { amountBase: number; count: number }>();

    const dayBuckets: DayBucket[] = sortedDates.map((date, idx) => {
      const dayExps = byDate.get(date) ?? [];
      let dayTotal = 0;
      let pendingCount = 0;
      const foreignMap = new Map<string, number>();
      const dayOwed = new Map<string, number>();
      const dayPaid = new Map<string, number>();
      const dayCatMap = new Map<string, { amountBase: number; count: number }>();

      for (const exp of dayExps) {
        const baseAmt = exp.breakdown?.finalBaseTotalMinor ?? 0;
        dayTotal += baseAmt;
        if (exp.status === 'pending_split') pendingCount += 1;

        const foreignAmt = exp.breakdown?.netForeignMinor ?? exp.subtotalMinor;
        if (foreignAmt > 0) {
          foreignMap.set(
            exp.currency,
            (foreignMap.get(exp.currency) ?? 0) + foreignAmt
          );
        }

        const cat = exp.category || '其他';
        const prevDayCat = dayCatMap.get(cat) ?? { amountBase: 0, count: 0 };
        dayCatMap.set(cat, {
          amountBase: prevDayCat.amountBase + baseAmt,
          count: prevDayCat.count + 1,
        });

        const prevTripCat = tripCategoryMap.get(cat) ?? {
          amountBase: 0,
          count: 0,
        };
        tripCategoryMap.set(cat, {
          amountBase: prevTripCat.amountBase + baseAmt,
          count: prevTripCat.count + 1,
        });

        if (exp.status === 'settled_split') {
          if (exp.paidBy) {
            dayPaid.set(exp.paidBy, (dayPaid.get(exp.paidBy) ?? 0) + baseAmt);
            tripMemberPaid.set(
              exp.paidBy,
              (tripMemberPaid.get(exp.paidBy) ?? 0) + baseAmt
            );
          }
          for (const s of exp.breakdown?.splits ?? []) {
            dayOwed.set(
              s.userId,
              (dayOwed.get(s.userId) ?? 0) + s.owedBaseMinor
            );
            tripMemberOwed.set(
              s.userId,
              (tripMemberOwed.get(s.userId) ?? 0) + s.owedBaseMinor
            );
          }
        }
      }

      const allDayUserIds = new Set([
        ...activeMembers.map((m) => m.user_id),
        ...dayOwed.keys(),
        ...dayPaid.keys(),
      ]);

      const memberSpend = Array.from(allDayUserIds)
        .map((userId) => ({
          userId,
          owedBase: dayOwed.get(userId) ?? 0,
          paidBase: dayPaid.get(userId) ?? 0,
        }))
        .sort((a, b) => b.owedBase - a.owedBase || b.paidBase - a.paidBase);

      const categories = Array.from(dayCatMap.entries())
        .map(([category, v]) => ({ category, ...v }))
        .sort((a, b) => b.amountBase - a.amountBase);

      const foreignTotals = Array.from(foreignMap.entries()).map(
        ([currency, amount]) => ({ currency, amount })
      );

      return {
        date,
        dayNumber: idx + 1,
        expenses: dayExps,
        totalBase: dayTotal,
        pendingCount,
        foreignTotals,
        memberSpend,
        categories,
      };
    });

    const grandTotal = dayBuckets.reduce((sum, d) => sum + d.totalBase, 0);
    const pendingAll = dayBuckets.reduce((sum, d) => sum + d.pendingCount, 0);
    const dayCount = dayBuckets.length;
    const memberCount = Math.max(1, activeMembers.length);

    // Prefer exact settlement balances when available for settled member totals
    const memberRankList =
      settlement && settlement.balances.length > 0
        ? [...settlement.balances]
            .map((b) => ({
              userId: b.userId,
              owedBase: b.totalOwedBase,
              paidBase: b.totalPaidBase,
            }))
            .sort((a, b) => b.owedBase - a.owedBase || b.paidBase - a.paidBase)
        : Array.from(
            new Set([
              ...activeMembers.map((m) => m.user_id),
              ...tripMemberOwed.keys(),
              ...tripMemberPaid.keys(),
            ])
          )
            .map((userId) => ({
              userId,
              owedBase: tripMemberOwed.get(userId) ?? 0,
              paidBase: tripMemberPaid.get(userId) ?? 0,
            }))
            .sort((a, b) => b.owedBase - a.owedBase || b.paidBase - a.paidBase);

    const catRankList = Array.from(tripCategoryMap.entries())
      .map(([category, v]) => ({ category, ...v }))
      .sort((a, b) => b.amountBase - a.amountBase);

    const peak =
      dayBuckets.length > 0
        ? dayBuckets.reduce((best, cur) =>
            cur.totalBase > best.totalBase ? cur : best
          )
        : null;

    return {
      groupExpenses: groupExps,
      privateExpenses: privExps,
      privateTotalBase: privTotal,
      days: dayBuckets,
      totalBase: grandTotal,
      totalPendingCount: pendingAll,
      avgPerDay: dayCount > 0 ? Math.round(grandTotal / dayCount) : 0,
      avgPerMember: Math.round(grandTotal / memberCount),
      peakDay: peak,
      memberRanking: memberRankList,
      categoryRanking: catRankList,
    };
  }, [expenses, activeMembers, settlement]);

  const activeDay =
    days.find((d) => d.date === selectedDate) ?? days[days.length - 1] ?? null;

  const maxDayTotal = Math.max(1, ...days.map((d) => d.totalBase));
  const maxMemberOwed = Math.max(1, ...memberRanking.map((m) => m.owedBase));
  const maxCategoryAmt = Math.max(
    1,
    ...categoryRanking.map((c) => c.amountBase)
  );
  const totalSettledOwed = Math.max(
    1,
    memberRanking.reduce((s, m) => s + m.owedBase, 0)
  );

  const textMain = elderFont ? 'text-base' : 'text-sm';

  if (groupExpenses.length === 0) {
    return (
      <div
        className="rounded-3xl p-8 text-center space-y-2"
        style={{
          background: 'var(--card)',
          border: '1px solid var(--border)',
          color: 'var(--muted)',
        }}
      >
        <BarChart3 className="mx-auto h-8 w-8 opacity-45" />
        <p className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>
          尚無團體消費可回顧
        </p>
        <p className="text-xs">
          開始記錄消費後，這裡會自動整理整趟與每日的大家花費統計。
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Scope Switcher: Whole Trip vs Day-by-Day */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="grid w-full sm:w-64 grid-cols-2 gap-1 rounded-2xl p-1 text-xs font-semibold"
          style={{ background: 'var(--subtle)' }}
        >
          <button
            type="button"
            onClick={() => setScope('trip')}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl py-2 transition"
            style={
              scope === 'trip'
                ? { background: 'var(--card)', color: 'var(--ink)' }
                : { color: 'var(--muted)' }
            }
          >
            <TrendingUp className="h-3.5 w-3.5" />
            整趟總覽
          </button>
          <button
            type="button"
            onClick={() => setScope('daily')}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl py-2 transition"
            style={
              scope === 'daily'
                ? { background: 'var(--card)', color: 'var(--ink)' }
                : { color: 'var(--muted)' }
            }
          >
            <Calendar className="h-3.5 w-3.5" />
            分天回顧
          </button>
        </div>

        <p className="text-xs" style={{ color: 'var(--muted)' }}>
          統計團體消費 · 共 {days.length} 天 · {groupExpenses.length} 筆
          {totalPendingCount > 0 ? ` · 含 ${totalPendingCount} 筆待補齊` : ''}
        </p>
      </div>

      {/* VIEW A: Whole-Trip Overview */}
      {scope === 'trip' && (
        <div className="space-y-5">
          {/* 4 KPI Summary Cards */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:gap-4">
            <div
              className="rounded-2xl p-4 space-y-1"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
              }}
            >
              <p className="text-xs" style={{ color: 'var(--muted)' }}>
                全團總花費
              </p>
              <p className="text-xl font-bold tabular-nums md:text-2xl">
                {formatTwd(totalBase)}
              </p>
              <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                {days.length} 天 · {groupExpenses.length} 筆
              </p>
            </div>

            <div
              className="rounded-2xl p-4 space-y-1"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
              }}
            >
              <p className="text-xs" style={{ color: 'var(--muted)' }}>
                平均每日花費
              </p>
              <p className="text-xl font-bold tabular-nums md:text-2xl">
                {formatTwd(avgPerDay)}
              </p>
              <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                依有記帳天數平均
              </p>
            </div>

            <div
              className="rounded-2xl p-4 space-y-1"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
              }}
            >
              <p className="text-xs" style={{ color: 'var(--muted)' }}>
                每人平均花費
              </p>
              <p className="text-xl font-bold tabular-nums md:text-2xl">
                {formatTwd(avgPerMember)}
              </p>
              <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                共 {activeMembers.length} 位成員
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                if (peakDay) {
                  setSelectedDate(peakDay.date);
                  setScope('daily');
                }
              }}
              className="rounded-2xl p-4 text-left space-y-1 transition hover:opacity-90"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
              }}
            >
              <p className="text-xs" style={{ color: 'var(--muted)' }}>
                花費最高日
              </p>
              <p
                className="text-xl font-bold tabular-nums md:text-2xl"
                style={{ color: 'var(--brand)' }}
              >
                {peakDay ? formatTwd(peakDay.totalBase) : 'NT$0'}
              </p>
              <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                {peakDay
                  ? `Day ${peakDay.dayNumber} · ${shortDateLabel(peakDay.date)} · 點擊查看`
                  : '尚無紀錄'}
              </p>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 xl:gap-7 lg:items-start">
            {/* Left: Daily Spending Bars (Clickable to jump into Day Detail) */}
            <section
              className="rounded-3xl p-5 space-y-4 lg:col-span-7"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
              }}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <BarChart3
                    className="h-4 w-4"
                    style={{ color: 'var(--brand)' }}
                  />
                  <h3 className="text-sm font-bold">每日花費趨勢</h3>
                </div>
                <span className="text-xs" style={{ color: 'var(--muted)' }}>
                  點擊任一天看當日明細
                </span>
              </div>

              <div className="space-y-3">
                {days.map((d) => {
                  const pct = Math.max(
                    4,
                    Math.round((d.totalBase / maxDayTotal) * 100)
                  );
                  return (
                    <button
                      key={d.date}
                      type="button"
                      onClick={() => {
                        setSelectedDate(d.date);
                        setScope('daily');
                      }}
                      className="w-full text-left space-y-1.5 rounded-2xl p-2.5 -mx-2.5 transition hover:opacity-90"
                      style={{ background: 'transparent' }}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold">
                          Day {d.dayNumber} · {shortDateLabel(d.date)}
                        </span>
                        <span className="inline-flex items-center gap-1.5 font-bold tabular-nums">
                          <span>{formatTwd(d.totalBase)}</span>
                          <span
                            className="font-normal"
                            style={{ color: 'var(--muted)' }}
                          >
                            · {d.expenses.length} 筆
                          </span>
                          <ChevronRight
                            className="h-3.5 w-3.5"
                            style={{ color: 'var(--muted)' }}
                          />
                        </span>
                      </div>
                      <div
                        className="h-2.5 w-full overflow-hidden rounded-full"
                        style={{ background: 'var(--subtle)' }}
                      >
                        <div
                          className="h-full rounded-full transition-all"
                          style={{
                            width: `${pct}%`,
                            background: 'var(--brand)',
                          }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Right: Member Spend Ranking + Category Breakdown */}
            <div className="space-y-5 lg:col-span-5">
              {/* Per-Member Total Spend */}
              <section
                className="rounded-3xl p-5 space-y-4"
                style={{
                  background: 'var(--card)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Users
                      className="h-4 w-4"
                      style={{ color: 'var(--brand)' }}
                    />
                    <h3 className="text-sm font-bold">大家整趟花費</h3>
                  </div>
                  <span className="text-xs" style={{ color: 'var(--muted)' }}>
                    實際分攤 · 含代墊對照
                  </span>
                </div>

                <div className="space-y-3">
                  {memberRanking.map((m) => {
                    const sharePct = Math.round(
                      (m.owedBase / totalSettledOwed) * 100
                    );
                    const barPct =
                      m.owedBase > 0
                        ? Math.max(6, Math.round((m.owedBase / maxMemberOwed) * 100))
                        : 0;
                    const label = formatMemberLabel(
                      m.userId,
                      currentUserId,
                      memberNameMap
                    );
                    return (
                      <div key={m.userId} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="inline-flex items-center gap-2 min-w-0">
                            <MemberAvatar
                              name={memberNameMap.get(m.userId) || '員'}
                              avatar={memberAvatarMap.get(m.userId)}
                              userId={m.userId}
                              size="sm"
                            />
                            <span className={`${textMain} truncate font-semibold`}>
                              {label}
                            </span>
                          </span>
                          <span className="tabular-nums">
                            <strong>{formatTwd(m.owedBase)}</strong>
                            <span
                              className="ml-1.5"
                              style={{ color: 'var(--muted)' }}
                            >
                              {sharePct}%
                            </span>
                          </span>
                        </div>
                        <div
                          className="h-2 w-full overflow-hidden rounded-full"
                          style={{ background: 'var(--subtle)' }}
                        >
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${barPct}%`,
                              background:
                                m.userId === currentUserId
                                  ? 'var(--brand)'
                                  : 'var(--pos)',
                            }}
                          />
                        </div>
                        <p
                          className="text-[11px] tabular-nums"
                          style={{ color: 'var(--muted)' }}
                        >
                          已代墊 {formatTwd(m.paidBase)}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Category Breakdown */}
              <section
                className="rounded-3xl p-5 space-y-4"
                style={{
                  background: 'var(--card)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="flex items-center gap-2">
                  <PieChart
                    className="h-4 w-4"
                    style={{ color: 'var(--brand)' }}
                  />
                  <h3 className="text-sm font-bold">分類花費比例</h3>
                </div>

                <div className="space-y-3">
                  {categoryRanking.map((c) => {
                    const pct =
                      totalBase > 0
                        ? Math.round((c.amountBase / totalBase) * 100)
                        : 0;
                    const barPct = Math.max(
                      6,
                      Math.round((c.amountBase / maxCategoryAmt) * 100)
                    );
                    return (
                      <div key={c.category} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold">
                            {c.category}
                            <span
                              className="ml-1.5 font-normal"
                              style={{ color: 'var(--muted)' }}
                            >
                              {c.count} 筆
                            </span>
                          </span>
                          <span className="tabular-nums">
                            <strong>{formatTwd(c.amountBase)}</strong>
                            <span
                              className="ml-1.5"
                              style={{ color: 'var(--muted)' }}
                            >
                              {pct}%
                            </span>
                          </span>
                        </div>
                        <div
                          className="h-2 w-full overflow-hidden rounded-full"
                          style={{ background: 'var(--subtle)' }}
                        >
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${barPct}%`,
                              background: 'var(--brand)',
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          </div>
        </div>
      )}

      {/* VIEW B: Day-by-Day Review */}
      {scope === 'daily' && activeDay && (
        <div className="space-y-5">
          {/* Day Selector Pill Strip */}
          <div className="flex gap-2 overflow-x-auto md:flex-wrap pb-1">
            {days.map((d) => {
              const selected = d.date === activeDay.date;
              return (
                <button
                  key={d.date}
                  type="button"
                  onClick={() => setSelectedDate(d.date)}
                  className="shrink-0 rounded-2xl px-4 py-2.5 text-left transition"
                  style={
                    selected
                      ? { background: 'var(--brand)', color: '#ffffff' }
                      : {
                          background: 'var(--card)',
                          border: '1px solid var(--border)',
                          color: 'var(--ink)',
                        }
                  }
                >
                  <p className="text-xs font-bold">
                    Day {d.dayNumber} · {shortDateLabel(d.date)}
                  </p>
                  <p
                    className="mt-0.5 text-[11px] tabular-nums"
                    style={{
                      color: selected
                        ? 'rgba(255,255,255,0.85)'
                        : 'var(--muted)',
                    }}
                  >
                    {formatTwd(d.totalBase)}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 xl:gap-7 lg:items-start">
            {/* Left: Selected Day Summary + Per-Member Spend + Categories */}
            <div className="space-y-5 lg:col-span-5 xl:col-span-4 lg:sticky lg:top-7">
              <section
                className="rounded-3xl p-5 text-white shadow-lg space-y-3"
                style={{
                  background:
                    'linear-gradient(135deg, var(--hero-from), var(--hero-to))',
                }}
              >
                <div className="flex items-center justify-between text-xs text-white/80">
                  <span>
                    Day {activeDay.dayNumber} · {activeDay.date}
                  </span>
                  <span>共 {activeDay.expenses.length} 筆</span>
                </div>
                <p
                  className={`${
                    elderFont ? 'text-4xl' : 'text-3xl'
                  } font-bold tabular-nums`}
                >
                  {formatTwd(activeDay.totalBase)}
                </p>
                {activeDay.foreignTotals.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 border-t border-white/15 pt-3 text-xs text-white/90 tabular-nums">
                    {activeDay.foreignTotals.map((ft) => (
                      <span
                        key={ft.currency}
                        className="rounded-full bg-white/15 px-2.5 py-0.5"
                      >
                        {formatForeign(ft.currency, ft.amount)}
                      </span>
                    ))}
                  </div>
                )}
              </section>

              {/* Daily Per-Member Spend */}
              <section
                className="rounded-3xl p-5 space-y-3.5"
                style={{
                  background: 'var(--card)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold">當日大家花費</h3>
                  <span className="text-xs" style={{ color: 'var(--muted)' }}>
                    已分攤金額
                  </span>
                </div>

                {activeDay.memberSpend.every(
                  (m) => m.owedBase === 0 && m.paidBase === 0
                ) ? (
                  <p className="text-xs" style={{ color: 'var(--muted)' }}>
                    當日紀錄仍在待補齊，補完分攤後會自動列出每人花費。
                  </p>
                ) : (
                  <div className="space-y-3">
                    {(() => {
                      const maxDayOwed = Math.max(
                        1,
                        ...activeDay.memberSpend.map((m) => m.owedBase)
                      );
                      return activeDay.memberSpend.map((m) => {
                        const barPct =
                          m.owedBase > 0
                            ? Math.max(
                                6,
                                Math.round((m.owedBase / maxDayOwed) * 100)
                              )
                            : 0;
                        const label = formatMemberLabel(
                          m.userId,
                          currentUserId,
                          memberNameMap
                        );
                        return (
                          <div key={m.userId} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="inline-flex items-center gap-2 min-w-0">
                                <MemberAvatar
                                  name={memberNameMap.get(m.userId) || '員'}
                                  avatar={memberAvatarMap.get(m.userId)}
                                  userId={m.userId}
                                  size="sm"
                                />
                                <span className="truncate font-semibold">{label}</span>
                              </span>
                              <span className="tabular-nums">
                                <strong>{formatTwd(m.owedBase)}</strong>
                                {m.paidBase > 0 && (
                                  <span
                                    className="ml-1.5"
                                    style={{ color: 'var(--muted)' }}
                                  >
                                    代墊 {formatTwd(m.paidBase)}
                                  </span>
                                )}
                              </span>
                            </div>
                            <div
                              className="h-2 w-full overflow-hidden rounded-full"
                              style={{ background: 'var(--subtle)' }}
                            >
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${barPct}%`,
                                  background:
                                    m.userId === currentUserId
                                      ? 'var(--brand)'
                                      : 'var(--pos)',
                                }}
                              />
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>
                )}

                {activeDay.categories.length > 0 && (
                  <div
                    className="flex flex-wrap gap-1.5 border-t pt-3 text-xs tabular-nums"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    {activeDay.categories.map((c) => (
                      <span
                        key={c.category}
                        className="rounded-full px-2.5 py-1"
                        style={{
                          background: 'var(--subtle)',
                          color: 'var(--ink)',
                        }}
                      >
                        {c.category} {formatTwd(c.amountBase)}
                      </span>
                    ))}
                  </div>
                )}
              </section>
            </div>

            {/* Right: Selected Day Expense Timeline */}
            <section className="space-y-2.5 lg:col-span-7 xl:col-span-8">
              <h3
                className="text-xs font-semibold"
                style={{ color: 'var(--muted)' }}
              >
                Day {activeDay.dayNumber} 消費明細 · 點擊查看收據與分攤
              </h3>
              <div
                className="rounded-2xl divide-y overflow-hidden"
                style={{
                  background: 'var(--card)',
                  border: '1px solid var(--border)',
                }}
              >
                {activeDay.expenses.map((exp) => {
                  const payerText = exp.paidBy
                    ? `${formatMemberLabel(exp.paidBy, currentUserId, memberNameMap)}付的`
                    : '待確認';
                  const timeLabel = formatTimeOnly(exp.spentAt);
                  return (
                    <button
                      key={exp.id}
                      type="button"
                      onClick={() => onSelectExpense(exp)}
                      className="flex w-full items-center justify-between gap-3 p-4 text-left transition hover:opacity-90"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5">
                          <p className={`truncate font-semibold ${textMain}`}>
                            {exp.title}
                          </p>
                          {exp.status === 'pending_split' && (
                            <span
                              className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                              style={{
                                background: 'var(--warn-soft)',
                                color: 'var(--warn)',
                              }}
                            >
                              <Clock className="h-3 w-3" />
                              待補齊
                            </span>
                          )}
                        </div>
                        <p className="text-xs tabular-nums" style={{ color: 'var(--muted)' }}>
                          {timeLabel ? `${timeLabel} · ` : ''}
                          {exp.category} · {payerText}
                          {exp.splitMode === 'itemized'
                            ? ` · 按項目 ${exp.items.length} 項`
                            : exp.participantIds.length > 0
                              ? ` · ${exp.participantIds.length} 人平分`
                              : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <div className="text-right tabular-nums">
                          <p className={`font-bold ${textMain}`}>
                            {formatForeign(
                              exp.currency,
                              exp.breakdown?.netForeignMinor ??
                                exp.subtotalMinor
                            )}
                          </p>
                          <p
                            className="text-xs"
                            style={{ color: 'var(--muted)' }}
                          >
                            {formatTwd(exp.breakdown?.finalBaseTotalMinor ?? 0)}
                          </p>
                        </div>
                        <ChevronRight
                          className="h-4 w-4"
                          style={{ color: 'var(--muted)' }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* Discreet Personal Private Spend Note */}
      {privateExpenses.length > 0 && (
        <div
          className="flex items-center gap-2 rounded-2xl px-4 py-3 text-xs tabular-nums"
          style={{
            background: 'var(--card)',
            border: '1px solid var(--border)',
            color: 'var(--muted)',
          }}
        >
          <Lock className="h-3.5 w-3.5 shrink-0" />
          <span>
            另含你的 {privateExpenses.length} 筆私帳合計{' '}
            {formatTwd(privateTotalBase)}，未計入全團花費統計，僅自己可見。
          </span>
        </div>
      )}
    </div>
  );
}
