import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Calculator, Delete, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { APPLE_EASE } from '../lib/motion';
import { useSheetSwipeDismiss } from '../lib/useSheetSwipeDismiss';
import {
  formatForeign,
  formatTrimmedDecimal,
  formatTwd,
  normalizeTrimmedNumericText,
  type TripDetail,
} from '../types';
import { AppleSwitch } from './AppleSwitch';

interface Props {
  trip: TripDetail;
  personalFxFeeBps?: number | null;
  personalCashbackBps?: number | null;
  onClose: () => void;
  onDismissStart?: () => void;
  onNotify: (msg: string) => void;
}

type EvalResult =
  | { kind: 'empty' }
  | { kind: 'ok'; value: number }
  | { kind: 'negative' }
  | { kind: 'incomplete' };

/**
 * Safe arithmetic evaluator supporting +, -, *, /, parentheses, and decimals.
 * Distinguishes empty, negative, and incomplete expressions cleanly.
 */
function evalMathExpression(raw: string): EvalResult {
  const cleaned = raw
    .replace(/,/g, '')
    .replace(/[×xX]/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/\s+/g, '');
  if (!cleaned) return { kind: 'empty' };
  if (!/^[0-9.+\-*/()]+$/.test(cleaned)) return { kind: 'incomplete' };

  let pos = 0;
  function parseExpr(): number | null {
    let left = parseTerm();
    if (left === null) return null;
    while (
      pos < cleaned.length &&
      (cleaned[pos] === '+' || cleaned[pos] === '-')
    ) {
      const op = cleaned[pos++];
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }
  function parseTerm(): number | null {
    let left = parseFactor();
    if (left === null) return null;
    while (
      pos < cleaned.length &&
      (cleaned[pos] === '*' || cleaned[pos] === '/')
    ) {
      const op = cleaned[pos++];
      const right = parseFactor();
      if (right === null || (op === '/' && right === 0)) return null;
      left = op === '*' ? left * right : left / right;
    }
    return left;
  }
  function parseFactor(): number | null {
    if (cleaned[pos] === '+') {
      pos++;
      return parseFactor();
    }
    if (cleaned[pos] === '-') {
      pos++;
      const v = parseFactor();
      return v === null ? null : -v;
    }
    if (cleaned[pos] === '(') {
      pos++;
      const v = parseExpr();
      if (v === null || cleaned[pos] !== ')') return null;
      pos++;
      return v;
    }
    const start = pos;
    while (pos < cleaned.length && /[0-9.]/.test(cleaned[pos]!)) pos++;
    if (pos === start) return null;
    const num = Number(cleaned.slice(start, pos));
    return Number.isFinite(num) ? num : null;
  }

  const val = parseExpr();
  if (val === null || pos !== cleaned.length || !Number.isFinite(val)) {
    return { kind: 'incomplete' };
  }
  if (val < 0) {
    return { kind: 'negative' };
  }
  return { kind: 'ok', value: Math.round(val) };
}

function normalizeCalcInput(raw: string): string {
  return raw
    .replace(/[*＊]/g, '×')
    .replace(/[/／]/g, '÷')
    .replace(/-/g, '−');
}

const OPERATORS: ReadonlyArray<{ label: string; val: string; aria: string }> = [
  { label: '+', val: '+', aria: '加' },
  { label: '−', val: '−', aria: '減' },
  { label: '×', val: '×', aria: '乘' },
  { label: '÷', val: '÷', aria: '除' },
];

export function PriceCalcModal({
  trip,
  personalFxFeeBps = null,
  onClose,
  onDismissStart,
}: Props) {
  const titleId = useId();
  const feeSwitchId = useId();
  const reducedMotion = useReducedMotion();
  const [isDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 640px)').matches;
  });
  const [waapiDismissed, setWaapiDismissed] = useState(false);
  const { sheetRef, backdropRef, dismiss, handleTouchProps } =
    useSheetSwipeDismiss({
      onClose,
      onDismissStart: () => {
        setWaapiDismissed(true);
        onDismissStart?.();
      },
    });
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;
  const exprInputRef = useRef<HTMLInputElement | null>(null);
  const applyEqualsRef = useRef<() => void>(() => {});

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        dismissRef.current();
        return;
      }
      const target = e.target;
      const inInput =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement;
      if (inInput) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        applyEqualsRef.current();
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        setExpr((prev) => prev.slice(0, -1));
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const defaultFeePct = Number(
    ((personalFxFeeBps ?? trip.defaultFxFeeBps) / 100).toFixed(2)
  );

  const [currency, setCurrency] = useState(
    trip.defaultForeignCurrency || 'JPY'
  );
  const [expr, setExpr] = useState('');
  const [includeFee, setIncludeFee] = useState(false);
  const [feePct, setFeePct] = useState(defaultFeePct > 0 ? defaultFeePct : 1.5);
  const [feePctText, setFeePctText] = useState(() =>
    formatTrimmedDecimal(defaultFeePct > 0 ? defaultFeePct : 1.5)
  );
  const feePctFocusedRef = useRef(false);
  useEffect(() => {
    if (!feePctFocusedRef.current) {
      setFeePctText(formatTrimmedDecimal(feePct));
    }
  }, [feePct]);

  const evalResult = useMemo(() => evalMathExpression(expr), [expr]);
  const evaluatedForeign = evalResult.kind === 'ok' ? evalResult.value : null;
  const isInvalidExpr =
    evalResult.kind === 'incomplete' || evalResult.kind === 'negative';
  const amountMinor = evaluatedForeign ?? 0;
  const hasOperator = /[+\-*/×÷−()]/.test(expr);

  const isFallbackRate =
    currency !== 'TWD' && currency !== trip.defaultForeignCurrency;

  const fxRate = useMemo(() => {
    if (currency === 'TWD') return 1;
    if (currency === trip.defaultForeignCurrency) {
      return trip.lockFxRate
        ? trip.defaultFxRate
        : (trip.myFxRate ?? trip.defaultFxRate);
    }
    if (currency === 'KRW') return 0.0235;
    if (currency === 'JPY') return 0.215;
    if (currency === 'USD') return 32.5;
    return trip.lockFxRate
      ? trip.defaultFxRate
      : (trip.myFxRate ?? trip.defaultFxRate);
  }, [
    currency,
    trip.defaultForeignCurrency,
    trip.defaultFxRate,
    trip.lockFxRate,
    trip.myFxRate,
  ]);

  const calc = useMemo(() => {
    const baseTwd = Math.round(amountMinor * fxRate);
    const feeTwd =
      includeFee && currency !== 'TWD' && feePct > 0
        ? Math.round((baseTwd * feePct) / 100)
        : 0;
    return {
      baseTwd,
      feeTwd,
      finalTwd: baseTwd + feeTwd,
    };
  }, [amountMinor, fxRate, includeFee, currency, feePct]);

  const currencies = useMemo(() => {
    const primary = trip.defaultForeignCurrency || 'JPY';
    return Array.from(new Set<string>([primary, 'USD']));
  }, [trip.defaultForeignCurrency]);

  function appendToken(token: string) {
    setExpr((prev) => prev + token);
  }

  function applyEquals() {
    if (evaluatedForeign !== null) {
      setExpr(String(evaluatedForeign));
    }
  }
  applyEqualsRef.current = applyEquals;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Outer non-motion backdrop owned by useSheetSwipeDismiss */}
      <div
        ref={backdropRef}
        className="absolute inset-x-0 -inset-y-24"
        onClick={dismiss}
      >
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{
            opacity: 0,
            transition: { duration: waapiDismissed || reducedMotion ? 0.01 : 0.18, ease: APPLE_EASE },
          }}
          transition={{ duration: reducedMotion ? 0.01 : 0.2, ease: APPLE_EASE }}
          className="apple-sheet-scrim h-full w-full"
        />
      </div>

      {/* Outer non-motion sheet wrapper owned by useSheetSwipeDismiss */}
      <div
        ref={sheetRef}
        className="relative z-10 flex w-full justify-center will-change-transform sm:max-w-md"
      >
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          initial={
            reducedMotion
              ? { opacity: 0 }
              : isDesktop
                ? { opacity: 0, scale: 0.96, y: 8 }
                : { y: '100%' }
          }
          animate={
            reducedMotion
              ? { opacity: 1 }
              : isDesktop
                ? { opacity: 1, scale: 1, y: 0 }
                : { y: 0 }
          }
          exit={
            waapiDismissed || reducedMotion
              ? { opacity: 0, transition: { duration: 0.01 } }
              : isDesktop
                ? { opacity: 0, scale: 0.96, y: 8, transition: { duration: 0.18, ease: APPLE_EASE } }
                : { y: '100%', transition: { duration: 0.22, ease: APPLE_EASE } }
          }
          transition={{
            duration: reducedMotion ? 0.01 : 0.28,
            ease: APPLE_EASE,
          }}
          className="apple-sheet-elevated apple-bottom-sheet flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-[28px] border-t sm:max-h-[88dvh] sm:rounded-[28px] sm:border"
          style={{
            background: 'var(--sheet-surface, var(--card))',
            color: 'var(--ink)',
            borderColor: 'var(--border)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Swipe-down Sheet Header */}
          <div className="shrink-0 px-5 pt-2.5 pb-2 sm:pt-4" {...handleTouchProps}>
            <div className="apple-sheet-grabber mb-2 sm:hidden" aria-hidden="true" />
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calculator
                  className="h-4 w-4 shrink-0"
                  style={{ color: 'var(--brand-text, var(--brand))' }}
                  aria-hidden="true"
                />
                <h2
                  id={titleId}
                  className="text-base font-bold tracking-tight"
                >
                  計算機
                </h2>
              </div>
              <button
                type="button"
                onClick={dismiss}
                aria-label="關閉"
                className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:scale-95 motion-reduce:transition-none cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-1 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] space-y-3 sm:pb-5">
            {/* Primary Focus: Currency + Amount / Math Expression Input */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {currencies.map((cur) => {
                    const active = currency === cur;
                    return (
                      <button
                        key={cur}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setCurrency(cur)}
                        className="relative h-8 rounded-full px-3 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-0.5"
                        style={
                          active
                            ? {
                                background: 'var(--brand-soft)',
                                color: 'var(--brand-text, var(--brand))',
                              }
                            : {
                                background: 'var(--subtle)',
                                color: 'var(--muted)',
                              }
                        }
                      >
                        {cur}
                      </button>
                    );
                  })}
                </div>
                <span
                  className="inline-flex h-8 items-center rounded-full px-3 text-xs tabular-nums"
                  style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
                >
                  1 {currency} = NT${fxRate}
                  {isFallbackRate ? ' · 參考匯率' : ''}
                </span>
              </div>

              <div
                className="rounded-2xl px-3.5 py-2.5 space-y-2"
                style={{
                  background: 'var(--subtle)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="flex items-center gap-2">
                  <span
                    className="shrink-0 text-xs font-bold"
                    style={{ color: 'var(--muted)' }}
                  >
                    {currency}
                  </span>
                  <input
                    ref={exprInputRef}
                    type="text"
                    inputMode="decimal"
                    aria-label="外幣金額或算式"
                    value={expr}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const normalized = normalizeCalcInput(raw);
                      const caretStart = e.target.selectionStart;
                      const caretEnd = e.target.selectionEnd;
                      setExpr(normalized);
                      if (
                        normalized !== raw &&
                        caretStart !== null &&
                        caretEnd !== null
                      ) {
                        window.requestAnimationFrame(() => {
                          const input = exprInputRef.current;
                          if (input && document.activeElement === input) {
                            input.setSelectionRange(caretStart, caretEnd);
                          }
                        });
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        applyEquals();
                      }
                    }}
                    placeholder="0"
                    className="min-w-0 flex-1 bg-transparent text-right text-2xl font-bold tabular-nums placeholder:text-[var(--muted)] focus:outline-none"
                    style={{ color: 'var(--ink)' }}
                  />
                  {expr && (
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setExpr((prev) => prev.slice(0, -1))}
                      aria-label="退格"
                      className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition active:scale-95 motion-reduce:transition-none cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                      style={{ color: 'var(--muted)' }}
                    >
                      <Delete className="h-4 w-4" />
                    </button>
                  )}
                </div>

                {hasOperator && evaluatedForeign !== null && (
                  <div
                    className="flex items-center justify-end text-xs font-semibold tabular-nums"
                    style={{ color: 'var(--brand-text, var(--brand))' }}
                  >
                    <span>= {formatForeign(currency, evaluatedForeign)}</span>
                  </div>
                )}

                {isInvalidExpr && (
                  <div
                    className="flex items-center justify-end text-xs font-medium"
                    style={{ color: 'var(--muted)' }}
                  >
                    <span>
                      {evalResult.kind === 'negative'
                        ? '金額不可為負 · 算式未完成'
                        : '算式未完成'}
                    </span>
                  </div>
                )}

                {/* Crisp 5-col Operator Bar (+ − × ÷ =/AC) */}
                <div className="grid grid-cols-5 gap-1.5 pt-0.5">
                  {OPERATORS.map((op) => (
                    <button
                      key={op.label}
                      type="button"
                      aria-label={op.aria}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => appendToken(op.val)}
                      className="h-10 rounded-xl text-base font-bold transition active:scale-95 motion-reduce:transition-none cursor-pointer"
                      style={{
                        background: 'var(--card)',
                        color: 'var(--ink)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      {op.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    aria-label={hasOperator ? '計算結果' : '全部清除'}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      if (hasOperator) {
                        applyEquals();
                      } else {
                        setExpr('');
                      }
                    }}
                    className={`h-10 rounded-xl text-sm font-bold transition active:scale-95 motion-reduce:transition-none cursor-pointer ${
                      hasOperator ? 'btn-soft-brand' : ''
                    }`}
                    style={
                      hasOperator
                        ? undefined
                        : {
                            background: 'var(--card)',
                            color: 'var(--muted)',
                            border: '1px solid var(--border)',
                          }
                    }
                  >
                    {hasOperator ? '=' : 'AC'}
                  </button>
                </div>
              </div>
            </div>

            {/* Hero TWD Result Strip */}
            <div className="colored-hero-card rounded-2xl px-4 py-3 text-white space-y-1">
              <div className="flex items-baseline justify-between gap-2 tabular-nums">
                <span className="text-xs font-medium text-white/95">台幣</span>
                <span className="text-3xl font-bold tracking-tight text-white">
                  {isInvalidExpr ? '—' : formatTwd(calc.finalTwd)}
                </span>
              </div>
              {isInvalidExpr ? (
                <div className="flex items-center justify-end text-xs text-white/95">
                  <span>算式未完成</span>
                </div>
              ) : (
                calc.feeTwd > 0 && (
                  <div className="flex items-center justify-end gap-2.5 text-xs text-white/95 tabular-nums">
                    <span>原幣 {formatTwd(calc.baseTwd)}</span>
                    <span>+ 手續費 {formatTwd(calc.feeTwd)}</span>
                  </div>
                )
              )}
            </div>

            {/* Unified Accessible Foreign Transaction Fee Row (no space-y jump with height:0) */}
            {currency !== 'TWD' && (
              <div
                className="rounded-2xl px-4 py-2 text-xs"
                style={{
                  background: 'var(--subtle)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="flex min-h-[38px] items-center justify-between gap-3">
                  <label
                    htmlFor={feeSwitchId}
                    className="flex-1 cursor-pointer select-none text-sm font-semibold"
                    style={{ color: 'var(--ink)' }}
                  >
                    加上海外手續費
                    {includeFee && (
                      <span
                        className="ml-2 text-xs font-semibold tabular-nums"
                        style={{ color: 'var(--brand-text, var(--brand))' }}
                      >
                        {formatTrimmedDecimal(feePct)}%
                      </span>
                    )}
                  </label>
                  <AppleSwitch
                    id={feeSwitchId}
                    checked={includeFee}
                    onChange={setIncludeFee}
                  />
                </div>

                <AnimatePresence initial={false}>
                  {includeFee && (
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
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-2.5 pb-1">
                        {[1.5, 2].map((pct) => {
                          const active = feePct === pct;
                          return (
                            <button
                              key={pct}
                              type="button"
                              aria-pressed={active}
                              onClick={() => setFeePct(pct)}
                              className="relative h-8 rounded-xl px-3 text-xs font-semibold tabular-nums transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-0.5"
                              style={
                                active
                                  ? {
                                      background: 'var(--brand-soft)',
                                      color: 'var(--brand-text, var(--brand))',
                                    }
                                  : {
                                      background: 'var(--card)',
                                      color: 'var(--muted)',
                                      border: '1px solid var(--border)',
                                    }
                              }
                            >
                              {pct}%
                            </button>
                          );
                        })}
                        <div
                          className="flex h-8 items-center gap-1 rounded-xl px-2.5"
                          style={{
                            background: 'var(--card)',
                            border: '1px solid var(--border)',
                          }}
                        >
                          <input
                            type="number"
                            inputMode="decimal"
                            step="0.1"
                            min={0}
                            max={10}
                            aria-label="自訂海外手續費百分比"
                            value={feePctText}
                            onFocus={() => {
                              feePctFocusedRef.current = true;
                            }}
                            onChange={(e) => {
                              const raw = e.target.value;
                              setFeePctText(raw);
                              const next = raw.trim() === '' ? 0 : Number(raw);
                              if (Number.isFinite(next)) {
                                setFeePct(Math.min(10, Math.max(0, next)));
                              }
                            }}
                            onBlur={() => {
                              feePctFocusedRef.current = false;
                              const clamped = Math.min(10, Math.max(0, feePct));
                              const cleanedText =
                                normalizeTrimmedNumericText(
                                  String(clamped)
                                ) || '0';
                              setFeePctText(cleanedText);
                              setFeePct(Number(cleanedText));
                            }}
                            className="w-16 bg-transparent text-right text-sm font-semibold tabular-nums focus:outline-none"
                            style={{ color: 'var(--ink)' }}
                          />
                          <span
                            className="text-xs font-semibold"
                            style={{ color: 'var(--muted)' }}
                          >
                            %
                          </span>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}
          </div>
        </motion.div>
      </div>
    </div>
  );
}
