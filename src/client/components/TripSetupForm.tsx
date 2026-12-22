import { useState } from 'react';
import { ChevronDown, FolderPlus, RefreshCw, X } from 'lucide-react';
import { fetchLatestFxRate } from '../lib/fx-client';

export interface TripSetupValues {
  name: string;
  targetLanguage: 'ja' | 'ko' | 'en' | 'other';
  destination: string;
  homeCountry: string;
  defaultForeignCurrency: string;
  defaultFxRate: number;
  defaultFxFeePct: number;
  defaultCashbackPct: number;
  defaultCashbackShared: boolean;
  defaultTaxRefundPct: number;
  categoriesText: string;
}

const DEFAULT_NAMES_BY_PRESET: Record<'ja' | 'ko' | 'other', string> = {
  ja: '2027 日本家族旅',
  ko: '2027 韓國家族旅',
  other: '2027 台灣家族旅',
};

export const DESTINATION_CHIPS: Record<'ja' | 'ko' | 'other', string[]> = {
  ja: [
    '東京・新宿',
    '東京・淺草',
    '大阪・心齋橋',
    '京都',
    '北海道',
    '沖繩',
    '福岡',
  ],
  ko: ['首爾・明洞', '首爾・弘大', '首爾・聖水洞', '釜山・海雲台', '濟州島'],
  other: ['台北', '台中', '台南', '花蓮', '高雄'],
};

export const HOME_COUNTRY_CHIPS = ['台灣', '日本', '香港', '新加坡'];

