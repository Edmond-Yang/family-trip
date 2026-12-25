import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  CheckCircle2,
  Mic,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type { ExpenseLineItem, SplitMode } from '../../shared/ledger-math';
import { APPLE_EASE } from '../lib/motion';
import { blobToDataUrl, pickSupportedAudioMimeType } from '../lib/speech';
import type { TripDetail } from '../types';
import { AiThinkingIndicator } from './AiThinkingIndicator';

export interface AiSplitAssignment {
  transcript?: string;
  summary?: string;
  paidByUserId?: string | null;
  paymentMethod?: 'card' | 'cash' | null;
  isPersonal?: boolean;
  deferSplit?: boolean;
  splitMode?: SplitMode | null;
  participantIds?: string[];
  shares?: Record<string, number>;
  exactForeignAmounts?: Record<string, number>;
  itemAssignments?: Array<{ itemId: string; participantIds: string[] }>;
}

interface Props {
  tripId: string;
  title: string;
  currency: string;
  totalForeignMinor: number;
  paidBy: string;
  splitMode: SplitMode;
  items: ExpenseLineItem[];
  onApply: (result: AiSplitAssignment) => void;
  aiStatus?: TripDetail['aiStatus'];
  canUndo?: boolean;
  onUndo?: () => void;
}

export function AiSplitAssistant({
  tripId,
  title,
  currency,
  totalForeignMinor,
  paidBy,
  splitMode,
  items,
  onApply,
  aiStatus,
  canUndo = false,
  onUndo,
}: Props) {
  const reducedMotion = useReducedMotion();
  const aiUnavailable = aiStatus?.available === false;
  const audioSupported = aiStatus?.supportsAudio !== false;

  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<{
    summary: string;
    transcript?: string;
  } | null>(null);

  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const discardVoiceRef = useRef(false);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        discardVoiceRef.current = true;
        try {
          recorderRef.current.onstop = null;
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  async function submitToAi(payload: { text?: string; audioDataUrl?: string }) {
    if (aiUnavailable) return;
    const trimmed = (payload.text || '').trim();
    if (!trimmed && !payload.audioDataUrl) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/trips/${tripId}/ai/assign-split`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: trimmed || undefined,
          audioDataUrl: payload.audioDataUrl,
          expense: {
            title,
            currency,
            totalForeignMinor,
            paidByUserId: paidBy || undefined,
            splitMode,
            items: items.map((it) => ({
              id: it.id,
              label: it.label,
              translatedLabel: it.translatedLabel,
              amountMinor: it.amountMinor,
            })),
          },
        }),
      });
      const data = (await res.json()) as AiSplitAssignment & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'AI 分帳解析失敗');
      }
      onApply(data);
      setLastResult({
        summary: data.summary || '已依指示更新分帳設定',
        transcript: data.transcript,
      });
      setText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI 分帳解析失敗');
    } finally {
      setBusy(false);
    }
  }

  async function startVoice() {
    if (busy || recording || aiUnavailable || !audioSupported) return;
    setError(null);
    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setError('此瀏覽器不支援語音錄製，請改用文字輸入');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = pickSupportedAudioMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      discardVoiceRef.current = false;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        if (timerRef.current !== null) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        setRecording(false);
        setRecordSeconds(0);
        const shouldDiscard = discardVoiceRef.current;
        discardVoiceRef.current = false;

        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || mimeType || 'audio/webm',
        });
        chunksRef.current = [];
        if (shouldDiscard || blob.size < 200) return;
        void blobToDataUrl(blob).then((audioDataUrl) =>
          submitToAi({ text, audioDataUrl })
        );
      };

      recorder.start();
      setRecording(true);
      setRecordSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => {
          if (s >= 29) {
            discardVoiceRef.current = false;
            try {
              recorder.stop();
            } catch {
              // ignore
            }
            return 30;
          }
          return s + 1;
        });
      }, 1000);
    } catch {
      setError('無法啟用麥克風，請確認瀏覽器已允許麥克風權限');
    }
  }

  function stopVoice(discard = false) {
    discardVoiceRef.current = discard;
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    } else {
      setRecording(false);
      setRecordSeconds(0);
    }
  }

  return (
    <div
      className="rounded-2xl overflow-hidden"
      style={{
        background: 'var(--subtle)',
        border: '1px solid var(--border)',
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[40px] w-full items-center justify-between gap-2.5 px-3 py-2 text-left cursor-pointer"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl"
            style={{
              background: aiUnavailable ? 'var(--card)' : 'var(--brand-soft)',
              color: aiUnavailable
                ? 'var(--muted)'
                : 'var(--brand-text, var(--brand))',
            }}
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-semibold">AI 幫我快速編輯</p>
            <p
              className="truncate text-[11px]"
              style={{ color: 'var(--muted)' }}
            >
              {aiUnavailable
                ? '尚未啟用 AI · 可至個人設定綁定金鑰'
                : lastResult
                  ? lastResult.summary
                  : '用打字或語音一次調整「誰付錢、刷卡/現金、怎麼分」'}
            </p>
          </div>
        </div>
        <span
          className="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold"
          style={{
            background: open || aiUnavailable ? 'var(--card)' : 'var(--brand-soft)',
            color:
              open || aiUnavailable
                ? 'var(--muted)'
                : 'var(--brand-text, var(--brand))',
          }}
        >
          {open ? '收合' : '開啟'}
        </span>
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{
              duration: reducedMotion ? 0.01 : 0.2,
              ease: APPLE_EASE,
            }}
            className="overflow-hidden"
          >
            <div
              className="border-t px-3.5 pt-2.5 pb-3"
              style={{ borderColor: 'var(--border)' }}
            >
              {aiUnavailable ? (
                <p
                  className="rounded-xl px-3 py-2.5 text-xs leading-relaxed"
                  style={{
                    background: 'var(--card)',
                    color: 'var(--muted)',
                    border: '1px solid var(--border)',
                  }}
                >
                  目前尚未啟用 AI 功能，請至右上角頭像「個人設定」綁定個人金鑰或向親友借用後即可使用語音／文字快速分帳。
                </p>
              ) : (
                <>
                  {/* Responsive Input + Action Controls (Stacks cleanly in narrow & large-font viewports) */}
                  <div className="flex flex-col gap-2">
                    <input
                      type="text"
                      aria-label="輸入 AI 分帳指令"
                      value={text}
                      disabled={busy || recording}
                      onChange={(e) => setText(e.target.value)}
                      onKeyDown={(e) => {
                        if (
                          e.key === 'Enter' &&
                          !busy &&
                          !recording &&
                          text.trim()
                        ) {
                          e.preventDefault();
                          void submitToAi({ text });
                        }
                      }}
                      placeholder={
                        items.length > 0
                          ? '例：爸爸刷卡，拉麵小明吃，其餘大家平分'
                          : '例：我付現，按 2:1 分、或小明出 2000 其餘我出'
                      }
                      className="min-h-[40px] w-full rounded-xl px-3 py-2 text-xs font-medium placeholder:text-[var(--muted)] focus:outline-none disabled:opacity-50"
                      style={{
                        background: 'var(--card)',
                        color: 'var(--ink)',
                        border: '1px solid var(--border)',
                      }}
                    />

                    <AnimatePresence mode="popLayout" initial={false}>
                      {recording ? (
                        <motion.div
                          key="split-rec"
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{
                            duration: reducedMotion ? 0.01 : 0.16,
                            ease: APPLE_EASE,
                          }}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-1.5"
                          style={{
                            background: 'var(--card)',
                            border: '1px solid var(--border)',
                          }}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="relative flex h-2.5 w-2.5 shrink-0">
                              <span
                                className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-75"
                                style={{ background: 'var(--danger)' }}
                              />
                              <span
                                className="relative inline-flex h-2.5 w-2.5 rounded-full"
                                style={{ background: 'var(--danger)' }}
                              />
                            </span>
                            <span
                              className="text-xs font-semibold tabular-nums"
                              style={{ color: 'var(--ink)' }}
                            >
                              錄音中 0:{String(recordSeconds).padStart(2, '0')}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => stopVoice(true)}
                              className="relative h-8 rounded-xl px-3 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                              style={{
                                background: 'var(--subtle)',
                                color: 'var(--muted)',
                              }}
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              onClick={() => stopVoice(false)}
                              aria-label="停止錄音並讓 AI 分帳"
                              className="relative inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                              style={{
                                background: 'var(--danger-soft)',
                                color: 'var(--danger)',
                              }}
                            >
                              <Square className="h-3 w-3 fill-current" />
                              <span>送出分帳</span>
                            </button>
                          </div>
                        </motion.div>
                      ) : (
                        <motion.div
                          key="split-idle"
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{
                            duration: reducedMotion ? 0.01 : 0.16,
                            ease: APPLE_EASE,
                          }}
                          className="flex items-center justify-between gap-2"
                        >
                          <span
                            className="min-w-0 flex-1 text-[11px] leading-snug"
                            style={{ color: 'var(--muted)' }}
                          >
                            {!audioSupported
                              ? '此模型僅支援文字'
                              : '可直接說出誰先付與怎麼分'}
                          </span>
                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              disabled={busy || !audioSupported}
                              onClick={() => void startVoice()}
                              title={
                                audioSupported
                                  ? '語音說出分帳方式'
                                  : '此模型僅支援文字'
                              }
                              aria-label={
                                audioSupported
                                  ? '語音說出分帳方式'
                                  : '此模型僅支援文字'
                              }
                              className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed before:content-[''] before:absolute before:-inset-1"
                              style={{
                                background: 'var(--card)',
                                color: 'var(--brand-text, var(--brand))',
                                border: '1px solid var(--border)',
                              }}
                            >
                              <Mic className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              disabled={busy || !text.trim()}
                              onClick={() => void submitToAi({ text })}
                              aria-label="送出分帳指令"
                              className="btn-soft-brand relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed before:content-[''] before:absolute before:-inset-1"
                            >
                              <Send className="h-4 w-4" />
                            </button>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  <AnimatePresence initial={false}>
                    {busy && (
                      <motion.div
                        key="split-busy"
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{
                          duration: reducedMotion ? 0.01 : 0.18,
                          ease: APPLE_EASE,
                        }}
                        className="overflow-hidden"
                      >
                        <div
                          className="pt-2.5 pb-0.5 text-xs"
                          style={{ color: 'var(--brand-text, var(--brand))' }}
                        >
                          <AiThinkingIndicator
                            compact
                            steps={[
                              'AI 正在解析分帳方式',
                              '正在分配付款人與分攤對象',
                            ]}
                          />
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <AnimatePresence initial={false}>
                    {error && (
                      <motion.div
                        key="split-error"
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{
                          duration: reducedMotion ? 0.01 : 0.18,
                          ease: APPLE_EASE,
                        }}
                        className="overflow-hidden"
                      >
                        <div className="pt-2.5">
                          <div
                            className="flex items-center gap-2 rounded-xl pl-3 pr-2 py-2 text-xs"
                            style={{
                              background: 'var(--danger-soft)',
                              color: 'var(--danger)',
                            }}
                          >
                            <AlertCircle className="h-4 w-4 shrink-0" />
                            <span className="min-w-0 flex-1 leading-snug">
                              {error}
                            </span>
                            <button
                              type="button"
                              onClick={() => setError(null)}
                              aria-label="關閉錯誤提示"
                              className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition hover:opacity-75 cursor-pointer before:content-[''] before:absolute before:-inset-2"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <AnimatePresence initial={false}>
                    {lastResult && !busy && (
                      <motion.div
                        key="split-result"
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{
                          duration: reducedMotion ? 0.01 : 0.18,
                          ease: APPLE_EASE,
                        }}
                        className="overflow-hidden"
                      >
                        <div className="pt-2.5">
                          <div
                            className="flex items-start justify-between gap-2.5 rounded-xl px-3 py-2 text-xs"
                            style={{
                              background: 'var(--pos-soft)',
                              color: 'var(--pos-text)',
                            }}
                          >
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-start gap-1.5 font-semibold">
                                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                <span>{lastResult.summary}</span>
                              </div>
                              {lastResult.transcript && (
                                <p className="text-[11px] opacity-85">
                                  「{lastResult.transcript}」
                                </p>
                              )}
                            </div>
                            {canUndo && onUndo && (
                              <button
                                type="button"
                                onClick={() => {
                                  onUndo();
                                  setLastResult(null);
                                }}
                                className="relative inline-flex h-8 shrink-0 items-center gap-1 rounded-xl px-2.5 text-xs font-semibold transition active:scale-95 motion-reduce:transition-none cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                                style={{
                                  background: 'var(--card)',
                                  color: 'var(--pos-text)',
                                  border: '1px solid var(--border)',
                                }}
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                <span>復原</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
