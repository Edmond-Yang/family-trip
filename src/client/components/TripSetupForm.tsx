import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  MapPin,
  RefreshCw,
  Sparkles,
  SquarePlus,
  X,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { fetchLatestFxRate } from '../lib/fx-client';
import { APPLE_EASE, RAIL_SPRING, TAP_SPRING } from '../lib/motion';
import { useEdgeSwipeBack } from '../lib/useEdgeSwipeBack';
import { useSheetSwipeDismiss } from '../lib/useSheetSwipeDismiss';
import { formatTrimmedDecimal, normalizeTrimmedNumericText } from '../types';
import { AppleSwitch } from './AppleSwitch';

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

const CURRENT_YEAR = new Date().getFullYear();

type TripPresetKey = 'ja' | 'ko' | 'en' | 'other';

const DEFAULT_NAMES_BY_PRESET: Record<TripPresetKey, string> = {
  ja: `${CURRENT_YEAR} 日本自由行`,
  ko: `${CURRENT_YEAR} 韓國自由行`,
  en: `${CURRENT_YEAR} 英語系自由行`,
  other: `${CURRENT_YEAR} 台灣自由行`,
};

export function getFallbackTripName(v: TripSetupValues): string {
  const year = new Date().getFullYear();
  const firstCity = parseDestinations(v.destination)[0];
  if (firstCity) {
    return `${year} ${firstCity.split('・')[0]}自由行`;
  }
  const key: TripPresetKey =
    v.targetLanguage === 'ko'
      ? 'ko'
      : v.targetLanguage === 'en'
        ? 'en'
        : v.targetLanguage === 'other'
          ? 'other'
          : 'ja';
  return DEFAULT_NAMES_BY_PRESET[key];
}

export const DESTINATION_CHIPS: Record<TripPresetKey, string[]> = {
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
  en: ['紐約', '洛杉磯', '舊金山', '倫敦', '雪梨', '新加坡', '溫哥華'],
  other: ['台北', '台中', '台南', '花蓮', '高雄'],
};

export const HOME_COUNTRY_CHIPS = [
  '台灣',
  '日本',
  '韓國',
  '香港',
  '新加坡',
  '美國',
  '澳洲',
  '英國',
];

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
  name: '',
  targetLanguage: 'ja',
  destination: '',
  homeCountry: '台灣',
  defaultForeignCurrency: 'JPY',
  defaultFxRate: 0.215,
  defaultFxFeePct: 1.5,
  defaultCashbackPct: 0,
  defaultCashbackShared: false,
  defaultTaxRefundPct: 0,
  categoriesText: '餐飲、交通、住宿、購物藥妝、門票體驗、伴手禮、其他',
};

export function tripSetupToApiPayload(v: TripSetupValues) {
  const customCategories = v.categoriesText
    .split(/[、,，\n]/)
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    name: v.name.trim() || getFallbackTripName(v),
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
  enableAiSuggest?: boolean;
  onSubmit?: () => void;
  submitLabel?: string;
  submitting?: boolean;
}