export function parseDestinations(raw: string): string[] {
  return raw
    .split(/[、,，/]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function toggleDestinationChip(raw: string, city: string): string {
  const list = parseDestinations(raw);
  const exists = list.includes(city);
  const next = exists ? list.filter((c) => c !== city) : [...list, city];
  return next.join('、');
}

export const DEFAULT_TRIP_SETUP: TripSetupValues = {
  name: DEFAULT_NAMES_BY_PRESET.ja,
  targetLanguage: 'ja',
  destination: '',
  homeCountry: '台灣',
  defaultForeignCurrency: 'JPY',
  defaultFxRate: 0.215,
  defaultFxFeePct: 1.5,
  defaultCashbackPct: 0,
  defaultCashbackShared: false,
  defaultTaxRefundPct: 10,
  categoriesText: '餐飲、交通、住宿、購物藥妝、門票體驗、伴手禮、其他',
};

export function tripSetupToApiPayload(v: TripSetupValues) {
  const customCategories = v.categoriesText
    .split(/[、,，\n]/)
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    name: v.name.trim(),
    targetLanguage: v.targetLanguage,
    destination: v.destination.trim().slice(0, 120),
    homeCountry: v.homeCountry.trim().slice(0, 32) || '台灣',
    defaultForeignCurrency: v.defaultForeignCurrency,
    defaultFxRate: v.defaultFxRate,
    defaultFxFeeBps: Math.max(0, Math.round((v.defaultFxFeePct || 0) * 100)),
    defaultCashbackBps: Math.max(
      0,
      Math.round((v.defaultCashbackPct || 0) * 100)
    ),
    defaultCashbackShared: v.defaultCashbackShared,
    defaultTaxRefundBps: Math.max(
      0,
      Math.round((v.defaultTaxRefundPct || 0) * 100)
    ),
    customCategories:
      customCategories.length > 0
        ? customCategories
        : ['餐飲', '交通', '住宿', '購物藥妝', '門票體驗', '伴手禮', '其他'],
  };
}

interface FieldsProps {
  values: TripSetupValues;
  onChange: (next: TripSetupValues) => void;
  nameLabel?: string;
  namePlaceholder?: string;
}

export function TripSetupFields({
  values,
  onChange,
  nameLabel = '帳本名稱',
  namePlaceholder = '例如 2027 日本家族旅',
}: FieldsProps) {
  const [fetchingFx, setFetchingFx] = useState(false);
  const [fxHint, setFxHint] = useState<string | null>(null);

  async function pullLiveRate(cur: string, baseValues: TripSetupValues) {
    if (cur === 'TWD') {
      setFxHint(null);
      return;
    }
    setFetchingFx(true);
    setFxHint(null);
    try {
      const quote = await fetchLatestFxRate(cur, 'TWD');
      onChange({
        ...baseValues,
        defaultForeignCurrency: cur,
        defaultFxRate: quote.rate,
      });
      setFxHint(`已抓取 ${quote.date} 即時匯率`);
    } catch {
      setFxHint('無法連線抓取，已套用參考匯率');
    } finally {
      setFetchingFx(false);
    }
  }

  function applyPreset(preset: 'ja' | 'ko' | 'other') {
    const trimmedName = values.name.trim();
    const isDefaultOrEmptyName =
      !trimmedName ||
      Object.values(DEFAULT_NAMES_BY_PRESET).includes(trimmedName);
    const nextName = isDefaultOrEmptyName
      ? DEFAULT_NAMES_BY_PRESET[preset]
      : values.name;
    const prevChips =
      DESTINATION_CHIPS[
        values.targetLanguage === 'ko'
          ? 'ko'
          : values.targetLanguage === 'other'
            ? 'other'
            : 'ja'
      ];
    const currentDestList = parseDestinations(values.destination);
    const allFromPrevChips =
      currentDestList.length > 0 &&
      currentDestList.every((d) => prevChips.includes(d));
    const nextDestination = allFromPrevChips ? '' : values.destination;

    if (preset === 'ja') {
      const next: TripSetupValues = {
        ...values,
        name: nextName,
        destination: nextDestination,
        targetLanguage: 'ja',
        defaultForeignCurrency: 'JPY',
        defaultFxRate: 0.215,
        defaultTaxRefundPct: 10,
      };
      onChange(next);
      void pullLiveRate('JPY', next);
    } else if (preset === 'ko') {
      const next: TripSetupValues = {
        ...values,
        name: nextName,
        destination: nextDestination,
        targetLanguage: 'ko',
        defaultForeignCurrency: 'KRW',
        defaultFxRate: 0.0235,
        defaultTaxRefundPct: 7,
      };
      onChange(next);
      void pullLiveRate('KRW', next);
    } else {
      setFxHint(null);
      onChange({
        ...values,
        name: nextName,
        destination: nextDestination,
        targetLanguage: 'other',
        defaultForeignCurrency: 'TWD',
        defaultFxRate: 1,
        defaultFxFeePct: 0,
        defaultTaxRefundPct: 0,
      });
    }
  }

  const activePresetKey: 'ja' | 'ko' | 'other' =
    values.targetLanguage === 'ko'
      ? 'ko'
      : values.targetLanguage === 'other'
        ? 'other'
        : 'ja';

  return (
    <div className="space-y-3.5 text-xs">
      <label className="block">
        <span className="font-medium" style={{ color: 'var(--muted)' }}>
          {nameLabel}
        </span>
        <input
          type="text"
          value={values.name}
          onChange={(e) => onChange({ ...values, name: e.target.value })}
          placeholder={namePlaceholder}
          className="mt-1.5 w-full rounded-xl px-3.5 py-2.5 text-sm font-medium focus:outline-none"
          style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
        />
      </label>

      <div className="space-y-1.5">
        <span className="font-medium" style={{ color: 'var(--muted)' }}>
          目的地預設 · 一鍵帶入帳本名、語言、幣別與免稅比例
        </span>
        <div
          className="grid grid-cols-3 gap-1 rounded-2xl p-1 font-semibold"
          style={{ background: 'var(--subtle)' }}
        >
          {[
            { id: 'ja', label: '日本 · JPY' },
            { id: 'ko', label: '韓國 · KRW' },
            { id: 'other', label: '台灣 · TWD' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => applyPreset(opt.id as 'ja' | 'ko' | 'other')}
              className="rounded-xl py-2 transition"
              style={
                values.targetLanguage === opt.id
                  ? { background: 'var(--card)', color: 'var(--ink)' }
                  : { color: 'var(--muted)' }
              }
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Location & Return Country (Auto-injected into AI Assistant prompts!) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <span className="font-medium" style={{ color: 'var(--muted)' }}>
            主要旅遊地點 · 可複選或頓號分隔多區
          </span>
          <input
            type="text"
            value={values.destination}
            onChange={(e) =>
              onChange({ ...values, destination: e.target.value })
            }
            placeholder={
              activePresetKey === 'ko'
                ? '例如 首爾・明洞、聖水洞、釜山'
                : activePresetKey === 'ja'
                  ? '例如 大阪・心齋橋、京都、神戶'
                  : '例如 台北、台南、花蓮'
            }
            className="w-full rounded-xl px-3 py-2.5 text-sm focus:outline-none"
            style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
          />
          <div className="flex flex-wrap gap-1">
            {DESTINATION_CHIPS[activePresetKey].map((city) => {
              const selected = parseDestinations(values.destination).includes(
                city
              );
              return (
                <button
                  key={city}
                  type="button"
                  onClick={() =>
                    onChange({
                      ...values,
                      destination: toggleDestinationChip(
                        values.destination,
                        city
                      ),
                    })
                  }
                  className="rounded-full px-2.5 py-1 text-[11px] font-medium transition"
                  style={
                    selected
                      ? { background: 'var(--brand)', color: '#ffffff' }
                      : { background: 'var(--subtle)', color: 'var(--muted)' }
                  }
                >
                  {city}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="font-medium" style={{ color: 'var(--muted)' }}>
            回程帶回國家 · AI 判斷海關檢疫規定用
          </span>
          <input
            type="text"
            value={values.homeCountry}
            onChange={(e) =>
              onChange({ ...values, homeCountry: e.target.value })
            }
            placeholder="例如 台灣"
            className="w-full rounded-xl px-3 py-2.5 text-sm focus:outline-none"
            style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
          />
          <div className="flex flex-wrap gap-1">
            {HOME_COUNTRY_CHIPS.map((hc) => (
              <button
                key={hc}
                type="button"
                onClick={() => onChange({ ...values, homeCountry: hc })}
                className="rounded-full px-2.5 py-1 text-[11px] font-medium transition"
                style={
                  values.homeCountry === hc
                    ? { background: 'var(--brand)', color: '#ffffff' }
                    : { background: 'var(--subtle)', color: 'var(--muted)' }
                }
              >
                {hc}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span style={{ color: 'var(--muted)' }}>預設外幣</span>
          <div className="relative mt-1">
            <select
              value={values.defaultForeignCurrency}
              onChange={(e) => {
                const cur = e.target.value;
                const next = {
                  ...values,
                  defaultForeignCurrency: cur,
                  defaultFxRate:
                    cur === 'TWD' ? 1 : cur === 'KRW' ? 0.0235 : 0.215,
                };
                onChange(next);
                void pullLiveRate(cur, next);
              }}
              className="h-11 w-full appearance-none rounded-xl px-3 pr-8 text-sm font-semibold focus:outline-none"
              style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
            >
              <option value="JPY">JPY 日圓</option>
              <option value="KRW">KRW 韓元</option>
              <option value="TWD">TWD 台幣</option>
            </select>
            <ChevronDown
              className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2"
              style={{ color: 'var(--muted)' }}
            />
          </div>
        </label>

        <div className="block">
          <div className="flex items-center justify-between gap-1">
            <span style={{ color: 'var(--muted)' }}>預設匯率</span>
            {values.defaultForeignCurrency !== 'TWD' && (
              <button
                type="button"
                disabled={fetchingFx}
                onClick={() =>
                  void pullLiveRate(values.defaultForeignCurrency, values)
                }
                className="inline-flex items-center gap-1 font-semibold disabled:opacity-50"
                style={{ color: 'var(--brand)' }}
              >
                <RefreshCw
                  className={`h-3 w-3 ${fetchingFx ? 'animate-spin' : ''}`}
                />
                {fetchingFx ? '抓取中…' : '抓即時'}
              </button>
            )}
          </div>
          <input
            type="number"
            step="0.0005"
            min={0.001}
            value={values.defaultFxRate}
            onChange={(e) => {
              setFxHint(null);
              onChange({ ...values, defaultFxRate: Number(e.target.value) });
            }}
            className="mt-1 h-11 w-full rounded-xl px-3 text-sm tabular-nums focus:outline-none"
            style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
          />
          {fxHint && (
            <p className="mt-1 text-[11px]" style={{ color: 'var(--pos-text)' }}>
              {fxHint}
            </p>
          )}
        </div>

        <label className="block">
          <span style={{ color: 'var(--muted)' }}>海外手續費 %</span>
          <input
            type="number"
            step="0.1"
            min={0}
            value={values.defaultFxFeePct}
            onChange={(e) =>
              onChange({ ...values, defaultFxFeePct: Number(e.target.value) })
            }
            className="mt-1 h-11 w-full rounded-xl px-3 text-sm tabular-nums focus:outline-none"
            style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
          />
        </label>

        <label className="block">
          <span style={{ color: 'var(--muted)' }}>免稅或退稅 %</span>
          <input
            type="number"
            step="0.5"
            min={0}
            value={values.defaultTaxRefundPct}
            onChange={(e) =>
              onChange({
                ...values,
                defaultTaxRefundPct: Number(e.target.value),
              })
            }
            className="mt-1 h-11 w-full rounded-xl px-3 text-sm tabular-nums focus:outline-none"
            style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
          />
        </label>

        <label className="block">
          <span style={{ color: 'var(--muted)' }}>刷卡回饋 %</span>
          <input
            type="number"
            step="0.1"
            min={0}
            value={values.defaultCashbackPct}
            onChange={(e) =>
              onChange({
                ...values,
                defaultCashbackPct: Number(e.target.value),
              })
            }
            className="mt-1 h-11 w-full rounded-xl px-3 text-sm tabular-nums focus:outline-none"
            style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
          />
        </label>

        <label
          className="flex items-center justify-between gap-2 self-end rounded-xl px-3 h-11"
          style={{ background: 'var(--subtle)' }}
        >
          <span className="leading-tight">回饋全團折抵</span>
          <input
            type="checkbox"
            checked={values.defaultCashbackShared}
            onChange={(e) =>
              onChange({ ...values, defaultCashbackShared: e.target.checked })
            }
            className="h-4 w-4 shrink-0 accent-[#2b5cd9]"
          />
        </label>
      </div>

      <label className="block">
        <span style={{ color: 'var(--muted)' }}>
          消費分類 · 頓號或逗號分隔
        </span>
        <input
          type="text"
          value={values.categoriesText}
          onChange={(e) =>
            onChange({ ...values, categoriesText: e.target.value })
          }
          className="mt-1 w-full rounded-xl px-3 py-2.5 text-sm focus:outline-none"
          style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
        />
      </label>
    </div>
  );
}

interface ModalProps {
  onClose: () => void;
  onCreated: (tripId: string, tripName: string) => Promise<void>;
}

export function CreateTripModal({ onClose, onCreated }: ModalProps) {
  const [values, setValues] = useState<TripSetupValues>({
    ...DEFAULT_TRIP_SETUP,
    name: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit() {
    if (!values.name.trim()) {
      setError('請輸入新帳本名稱');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/trips', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(tripSetupToApiPayload(values)),
      });
      const data = (await res.json()) as {
        trip?: { id: string; name: string };
        error?: string;
      };
      if (!res.ok || !data.trip) {
        throw new Error(data.error || '建立新帳本失敗');
      }
      await onCreated(data.trip.id, data.trip.name);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '建立失敗');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[92vh] w-full max-w-lg md:max-w-xl overflow-y-auto rounded-t-3xl p-5 md:p-6 shadow-2xl space-y-4 sm:rounded-3xl"
        style={{
          background: 'var(--card)',
          color: 'var(--ink)',
          border: '1px solid var(--border)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FolderPlus className="h-5 w-5" style={{ color: 'var(--brand)' }} />
            <div>
              <h2 className="text-base font-bold">建立新帳本</h2>
              <p className="text-xs" style={{ color: 'var(--muted)' }}>
                先設定好幣別、匯率、手續費與分類，完成即進入新帳本
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5"
            style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <div
            className="rounded-xl px-3.5 py-2.5 text-xs font-medium"
            style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
          >
            {error}
          </div>
        )}

        <TripSetupFields
          values={values}
          onChange={setValues}
          nameLabel="新帳本名稱"
          namePlaceholder="例如 2027 首爾秋旅"
        />

        <button
          type="button"
          disabled={saving}
          onClick={handleSubmit}
          className="h-12 w-full rounded-2xl text-sm font-semibold text-white disabled:opacity-50"
          style={{ background: 'var(--brand)' }}
        >
          {saving ? '建立中…' : '建立帳本並進入主畫面'}
        </button>
      </div>
    </div>
  );
}
