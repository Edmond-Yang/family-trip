import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import jsQR from 'jsqr';
import {
  AlertCircle,
  Camera,
  ClipboardPaste,
  Link2,
  QrCode,
  RefreshCw,
  X,
} from 'lucide-react';
import { APPLE_EASE, RAIL_SPRING, TAP_SPRING } from '../lib/motion';
import { useSheetSwipeDismiss } from '../lib/useSheetSwipeDismiss';

type JoinMode = 'scan' | 'paste';
type CameraState = 'starting' | 'active' | 'denied' | 'failed';

export function JoinRoomQrModal({
  busy,
  onJoin,
  onClose,
  onDismissStart,
}: {
  busy: boolean;
  onJoin: (rawInput: string) => Promise<boolean>;
  onClose: () => void;
  onDismissStart?: () => void;
}) {
  const titleId = useId();
  const subtitleId = useId();
  const inputId = useId();
  const reducedMotion = useReducedMotion();
  const [isDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 640px)').matches;
  });

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const scannedRef = useRef(false);

  const [mode, setMode] = useState<JoinMode>('scan');
  const [scanAttempt, setScanAttempt] = useState(0);
  const [cameraState, setCameraState] = useState<CameraState>('starting');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualInput, setManualInput] = useState('');
  const [pasteError, setPasteError] = useState<string | null>(null);

  const { sheetRef, backdropRef, dismiss, handleTouchProps } =
    useSheetSwipeDismiss({ onClose, onDismissStart });

  const busyRef = useRef(busy);
  busyRef.current = busy;
  const onJoinRef = useRef(onJoin);
  onJoinRef.current = onJoin;
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (!busyRef.current) {
          dismissRef.current();
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, []);

  useEffect(() => {
    if (mode !== 'scan') {
      return;
    }

    let cancelled = false;
    scannedRef.current = false;
    setCameraState('starting');
    setCameraError(null);

    const stopCamera = () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) {
          track.stop();
        }
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    };

    const startCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraState('denied');
        setCameraError('此瀏覽器不支援直接開啟相機，請切換至「貼上連結」加入行程帳本。');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 1280 },
          },
          audio: false,
        });

        if (cancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => undefined);
        }
        setCameraState('active');

        const scanFrame = () => {
          if (cancelled || scannedRef.current) return;
          const v = videoRef.current;
          const c = canvasRef.current;
          if (v && c && v.readyState === v.HAVE_ENOUGH_DATA && v.videoWidth > 0) {
            const w = Math.min(640, v.videoWidth);
            const h = Math.round((v.videoHeight / v.videoWidth) * w);
            if (c.width !== w) c.width = w;
            if (c.height !== h) c.height = h;
            const ctx = c.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(v, 0, 0, w, h);
              const imgData = ctx.getImageData(0, 0, w, h);
              const decoded = jsQR(imgData.data, w, h, {
                inversionAttempts: 'dontInvert',
              });
              if (decoded?.data) {
                scannedRef.current = true;
                stopCamera();
                void onJoinRef.current(decoded.data).then((ok) => {
                  if (cancelled) return;
                  if (ok) {
                    dismissRef.current();
                  } else {
                    setCameraState('failed');
                    setCameraError(
                      '這個 QR Code 無法加入行程帳本，可能已過期或格式不符，請重新掃描或改貼邀請連結。'
                    );
                  }
                });
                return;
              }
            }
          }
          rafRef.current = requestAnimationFrame(scanFrame);
        };

        rafRef.current = requestAnimationFrame(scanFrame);
      } catch {
        if (!cancelled) {
          setCameraState('denied');
          setCameraError(
            '無法取得相機權限，請改用「貼上連結」，或直接使用手機內建相機掃描管理員的 QR Code。'
          );
        }
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [mode, scanAttempt]);

  function handleRetryScan() {
    scannedRef.current = false;
    setCameraError(null);
    setScanAttempt((n) => n + 1);
  }

  async function handlePasteFromClipboard() {
    setPasteError(null);
    if (!navigator.clipboard?.readText) {
      setPasteError('此瀏覽器不支援一鍵貼上，請長按輸入框手動貼上。');
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setPasteError('剪貼簿目前沒有內容。');
        return;
      }
      setManualInput(text.trim());
    } catch {
      setPasteError('無法讀取剪貼簿權限，請直接在輸入框手動貼上。');
    }
  }

  async function handleManualSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = manualInput.trim();
    if (!trimmed || busy) return;
    setPasteError(null);
    const ok = await onJoin(trimmed);
    if (ok) {
      dismiss();
    } else {
      setPasteError('無法加入行程帳本，請確認邀請連結或邀請碼是否正確且尚未過期。');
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
          if (!busy) dismiss();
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
          {/* Swipe-down sheet grabber & header */}
          <div
            className="shrink-0 px-5 pt-2.5 pb-3 sm:pt-4"
            {...(busy ? {} : handleTouchProps)}
          >
            <div className="apple-sheet-grabber mb-2.5 sm:hidden" aria-hidden="true" />
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl"
                  style={{
                    background: 'var(--brand-soft)',
                    color: 'var(--brand-text)',
                  }}
                >
                  <QrCode className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <h3
                    id={titleId}
                    className="text-base font-bold tracking-tight"
                    style={{ color: 'var(--ink)' }}
                  >
                    加入行程帳本
                  </h3>
                  <p
                    id={subtitleId}
                    className="text-xs leading-snug"
                    style={{ color: 'var(--muted)' }}
                  >
                    對準管理員螢幕上的 QR Code 或貼上邀請連結
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={dismiss}
                className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:scale-95 disabled:opacity-45 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                aria-label="關閉"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Single-focus 2-mode segmented toggle */}
            <div
              role="tablist"
              aria-label="加入行程帳本方式"
              className="mt-3.5 grid grid-cols-2 gap-0.5 rounded-[14px] p-[3px] text-xs font-semibold"
              style={{ background: 'var(--subtle)' }}
            >
              {(
                [
                  { id: 'scan', label: '掃描 QR', icon: Camera },
                  { id: 'paste', label: '貼上連結', icon: Link2 },
                ] as const
              ).map((tab) => {
                const active = mode === tab.id;
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    disabled={busy}
                    onClick={() => {
                      setPasteError(null);
                      setMode(tab.id);
                    }}
                    className="relative flex h-8 items-center justify-center gap-1.5 rounded-[11px] px-3 transition-colors disabled:opacity-50 cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
                    style={{ color: active ? 'var(--ink)' : 'var(--muted)' }}
                  >
                    {active && (
                      <motion.span
                        layoutId="join-room-mode-pill"
                        transition={
                          reducedMotion ? { duration: 0.01 } : RAIL_SPRING
                        }
                        className="absolute inset-0 rounded-[11px] shadow-xs"
                        style={{ background: 'var(--card)' }}
                      />
                    )}
                    <Icon className="relative z-10 h-3.5 w-3.5" />
                    <span className="relative z-10">{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scrollable single-focus body */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-1 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] sm:pb-5">
            {mode === 'scan' ? (
              <motion.div
                key="join-scan"
                role="tabpanel"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{
                  duration: reducedMotion ? 0.01 : 0.14,
                  ease: APPLE_EASE,
                }}
                className="space-y-3"
              >
                <div
                  className={`relative w-full overflow-hidden rounded-3xl border ${
                    cameraState === 'starting' || cameraState === 'active'
                      ? 'aspect-square bg-black'
                      : 'min-h-[220px]'
                  }`}
                  style={{
                    borderColor: 'var(--border)',
                    background:
                      cameraState === 'starting' || cameraState === 'active'
                        ? undefined
                        : 'var(--subtle)',
                  }}
                >
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className={`h-full w-full object-cover transition-opacity duration-300 ${
                      cameraState === 'active'
                        ? 'opacity-100'
                        : cameraState === 'starting'
                          ? 'opacity-0'
                          : 'hidden'
                    }`}
                  />
                  <canvas ref={canvasRef} className="hidden" />

                  {cameraState === 'starting' && (
                    <motion.div
                      key="cam-starting"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{
                        duration: reducedMotion ? 0.01 : 0.14,
                        ease: APPLE_EASE,
                      }}
                      className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 text-white/85"
                    >
                      <Camera className="h-7 w-7 animate-pulse" />
                      <span className="text-sm font-medium">正在開啟相機…</span>
                    </motion.div>
                  )}

                  {cameraState === 'active' && (
                    <motion.div
                      key="cam-active"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{
                        duration: reducedMotion ? 0.01 : 0.14,
                        ease: APPLE_EASE,
                      }}
                      className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center"
                    >
                      <div className="relative h-56 w-56 rounded-[26px] shadow-[0_0_0_9999px_rgba(0,0,0,0.44)]">
                        <motion.div
                          animate={
                            reducedMotion
                              ? undefined
                              : { scale: [1, 1.03, 1], opacity: [0.88, 1, 0.88] }
                          }
                          transition={
                            reducedMotion
                              ? undefined
                              : {
                                  duration: 2.2,
                                  repeat: Infinity,
                                  ease: 'easeInOut',
                                }
                          }
                          className="absolute inset-0"
                        >
                          <span className="absolute left-0 top-0 h-9 w-9 rounded-tl-[22px] border-l-[3.5px] border-t-[3.5px] border-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.45)]" />
                          <span className="absolute right-0 top-0 h-9 w-9 rounded-tr-[22px] border-r-[3.5px] border-t-[3.5px] border-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.45)]" />
                          <span className="absolute bottom-0 left-0 h-9 w-9 rounded-bl-[22px] border-b-[3.5px] border-l-[3.5px] border-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.45)]" />
                          <span className="absolute bottom-0 right-0 h-9 w-9 rounded-br-[22px] border-b-[3.5px] border-r-[3.5px] border-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.45)]" />
                        </motion.div>
                      </div>
                      <span className="mt-4 rounded-full bg-black/60 px-3.5 py-1 text-xs font-medium text-white backdrop-blur-md">
                        將 QR Code 對準四角框內
                      </span>
                    </motion.div>
                  )}

                  {(cameraState === 'denied' || cameraState === 'failed') && (
                    <motion.div
                      key={`cam-${cameraState}`}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{
                        duration: reducedMotion ? 0.01 : 0.14,
                        ease: APPLE_EASE,
                      }}
                      className="flex min-h-[220px] flex-col items-center justify-center gap-3.5 px-6 py-6 text-center"
                      style={{ color: 'var(--ink)' }}
                    >
                      <span
                        className="flex h-11 w-11 items-center justify-center rounded-2xl"
                        style={
                          cameraState === 'failed'
                            ? {
                                background: 'var(--danger-soft)',
                                color: 'var(--danger)',
                              }
                            : {
                                background: 'var(--card)',
                                color: 'var(--muted)',
                              }
                        }
                      >
                        {cameraState === 'failed' ? (
                          <AlertCircle className="h-5 w-5" />
                        ) : (
                          <Camera className="h-5 w-5" />
                        )}
                      </span>
                      <p
                        role="alert"
                        className="max-w-xs text-sm leading-relaxed"
                        style={{ color: 'var(--ink)' }}
                      >
                        {cameraError}
                      </p>
                      <div className="flex w-full max-w-xs flex-col gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleRetryScan}
                          className="btn-soft-brand inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-sm font-semibold transition active:scale-[0.98] disabled:opacity-50 cursor-pointer"
                        >
                          <RefreshCw className="h-4 w-4" />
                          <span>
                            {cameraState === 'failed'
                              ? '重新掃描'
                              : '重新開啟相機'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setMode('paste')}
                          className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-2xl border px-4 text-sm font-semibold transition active:scale-[0.98] disabled:opacity-50 cursor-pointer"
                          style={{
                            background: 'var(--card)',
                            color: 'var(--ink)',
                            borderColor: 'var(--border)',
                          }}
                        >
                          <Link2 className="h-4 w-4" />
                          <span>改用貼上連結</span>
                        </button>
                      </div>
                    </motion.div>
                  )}
                </div>
              </motion.div>
            ) : (
              <motion.form
                key="join-paste"
                role="tabpanel"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{
                  duration: reducedMotion ? 0.01 : 0.14,
                  ease: APPLE_EASE,
                }}
                onSubmit={(e) => void handleManualSubmit(e)}
                className="space-y-3.5 pt-1"
              >
                  <div
                    className="space-y-3 rounded-2xl border p-4"
                    style={{
                      background: 'var(--subtle)',
                      borderColor: 'var(--border)',
                    }}
                  >
                    <p
                      className="text-xs leading-relaxed"
                      style={{ color: 'var(--muted)' }}
                    >
                      貼上管理員分享的行程帳本邀請連結或邀請碼，即可申請加入。
                    </p>

                    <label htmlFor={inputId} className="sr-only">
                      行程帳本邀請連結或邀請碼
                    </label>

                    <div className="flex items-stretch gap-2">
                      <input
                        id={inputId}
                        type="text"
                        value={manualInput}
                        onChange={(e) => {
                          setPasteError(null);
                          setManualInput(e.target.value);
                        }}
                        placeholder="貼上行程帳本邀請連結或邀請碼"
                        autoComplete="off"
                        className="min-h-[44px] min-w-0 flex-1 rounded-xl border px-3.5 py-2.5 text-sm focus:outline-none"
                        style={{
                          background: 'var(--card)',
                          color: 'var(--ink)',
                          borderColor: 'var(--border)',
                        }}
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handlePasteFromClipboard()}
                        className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition active:scale-95 disabled:opacity-45 cursor-pointer"
                        style={{
                          background: 'var(--card)',
                          color: 'var(--brand-text)',
                          borderColor: 'var(--border)',
                        }}
                      >
                        <ClipboardPaste className="h-4 w-4" />
                        <span>貼上</span>
                      </button>
                    </div>

                    <AnimatePresence initial={false}>
                      {pasteError && (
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
                            className="flex items-start gap-1.5 rounded-xl px-3 py-2 text-xs font-medium"
                            style={{
                              background: 'var(--danger-soft)',
                              color: 'var(--danger)',
                            }}
                          >
                            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>{pasteError}</span>
                          </p>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  <motion.button
                    type="submit"
                    whileTap={reducedMotion ? undefined : TAP_SPRING}
                    disabled={busy || !manualInput.trim()}
                    className="btn-soft-brand inline-flex min-h-[46px] w-full items-center justify-center rounded-2xl text-sm font-semibold transition disabled:opacity-45 cursor-pointer"
                  >
                    {busy ? '加入中…' : '加入帳本'}
                  </motion.button>
                </motion.form>
              )}
          </div>
        </motion.div>
      </div>
    </div>,
    document.body
  );
}