export function TripSetupFields({
  values,
  onChange,
  nameLabel = '帳本名稱',
  namePlaceholder = `例如 ${CURRENT_YEAR} 日本自由行`,
  enableAiSuggest = false,
  onSubmit,
  submitLabel = '建立帳本',
  submitting = false,
}: FieldsProps) {
  const uid = useId();
  const reducedMotion = useReducedMotion();

  const initialPresetKey: TripPresetKey =
    values.targetLanguage === 'ko'
      ? 'ko'
      : values.targetLanguage === 'en'
        ? 'en'
        : values.targetLanguage === 'other'
          ? 'other'
          : 'ja';

  const [step, setStep] = useState<1 | 2>(1);
  const [isCustomDestination, setIsCustomDestination] = useState(
    () =>
      values.destination.trim() !== '' &&
      !DESTINATION_CHIPS[initialPresetKey].includes(values.destination)
  );
  const [fetchingFx, setFetchingFx] = useState(false);
  const [fxHint, setFxHint] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [suggestingName, setSuggestingName] = useState(false);
  const userEditedNameRef = useRef(false);
  const lastNamedKeyRef = useRef<string>('');
  const fxReqIdRef = useRef(0);
  const valuesRef = useRef(values);
  valuesRef.current = values;

  const activePresetKey: TripPresetKey =
    values.targetLanguage === 'ko'
      ? 'ko'
      : values.targetLanguage === 'en'
        ? 'en'
        : values.targetLanguage === 'other'
          ? 'other'
          : 'ja';

  const fxRateInvalid =
    !Number.isFinite(values.defaultFxRate) || values.defaultFxRate <= 0;

  async function requestAiName(targetValues: TripSetupValues, force = false) {
    const destKey = `${targetValues.targetLanguage}|${targetValues.destination.trim()}`;
    if (!force && userEditedNameRef.current && targetValues.name.trim()) {
      return;
    }
    if (
      !force &&
      lastNamedKeyRef.current === destKey &&
      targetValues.name.trim()
    ) {
      return;
    }
    if (!enableAiSuggest) {
      onChange({ ...targetValues, name: getFallbackTripName(targetValues) });
      return;
    }
    setSuggestingName(true);
    try {
      const res = await fetch('/api/trips/suggest-name', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetLanguage: targetValues.targetLanguage,
          destination: targetValues.destination,
          year: new Date().getFullYear(),
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { name?: string };
        if (data.name) {
          lastNamedKeyRef.current = destKey;
          userEditedNameRef.current = false;
          onChange({ ...targetValues, name: data.name });
          return;
        }
      }
      lastNamedKeyRef.current = destKey;
      onChange({ ...targetValues, name: getFallbackTripName(targetValues) });
    } catch {
      lastNamedKeyRef.current = destKey;
      onChange({ ...targetValues, name: getFallbackTripName(targetValues) });
    } finally {
      setSuggestingName(false);
    }
  }

  function handleConfirmDestination() {
    setStep(2);
    void requestAiName(values, false);
  }

  function handleBackToDestination() {
    setShowAdvanced(false);
    setStep(1);
  }

  async function pullLiveRate(cur: string, baseValues: TripSetupValues) {
    const reqId = ++fxReqIdRef.current;
    if (cur === 'TWD') {
      setFetchingFx(false);
      setFxHint(null);
      return;
    }
    setFetchingFx(true);
    setFxHint(null);
    try {
      const quote = await fetchLatestFxRate(cur, 'TWD');
      if (reqId !== fxReqIdRef.current) return;
      onChange({
        ...valuesRef.current,
        ...baseValues,
        destination: valuesRef.current.destination,
        name: valuesRef.current.name,
        defaultForeignCurrency: cur,
        defaultFxRate: quote.rate,
      });
      setFxHint(`已更新 ${quote.date} 即時匯率`);
    } catch {
      if (reqId !== fxReqIdRef.current) return;
      setFxHint('已套用參考匯率');
    } finally {
      if (reqId === fxReqIdRef.current) {
        setFetchingFx(false);
      }
    }
  }

  function applyPreset(preset: TripPresetKey) {
    const prevChips = DESTINATION_CHIPS[activePresetKey];
    const currentDestList = parseDestinations(values.destination);
    const allFromPrevChips =
      currentDestList.length > 0 &&
      currentDestList.every((d) => prevChips.includes(d));
    const nextDestination = allFromPrevChips ? '' : values.destination;
    if (allFromPrevChips) {
      setIsCustomDestination(false);
    }

    if (preset === 'ja') {
      const next: TripSetupValues = {
        ...values,
        destination: nextDestination,
        targetLanguage: 'ja',
        defaultForeignCurrency: 'JPY',
        defaultFxRate: 0.215,
        defaultFxFeePct: 1.5,
        defaultTaxRefundPct: 0,
      };
      onChange(next);
      void pullLiveRate('JPY', next);
    } else if (preset === 'ko') {
      const next: TripSetupValues = {
        ...values,
        destination: nextDestination,
        targetLanguage: 'ko',
        defaultForeignCurrency: 'KRW',
        defaultFxRate: 0.0235,
        defaultFxFeePct: 1.5,
        defaultTaxRefundPct: 0,
      };
      onChange(next);
      void pullLiveRate('KRW', next);
    } else if (preset === 'en') {
      const next: TripSetupValues = {
        ...values,
        destination: nextDestination,
        targetLanguage: 'en',
        defaultForeignCurrency: 'USD',
        defaultFxRate: 32.5,
        defaultFxFeePct: 1.5,
        defaultTaxRefundPct: 0,
      };
      onChange(next);
      void pullLiveRate('USD', next);
    } else {
      fxReqIdRef.current += 1;
      setFetchingFx(false);
      setFxHint(null);
      onChange({
        ...values,
        destination: nextDestination,
        targetLanguage: 'other',
        defaultForeignCurrency: 'TWD',
        defaultFxRate: 1,
        defaultFxFeePct: 0,
        defaultTaxRefundPct: 0,
      });
    }
  }

  function handleFormSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (step === 1) {
      handleConfirmDestination();
      return;
    }
    if (submitting || suggestingName || fxRateInvalid) {
      if (fxRateInvalid) {
        setShowAdvanced(true);
      }
      return;
    }
    onSubmit?.();
  }

  const regionLabel =
    activePresetKey === 'ko'
      ? '韓國'
      : activePresetKey === 'en'
        ? '英語系'
        : activePresetKey === 'other'
          ? '台灣'
          : '日本';

  const destinationSummary = values.destination.trim()
    ? `${regionLabel} · ${values.destination.trim()}`
    : regionLabel;

  const summaryParts =
    values.defaultForeignCurrency === 'TWD'
      ? ['新台幣 TWD', '無海外手續費']
      : [
          `${values.defaultForeignCurrency} ${
            Number.isFinite(values.defaultFxRate) && values.defaultFxRate > 0
              ? values.defaultFxRate
              : '未設定'
          }`,
          `手續費 ${formatTrimmedDecimal(values.defaultFxFeePct)}%`,
          values.defaultTaxRefundPct > 0
            ? `免稅 ${formatTrimmedDecimal(values.defaultTaxRefundPct)}%`
            : null,
          values.defaultCashbackPct > 0
            ? `回饋 ${formatTrimmedDecimal(values.defaultCashbackPct)}%`
            : null,
        ].filter(Boolean);

  const destSelectId = `${uid}-dest-select`;
  const destCustomId = `${uid}-dest-custom`;
  const nameInputId = `${uid}-name`;
  const currencyId = `${uid}-currency`;
  const fxRateId = `${uid}-fx-rate`;
  const fxFeeId = `${uid}-fx-fee`;
  const taxRefundId = `${uid}-tax-refund`;
  const cashbackId = `${uid}-cashback`;
  const cashbackSharedId = `${uid}-cashback-shared`;
  const homeCountryId = `${uid}-home-country`;
  const categoriesId = `${uid}-categories`;
  const advancedPanelId = `${uid}-advanced-panel`;

  const [fxFeeText, setFxFeeText] = useState<string>(() =>
    formatTrimmedDecimal(values.defaultFxFeePct)
  );
  const [taxRefundText, setTaxRefundText] = useState<string>(() =>
    formatTrimmedDecimal(values.defaultTaxRefundPct)
  );
  const [cashbackText, setCashbackText] = useState<string>(() =>
    formatTrimmedDecimal(values.defaultCashbackPct)
  );
  const focusedRateFieldRef = useRef<'fee' | 'refund' | 'cashback' | null>(null);

  useEffect(() => {
    if (focusedRateFieldRef.current !== 'fee') {
      setFxFeeText(formatTrimmedDecimal(values.defaultFxFeePct));
    }
  }, [values.defaultFxFeePct]);

  useEffect(() => {
    if (focusedRateFieldRef.current !== 'refund') {
      setTaxRefundText(formatTrimmedDecimal(values.defaultTaxRefundPct));
    }
  }, [values.defaultTaxRefundPct]);

  useEffect(() => {
    if (focusedRateFieldRef.current !== 'cashback') {
      setCashbackText(formatTrimmedDecimal(values.defaultCashbackPct));
    }
  }, [values.defaultCashbackPct]);

  const { swipeRef: step2SwipeRef, swipeBackTouchProps: step2SwipeBackProps } =
    useEdgeSwipeBack({
      enabled: step === 2,
      onBack: handleBackToDestination,
      edgeWidthPx: 48,
      allowSurfaceSwipe: true,
    });

  return (
    <div ref={step2SwipeRef} {...step2SwipeBackProps}>
      <form onSubmit={handleFormSubmit} noValidate className="space-y-3.5 text-xs">
      {/* Constant-height step navigation header (zero 20px vertical jump) */}
      <div className="h-8 flex items-center">
        {step === 2 ? (
          <motion.div
            key="header-step-2"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{
              duration: reducedMotion ? 0.01 : 0.14,
              ease: APPLE_EASE,
            }}
            className="flex w-full items-center justify-between gap-2"
          >
            <button
              type="button"
              onClick={handleBackToDestination}
              className="relative -ml-1.5 inline-flex h-8 items-center gap-0.5 rounded-xl px-1.5 text-xs font-semibold transition active:opacity-75 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
              style={{ color: 'var(--brand-text)' }}
            >
              <ChevronLeft className="h-4 w-4" />
              <span>返回</span>
            </button>
            <span
              className="text-xs font-semibold tabular-nums"
              style={{ color: 'var(--muted)' }}
            >
              步驟 2 / 2
            </span>
          </motion.div>
        ) : (
          <motion.div
            key="header-step-1"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{
              duration: reducedMotion ? 0.01 : 0.14,
              ease: APPLE_EASE,
            }}
            className="flex w-full items-center justify-between gap-2"
          >
            <span className="font-semibold" style={{ color: 'var(--muted)' }}>
              步驟 1 / 2 · 選擇旅遊地
            </span>
          </motion.div>
        )}
      </div>

      {step === 1 ? (
        <motion.div
          key="trip-step-1"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{
            duration: reducedMotion ? 0.01 : 0.14,
            ease: APPLE_EASE,
          }}
          className="space-y-4"
        >
          {/* 1a. Country / Region */}
          <div className="space-y-1.5">
            <span className="font-medium" style={{ color: 'var(--muted)' }}>
              這趟要去哪裡？
            </span>
            <div
              role="radiogroup"
              aria-label="旅遊國家與幣別"
              className="grid grid-cols-2 gap-1 rounded-[16px] p-1 font-semibold"
              style={{ background: 'var(--subtle)' }}
            >
              {(
                [
                  { id: 'ja', label: '日本 · JPY' },
                  { id: 'ko', label: '韓國 · KRW' },
                  { id: 'en', label: '英語系 · USD' },
                  { id: 'other', label: '台灣 · TWD' },
                ] as const
              ).map((opt) => {
                const active = activePresetKey === opt.id;
                return (
                  <motion.button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    whileTap={reducedMotion ? undefined : TAP_SPRING}
                    onClick={() => applyPreset(opt.id)}
                    className="relative flex h-9 items-center justify-center rounded-[12px] text-xs transition-colors cursor-pointer"
                    style={{ color: active ? 'var(--ink)' : 'var(--muted)' }}
                  >
                    {active && (
                      <motion.span
                        layoutId="trip-preset-pill"
                        transition={
                          reducedMotion ? { duration: 0.01 } : RAIL_SPRING
                        }
                        className="absolute inset-0 rounded-[12px] shadow-xs"
                        style={{ background: 'var(--card)' }}
                      />
                    )}
                    <span className="relative z-10">{opt.label}</span>
                  </motion.button>
                );
              })}
            </div>
          </div>

            {/* 1b. Specific City / Area */}
            <div className="space-y-2">
              <label
                htmlFor={destSelectId}
                className="block font-medium"
                style={{ color: 'var(--muted)' }}
              >
                主要旅遊地點
              </label>
              <div className="relative">
                <select
                  id={destSelectId}
                  value={
                    isCustomDestination
                      ? '__custom__'
                      : DESTINATION_CHIPS[activePresetKey].includes(
                            values.destination
                          )
                        ? values.destination
                        : ''
                  }
                  onChange={(e) => {
                    const next = e.target.value;
                    if (next === '__custom__') {
                      setIsCustomDestination(true);
                      if (
                        DESTINATION_CHIPS[activePresetKey].includes(
                          values.destination
                        )
                      ) {
                        onChange({ ...values, destination: '' });
                      }
                    } else {
                      setIsCustomDestination(false);
                      onChange({ ...values, destination: next });
                    }
                  }}
                  className="min-h-[44px] w-full appearance-none rounded-2xl px-4 pr-10 py-3 text-sm font-medium focus:outline-none"
                  style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                >
                  <option value="">請選擇主要旅遊地點</option>
                  {DESTINATION_CHIPS[activePresetKey].map((city) => (
                    <option key={city} value={city}>
                      {city}
                    </option>
                  ))}
                  <option value="__custom__">自行輸入目的地</option>
                </select>
                <ChevronDown
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2"
                  style={{ color: 'var(--muted)' }}
                />
              </div>

              <AnimatePresence initial={false}>
                {isCustomDestination && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{
                      duration: reducedMotion ? 0.01 : 0.18,
                      ease: APPLE_EASE,
                    }}
                    className="overflow-hidden"
                  >
                    <div className="pt-1.5">
                      <label htmlFor={destCustomId} className="sr-only">
                        自行輸入目的地
                      </label>
                      <input
                        id={destCustomId}
                        type="text"
                        value={values.destination}
                        onChange={(e) =>
                          onChange({ ...values, destination: e.target.value })
                        }
                        placeholder={
                          activePresetKey === 'ko'
                            ? '輸入地點，例如 首爾・明洞、釜山'
                            : activePresetKey === 'en'
                              ? '輸入地點，例如 紐約、倫敦、雪梨'
                              : activePresetKey === 'ja'
                                ? '輸入地點，例如 大阪・心齋橋、京都'
                                : '輸入地點，例如 台北、台南'
                        }
                        className="min-h-[44px] w-full rounded-2xl px-4 py-3 text-sm focus:outline-none"
                        style={{
                          background: 'var(--subtle)',
                          color: 'var(--ink)',
                        }}
                      />
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Step 1 Primary Action */}
            <motion.button
              type="submit"
              whileTap={reducedMotion ? undefined : TAP_SPRING}
              className="btn-soft-brand inline-flex min-h-[46px] w-full items-center justify-center gap-1.5 rounded-2xl text-sm font-semibold transition cursor-pointer"
            >
              <span>下一步 · 帳本名稱</span>
              <ArrowRight className="h-4 w-4" />
            </motion.button>
          </motion.div>
        ) : (
          <motion.div
            key="trip-step-2"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{
              duration: reducedMotion ? 0.01 : 0.14,
              ease: APPLE_EASE,
            }}
            className="space-y-3.5"
          >
            {/* Confirmed Destination Pill */}
            <div
              className="flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5"
              style={{ background: 'var(--subtle)' }}
            >
              <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold">
                <MapPin
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ color: 'var(--brand-text)' }}
                />
                <span className="truncate">{destinationSummary}</span>
              </span>
              <span
                className="shrink-0 text-xs tabular-nums"
                style={{ color: 'var(--muted)' }}
              >
                {CURRENT_YEAR} 年
              </span>
            </div>

            {/* 2a. Ledger Name */}
            <div className="space-y-1.5">
              <div className="flex min-h-[22px] items-center justify-between gap-2">
                <label
                  htmlFor={nameInputId}
                  className="font-medium"
                  style={{ color: 'var(--muted)' }}
                >
                  {nameLabel}
                </label>
                {enableAiSuggest && (
                  <motion.button
                    type="button"
                    whileTap={reducedMotion ? undefined : TAP_SPRING}
                    disabled={suggestingName}
                    onClick={() => void requestAiName(values, true)}
                    className="relative inline-flex h-6 items-center gap-1 rounded-full px-2 text-[11px] font-semibold transition disabled:opacity-50 cursor-pointer before:content-[''] before:absolute before:-inset-y-2.5 before:-inset-x-1.5"
                    style={{
                      background: 'var(--brand-soft)',
                      color: 'var(--brand-text)',
                    }}
                  >
                    <Sparkles
                      className={`h-3 w-3 ${
                        suggestingName ? 'animate-pulse' : ''
                      }`}
                    />
                    <span>{suggestingName ? 'AI 取名中…' : '換一個名字'}</span>
                  </motion.button>
                )}
              </div>
              <input
                id={nameInputId}
                type="text"
                value={values.name}
                onChange={(e) => {
                  userEditedNameRef.current = true;
                  onChange({ ...values, name: e.target.value });
                }}
                placeholder={
                  suggestingName ? 'AI 正在依旅遊地命名…' : namePlaceholder
                }
                className="min-h-[46px] w-full rounded-2xl px-4 py-3 text-[15px] font-semibold focus:outline-none"
                style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
              />
            </div>

            {/* 2b. Single-Line Preset Summary + Progressive Disclosure */}
            <div
              className="overflow-hidden rounded-2xl border"
              style={{
                background: 'var(--subtle)',
                borderColor: 'var(--border)',
              }}
            >
              <button
                type="button"
                aria-expanded={showAdvanced}
                aria-controls={advancedPanelId}
                onClick={() => setShowAdvanced((v) => !v)}
                className="flex min-h-[48px] w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition active:opacity-80"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p
                    className="truncate text-xs font-semibold tabular-nums"
                    style={{ color: 'var(--ink)' }}
                  >
                    {summaryParts.join(' · ')}
                  </p>
                  {fxHint && (
                    <p
                      className="text-[11px]"
                      style={{ color: 'var(--pos-text)' }}
                    >
                      {fxHint}
                    </p>
                  )}
                </div>
                <span
                  className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold"
                  style={{ color: 'var(--brand-text)' }}
                >
                  <span>調整細項</span>
                  <ChevronDown
                    className={`h-4 w-4 transition-transform duration-200 ${
                      showAdvanced ? 'rotate-180' : ''
                    }`}
                  />
                </span>
              </button>

              <AnimatePresence initial={false}>
                {showAdvanced && (
                  <motion.div
                    id={advancedPanelId}
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{
                      duration: reducedMotion ? 0.01 : 0.22,
                      ease: APPLE_EASE,
                    }}
                    className="overflow-hidden"
                  >
                    <div
                      className="space-y-4 border-t px-3.5 py-3.5"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      {/* Group 1: Currency & FX Rate */}
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                          <label
                            htmlFor={currencyId}
                            className="flex min-h-[22px] items-center font-medium"
                            style={{ color: 'var(--muted)' }}
                          >
                            預設外幣
                          </label>
                          <div className="relative">
                            <select
                              id={currencyId}
                              value={values.defaultForeignCurrency}
                              onChange={(e) => {
                                const cur = e.target.value;
                                const next = {
                                  ...values,
                                  defaultForeignCurrency: cur,
                                  defaultFxRate:
                                    cur === 'TWD'
                                      ? 1
                                      : cur === 'KRW'
                                        ? 0.0235
                                        : cur === 'USD'
                                          ? 32.5
                                          : 0.215,
                                };
                                onChange(next);
                                void pullLiveRate(cur, next);
                              }}
                              className="h-11 w-full appearance-none rounded-xl px-3 pr-9 text-sm font-semibold focus:outline-none"
                              style={{
                                background: 'var(--card)',
                                color: 'var(--ink)',
                              }}
                            >
                              <option value="JPY">JPY 日圓</option>
                              <option value="KRW">KRW 韓元</option>
                              <option value="USD">USD 美元</option>
                              <option value="TWD">TWD 新台幣</option>
                            </select>
                            <ChevronDown
                              aria-hidden="true"
                              className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2"
                              style={{ color: 'var(--muted)' }}
                            />
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex min-h-[22px] items-center justify-between gap-1">
                            <label
                              htmlFor={fxRateId}
                              className="font-medium"
                              style={{ color: 'var(--muted)' }}
                            >
                              預設匯率
                            </label>
                            {values.defaultForeignCurrency !== 'TWD' && (
                              <button
                                type="button"
                                disabled={fetchingFx}
                                onClick={() =>
                                  void pullLiveRate(
                                    values.defaultForeignCurrency,
                                    values
                                  )
                                }
                                className="relative inline-flex h-6 items-center gap-1 rounded-full px-1.5 text-[11px] font-semibold transition active:opacity-75 disabled:opacity-50 cursor-pointer before:content-[''] before:absolute before:-inset-y-2.5 before:-inset-x-2"
                                style={{ color: 'var(--brand-text)' }}
                              >
                                <RefreshCw
                                  className={`h-3 w-3 ${
                                    fetchingFx ? 'animate-spin' : ''
                                  }`}
                                />
                                <span>{fetchingFx ? '抓取中' : '抓即時'}</span>
                              </button>
                            )}
                          </div>
                          <input
                            id={fxRateId}
                            type="number"
                            inputMode="decimal"
                            step="0.0005"
                            min={0.0001}
                            value={
                              Number.isFinite(values.defaultFxRate)
                                ? values.defaultFxRate
                                : ''
                            }
                            aria-invalid={fxRateInvalid}
                            onChange={(e) => {
                              setFxHint(null);
                              const raw = e.target.value;
                              onChange({
                                ...values,
                                defaultFxRate:
                                  raw === '' ? Number.NaN : Number(raw),
                              });
                            }}
                            className="h-11 w-full rounded-xl px-3 text-sm tabular-nums focus:outline-none"
                            style={{
                              background: 'var(--card)',
                              color: 'var(--ink)',
                              border: fxRateInvalid
                                ? '1px solid var(--danger)'
                                : '1px solid transparent',
                            }}
                          />
                          {fxRateInvalid && (
                            <p
                              role="alert"
                              className="text-[11px] font-medium"
                              style={{ color: 'var(--danger)' }}
                            >
                              請輸入大於 0 的有效匯率
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Group 2: Card Fees, Tax Refund & Cashback */}
                      <div
                        className="grid grid-cols-2 gap-3 border-t pt-3.5"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        <div className="space-y-1.5">
                          <div className="flex min-h-[22px] items-center justify-between gap-1">
                            <label
                              htmlFor={fxFeeId}
                              className="font-medium"
                              style={{ color: 'var(--muted)' }}
                            >
                              海外手續費 %
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                setFxFeeText('0');
                                onChange({ ...values, defaultFxFeePct: 0 });
                              }}
                              className="relative inline-flex h-6 items-center rounded-full px-1.5 text-[11px] font-semibold transition active:opacity-75 cursor-pointer before:content-[''] before:absolute before:-inset-y-2.5 before:-inset-x-2"
                              style={{ color: 'var(--brand-text)' }}
                            >
                              清零
                            </button>
                          </div>
                          <input
                            id={fxFeeId}
                            type="number"
                            inputMode="decimal"
                            step="0.1"
                            min={0}
                            value={fxFeeText}
                            onFocus={() => {
                              focusedRateFieldRef.current = 'fee';
                            }}
                            onChange={(e) => {
                              const raw = e.target.value;
                              setFxFeeText(raw);
                              const parsed =
                                raw.trim() === '' ? 0 : Number(raw);
                              if (Number.isFinite(parsed)) {
                                onChange({
                                  ...values,
                                  defaultFxFeePct: Math.max(0, parsed),
                                });
                              }
                            }}
                            onBlur={() => {
                              focusedRateFieldRef.current = null;
                              const cleanedText =
                                normalizeTrimmedNumericText(fxFeeText) || '0';
                              const cleaned = Number(cleanedText);
                              setFxFeeText(cleanedText);
                              if (
                                Number.isFinite(cleaned) &&
                                cleaned !== values.defaultFxFeePct
                              ) {
                                onChange({ ...values, defaultFxFeePct: cleaned });
                              }
                            }}
                            className="h-11 w-full rounded-xl px-3 text-sm tabular-nums focus:outline-none"
                            style={{
                              background: 'var(--card)',
                              color: 'var(--ink)',
                            }}
                          />
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex min-h-[22px] items-center justify-between gap-1">
                            <label
                              htmlFor={taxRefundId}
                              className="font-medium"
                              style={{ color: 'var(--muted)' }}
                            >
                              免稅或退稅 %
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                setTaxRefundText('0');
                                onChange({ ...values, defaultTaxRefundPct: 0 });
                              }}
                              className="relative inline-flex h-6 items-center rounded-full px-1.5 text-[11px] font-semibold transition active:opacity-75 cursor-pointer before:content-[''] before:absolute before:-inset-y-2.5 before:-inset-x-2"
                              style={{ color: 'var(--brand-text)' }}
                            >
                              清零
                            </button>
                          </div>
                          <input
                            id={taxRefundId}
                            type="number"
                            inputMode="decimal"
                            step="0.5"
                            min={0}
                            value={taxRefundText}
                            onFocus={() => {
                              focusedRateFieldRef.current = 'refund';
                            }}
                            onChange={(e) => {
                              const raw = e.target.value;
                              setTaxRefundText(raw);
                              const parsed =
                                raw.trim() === '' ? 0 : Number(raw);
                              if (Number.isFinite(parsed)) {
                                onChange({
                                  ...values,
                                  defaultTaxRefundPct: Math.max(0, parsed),
                                });
                              }
                            }}
                            onBlur={() => {
                              focusedRateFieldRef.current = null;
                              const cleanedText =
                                normalizeTrimmedNumericText(taxRefundText) ||
                                '0';
                              const cleaned = Number(cleanedText);
                              setTaxRefundText(cleanedText);
                              if (
                                Number.isFinite(cleaned) &&
                                cleaned !== values.defaultTaxRefundPct
                              ) {
                                onChange({
                                  ...values,
                                  defaultTaxRefundPct: cleaned,
                                });
                              }
                            }}
                            className="h-11 w-full rounded-xl px-3 text-sm tabular-nums focus:outline-none"
                            style={{
                              background: 'var(--card)',
                              color: 'var(--ink)',
                            }}
                          />
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex min-h-[22px] items-center justify-between gap-1">
                            <label
                              htmlFor={cashbackId}
                              className="font-medium"
                              style={{ color: 'var(--muted)' }}
                            >
                              刷卡回饋 %
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                setCashbackText('0');
                                onChange({ ...values, defaultCashbackPct: 0 });
                              }}
                              className="relative inline-flex h-6 items-center rounded-full px-1.5 text-[11px] font-semibold transition active:opacity-75 cursor-pointer before:content-[''] before:absolute before:-inset-y-2.5 before:-inset-x-2"
                              style={{ color: 'var(--brand-text)' }}
                            >
                              清零
                            </button>
                          </div>
                          <input
                            id={cashbackId}
                            type="number"
                            inputMode="decimal"
                            step="0.1"
                            min={0}
                            value={cashbackText}
                            onFocus={() => {
                              focusedRateFieldRef.current = 'cashback';
                            }}
                            onChange={(e) => {
                              const raw = e.target.value;
                              setCashbackText(raw);
                              const parsed =
                                raw.trim() === '' ? 0 : Number(raw);
                              if (Number.isFinite(parsed)) {
                                onChange({
                                  ...values,
                                  defaultCashbackPct: Math.max(0, parsed),
                                });
                              }
                            }}
                            onBlur={() => {
                              focusedRateFieldRef.current = null;
                              const cleanedText =
                                normalizeTrimmedNumericText(cashbackText) ||
                                '0';
                              const cleaned = Number(cleanedText);
                              setCashbackText(cleanedText);
                              if (
                                Number.isFinite(cleaned) &&
                                cleaned !== values.defaultCashbackPct
                              ) {
                                onChange({
                                  ...values,
                                  defaultCashbackPct: cleaned,
                                });
                              }
                            }}
                            className="h-11 w-full rounded-xl px-3 text-sm tabular-nums focus:outline-none"
                            style={{
                              background: 'var(--card)',
                              color: 'var(--ink)',
                            }}
                          />
                        </div>

                        <div
                          className="flex min-h-[44px] items-center justify-between gap-2 self-end rounded-xl px-3 py-2"
                          style={{ background: 'var(--card)' }}
                        >
                          <label
                            htmlFor={cashbackSharedId}
                            className="cursor-pointer text-xs font-medium leading-tight"
                            style={{ color: 'var(--ink)' }}
                          >
                            回饋全團折抵
                          </label>
                          <AppleSwitch
                            id={cashbackSharedId}
                            size="sm"
                            checked={values.defaultCashbackShared}
                            onChange={(checked) =>
                              onChange({
                                ...values,
                                defaultCashbackShared: checked,
                              })
                            }
                          />
                        </div>
                      </div>

                      {/* Group 3: Customs Home Country & Categories */}
                      <div
                        className="space-y-3 border-t pt-3.5"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        <div className="space-y-1.5">
                          <label
                            htmlFor={homeCountryId}
                            className="block font-medium"
                            style={{ color: 'var(--muted)' }}
                          >
                            回程國家 · 海關檢疫判斷用
                          </label>
                          <div className="relative">
                            <select
                              id={homeCountryId}
                              value={
                                HOME_COUNTRY_CHIPS.includes(values.homeCountry)
                                  ? values.homeCountry
                                  : '台灣'
                              }
                              onChange={(e) =>
                                onChange({
                                  ...values,
                                  homeCountry: e.target.value,
                                })
                              }
                              className="h-11 w-full appearance-none rounded-xl px-3 pr-9 text-sm font-medium focus:outline-none"
                              style={{
                                background: 'var(--card)',
                                color: 'var(--ink)',
                              }}
                            >
                              {HOME_COUNTRY_CHIPS.map((hc) => (
                                <option key={hc} value={hc}>
                                  {hc}
                                </option>
                              ))}
                            </select>
                            <ChevronDown
                              aria-hidden="true"
                              className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2"
                              style={{ color: 'var(--muted)' }}
                            />
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <label
                            htmlFor={categoriesId}
                            className="block font-medium"
                            style={{ color: 'var(--muted)' }}
                          >
                            消費分類 · 頓號或逗號分隔
                          </label>
                          <input
                            id={categoriesId}
                            type="text"
                            value={values.categoriesText}
                            onChange={(e) =>
                              onChange({
                                ...values,
                                categoriesText: e.target.value,
                              })
                            }
                            className="h-11 w-full rounded-xl px-3 text-sm focus:outline-none"
                            style={{
                              background: 'var(--card)',
                              color: 'var(--ink)',
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <AnimatePresence initial={false}>
              {fxRateInvalid && !showAdvanced && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{
                    duration: reducedMotion ? 0.01 : 0.18,
                    ease: APPLE_EASE,
                  }}
                  className="overflow-hidden"
                >
                  <p
                    role="alert"
                    className="rounded-xl px-3 py-2 text-xs font-medium"
                    style={{
                      background: 'var(--danger-soft)',
                      color: 'var(--danger)',
                    }}
                  >
                    預設匯率必須大於 0，請展開「調整細項」修正後再建立帳本。
                  </p>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Step 2 Submit Button */}
            {onSubmit && (
              <motion.button
                type="submit"
                whileTap={reducedMotion ? undefined : TAP_SPRING}
                disabled={submitting || suggestingName || fxRateInvalid}
                className="btn-soft-brand min-h-[46px] w-full rounded-2xl text-sm font-semibold transition disabled:opacity-45 cursor-pointer"
              >
                {submitting ? '建立中…' : submitLabel}
              </motion.button>
            )}
          </motion.div>
        )}
      </form>
    </div>
  );
}

