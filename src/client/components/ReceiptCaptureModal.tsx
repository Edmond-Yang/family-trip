import { useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Images,
  Sparkles,
  X,
} from 'lucide-react';
import { detectClientEnv } from '../lib/env-detect';
import {
  compressImageFile,
  type CompressedImageResult,
} from '../lib/image-compress';
import type { ExpenseDraftPrefill, TripDetail } from '../types';
import { AiThinkingIndicator } from './AiThinkingIndicator';
import { PhotoLightbox } from './PhotoLightbox';

interface Props {
  trip: TripDetail;
  onClose: () => void;
  onReadyDrafts: (drafts: ExpenseDraftPrefill[], sourceLabel?: string) => void;
  onNotify: (msg: string) => void;
}

export function ReceiptCaptureModal({
  trip,
  onClose,
  onReadyDrafts,
  onNotify,
}: Props) {
  const [photos, setPhotos] = useState<CompressedImageResult[]>([]);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [hintText, setHintText] = useState('');
  const [busy, setBusy] = useState(false);
  const [compressing, setCompressing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mathNote, setMathNote] = useState<{
    ok: boolean;
    mismatchMinor: number;
  } | null>(null);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const isMobile =
    detectClientEnv().isIos ||
    (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent));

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

  async function uploadReceiptsToR2(): Promise<string[]> {
    const keys: string[] = [];
    for (const p of photos) {
      const upRes = await fetch(`/api/trips/${trip.id}/receipts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl: p.dataUrl }),
      });
      if (upRes.ok) {
        const upData = (await upRes.json()) as { r2Key?: string };
        if (upData.r2Key) keys.push(upData.r2Key);
      }
    }
    return keys;
  }

  async function handleSavePhotoOnly() {
    if (photos.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r2Keys = await uploadReceiptsToR2();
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
    if (photos.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    setMathNote(null);
    try {
      const r2Keys = await uploadReceiptsToR2();
      const res = await fetch(`/api/trips/${trip.id}/ai/parse-image`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'receipt',
          images: photos.map((p) => ({ dataUrl: p.dataUrl })),
          hintText: hintText.trim() || undefined,
        }),
      });
      interface ParsedReceiptPayload {
        merchant: string;
        title: string;
        category: string;
        status?: 'pending_split' | 'settled_split' | 'personal';
        currency: string;
        spentAt: string;
        isCash?: boolean;
        paidByUserId?: string | null;
        splitMode?: 'equal' | 'itemized';
        participantIds?: string[];
        subtotalMinor: number;
        taxMinor: number;
        discountMinor: number;
        taxRefundMinor: number;
        note?: string;
        items: Array<{
          id: string;
          label: string;
          translatedLabel: string | null;
          amountMinor: number;
          participantIds: string[];
        }>;
      }
      const data = (await res.json()) as {
        draft?: ParsedReceiptPayload;
        mathCheck?: { ok: boolean; mismatchMinor: number };
        drafts?: Array<{
          photoIndices?: number[];
          draft: ParsedReceiptPayload;
          mathCheck?: { ok: boolean; mismatchMinor: number };
        }>;
        error?: string;
      };

      const rawList =
        Array.isArray(data.drafts) && data.drafts.length > 0
          ? data.drafts
          : data.draft
            ? [{ photoIndices: photos.map((_, i) => i), draft: data.draft, mathCheck: data.mathCheck }]
            : [];

      if (!res.ok || rawList.length === 0) {
        throw new Error(data.error || 'AI 辨識失敗，可先點「先存原圖進待分帳」');
      }

      const mismatchCount = rawList.filter(
        (r) => r.mathCheck && !r.mathCheck.ok
      ).length;
      if (rawList.length === 1 && rawList[0]?.mathCheck && !rawList[0].mathCheck.ok) {
        setMathNote(rawList[0].mathCheck);
        onNotify(
          `收據辨識完成，總額有差額 ${rawList[0].mathCheck.mismatchMinor}，請於草稿確認`
        );
      } else if (mismatchCount > 0) {
        onNotify(`已辨識 ${rawList.length} 筆收據，其中 ${mismatchCount} 筆有小額差額可供微調`);
      }

      const prefillList: ExpenseDraftPrefill[] = rawList.map((entry) => {
        const matchedKeys =
          entry.photoIndices && entry.photoIndices.length > 0
            ? entry.photoIndices
                .map((idx) => r2Keys[idx])
                .filter((k): k is string => Boolean(k))
            : r2Keys;
        return {
          title: entry.draft.title,
          merchant: entry.draft.merchant,
          category: entry.draft.category,
          currency: entry.draft.currency,
          spentAt: entry.draft.spentAt,
          subtotalMinor: entry.draft.subtotalMinor,
          taxMinor: entry.draft.taxMinor,
          discountMinor: entry.draft.discountMinor,
          taxRefundMinor: entry.draft.taxRefundMinor,
          isCash: entry.draft.isCash,
          paidBy:
            entry.draft.paidByUserId !== undefined
              ? entry.draft.paidByUserId
              : undefined,
          splitMode:
            entry.draft.splitMode ??
            (entry.draft.items.length > 0 ? 'itemized' : 'equal'),
          participantIds: entry.draft.participantIds,
          items: entry.draft.items,
          note: entry.draft.note,
          receiptR2Keys: matchedKeys.length > 0 ? matchedKeys : r2Keys,
          status: entry.draft.status ?? 'pending_split',
        };
      });

      onReadyDrafts(
        prefillList,
        prefillList.length > 1 ? '已自動拆分多張不同收據' : undefined
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '辨識發生錯誤');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-3xl p-5 shadow-2xl space-y-4 sm:rounded-3xl"
        style={{
          background: 'var(--card)',
          color: 'var(--ink)',
          border: '1px solid var(--border)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold">拍攝或選擇收據</h2>
            <p className="text-xs" style={{ color: 'var(--muted)' }}>
              超長收據或多張不同收據皆可連選最多 4 張
            </p>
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
            className="flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-xs"
            style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {mathNote && (
          <div
            className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs"
            style={{
              background: mathNote.ok ? 'var(--pos-soft)' : 'var(--warn-soft)',
              color: mathNote.ok ? 'var(--pos-text)' : 'var(--warn)',
            }}
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              {mathNote.ok
                ? '收據品項加總驗算吻合'
                : `差額 ${mathNote.mismatchMinor}`}
            </span>
          </div>
        )}

        {/* Persistent Hidden File Inputs (Never Unmounted Mid-Selection) */}
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          {...(isMobile ? { capture: 'environment' as const } : { multiple: true })}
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

        {/* Stage 1: Before picking any photo -> show ONLY the 2 clean Camera / Gallery buttons */}
        {photos.length === 0 ? (
          <div className="grid grid-cols-2 gap-3 pt-1">
            <button
              type="button"
              disabled={compressing}
              onClick={() => cameraInputRef.current?.click()}
              className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl py-7 text-sm font-semibold transition hover:opacity-90 disabled:opacity-50"
              style={{ background: 'var(--subtle)', color: 'var(--brand)' }}
            >
              <Camera className="h-7 w-7" />
              <span>{compressing ? '處理照片中…' : '打開相機拍照'}</span>
            </button>

            <button
              type="button"
              disabled={compressing}
              onClick={() => galleryInputRef.current?.click()}
              className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl py-7 text-sm font-semibold transition hover:opacity-90 disabled:opacity-50"
              style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
            >
              <Images className="h-7 w-7" style={{ color: 'var(--brand)' }} />
              <span>{compressing ? '處理照片中…' : '從相簿選擇'}</span>
              <span className="text-[11px] font-normal" style={{ color: 'var(--muted)' }}>
                可一次多選最多 4 張
              </span>
            </button>
          </div>
        ) : (
          /* Stage 2: Once photo(s) chosen -> Thumbnails + Add-More Camera/Gallery + Note Input + Actions */
          <>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span style={{ color: 'var(--muted)' }}>
                  已選 {photos.length} / 4 張收據
                  {compressing ? ' · 處理中…' : ''}
                </span>
                <button
                  type="button"
                  onClick={() => setPhotos([])}
                  className="font-semibold"
                  style={{ color: 'var(--danger)' }}
                >
                  清除重選
                </button>
              </div>

              <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                {photos.map((p, idx) => (
                  <div
                    key={idx}
                    className="relative shrink-0 overflow-hidden rounded-xl"
                    style={{ border: '1px solid var(--border)' }}
                  >
                    <img
                      src={p.dataUrl}
                      alt={`收據 ${idx + 1}`}
                      onClick={() => setLightboxIndex(idx)}
                      className="h-20 w-16 cursor-pointer object-cover"
                    />
                    <button
                      type="button"
                      aria-label="移除這張收據"
                      onClick={() =>
                        setPhotos((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                    <span className="absolute bottom-0.5 right-0.5 rounded bg-black/70 px-1 text-[9px] text-white tabular-nums">
                      {(p.compressedBytes / 1024).toFixed(0)}K
                    </span>
                  </div>
                ))}
              </div>

              {/* Always allow adding more photos up to 4 via Camera or Gallery */}
              {photos.length < 4 && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={compressing}
                    onClick={() => cameraInputRef.current?.click()}
                    className="flex cursor-pointer items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold transition hover:opacity-90 disabled:opacity-50"
                    style={{ background: 'var(--subtle)', color: 'var(--brand)' }}
                  >
                    <Camera className="h-3.5 w-3.5" />
                    <span>再拍一張</span>
                  </button>
                  <button
                    type="button"
                    disabled={compressing}
                    onClick={() => galleryInputRef.current?.click()}
                    className="flex cursor-pointer items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold transition hover:opacity-90 disabled:opacity-50"
                    style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                  >
                    <Images
                      className="h-3.5 w-3.5"
                      style={{ color: 'var(--brand)' }}
                    />
                    <span>再從相簿加選</span>
                  </button>
                </div>
              )}
            </div>

            <textarea
              rows={2}
              value={hintText}
              disabled={busy}
              onChange={(e) => setHintText(e.target.value)}
              placeholder="選填補充 · 例如 爸爸刷卡、阿嬤沒吃、抹茶禮盒妹妹的"
              className="w-full resize-none rounded-2xl px-3.5 py-2.5 text-sm focus:outline-none disabled:opacity-60"
              style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
            />

            {busy && (
              <AiThinkingIndicator
                steps={[
                  '正在加密上傳收據照片…',
                  'AI 正在辨識收據品項與金額…',
                  '自動指派付款人與分攤成員…',
                ]}
              />
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={handleSavePhotoOnly}
                className="rounded-xl py-3 text-xs font-semibold disabled:opacity-45"
                style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
              >
                先存原圖稍後補齊
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleAiParseReceipt}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl py-3 text-xs font-semibold text-white disabled:opacity-45"
                style={{ background: 'var(--brand)' }}
              >
                {busy ? (
                  <AiThinkingIndicator compact steps={['AI 解析中…']} />
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    <span>AI 解析轉草稿</span>
                  </>
                )}
              </button>
            </div>
          </>
        )}
      </div>
      {lightboxIndex !== null && (
        <PhotoLightbox
          images={photos.map((p) => p.dataUrl)}
          initialIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </div>
  );
}
