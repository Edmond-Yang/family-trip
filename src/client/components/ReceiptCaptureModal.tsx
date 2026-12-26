import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  Camera,
  Check,
  CheckCircle2,
  Images,
  Mic,
  Plus,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { detectClientEnv } from '../lib/env-detect';
import {
  compressImageFile,
  type CompressedImageResult,
} from '../lib/image-compress';
import { APPLE_EASE, TAP_SPRING } from '../lib/motion';
import {
  parseReceiptsToDrafts,
  uploadReceiptsToR2,
} from '../lib/receipt-draft';
import { blobToDataUrl, pickSupportedAudioMimeType } from '../lib/speech';
import { useSheetSwipeDismiss } from '../lib/useSheetSwipeDismiss';
import {
  formatForeign,
  type ExpenseDraftPrefill,
  type ReceiptMathCheckMeta,
  type TripDetail,
} from '../types';
import { AiProviderBadge } from './AiProviderBadge';
import { AiThinkingIndicator } from './AiThinkingIndicator';
import { ConfirmDialog } from './ConfirmDialog';
import { PhotoLightbox } from './PhotoLightbox';
import { ServicePausedCard } from './ServicePausedCard';

interface Props {
  trip: TripDetail;
  onClose: () => void;
  onDismissStart?: () => void;
  onReadyDrafts: (drafts: ExpenseDraftPrefill[], sourceLabel?: string) => void;
  onNotify: (msg: string) => void;
  onGoToAiSettings?: () => void;
  onStartBackgroundParse?: (
    photos: CompressedImageResult[],
    hintText: string,
    audioDataUrl?: string
  ) => void;
}