interface ModalProps {
  onClose: () => void;
  onDismissStart?: () => void;
  onCreated: (tripId: string, tripName: string) => Promise<void>;
}

export function CreateTripModal({
  onClose,
  onDismissStart,
  onCreated,
}: ModalProps) {
  const titleId = useId();
  const subtitleId = useId();
  const reducedMotion = useReducedMotion();
  const [isDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 640px)').matches;
  });

  const [values, setValues] = useState<TripSetupValues>({
    ...DEFAULT_TRIP_SETUP,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { sheetRef, backdropRef, dismiss, handleTouchProps } =
    useSheetSwipeDismiss({ onClose, onDismissStart });

  const savingRef = useRef(saving);
  savingRef.current = saving;
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (!savingRef.current) {
          dismissRef.current();
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, []);

  async function handleSubmit() {
    if (!Number.isFinite(values.defaultFxRate) || values.defaultFxRate <= 0) {
      setError('請輸入大於 0 的有效匯率');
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
      dismiss();
    } catch (err) {
      setError(err instanceof Error ? err.message : '建立失敗');
    } finally {
      setSaving(false);
    }
  }

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
      onClick={(e) => e.stopPropagation()}
    >
      <div
        ref={backdropRef}
        className="absolute inset-x-0 -inset-y-24"
        onClick={() => {
          if (!saving) dismiss();
        }}
      >
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: reducedMotion ? 0.01 : 0.22, ease: APPLE_EASE }}
          className="apple-sheet-scrim h-full w-full"
        />
      </div>

      <div
        ref={sheetRef}
        className="relative z-10 flex w-full justify-center will-change-transform sm:max-w-md"
      >
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={subtitleId}
          initial={
            reducedMotion
              ? { opacity: 0 }
              : isDesktop
                ? { opacity: 0, scale: 0.96 }
                : { y: '100%' }
          }
          animate={
            reducedMotion
              ? { opacity: 1 }
              : isDesktop
                ? { opacity: 1, scale: 1 }
                : { y: 0 }
          }
          transition={{
            duration: reducedMotion ? 0.01 : 0.28,
            ease: APPLE_EASE,
          }}
          className="apple-sheet-elevated apple-bottom-sheet flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-[28px] border-t sm:rounded-[28px] sm:border"
          style={{
            background: 'var(--sheet-surface)',
            color: 'var(--ink)',
            borderColor: 'var(--border)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Swipe-down header with grabber */}
          <div
            className="shrink-0 px-5 pt-2.5 pb-3 sm:pt-4"
            {...(saving ? {} : handleTouchProps)}
          >
            <div className="apple-sheet-grabber mb-2.5 sm:hidden" aria-hidden="true" />
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5 pt-0.5">
                <span
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl"
                  style={{
                    background: 'var(--brand-soft)',
                    color: 'var(--brand-text)',
                  }}
                >
                  <SquarePlus className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <h2 id={titleId} className="text-base font-bold">
                    建立新帳本
                  </h2>
                  <p
                    id={subtitleId}
                    className="text-xs"
                    style={{ color: 'var(--muted)' }}
                  >
                    先選好旅遊地點，再設定帳本名稱與細項
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={saving}
                aria-label="關閉"
                onClick={dismiss}
                className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:scale-95 disabled:opacity-45 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Scrollable form body */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-1 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] space-y-3.5 sm:pb-5">
            {error && (
              <div
                role="alert"
                className="rounded-xl px-3.5 py-2.5 text-xs font-medium"
                style={{
                  background: 'var(--danger-soft)',
                  color: 'var(--danger)',
                }}
              >
                {error}
              </div>
            )}

            <TripSetupFields
              values={values}
              onChange={setValues}
              nameLabel="帳本名稱"
              namePlaceholder={`例如 ${CURRENT_YEAR} 日本自由行`}
              onSubmit={() => void handleSubmit()}
              submitLabel="建立帳本"
              submitting={saving}
            />
          </div>
        </motion.div>
      </div>
    </div>,
    document.body
  );
}
