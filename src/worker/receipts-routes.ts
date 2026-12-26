import type { Hono } from 'hono';
import { decryptBinary, encryptBinary } from './crypto';
import { checkRateLimit } from './security';
import { isStepUpActive } from './session';
import type { AppDeps, AppVariables, Env } from './types';

const MAX_IMAGE_BYTES = 3 * 1024 * 1024; // 3 MB after client compression
const SAFE_RECEIPT_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

function parseStoredR2Keys(rawJson: string | null | undefined): string[] {
  if (!rawJson) return [];
  try {
    const parsed = JSON.parse(rawJson);
    return Array.isArray(parsed)
      ? parsed.filter((k): k is string => typeof k === 'string')
      : [];
  } catch {
    return [];
  }
}

function detectImageTypeFromMagicBytes(
  bytes: Uint8Array
): { mimeType: string; ext: string } | null {
  if (bytes.length < 12) return null;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: 'image/jpeg', ext: 'jpg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return { mimeType: 'image/png', ext: 'png' };
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mimeType: 'image/webp', ext: 'webp' };
  }
  return null;
}

function decodeBase64(b64: string): Uint8Array {
  const clean = b64.includes(',') ? b64.slice(b64.indexOf(',') + 1) : b64;
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function getTripRole(
  db: D1Database,
  tripId: string,
  userId: string
): Promise<'owner' | 'admin' | 'member' | null> {
  const row = await db
    .prepare(
      `SELECT role FROM trip_members
       WHERE trip_id = ? AND user_id = ? AND status = 'active'`
    )
    .bind(tripId, userId)
    .first<{ role: 'owner' | 'admin' | 'member' }>();
  return row?.role ?? null;
}

export function registerReceiptRoutes(
  app: Hono<{ Bindings: Env; Variables: AppVariables }>,
  deps: AppDeps
) {
  // Upload compressed receipt image into private R2 bucket
  app.post('/api/trips/:tripId/receipts', async (c) => {
    const user = c.get('authUser');
    if (!user) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const role = await getTripRole(c.env.DB, tripId, user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    if (!c.env.RECEIPTS_BUCKET) {
      return c.json({ error: '尚未啟用 Cloudflare R2 儲存桶' }, 503);
    }

    const now = deps.now();
    const uploadLimit = await checkRateLimit(
      c.env.DB,
      `receipt_up:${user.id}`,
      30,
      60,
      now
    );
    if (!uploadLimit.allowed) {
      return c.json({ error: '上傳收據過於頻繁，請稍候再試' }, 429);
    }

    const body = await c.req
      .json<{ dataUrl?: string }>()
      .catch(() => ({ dataUrl: undefined }));
    if (!body.dataUrl) {
      return c.json({ error: '缺少收據圖片內容' }, 400);
    }

    let bytes: Uint8Array;
    try {
      bytes = decodeBase64(body.dataUrl);
    } catch {
      return c.json({ error: '圖片編碼格式無效' }, 400);
    }

    if (bytes.byteLength > MAX_IMAGE_BYTES) {
      return c.json({ error: '單張圖片不可超過 3 MB' }, 413);
    }

    const detected = detectImageTypeFromMagicBytes(bytes);
    if (!detected) {
      return c.json({ error: '僅接受 JPEG、PNG 或 WebP 圖片檔案' }, 400);
    }

    const receiptId = `${crypto.randomUUID()}.${detected.ext}`;
    const r2Key = `trips/${tripId}/${receiptId}`;
    const encryptedBytes = await encryptBinary(
      bytes,
      `r2:${r2Key}`,
      c.env,
      c.req.url
    );

    await c.env.RECEIPTS_BUCKET.put(r2Key, encryptedBytes, {
      httpMetadata: { contentType: 'application/octet-stream' },
      customMetadata: {
        tripId,
        uploadedBy: user.id,
        uploadedAt: deps.now().toISOString(),
        origContentType: detected.mimeType,
        encVersion: 'aes-256-gcm-v1',
      },
    });

    return c.json(
      {
        receiptId,
        r2Key,
        url: `/api/trips/${tripId}/receipts/${encodeURIComponent(receiptId)}`,
        bytes: bytes.byteLength,
      },
      201
    );
  });

  // Stream private receipt image (strict session + trip + private expense isolation)
  app.get('/api/trips/:tripId/receipts/:receiptId', async (c) => {
    const user = c.get('authUser');
    if (!user) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const receiptId = c.req.param('receiptId');
    if (!/^[a-zA-Z0-9._-]+$/.test(receiptId)) {
      return c.json({ error: '無效的檔案識別碼' }, 400);
    }

    const role = await getTripRole(c.env.DB, tripId, user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    if (!c.env.RECEIPTS_BUCKET) {
      return c.json({ error: '尚未啟用 Cloudflare R2 儲存桶' }, 503);
    }

    const now = deps.now();
    const uploadLimit = await checkRateLimit(
      c.env.DB,
      `receipt_up:${user.id}`,
      30,
      60,
      now
    );
    if (!uploadLimit.allowed) {
      return c.json({ error: '上傳收據過於頻繁，請稍候再試' }, 429);
    }

    const r2Key = `trips/${tripId}/${receiptId}`;

    // Check ALL expense references (including soft-deleted rows) so private/unattached receipts remain isolated
    const refRows = await c.env.DB.prepare(
      `SELECT created_by, visibility, deleted_at, receipt_r2_keys_json
       FROM expenses
       WHERE trip_id = ? AND receipt_r2_keys_json LIKE ?`
    )
      .bind(tripId, `%${receiptId}%`)
      .all<{
        created_by: string;
        visibility: string;
        deleted_at: string | null;
        receipt_r2_keys_json: string;
      }>();

    const matchedExpenses = (refRows.results ?? []).filter((r) => {
      const keys = parseStoredR2Keys(r.receipt_r2_keys_json);
      return keys.includes(r2Key) || keys.includes(receiptId);
    });

    if (
      matchedExpenses.some(
        (r) => r.visibility === 'private' && r.created_by !== user.id
      )
    ) {
      return c.json({ error: '無權查看其他成員的私帳收據' }, 403);
    }

    const hasActiveSharedExpense = matchedExpenses.some(
      (r) => r.visibility !== 'private' && r.deleted_at === null
    );

    const obj = await c.env.RECEIPTS_BUCKET.get(r2Key);
    if (!obj) {
      return c.json({ error: '找不到此張收據原圖' }, 404);
    }

    // If not attached to any active shared trip expense, only the original uploader may view it
    const uploadedBy = obj.customMetadata?.uploadedBy;
    if (!hasActiveSharedExpense && uploadedBy && uploadedBy !== user.id) {
      return c.json({ error: '無權查看尚未公開或已移除的收據原圖' }, 403);
    }

    let plainBytes: Uint8Array;
    try {
      const storedBytes = new Uint8Array(await obj.arrayBuffer());
      plainBytes = await decryptBinary(
        storedBytes,
        `r2:${r2Key}`,
        c.env,
        c.req.url
      );
    } catch {
      return c.json({ error: '收據圖檔已損毀或無法解密' }, 422);
    }
    const responseBody = new Uint8Array(new ArrayBuffer(plainBytes.byteLength));
    responseBody.set(plainBytes);

    const candidateMime =
      obj.customMetadata?.origContentType ||
      obj.httpMetadata?.contentType ||
      'image/jpeg';
    const safeMime = SAFE_RECEIPT_MIME_TYPES.has(candidateMime)
      ? candidateMime
      : detectImageTypeFromMagicBytes(plainBytes)?.mimeType || 'image/jpeg';

    return new Response(responseBody, {
      status: 200,
      headers: {
        'Content-Type': safeMime,
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  // One-click cleanup of all trip receipt photos after settlement (Owner/Admin + Step-Up)
  app.delete('/api/trips/:tripId/receipts', async (c) => {
    const user = c.get('authUser');
    const session = c.get('authSession');
    if (!user || !session) return c.json({ error: '請先登入' }, 401);
    if (!isStepUpActive(session, deps.now())) {
      return c.json(
        { error: '清空行程收據前請先驗證 Passkey（Face ID / Touch ID）', code: 'STEP_UP_REQUIRED' },
        403
      );
    }

    const tripId = c.req.param('tripId');
    const role = await getTripRole(c.env.DB, tripId, user.id);
    if (role !== 'owner' && role !== 'admin') {
      return c.json({ error: '僅限行程管理員可清空收據原圖' }, 403);
    }

    let deletedCount = 0;
    if (c.env.RECEIPTS_BUCKET) {
      let cursor: string | undefined;
      for (let page = 0; page < 50; page += 1) {
        const listed = await c.env.RECEIPTS_BUCKET.list({
          prefix: `trips/${tripId}/`,
          ...(cursor ? { cursor } : {}),
        });
        if (listed.objects.length > 0) {
          const keys = listed.objects.map((o) => o.key);
          await c.env.RECEIPTS_BUCKET.delete(keys);
          deletedCount += keys.length;
        }
        if (!listed.truncated) break;
        cursor = listed.cursor;
        if (!cursor) break;
      }
    }

    await c.env.DB.prepare(
      `UPDATE expenses SET receipt_r2_keys_json = '[]' WHERE trip_id = ?`
    )
      .bind(tripId)
      .run();

    return c.json({ ok: true, deletedCount });
  });
}
