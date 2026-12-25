import {
  base64UrlToBytes,
  bytesToBase64Url,
  utf8ToArrayBufferBytes,
} from './security';
import type { Env } from './types';

export interface PushSubscriptionRecord {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface WebPushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

export function isWebPushConfigured(env: Env): boolean {
  return Boolean(
    env.VAPID_PUBLIC_KEY?.trim() && env.VAPID_PRIVATE_KEY?.trim()
  );
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = arrays.reduce((sum, a) => sum + a.byteLength, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.byteLength;
  }
  return out;
}

async function hkdfExpand(
  ikm: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  lengthBytes: number
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt,
      info,
    },
    key,
    lengthBytes * 8
  );
  return new Uint8Array(bits);
}

/**
 * Encrypts a UTF-8 push payload using RFC 8291 (aes128gcm) with ECDH P-256.
 */
async function encryptWebPushPayload(
  plaintext: string,
  userPublicKeyB64: string,
  userAuthB64: string
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublicBytes = base64UrlToBytes(userPublicKeyB64);
  const authSecretBytes = base64UrlToBytes(userAuthB64);

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const asKeyPair = (await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  )) as CryptoKeyPair;

  const asPublicRaw = new Uint8Array(
    (await crypto.subtle.exportKey('raw', asKeyPair.publicKey)) as ArrayBuffer
  );

  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: uaPublicKey } as unknown as SubtleCryptoDeriveKeyAlgorithm,
      asKeyPair.privateKey,
      256
    )
  );

  // RFC 8291 Section 3.3: IKM = HKDF(salt=auth_secret, ikm=ecdh_secret, info="WebPush: info\0" || ua_public || as_public, L=32)
  const keyInfo = concatBytes(
    utf8ToArrayBufferBytes('WebPush: info\0'),
    uaPublicBytes,
    asPublicRaw
  );
  const ikm = await hkdfExpand(sharedSecret, authSecretBytes, keyInfo, 32);

  // Random 16-byte salt for RFC 8188 aes128gcm content coding
  const salt = new Uint8Array(new ArrayBuffer(16));
  crypto.getRandomValues(salt);

  const cek = await hkdfExpand(
    ikm,
    salt,
    utf8ToArrayBufferBytes('Content-Encoding: aes128gcm\0'),
    16
  );
  const nonce = await hkdfExpand(
    ikm,
    salt,
    utf8ToArrayBufferBytes('Content-Encoding: nonce\0'),
    12
  );

  const aesKey = await crypto.subtle.importKey(
    'raw',
    cek,
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );

  // RFC 8188 final record delimiter 0x02
  const paddedPlaintext = concatBytes(
    utf8ToArrayBufferBytes(plaintext),
    new Uint8Array([0x02])
  );

  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce },
      aesKey,
      paddedPlaintext
    )
  );

  // RFC 8188 header: salt (16B) || rs (4B big-endian, 4096) || idlen (1B, 65) || keyid (65B uncompressed P-256 pubkey)
  const header = new Uint8Array(new ArrayBuffer(16 + 4 + 1 + asPublicRaw.byteLength));
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = asPublicRaw.byteLength;
  header.set(asPublicRaw, 21);

  return concatBytes(header, ciphertext);
}

/**
 * Signs a VAPID ES256 JWT (RFC 8292) using the configured P-256 keypair.
 */
async function buildVapidAuthorizationHeader(
  endpoint: string,
  env: Env
): Promise<string> {
  const pubB64 = env.VAPID_PUBLIC_KEY!.trim();
  const privB64 = env.VAPID_PRIVATE_KEY!.trim();
  const subject = env.VAPID_SUBJECT?.trim() || 'mailto:admin@family-trip.local';

  const pubBytes = base64UrlToBytes(pubB64);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error('Invalid VAPID_PUBLIC_KEY format (expected uncompressed P-256 base64url)');
  }

  const x = bytesToBase64Url(pubBytes.slice(1, 33));
  const y = bytesToBase64Url(pubBytes.slice(33, 65));

  const signingKey = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x,
      y,
      d: privB64,
    },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  const audience = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 60 * 60;

  const headerB64 = bytesToBase64Url(
    utf8ToArrayBufferBytes(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))
  );
  const claimsB64 = bytesToBase64Url(
    utf8ToArrayBufferBytes(JSON.stringify({ aud: audience, exp, sub: subject }))
  );
  const signingInput = `${headerB64}.${claimsB64}`;

  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      signingKey,
      utf8ToArrayBufferBytes(signingInput)
    )
  );

  const jwt = `${signingInput}.${bytesToBase64Url(signature)}`;
  return `vapid t=${jwt}, k=${pubB64}`;
}

