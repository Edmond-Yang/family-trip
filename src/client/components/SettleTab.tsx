import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  FileJson,
  FileSpreadsheet,
  Info,
  Share2,
  X,
} from 'lucide-react';
import { generateSettlementCardPng } from '../lib/settlement-image';
import { MemberAvatar } from './MemberAvatar';
import { TripReviewPanel } from './TripReviewPanel';
import {
  formatMemberLabel,
  formatTwd,
  type ExpenseRecord,
  type SettlementResponse,
  type TripDetail,
  type TripMember,
} from '../types';

interface Props {
  trip: TripDetail;
  members: TripMember[];
  expenses: ExpenseRecord[];
  currentUserId: string;
  settlement: SettlementResponse | null;
  elderFont: boolean;
  initialSubView?: 'settle' | 'review';
  onModeChange: (mode: 'minimal' | 'single_hub') => Promise<void>;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
  onGoToExpenses: () => void;
  onSelectExpense: (exp: ExpenseRecord) => void;
}

export function SettleTab({
  trip,
  members,
  expenses,
  currentUserId,
  settlement,
  elderFont,
  initialSubView = 'settle',
  onModeChange,
  onRefresh,
  onNotify,
  onGoToExpenses,
  onSelectExpense,
}: Props) {
  const [subView, setSubView] = useState<'settle' | 'review'>(initialSubView);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [sharePreview, setSharePreview] = useState<{
    dataUrl: string;
    blob: Blob;
  } | null>(null);
  const [generatingImg, setGeneratingImg] = useState(false);

  const memberNameMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.display_name])),
    [members]
  );
  const memberAvatarMap = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.avatar ?? ''])),
    [members]
  );

  const myBalance = settlement?.balances.find((b) => b.userId === currentUserId);

  function findMatchingMark(
    fromUserId: string,
    toUserId: string,
    amountBaseMinor: number
  ) {
    return settlement?.marks.find(
      (m) =>
        m.from_user_id === fromUserId &&
        m.to_user_id === toUserId &&
        m.amount_base_minor === amountBaseMinor
    );
  }

  async function toggleMarkReceived(
    fromUserId: string,
    toUserId: string,
    amountBaseMinor: number
  ) {
    if (toUserId !== currentUserId) return;
    const key = `${fromUserId}-${toUserId}-${amountBaseMinor}`;
    setBusyKey(key);
    try {
      const existing = findMatchingMark(fromUserId, toUserId, amountBaseMinor);
      if (existing) {
        const res = await fetch(
          `/api/trips/${trip.id}/settlement/marks/${existing.id}`,
          { method: 'DELETE' }
        );
        if (!res.ok) {
          const err = (await res.json()) as { error?: string };
          throw new Error(err.error || '取消標記失敗');
        }
        onNotify('已取消收款標記');
      } else {
        const res = await fetch(`/api/trips/${trip.id}/settlement/marks`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fromUserId, toUserId, amountBaseMinor }),
        });
        if (!res.ok) {
          const err = (await res.json()) as { error?: string };
          throw new Error(err.error || '標記收款失敗');
        }
        onNotify('已確認收到款項');
      }
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '操作失敗');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleGenerateShareCard() {
    if (!settlement || generatingImg) return;
    setGeneratingImg(true);
    try {
      const isDark = document.documentElement.classList.contains('dark');
      const result = await generateSettlementCardPng({
        tripName: trip.name,
        dateLabel: new Date().toISOString().slice(0, 10),
        settlement,
        memberNameMap,
        dark: isDark,
      });
      setSharePreview(result);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '產生圖片失敗');
    } finally {
      setGeneratingImg(false);
    }
  }

  async function handleShareImageToGroup() {
    if (!sharePreview) return;
    const filename = `${trip.name}-結算總覽.png`;
    const file = new File([sharePreview.blob], filename, { type: 'image/png' });

    if (
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] })
    ) {
      try {
        await navigator.share({
          title: `${trip.name} 結算總覽`,
          files: [file],
        });
        onNotify('已開啟系統分享');
        return;
      } catch {
        // user cancelled share sheet -> keep modal open
        return;
      }
    }

    // Fallback: direct PNG download
    const url = URL.createObjectURL(sharePreview.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('已下載結算圖卡，可直接傳到家族群組');
  }

  async function handleExport(format: 'trip_export_v1' | 'csv') {
    const mode = settlement?.mode ?? 'minimal';
    const res = await fetch(
      `/api/trips/${trip.id}/export?format=${format}&mode=${mode}`
    );
    if (!res.ok) {
      onNotify('匯出失敗，請稍後再試');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      format === 'csv'
        ? `${trip.name}-export.csv`
        : `${trip.name}-ledger-v1.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(
      format === 'csv' ? '已下載 Excel CSV 報表' : '已匯出個人 Ledger JSON'
    );
  }

  const textMain = elderFont ? 'text-base' : 'text-sm';

  return (
    <div className="space-y-5">
      {/* Clean 2-Way Switcher: Settlement Transfers vs Trip/Daily Spending Review */}
      <div className="flex items-center justify-between gap-2 md:justify-start">
        <div
          className="grid flex-1 md:flex-none md:w-80 grid-cols-2 gap-1 rounded-2xl p-1 text-xs font-semibold"
          style={{ background: 'var(--subtle)' }}
        >
          {[
            { id: 'settle', label: '結算轉帳' },
            { id: 'review', label: '花費回顧' },
          ].map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => setSubView(v.id as 'settle' | 'review')}
              className="rounded-xl py-2 transition"
              style={
                subView === v.id
                  ? { background: 'var(--card)', color: 'var(--ink)' }
                  : { color: 'var(--muted)' }
              }
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>

      {subView === 'review' ? (
        <TripReviewPanel
          expenses={expenses}
          members={members}
          currentUserId={currentUserId}
          settlement={settlement}
          elderFont={elderFont}
          onSelectExpense={onSelectExpense}
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 xl:gap-7 lg:items-start">
          <div className="space-y-5 lg:col-span-5 xl:col-span-4 lg:sticky lg:top-7">
        {settlement && settlement.pendingSplitCount > 0 && (
        <button
          type="button"
          onClick={onGoToExpenses}
          className="flex w-full items-center justify-between rounded-2xl px-4 py-3 text-left text-xs"
          style={{
            background: 'var(--warn-soft)',
            color: 'var(--warn)',
            border: '1px solid var(--border)',
          }}
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <Info className="h-4 w-4 shrink-0" />
            還有 {settlement.pendingSplitCount} 筆資料待補齊，補完後自動納入結算
          </span>
          <span className="font-semibold underline">前往補完</span>
        </button>
      )}

      {/* 1-Sentence Personal Summary Hero */}
      <section
        className="rounded-3xl p-5 text-white shadow-lg space-y-2.5"
        style={{
          background:
            'linear-gradient(135deg, var(--hero-from), var(--hero-to))',
        }}
      >
        <p className="text-xs text-white/80">你的結算摘要</p>
        {!myBalance || myBalance.netBalanceBase === 0 ? (
          <p className="text-xl font-bold">目前帳目已平衡</p>
        ) : myBalance.netBalanceBase > 0 ? (
          <div className="space-y-1">
            <p className="text-xs text-white/85">應收總額</p>
            <p
              className={`${
                elderFont ? 'text-4xl' : 'text-3xl'
              } font-bold tabular-nums text-emerald-200`}
            >
              +{formatTwd(myBalance.netBalanceBase)}
            </p>
          </div>
        ) : (
          <div className="space-y-1">
            <p className="text-xs text-white/85">應付總額</p>
            <div className="flex items-center justify-between gap-2">
              <p
                className={`${
                  elderFont ? 'text-4xl' : 'text-3xl'
                } font-bold tabular-nums text-rose-200`}
              >
                {formatTwd(Math.abs(myBalance.netBalanceBase))}
              </p>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(
                    String(Math.abs(myBalance.netBalanceBase))
                  );
                  onNotify('已複製應付金額');
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 px-3 py-2 text-xs font-semibold text-white"
              >
                <Copy className="h-3.5 w-3.5" />
                複製金額
              </button>
            </div>
          </div>
        )}
        <div className="flex items-center justify-between border-t border-white/15 pt-3 text-xs text-white/85 tabular-nums">
          <span>我已代墊 {formatTwd(myBalance?.totalPaidBase ?? 0)}</span>
          <span>我實際消費 {formatTwd(myBalance?.totalOwedBase ?? 0)}</span>
        </div>
      </section>

      {/* Primary Action: Share Settlement Image to Family Group */}
      <button
        type="button"
        disabled={!settlement || generatingImg}
        onClick={handleGenerateShareCard}
        className="inline-flex w-full items-center justify-center gap-2 rounded-2xl py-3.5 text-sm font-semibold text-white shadow-sm disabled:opacity-45"
        style={{ background: 'var(--brand)' }}
      >
        <Share2 className="h-4 w-4" />
        {generatingImg ? '產生圖卡中…' : '輸出結算圖片傳到家族群組'}
      </button>
      </div>

      {/* Right Column on iPad/Mac/Desktop: Minimal Transfers List + Advanced Export */}
      <div className="space-y-5 lg:col-span-7 xl:col-span-8">
      <section className="space-y-2.5">
        <div className="flex items-center justify-between text-xs">
          <h3 className="font-semibold" style={{ color: 'var(--muted)' }}>
            建議轉帳 · 共 {settlement?.transfers.length ?? 0} 筆
          </h3>
          <span style={{ color: 'var(--muted)' }}>僅收款本人可標記</span>
        </div>

        {!settlement || settlement.transfers.length === 0 ? (
          <div
            className="rounded-2xl p-6 text-center text-sm"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
              color: 'var(--muted)',
            }}
          >
            目前沒有需要結算的款項。
          </div>
        ) : (
          <div
            className="rounded-2xl divide-y overflow-hidden"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            {settlement.transfers.map((t) => {
              const mark = findMatchingMark(
                t.fromUserId,
                t.toUserId,
                t.amountBaseMinor
              );
              const key = `${t.fromUserId}-${t.toUserId}-${t.amountBaseMinor}`;
              const isRecipient = t.toUserId === currentUserId;
              const isPayer = t.fromUserId === currentUserId;

              return (
                <div
                  key={key}
                  className="p-4 flex items-center justify-between gap-3"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div
                      className={`flex items-center gap-1.5 font-semibold ${textMain}`}
                    >
                      <MemberAvatar
                        name={memberNameMap.get(t.fromUserId) || '員'}
                        avatar={memberAvatarMap.get(t.fromUserId)}
                        userId={t.fromUserId}
                        size="sm"
                      />
                      <span>
                        {formatMemberLabel(
                          t.fromUserId,
                          currentUserId,
                          memberNameMap
                        )}
                      </span>
                      <ArrowRight
                        className="h-4 w-4 shrink-0"
                        style={{ color: 'var(--muted)' }}
                      />
                      <MemberAvatar
                        name={memberNameMap.get(t.toUserId) || '員'}
                        avatar={memberAvatarMap.get(t.toUserId)}
                        userId={t.toUserId}
                        size="sm"
                      />
                      <span>
                        {formatMemberLabel(
                          t.toUserId,
                          currentUserId,
                          memberNameMap
                        )}
                      </span>
                    </div>
                    <p className="text-lg font-bold tabular-nums">
                      {formatTwd(t.amountBaseMinor)}
                    </p>
                  </div>

                  {isRecipient ? (
                    <button
                      type="button"
                      disabled={busyKey === key}
                      onClick={() =>
                        toggleMarkReceived(
                          t.fromUserId,
                          t.toUserId,
                          t.amountBaseMinor
                        )
                      }
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold transition"
                      style={
                        mark
                          ? {
                              background: 'var(--pos-soft)',
                              color: 'var(--pos-text)',
                            }
                          : { background: 'var(--pos)', color: '#ffffff' }
                      }
                    >
                      {mark ? (
                        <>
                          <CheckCircle2 className="h-4 w-4" />
                          已收款
                        </>
                      ) : (
                        <>
                          <Check className="h-4 w-4" />
                          確認收到
                        </>
                      )}
                    </button>
                  ) : mark ? (
                    <span
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold"
                      style={{
                        background: 'var(--pos-soft)',
                        color: 'var(--pos-text)',
                      }}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      對方已收款
                    </span>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      {isPayer && (
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(
                              String(t.amountBaseMinor)
                            );
                            onNotify('已複製轉帳金額');
                          }}
                          className="inline-flex items-center gap-1 rounded-xl px-2.5 py-2 text-xs font-semibold"
                          style={{
                            background: 'var(--subtle)',
                            color: 'var(--ink)',
                          }}
                        >
                          <Copy className="h-3.5 w-3.5" />
                          複製
                        </button>
                      )}
                      <span
                        className="inline-flex shrink-0 items-center gap-1 rounded-xl px-3 py-2 text-xs font-medium"
                        style={{
                          background: 'var(--subtle)',
                          color: 'var(--muted)',
                        }}
                      >
                        <Clock className="h-3.5 w-3.5" />
                        待收款人確認
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Collapsible Advanced Mode & Export */}
      <section
        className="rounded-2xl"
        style={{
          background: 'var(--card)',
          border: '1px solid var(--border)',
        }}
      >
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3.5 text-xs font-semibold"
        >
          <span>結算模式切換與個人帳本匯出</span>
          {showAdvanced ? (
            <ChevronUp className="h-4 w-4" style={{ color: 'var(--muted)' }} />
          ) : (
            <ChevronDown
              className="h-4 w-4"
              style={{ color: 'var(--muted)' }}
            />
          )}
        </button>

        {showAdvanced && (
          <div
            className="space-y-3 border-t p-4"
            style={{ borderColor: 'var(--border)' }}
          >
            <div
              className="grid grid-cols-2 gap-1 rounded-xl p-1 text-xs font-semibold"
              style={{ background: 'var(--subtle)' }}
            >
              <button
                type="button"
                onClick={() => onModeChange('minimal')}
                className="rounded-lg py-2"
                style={
                  settlement?.mode !== 'single_hub'
                    ? { background: 'var(--card)', color: 'var(--ink)' }
                    : { color: 'var(--muted)' }
                }
              >
                最少轉帳抵銷
              </button>
              <button
                type="button"
                onClick={() => onModeChange('single_hub')}
                className="rounded-lg py-2"
                style={
                  settlement?.mode === 'single_hub'
                    ? { background: 'var(--card)', color: 'var(--ink)' }
                    : { color: 'var(--muted)' }
                }
              >
                以我為單一窗口
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => handleExport('trip_export_v1')}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold text-white"
                style={{ background: 'var(--brand)' }}
              >
                <FileJson className="h-4 w-4" />
                匯出 Ledger JSON
              </button>
              <button
                type="button"
                onClick={() => handleExport('csv')}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold"
                style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
              >
                <FileSpreadsheet className="h-4 w-4" />
                下載 Excel CSV
              </button>
            </div>
          </div>
        )}
      </section>
      </div>

      {/* Shareable PNG Preview Modal */}
      {sharePreview && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4"
          onClick={() => setSharePreview(null)}
        >
          <div
            className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-3xl p-5 shadow-2xl space-y-4 sm:rounded-3xl"
            style={{
              background: 'var(--card)',
              color: 'var(--ink)',
              border: '1px solid var(--border)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">結算總覽圖卡預覽</h3>
              <button
                type="button"
                onClick={() => setSharePreview(null)}
                className="rounded-full p-1.5"
                style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <img
              src={sharePreview.dataUrl}
              alt="結算圖卡預覽"
              className="w-full rounded-2xl shadow-sm"
              style={{ border: '1px solid var(--border)' }}
            />

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={handleShareImageToGroup}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl py-3 text-xs font-semibold text-white"
                style={{ background: 'var(--pos)' }}
              >
                <Share2 className="h-4 w-4" />
                分享到家族群組
              </button>
              <a
                href={sharePreview.dataUrl}
                download={`${trip.name}-結算總覽.png`}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl py-3 text-xs font-semibold"
                style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
              >
                <Download className="h-4 w-4" />
                儲存圖片
              </a>
            </div>
          </div>
        </div>
      )}
        </div>
      )}
    </div>
  );
}
