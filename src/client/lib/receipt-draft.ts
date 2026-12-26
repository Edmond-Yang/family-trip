import type { CompressedImageResult } from './image-compress';
import {
  inferTimezoneFromCurrency,
  type ExpenseDraftPrefill,
  type ReceiptMathCheckMeta,
} from '../types';

export interface ParsedReceiptPayload {
  merchant: string;
  title: string;
  category: string;
  status?: 'pending_split' | 'settled_split' | 'personal';
  currency: string;
  spentAt: string;
  spentTimezone?: string | null;
  isCash?: boolean;
  paidByUserId?: string | null;
  splitMode?: 'equal' | 'itemized';
  participantIds?: string[];
  subtotalMinor: number;
  taxMinor: number;
  includedTaxMinor?: number;
  discountMinor: number;
  taxRefundMinor: number;
  receiptTotalMinor?: number;
  note?: string;
  items: Array<{
    id: string;
    label: string;
    translatedLabel: string | null;
    amountMinor: number;
    participantIds: string[];
  }>;
}

export type ReceiptMathCheck = ReceiptMathCheckMeta;

export interface ParseReceiptsResult {
  drafts: ExpenseDraftPrefill[];
  singleMismatch?: ReceiptMathCheck;
  mismatchCount: number;
  transcript?: string;
}

interface RawServerMathCheck {
  ok?: boolean;
  computedNetMinor?: number;
  receiptTotalMinor?: number;
  mismatchMinor?: number;
  retried?: boolean;
}

function normalizeServerMathCheck(
  raw: RawServerMathCheck | undefined,
  draft: ParsedReceiptPayload
): ReceiptMathCheckMeta | null {
  if (!raw || typeof raw.ok !== 'boolean') return null;

  const itemsSum = (draft.items ?? []).reduce(
    (acc, it) => acc + Math.round(it.amountMinor || 0),
    0
  );
  const subtotal =
    (draft.items?.length ?? 0) > 0
      ? itemsSum
      : Math.max(0, Math.round(draft.subtotalMinor ?? 0));
  const fallbackComputedNet =
    subtotal +
    Math.round(draft.taxMinor ?? 0) -
    Math.round(draft.discountMinor ?? 0) -
    Math.round(draft.taxRefundMinor ?? 0);

  const computedNetMinor =
    typeof raw.computedNetMinor === 'number' &&
    Number.isFinite(raw.computedNetMinor)
      ? Math.round(raw.computedNetMinor)
      : fallbackComputedNet;
  const mismatchMinor =
    typeof raw.mismatchMinor === 'number' && Number.isFinite(raw.mismatchMinor)
      ? Math.round(raw.mismatchMinor)
      : 0;
  const receiptTotalMinor =
    typeof raw.receiptTotalMinor === 'number' &&
    Number.isFinite(raw.receiptTotalMinor)
      ? Math.round(raw.receiptTotalMinor)
      : typeof draft.receiptTotalMinor === 'number' &&
          Number.isFinite(draft.receiptTotalMinor) &&
          draft.receiptTotalMinor > 0
        ? Math.round(draft.receiptTotalMinor)
        : Math.max(0, computedNetMinor + mismatchMinor);

  return {
    ok: raw.ok,
    computedNetMinor,
    receiptTotalMinor,
    mismatchMinor,
    ...(typeof raw.retried === 'boolean' ? { retried: raw.retried } : {}),
  };
}

/**
 * Upload receipt photos to R2 in parallel while preserving original photo index order.
 */