export function ReceiptCaptureModal({
  trip,
  onClose,
  onDismissStart,
  onReadyDrafts,
  onNotify,
  onGoToAiSettings,
  onStartBackgroundParse,
}: Props) {
  const titleId = useId();
  const reducedMotion = useReducedMotion();
  const [isDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 640px)').matches;
  });
  const [waapiDismissed, setWaapiDismissed] = useState(false);
  const pendingActionRef = useRef<(() => void) | null>(null);
  const aiAvailable = Boolean(trip.aiStatus?.available);
  const audioSupported = trip.aiStatus?.supportsAudio !== false;

  const [photos, setPhotos] = useState<CompressedImageResult[]>([]);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [addMoreOpen, setAddMoreOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'close' | 'clear' | null>(
    null
  );
  const [hintText, setHintText] = useState('');
  const [voiceNote, setVoiceNote] = useState<{
    dataUrl: string;
    seconds: number;
  } | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordSecondsRef = useRef(0);
  const discardRecordingRef = useRef(false);

  const [busy, setBusy] = useState(false);
  const [compressing, setCompressing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mathNote, setMathNote] = useState<{
    meta: ReceiptMathCheckMeta;
    currency: string;
  } | null>(null);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [burstOpen, setBurstOpen] = useState(false);
  const [burstStarting, setBurstStarting] = useState(false);
  const [shutterFlash, setShutterFlash] = useState(false);

  const isMobile = useMemo(
    () =>
      detectClientEnv().isIos ||
      (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)),
    []
  );

  const hasUnsaved = photos.length > 0 || Boolean(voiceNote) || recording;
  const hasUnsavedRef = useRef(hasUnsaved);
  hasUnsavedRef.current = hasUnsaved;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  const stopBurstRef = useRef<() => void>(() => {});

  const { sheetRef, backdropRef, dismiss, handleTouchProps } =
    useSheetSwipeDismiss({
      onClose: () => {
        onClose();
        const act = pendingActionRef.current;
        pendingActionRef.current = null;
        act?.();
      },
      guarded: hasUnsaved || busy,
      onBeforeDismiss: () => {
        if (busyRef.current) return false;
        if (hasUnsavedRef.current) {
          setConfirmAction('close');
          return false;
        }
        stopBurstRef.current();
        return true;
      },
      onDismissStart: () => {
        setWaapiDismissed(true);
        if (!pendingActionRef.current) {
          onDismissStart?.();
        }
      },
    });

  function stopBurstCamera() {
    if (streamRef.current) {
      for (const t of streamRef.current.getTracks()) t.stop();
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setBurstOpen(false);
    setBurstStarting(false);
  }

  function stopVoiceRecorder(discard = false) {
    discardRecordingRef.current = discard;
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    } else {
      setRecording(false);
      setRecordSeconds(0);
    }
  }

  const requestCloseRef = useRef<() => void>(() => {});
  requestCloseRef.current = () => {
    if (busy) return;
    if (hasUnsaved) {
      setConfirmAction('close');
    } else {
      stopBurstCamera();
      dismiss();
    }
  };

  const escapeStateRef = useRef({
    lightboxOpen: false,
    confirmOpen: false,
    burstOpen: false,
    busy: false,
  });
  escapeStateRef.current = {
    lightboxOpen: lightboxIndex !== null,
    confirmOpen: confirmAction !== null,
    burstOpen,
    busy,
  };

  stopBurstRef.current = stopBurstCamera;

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      const st = escapeStateRef.current;
      if (st.lightboxOpen || st.confirmOpen || st.busy) return;
      e.preventDefault();
      e.stopPropagation();
      if (st.burstOpen) {
        stopBurstRef.current();
      } else {
        requestCloseRef.current();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    if (photos.length >= 4 && addMoreOpen) {
      setAddMoreOpen(false);
    }
  }, [photos.length, addMoreOpen]);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        for (const t of streamRef.current.getTracks()) t.stop();
        streamRef.current = null;
      }
      if (recordTimerRef.current !== null) {
        window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        discardRecordingRef.current = true;
        recorderRef.current.onstop = null;
        recorderRef.current.stream.getTracks().forEach((t) => t.stop());
        recorderRef.current.stop();
      }
    };
  }, []);

  useEffect(() => {
    if (!burstOpen || !streamRef.current || !videoRef.current) return;
    const video = videoRef.current;
    video.srcObject = streamRef.current;
    void video.play().catch(() => {});
  }, [burstOpen]);

  async function handleToggleVoiceRecord() {
    if (busy) return;
    if (recording && recorderRef.current) {
      stopVoiceRecorder(false);
      return;
    }
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      onNotify('此瀏覽器不支援麥克風錄音，請使用 Safari 或 Chrome');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = pickSupportedAudioMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      discardRecordingRef.current = false;
      recordChunksRef.current = [];
      recordSecondsRef.current = 0;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        if (recordTimerRef.current !== null) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        const duration = Math.max(1, recordSecondsRef.current);
        setRecording(false);
        setRecordSeconds(0);
        recorderRef.current = null;

        if (
          discardRecordingRef.current ||
          recordChunksRef.current.length === 0
        ) {
          return;
        }
        const blob = new Blob(recordChunksRef.current, {
          type: recorder.mimeType || mimeType || 'audio/mp4',
        });
        const dataUrl = await blobToDataUrl(blob);
        setVoiceNote({ dataUrl, seconds: duration });
      };

      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordSeconds(0);
      recordTimerRef.current = window.setInterval(() => {
        recordSecondsRef.current += 1;
        setRecordSeconds(recordSecondsRef.current);
        if (recordSecondsRef.current >= 30) {
          stopVoiceRecorder(false);
        }
      }, 1000);
    } catch {
      onNotify('無法開啟麥克風，請確認瀏覽器已允許麥克風權限');
    }
  }

  async function openBurstCamera() {
    if (photos.length >= 4) {
      onNotify('最多可附加 4 張收據照片');
      return;
    }
    setAddMoreOpen(false);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      cameraInputRef.current?.click();
      return;
    }
    setError(null);
    setBurstStarting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setBurstOpen(true);
    } catch {
      cameraInputRef.current?.click();
    } finally {
      setBurstStarting(false);
    }
  }

  async function captureBurstFrame() {
    const video = videoRef.current;
    if (!video || compressing || photos.length >= 4) return;
    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 960;
    const canvas = document.createElement('canvas');
    canvas.width = vw;
    canvas.height = vh;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, vw, vh);

    setShutterFlash(true);
    window.setTimeout(() => setShutterFlash(false), 140);
    setCompressing(true);
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.9)
      );
      if (!blob) throw new Error('擷取畫面失敗');
      const file = new File([blob], `receipt-${Date.now()}.jpg`, {
        type: 'image/jpeg',
      });
      const compressed = await compressImageFile(file);
      let nextCount = 0;
      setPhotos((prev) => {
        const next = [...prev, compressed].slice(0, 4);
        nextCount = next.length;
        return next;
      });
      if (nextCount >= 4) {
        stopBurstCamera();
        onNotify('已拍滿 4 張收據');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '拍照失敗');
    } finally {
      setCompressing(false);
    }
  }

  async function handleFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const inputEl = e.currentTarget;
    const rawFiles = Array.from(inputEl.files ?? []);
    if (rawFiles.length === 0) return;

    const remaining = Math.max(0, 4 - photos.length);
    if (remaining === 0) {
      inputEl.value = '';
      onNotify('最多可附加 4 張收據照片');
      return;
    }

    const picked = rawFiles.slice(0, remaining);
    if (rawFiles.length > remaining) {
      onNotify(`已取前 ${remaining} 張，單筆最多 4 張收據`);
    }

    setAddMoreOpen(false);
    setError(null);
    setCompressing(true);
    try {
      const compressed = await Promise.all(
        picked.map((f) => compressImageFile(f))
      );
      setPhotos((prev) => [...prev, ...compressed].slice(0, 4));
    } catch (err) {
      setError(err instanceof Error ? err.message : '圖片壓縮失敗');
    } finally {
      inputEl.value = '';
      setCompressing(false);
    }
  }

  async function handleSavePhotoOnly() {
    if (photos.length === 0 || busy || recording) return;
    setBusy(true);
    setError(null);
    try {
      const r2Keys = await uploadReceiptsToR2(trip.id, photos);
      if (r2Keys.length === 0) {
        throw new Error('收據原圖上傳失敗，請確認網路連線後再試');
      }
      if (r2Keys.length < photos.length) {
        onNotify(
          `已上傳 ${r2Keys.length} / ${photos.length} 張收據原圖，部分照片因網路未完成上傳`
        );
      }
      onReadyDrafts([
        {
          title: hintText.trim() || '收據消費',
          currency: trip.defaultForeignCurrency,
          status: 'pending_split',
          receiptR2Keys: r2Keys,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : '上傳收據失敗');
    } finally {
      setBusy(false);
    }
  }

  async function handleAiParseReceipt() {
    if (photos.length === 0 || busy || recording) return;
    if (onStartBackgroundParse) {
      onStartBackgroundParse(photos, hintText, voiceNote?.dataUrl);
      stopBurstCamera();
      dismiss();
      return;
    }
    setBusy(true);
    setError(null);
    setMathNote(null);
    try {
      const { drafts, singleMismatch, mismatchCount, transcript } =
        await parseReceiptsToDrafts(
          trip.id,
          photos,
          hintText,
          voiceNote?.dataUrl
        );
      if (singleMismatch) {
        const cur = (
          drafts[0]?.currency ||
          trip.defaultForeignCurrency ||
          'JPY'
        )
          .trim()
          .toUpperCase();
        setMathNote({ meta: singleMismatch, currency: cur });
        const diffText = formatForeign(
          cur,
          Math.abs(singleMismatch.mismatchMinor)
        );
        onNotify(
          singleMismatch.retried
            ? `AI 辨識未平帳 · 複驗後差額 ${diffText} · 入帳前請核對`
            : `AI 辨識未平帳 · 差額 ${diffText} · 入帳前請核對`
        );
      } else if (mismatchCount > 0) {
        onNotify(
          `已辨識 ${drafts.length} 筆收據 · 其中 ${mismatchCount} 筆 AI 辨識未平帳，入帳前請核對`
        );
      } else if (transcript) {
        onNotify(`已結合語音「${transcript}」完成收據拆帳`);
      }
      onReadyDrafts(
        drafts,
        transcript
          ? `語音補充：${transcript}`
          : drafts.length > 1
            ? '已自動拆分多張不同收據'
            : undefined
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '辨識發生錯誤');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Outer non-motion backdrop wrapper owned by useSheetSwipeDismiss */}
        <div
          ref={backdropRef}
          className="absolute inset-x-0 -inset-y-24"
          onClick={() => requestCloseRef.current()}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{
              opacity: 0,
              transition: {
                duration: waapiDismissed || reducedMotion ? 0.01 : 0.18,
                ease: APPLE_EASE,
              },
            }}
            transition={{
              duration: reducedMotion ? 0.01 : 0.2,
              ease: APPLE_EASE,
            }}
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
                  ? {
                      opacity: 0,
                      scale: 0.96,
                      y: 8,
                      transition: { duration: 0.18, ease: APPLE_EASE },
                    }
                  : {
                      y: '100%',
                      transition: { duration: 0.22, ease: APPLE_EASE },
                    }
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
            {/* Swipe-down Sheet Header (damped rubber-band via useSheetSwipeDismiss when unsaved) */}
            <div
              className="shrink-0 px-5 pt-2.5 pb-2 sm:pt-4"
              {...handleTouchProps}
            >
              <div
                className="apple-sheet-grabber mb-2 sm:hidden"
                aria-hidden="true"
              />
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <h2
                    id={titleId}
                    className="text-base font-bold tracking-tight"
                  >
                    拍攝或選擇收據
                  </h2>
                  <p className="text-xs" style={{ color: 'var(--muted)' }}>
                    最多 4 張，拍完可用語音或文字補充誰付與怎麼分
                  </p>
                  <AiProviderBadge aiStatus={trip.aiStatus} />
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => requestCloseRef.current()}
                  aria-label="關閉收據拍攝"
                  className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:scale-95 motion-reduce:transition-none disabled:opacity-45 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                  style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Persistent Hidden File Inputs */}
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              {...(isMobile
                ? { capture: 'environment' as const }
                : { multiple: true })}
              onChange={handleFiles}
              className="hidden"
            />
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handleFiles}
              className="hidden"
            />

            {/* Scrollable Body */}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-1.5 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] space-y-3 sm:pb-5">
              {error && (
                <div
                  className="flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-xs"
                  style={{
                    background: 'var(--danger-soft)',
                    color: 'var(--danger)',
                  }}
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {mathNote && (
                <div
                  className="flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-xs leading-relaxed"
                  style={{
                    background: mathNote.meta.ok
                      ? 'var(--pos-soft)'
                      : 'var(--warn-soft)',
                    color: mathNote.meta.ok ? 'var(--pos-text)' : 'var(--warn)',
                  }}
                >
                  {mathNote.meta.ok ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  ) : (
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  )}
                  <span className="tabular-nums">
                    {mathNote.meta.ok
                      ? '收據品項加總驗算吻合'
                      : `AI 辨識未平帳 · 差額 ${formatForeign(
                          mathNote.currency,
                          Math.abs(mathNote.meta.mismatchMinor)
                        )}${
                          mathNote.meta.receiptTotalMinor > 0
                            ? ` · 收據總計 ${formatForeign(
                                mathNote.currency,
                                mathNote.meta.receiptTotalMinor
                              )}`
                            : ''
                        }${mathNote.meta.retried ? ' · 已複驗一次，請核對草稿' : ' · 請核對草稿'}`}
                  </span>
                </div>
              )}

              <AnimatePresence mode="popLayout" initial={false}>
                {photos.length === 0 ? (
                  /* Stage 1: Clean 2-Card Camera / Gallery Entry */
                  <motion.div
                    key="receipt-stage-1"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{
                      duration: reducedMotion ? 0.01 : 0.16,
                      ease: APPLE_EASE,
                    }}
                    className="grid grid-cols-2 gap-3 pt-0.5"
                  >
                    <button
                      type="button"
                      disabled={compressing || burstStarting}
                      onClick={() => void openBurstCamera()}
                      className="flex min-h-[112px] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl px-3 py-4 text-sm font-semibold transition active:scale-[0.98] motion-reduce:transition-none disabled:opacity-50"
                      style={{
                        background: 'var(--brand-soft)',
                        border: '1px solid var(--border)',
                        color: 'var(--brand-text, var(--brand))',
                      }}
                    >
                      <Camera className="h-6 w-6" aria-hidden="true" />
                      <span>
                        {burstStarting
                          ? '開啟相機中…'
                          : compressing
                            ? '處理照片中…'
                            : '打開相機連拍'}
                      </span>
                      <span
                        className="text-[11px] font-normal"
                        style={{ color: 'var(--muted)' }}
                      >
                        可連續拍最多 4 張
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={compressing || burstStarting}
                      onClick={() => galleryInputRef.current?.click()}
                      className="flex min-h-[112px] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl px-3 py-4 text-sm font-semibold transition active:scale-[0.98] motion-reduce:transition-none hover:opacity-90 disabled:opacity-50"
                      style={{
                        background: 'var(--subtle)',
                        color: 'var(--ink)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <Images
                        className="h-6 w-6"
                        style={{ color: 'var(--brand-text, var(--brand))' }}
                        aria-hidden="true"
                      />
                      <span>{compressing ? '處理照片中…' : '從相簿選擇'}</span>
                      <span
                        className="text-[11px] font-normal"
                        style={{ color: 'var(--muted)' }}
                      >
                        可一次多選最多 4 張
                      </span>
                    </button>
                  </motion.div>
                ) : (
                  /* Stage 2: Streamlined Thumbnail Strip with + Add Tile + Note + Actions */
                  <motion.div
                    key="receipt-stage-2"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{
                      duration: reducedMotion ? 0.01 : 0.16,
                      ease: APPLE_EASE,
                    }}
                    className="space-y-3"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span
                          className="font-medium tabular-nums"
                          style={{ color: 'var(--muted)' }}
                        >
                          已選 {photos.length} / 4 張收據
                          {compressing ? ' · 處理中…' : ''}
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmAction('clear')}
                          className="relative inline-flex h-7 items-center rounded-xl px-2 text-xs font-semibold transition hover:opacity-80 disabled:opacity-45 cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1"
                          style={{ color: 'var(--danger)' }}
                        >
                          清除重選
                        </button>
                      </div>

                      <div className="mt-2 flex items-center gap-2.5 overflow-x-auto py-0.5">
                        {photos.map((p, idx) => (
                          <div
                            key={idx}
                            className="relative shrink-0 overflow-hidden rounded-xl"
                            style={{ border: '1px solid var(--border)' }}
                          >
                            <button
                              type="button"
                              aria-label={`檢視第 ${idx + 1} 張收據`}
                              onClick={() => setLightboxIndex(idx)}
                              className="block cursor-pointer"
                            >
                              <img
                                src={p.dataUrl}
                                alt={`收據 ${idx + 1}`}
                                className="h-24 w-20 object-cover"
                              />
                            </button>
                            <button
                              type="button"
                              aria-label={`移除第 ${idx + 1} 張收據`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setPhotos((prev) =>
                                  prev.filter((_, i) => i !== idx)
                                );
                              }}
                              className="before:content-[''] before:absolute before:-inset-2 absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/75 text-white cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute bottom-1 left-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white tabular-nums"
                            >
                              {idx + 1}
                            </span>
                          </div>
                        ))}

                        {photos.length < 4 && (
                          <button
                            type="button"
                            disabled={compressing || burstStarting || recording}
                            aria-expanded={addMoreOpen}
                            aria-label="新增更多收據照片"
                            onClick={() => setAddMoreOpen((v) => !v)}
                            className={`flex h-24 w-20 shrink-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl text-xs font-semibold transition active:scale-95 motion-reduce:transition-none disabled:opacity-45 ${
                              addMoreOpen
                                ? 'border'
                                : 'border border-dashed'
                            }`}
                            style={
                              addMoreOpen
                                ? {
                                    background: 'var(--brand-soft)',
                                    borderColor: 'var(--brand)',
                                    color: 'var(--brand-text, var(--brand))',
                                  }
                                : {
                                    background: 'var(--subtle)',
                                    borderColor: 'var(--border)',
                                    color: 'var(--brand-text, var(--brand))',
                                  }
                            }
                          >
                            <Plus
                              className={`h-5 w-5 transition-transform ${
                                addMoreOpen ? 'rotate-45' : ''
                              }`}
                            />
                            <span>新增</span>
                          </button>
                        )}
                      </div>

                      <AnimatePresence initial={false}>
                        {addMoreOpen && photos.length < 4 && (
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
                            <div className="grid grid-cols-2 gap-2 pt-2.5">
                              <button
                                type="button"
                                disabled={
                                  compressing || burstStarting || recording
                                }
                                onClick={() => void openBurstCamera()}
                                className="relative flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition hover:opacity-90 disabled:opacity-50 before:content-[''] before:absolute before:-inset-y-1 before:-inset-x-0.5"
                                style={{
                                  background: 'var(--subtle)',
                                  color: 'var(--brand-text, var(--brand))',
                                  border: '1px solid var(--border)',
                                }}
                              >
                                <Camera className="h-4 w-4" />
                                <span>
                                  {burstStarting ? '開啟中…' : '相機連拍'}
                                </span>
                              </button>
                              <button
                                type="button"
                                disabled={compressing || recording}
                                onClick={() => {
                                  setAddMoreOpen(false);
                                  galleryInputRef.current?.click();
                                }}
                                className="relative flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition hover:opacity-90 disabled:opacity-50 before:content-[''] before:absolute before:-inset-y-1 before:-inset-x-0.5"
                                style={{
                                  background: 'var(--subtle)',
                                  color: 'var(--ink)',
                                  border: '1px solid var(--border)',
                                }}
                              >
                                <Images
                                  className="h-4 w-4"
                                  style={{
                                    color: 'var(--brand-text, var(--brand))',
                                  }}
                                />
                                <span>相簿加選</span>
                              </button>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>

                    {/* Text + Voice Supplement Box */}
                    <div
                      className="rounded-2xl p-3 space-y-2"
                      style={{
                        background: 'var(--subtle)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <textarea
                        rows={2}
                        aria-label="收據補充說明"
                        value={hintText}
                        disabled={busy || recording}
                        onChange={(e) => setHintText(e.target.value)}
                        placeholder="選填補充 · 可打字或按下方語音說誰付、誰沒吃"
                        className="w-full resize-none bg-transparent text-sm leading-relaxed placeholder:text-[var(--muted)] focus:outline-none disabled:opacity-60"
                        style={{ color: 'var(--ink)' }}
                      />

                      <AnimatePresence mode="popLayout" initial={false}>
                        {recording ? (
                          <motion.div
                            key="rec-active"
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
                              <div
                                className="flex items-center gap-0.5 h-4"
                                aria-hidden="true"
                              >
                                {[0, 120, 240, 160, 80].map((delay, i) => (
                                  <span
                                    key={i}
                                    className="voice-wave-bar h-3.5"
                                    style={{
                                      background: 'var(--danger)',
                                      animationDelay: `${delay}ms`,
                                    }}
                                  />
                                ))}
                              </div>
                              <span
                                className="text-xs font-semibold tabular-nums"
                                style={{ color: 'var(--ink)' }}
                              >
                                0:{String(recordSeconds).padStart(2, '0')}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <motion.button
                                type="button"
                                whileTap={reducedMotion ? undefined : TAP_SPRING}
                                onClick={() => stopVoiceRecorder(true)}
                                className="relative h-8 rounded-full px-3 text-xs font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                                style={{
                                  background: 'var(--subtle)',
                                  color: 'var(--muted)',
                                }}
                              >
                                取消
                              </motion.button>
                              <motion.button
                                type="button"
                                whileTap={reducedMotion ? undefined : TAP_SPRING}
                                onClick={() => stopVoiceRecorder(false)}
                                className="relative inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                                style={{
                                  background: 'var(--danger-soft)',
                                  color: 'var(--danger)',
                                }}
                              >
                                <Square className="h-3 w-3 fill-current" />
                                <span>完成</span>
                              </motion.button>
                            </div>
                          </motion.div>
                        ) : (
                          <motion.div
                            key="rec-idle"
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            transition={{
                              duration: reducedMotion ? 0.01 : 0.16,
                              ease: APPLE_EASE,
                            }}
                            className="flex flex-wrap items-center justify-between gap-2"
                          >
                            {voiceNote ? (
                              <span
                                className="inline-flex h-8 items-center gap-1.5 rounded-full pl-3 pr-1 text-xs font-semibold tabular-nums"
                                style={{
                                  background: 'var(--brand-soft)',
                                  color: 'var(--brand-text, var(--brand))',
                                }}
                              >
                                <Mic className="h-3.5 w-3.5 shrink-0" />
                                <span>
                                  已附語音 0:
                                  {String(voiceNote.seconds).padStart(2, '0')}
                                </span>
                                <button
                                  type="button"
                                  aria-label="移除語音補充"
                                  onClick={() => setVoiceNote(null)}
                                  className="relative before:content-[''] before:absolute before:-inset-2 flex h-6 w-6 items-center justify-center rounded-full hover:opacity-75 cursor-pointer"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </span>
                            ) : (
                              <span
                                className="text-[11px] leading-snug"
                                style={{ color: 'var(--muted)' }}
                              >
                                {!audioSupported
                                  ? '目前 AI 供應商不支援語音，請改用文字補充'
                                  : '拍照後可直接語音補充付款人與分攤'}
                              </span>
                            )}

                            <motion.button
                              type="button"
                              whileTap={reducedMotion ? undefined : TAP_SPRING}
                              disabled={busy || !aiAvailable || !audioSupported}
                              onClick={() => void handleToggleVoiceRecord()}
                              className="relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                              style={{
                                background: 'var(--card)',
                                border: '1px solid var(--border)',
                                color: 'var(--brand-text, var(--brand))',
                              }}
                            >
                              <Mic className="h-3.5 w-3.5" />
                              <span>{voiceNote ? '重錄語音' : '語音補充'}</span>
                            </motion.button>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>

                    {busy && (
                      <AiThinkingIndicator
                        compactStage
                        steps={[
                          '正在加密上傳收據照片',
                          voiceNote
                            ? 'AI 正在結合語音與收據辨識品項'
                            : 'AI 正在辨識收據品項與金額',
                          '驗算品項加總、稅額與折扣是否平帳',
                        ]}
                      />
                    )}

                    {!aiAvailable && (
                      <ServicePausedCard
                        kind="ai_unavailable"
                        compact
                        actionLabel={
                          onGoToAiSettings ? '前往設定 AI 金鑰' : undefined
                        }
                        onAction={
                          onGoToAiSettings
                            ? () => {
                                stopBurstCamera();
                                pendingActionRef.current = onGoToAiSettings;
                                dismiss();
                              }
                            : undefined
                        }
                      />
                    )}

                    <div className="grid grid-cols-2 gap-2.5 pt-0.5">
                      <button
                        type="button"
                        disabled={busy || recording}
                        onClick={() => void handleSavePhotoOnly()}
                        className="min-h-[46px] rounded-2xl px-3 text-xs font-semibold transition active:scale-[0.98] motion-reduce:transition-none disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
                        style={{
                          background: 'var(--subtle)',
                          color: 'var(--ink)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        先存原圖進待分帳
                      </button>
                      <button
                        type="button"
                        disabled={busy || recording || !aiAvailable}
                        onClick={() => void handleAiParseReceipt()}
                        className="btn-soft-brand inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-2xl px-3 text-xs font-semibold transition active:scale-[0.98] motion-reduce:transition-none disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
                      >
                        {busy ? (
                          <span>解析中…</span>
                        ) : (
                          <>
                            <Sparkles className="h-4 w-4 shrink-0" />
                            <span>AI 解析轉草稿</span>
                          </>
                        )}
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </motion.div>
        </div>
      </div>

      {/* Full-Screen Live Burst Camera Viewfinder Overlay */}
      <AnimatePresence>
        {burstOpen && (
          <motion.div
            key="burst-camera-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{
              duration: reducedMotion ? 0.01 : 0.18,
              ease: APPLE_EASE,
            }}
            role="dialog"
            aria-modal="true"
            aria-label="收據連拍相機"
            className="fixed inset-0 z-[60] flex flex-col bg-black text-white overscroll-contain"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Top Camera Bar */}
            <div
              className="flex shrink-0 items-center justify-between gap-2 px-4 pb-3"
              style={{
                paddingTop: 'calc(env(safe-area-inset-top, 0px) + 0.75rem)',
              }}
            >
              <span className="rounded-full bg-white/15 px-3.5 py-1.5 text-xs font-semibold text-white tabular-nums backdrop-blur-sm">
                連拍模式 · {photos.length} / 4 張
              </span>
              <button
                type="button"
                onClick={stopBurstCamera}
                className="relative inline-flex h-9 items-center gap-1.5 rounded-full bg-white/20 px-3.5 text-xs font-semibold text-white backdrop-blur-sm transition active:scale-95 cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:-inset-x-1"
              >
                <Check className="h-4 w-4" />
                <span>{photos.length > 0 ? '完成' : '關閉'}</span>
              </button>
            </div>

            {/* Spacious Live Viewfinder */}
            <div className="relative min-h-0 flex-1 overflow-hidden bg-black">
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className="h-full w-full object-cover"
              />
              {shutterFlash && (
                <div className="pointer-events-none absolute inset-0 bg-white/75 transition-opacity" />
              )}
            </div>

            {/* Bottom Shutter + Thumbnail Dock */}
            <div
              className="shrink-0 bg-black/85 px-4 pt-3 space-y-3"
              style={{
                paddingBottom:
                  'calc(env(safe-area-inset-bottom, 0px) + 1.25rem)',
              }}
            >
              {photos.length > 0 && (
                <div className="flex items-center justify-center gap-2.5 overflow-x-auto py-0.5">
                  {photos.map((p, idx) => (
                    <div
                      key={idx}
                      className="relative shrink-0 overflow-hidden rounded-xl border border-white/25"
                    >
                      <img
                        src={p.dataUrl}
                        alt={`連拍 ${idx + 1}`}
                        className="h-14 w-12 object-cover"
                      />
                      <button
                        type="button"
                        aria-label={`移除第 ${idx + 1} 張`}
                        onClick={() =>
                          setPhotos((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="before:content-[''] before:absolute before:-inset-2 absolute right-0.5 top-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/80 text-white cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-center">
                <button
                  type="button"
                  disabled={compressing || photos.length >= 4}
                  onClick={() => void captureBurstFrame()}
                  aria-label="拍攝一張收據"
                  className="flex h-[72px] w-[72px] items-center justify-center rounded-full border-4 border-white bg-white/25 transition active:scale-90 disabled:opacity-40 cursor-pointer"
                >
                  <span className="h-14 w-14 rounded-full bg-white" />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Sibling PhotoLightbox OUTSIDE Backdrop Click Handler */}
      {lightboxIndex !== null && (
        <PhotoLightbox
          images={photos.map((p) => p.dataUrl)}
          initialIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}

      {/* Discard Confirmation Dialog */}
      <ConfirmDialog
        open={confirmAction !== null}
        title={
          confirmAction === 'clear'
            ? '清除已選收據重選？'
            : '放棄目前的收據與語音？'
        }
        description={
          confirmAction === 'clear'
            ? '將清空目前已拍攝的照片與語音補充。'
            : '關閉後目前已選擇的收據照片與語音補充將會清除。'
        }
        confirmLabel={confirmAction === 'clear' ? '清除重選' : '放棄並關閉'}
        confirmTone="danger"
        cancelLabel="繼續編輯"
        onConfirm={() => {
          const action = confirmAction;
          setConfirmAction(null);
          if (action === 'clear') {
            setPhotos([]);
            setVoiceNote(null);
            setAddMoreOpen(false);
            setError(null);
            setMathNote(null);
            if (recording) stopVoiceRecorder(true);
          } else {
            stopBurstCamera();
            if (recording) stopVoiceRecorder(true);
            dismiss();
          }
        }}
        onCancel={() => setConfirmAction(null)}
      />
    </>
  );
}