export async function sendWebPushToSubscription(
  env: Env,
  sub: PushSubscriptionRecord,
  payload: WebPushPayload
): Promise<{ ok: boolean; status: number; gone: boolean }> {
  if (!isWebPushConfigured(env)) {
    return { ok: false, status: 503, gone: false };
  }

  const bodyBytes = await encryptWebPushPayload(
    JSON.stringify(payload),
    sub.p256dh,
    sub.auth
  );
  const authorization = await buildVapidAuthorizationHeader(sub.endpoint, env);

  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: authorization,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: 'normal',
    },
    body: bodyBytes,
  });

  const gone = res.status === 404 || res.status === 410;
  return { ok: res.ok, status: res.status, gone };
}

export async function notifyUsersPush(
  db: D1Database,
  env: Env,
  userIds: string[],
  payload: WebPushPayload
): Promise<{ sent: number; failed: number; removed: number }> {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  if (uniqueIds.length === 0 || !isWebPushConfigured(env)) {
    return { sent: 0, failed: 0, removed: 0 };
  }

  const placeholders = uniqueIds.map(() => '?').join(',');
  let subs: PushSubscriptionRecord[] = [];
  try {
    const result = await db
      .prepare(
        `SELECT id, user_id, endpoint, p256dh, auth
         FROM push_subscriptions
         WHERE user_id IN (${placeholders})`
      )
      .bind(...uniqueIds)
      .all<PushSubscriptionRecord>();
    subs = result.results ?? [];
  } catch {
    return { sent: 0, failed: 0, removed: 0 };
  }

  let sent = 0;
  let failed = 0;
  let removed = 0;

  await Promise.all(
    subs.map(async (sub) => {
      try {
        const outcome = await sendWebPushToSubscription(env, sub, payload);
        if (outcome.ok) {
          sent += 1;
        } else {
          failed += 1;
          if (outcome.gone) {
            await db
              .prepare(`DELETE FROM push_subscriptions WHERE id = ?`)
              .bind(sub.id)
              .run();
            removed += 1;
          }
        }
      } catch {
        failed += 1;
      }
    })
  );

  return { sent, failed, removed };
}

/**
 * Send a Web Push notification strictly to the calling device's login session
 * (used e.g. when background AI receipt parsing completes for that device).
 */
export async function notifySessionPush(
  db: D1Database,
  env: Env,
  userId: string,
  sessionId: string | null | undefined,
  payload: WebPushPayload
): Promise<{ sent: number; failed: number; removed: number }> {
  if (!userId || !sessionId || !isWebPushConfigured(env)) {
    return { sent: 0, failed: 0, removed: 0 };
  }

  let subs: PushSubscriptionRecord[] = [];
  try {
    const result = await db
      .prepare(
        `SELECT id, user_id, endpoint, p256dh, auth
         FROM push_subscriptions
         WHERE user_id = ? AND session_id = ?`
      )
      .bind(userId, sessionId)
      .all<PushSubscriptionRecord>();
    subs = result.results ?? [];
  } catch {
    return { sent: 0, failed: 0, removed: 0 };
  }

  let sent = 0;
  let failed = 0;
  let removed = 0;

  await Promise.all(
    subs.map(async (sub) => {
      try {
        const outcome = await sendWebPushToSubscription(env, sub, payload);
        if (outcome.ok) {
          sent += 1;
        } else {
          failed += 1;
          if (outcome.gone) {
            await db
              .prepare(`DELETE FROM push_subscriptions WHERE id = ?`)
              .bind(sub.id)
              .run();
            removed += 1;
          }
        }
      } catch {
        failed += 1;
      }
    })
  );

  return { sent, failed, removed };
}