export async function uploadReceiptsToR2(
  tripId: string,
  photos: CompressedImageResult[]
): Promise<string[]> {
  const results = await Promise.all(
    photos.map(async (p) => {
      try {
        const upRes = await fetch(`/api/trips/${tripId}/receipts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dataUrl: p.dataUrl }),
        });
        if (!upRes.ok) return null;
        const upData = (await upRes.json()) as { r2Key?: string };
        return upData.r2Key ?? null;
      } catch {
        return null;
      }
    })
  );
  return results.filter((k): k is string => Boolean(k));
}

/**
 * Run R2 uploads and AI receipt parsing concurrently to cut wait time in half.
 * Preserves translated `items` even when the expense is classified as `personal`
 * without forcing `splitMode: 'itemized'`.
 */
export async function parseReceiptsToDrafts(
  tripId: string,
  photos: CompressedImageResult[],
  hintText?: string,
  audioDataUrl?: string,
  options?: { notifyOnComplete?: boolean }
): Promise<ParseReceiptsResult> {
  const [r2Keys, parseRes] = await Promise.all([
    uploadReceiptsToR2(tripId, photos),
    fetch(`/api/trips/${tripId}/ai/parse-image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'receipt',
        images: photos.map((p) => ({ dataUrl: p.dataUrl })),
        hintText: hintText?.trim() || undefined,
        audioDataUrl: audioDataUrl?.trim() || undefined,
        notifyOnComplete: options?.notifyOnComplete ? true : undefined,
      }),
    }),
  ]);

  const data = (await parseRes.json()) as {
    draft?: ParsedReceiptPayload;
    mathCheck?: RawServerMathCheck;
    drafts?: Array<{
      photoIndices?: number[];
      draft: ParsedReceiptPayload;
      mathCheck?: RawServerMathCheck;
    }>;
    transcript?: string;
    error?: string;
    code?: string;
  };

  const rawList =
    Array.isArray(data.drafts) && data.drafts.length > 0
      ? data.drafts
      : data.draft
        ? [
            {
              photoIndices: photos.map((_, i) => i),
              draft: data.draft,
              mathCheck: data.mathCheck,
            },
          ]
        : [];

  if (!parseRes.ok || rawList.length === 0) {
    if (data.code === 'BLURRY_IMAGE') {
      const msg =
        data.error || '照片過於模糊或反光，無法辨識收據金額，請對焦後重拍';
      throw new Error(
        msg.startsWith('模糊辨識失敗') ? msg : `模糊辨識失敗：${msg}`
      );
    }
    if (data.code === 'INCOMPLETE_RECEIPT') {
      const msg = data.error || '請確認畫面包含完整收據與總計金額後重拍';
      throw new Error(
        msg.startsWith('未檢測到完整收據') ? msg : `未檢測到完整收據：${msg}`
      );
    }
    throw new Error(data.error || 'AI 辨識失敗，可先點「先存原圖進待分帳」');
  }

  const normalizedEntries = rawList.map((entry) => ({
    entry,
    mathCheck: normalizeServerMathCheck(entry.mathCheck, entry.draft),
  }));

  const mismatchCount = normalizedEntries.filter(
    (r) => r.mathCheck && !r.mathCheck.ok
  ).length;
  const singleMismatch =
    normalizedEntries.length === 1 &&
    normalizedEntries[0]?.mathCheck &&
    !normalizedEntries[0].mathCheck.ok
      ? normalizedEntries[0].mathCheck
      : undefined;

  const drafts: ExpenseDraftPrefill[] = normalizedEntries.map(
    ({ entry, mathCheck }) => {
      const matchedKeys =
        entry.photoIndices && entry.photoIndices.length > 0
          ? entry.photoIndices
              .map((idx) => r2Keys[idx])
              .filter((k): k is string => Boolean(k))
          : r2Keys;
      const status = entry.draft.status ?? 'pending_split';
      const splitMode =
        status === 'personal' ? 'equal' : (entry.draft.splitMode ?? 'equal');

      return {
        title: entry.draft.title,
        merchant: entry.draft.merchant,
        category: entry.draft.category,
        currency: entry.draft.currency,
        spentAt: entry.draft.spentAt,
        spentTimezone:
          entry.draft.spentTimezone ||
          inferTimezoneFromCurrency(entry.draft.currency),
        subtotalMinor: entry.draft.subtotalMinor,
        taxMinor: entry.draft.taxMinor,
        includedTaxMinor: entry.draft.includedTaxMinor ?? 0,
        discountMinor: entry.draft.discountMinor,
        taxRefundMinor: entry.draft.taxRefundMinor,
        isCash: entry.draft.isCash,
        paidBy:
          entry.draft.paidByUserId !== undefined
            ? entry.draft.paidByUserId
            : undefined,
        splitMode,
        participantIds: entry.draft.participantIds,
        items: entry.draft.items,
        note: entry.draft.note,
        receiptR2Keys: matchedKeys.length > 0 ? matchedKeys : r2Keys,
        status,
        aiMathCheck: mathCheck,
      };
    }
  );

  return {
    drafts,
    singleMismatch,
    mismatchCount,
    transcript: data.transcript,
  };
}
