import {
  base64UrlToBytes,
  bytesToBase64Url,
  isHttpsUrl,
  utf8ToArrayBufferBytes,
} from './security';
import type { Env } from './types';

const ENC_PREFIX = 'enc:v1:';
const BIN_MAGIC = new Uint8Array([0x46, 0x45, 0x4e, 0x43, 0x01]); // "FENC" + v1
const IV_BYTES = 12;

const derivedKeyCache = new Map<string, Promise<CryptoKey>>();

function resolveMasterSecret(env: Env, reqUrl?: string): string {
  const dedicated = env.DATA_ENCRYPTION_KEY?.trim();
  if (dedicated && dedicated.length >= 16) {
    return `dek:${dedicated}`;
  }
  const sessionSecret = env.SESSION_SECRET?.trim();
  if (sessionSecret && sessionSecret.length >= 16) {
    return `fallback-session:${sessionSecret}`;
  }
  if (reqUrl && isHttpsUrl(reqUrl)) {
    throw new Error(
      'DATA_ENCRYPTION_KEY or SESSION_SECRET must be configured on HTTPS deployments'
    );
  }
  return 'local-dev-only-dek-do-not-use-in-prod';
}

async function getAes256GcmKey(env: Env, reqUrl?: string): Promise<CryptoKey> {
  const secretMaterial = resolveMasterSecret(env, reqUrl);
  let cached = derivedKeyCache.get(secretMaterial);
  if (!cached) {
    cached = (async () => {
      const baseKey = await crypto.subtle.importKey(
        'raw',
        utf8ToArrayBufferBytes(secretMaterial),
        'HKDF',
        false,
        ['deriveKey']
      );
      return crypto.subtle.deriveKey(
        {
          name: 'HKDF',
          hash: 'SHA-512',
          salt: utf8ToArrayBufferBytes('family-trip-2027-hkdf-salt-v1'),
          info: utf8ToArrayBufferBytes('family-trip:aes-256-gcm:data:v1'),
        },
        baseKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
    })();
    derivedKeyCache.set(secretMaterial, cached);
  }
  return cached;
}

/**
 * Encrypts a UTF-8 string using AES-256-GCM with a random 96-bit IV and AAD binding.
 * Output format: `enc:v1:<base64url(12B IV || ciphertext || 16B GCM auth tag)>`
 */
export async function encryptField(
  plaintext: string,
  aad: string,
  env: Env,
  reqUrl?: string
): Promise<string> {
  if (!plaintext) return '';
  const key = await getAes256GcmKey(env, reqUrl);
  const iv = new Uint8Array(new ArrayBuffer(IV_BYTES));
  crypto.getRandomValues(iv);
  const plainBytes = utf8ToArrayBufferBytes(plaintext);

  const cipherBuf = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: utf8ToArrayBufferBytes(aad),
    },
    key,
    plainBytes
  );

  const cipherBytes = new Uint8Array(cipherBuf);
  const combined = new Uint8Array(IV_BYTES + cipherBytes.length);
  combined.set(iv, 0);
  combined.set(cipherBytes, IV_BYTES);
  return `${ENC_PREFIX}${bytesToBase64Url(combined)}`;
}

/**
 * Decrypts a field encrypted with `encryptField`.
 * Passes through legacy non-prefixed strings safely for backward compatibility.
 */
export async function decryptField(
  stored: string,
  aad: string,
  env: Env,
  reqUrl?: string
): Promise<string> {
  if (!stored || !stored.startsWith(ENC_PREFIX)) {
    return stored;
  }
  const combined = base64UrlToBytes(stored.slice(ENC_PREFIX.length));
  if (combined.length <= IV_BYTES + 16) {
    throw new Error('Encrypted payload is corrupted');
  }
  const iv = combined.slice(0, IV_BYTES);
  const ciphertext = combined.slice(IV_BYTES);
  const key = await getAes256GcmKey(env, reqUrl);

  const plainBuf = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: utf8ToArrayBufferBytes(aad),
    },
    key,
    ciphertext
  );
  return new TextDecoder().decode(plainBuf);
}

export async function encryptNullableField(
  plaintext: string | null | undefined,
  aad: string,
  env: Env,
  reqUrl?: string
): Promise<string | null> {
  if (plaintext === null || plaintext === undefined || plaintext === '') {
    return null;
  }
  return encryptField(plaintext, aad, env, reqUrl);
}

export async function decryptNullableField(
  stored: string | null | undefined,
  aad: string,
  env: Env,
  reqUrl?: string
): Promise<string | null> {
  if (stored === null || stored === undefined || stored === '') {
    return null;
  }
  return decryptField(stored, aad, env, reqUrl);
}

/**
 * Encrypts binary payloads (R2 receipt images) with AES-256-GCM.
 * Binary envelope: `FENC\x01` (5B) || IV (12B) || ciphertext || GCM tag (16B)
 */
export async function encryptBinary(
  plainBytes: Uint8Array,
  aad: string,
  env: Env,
  reqUrl?: string
): Promise<Uint8Array> {
  const key = await getAes256GcmKey(env, reqUrl);
  const iv = new Uint8Array(new ArrayBuffer(IV_BYTES));
  crypto.getRandomValues(iv);

  const safePlain = new Uint8Array(new ArrayBuffer(plainBytes.byteLength));
  safePlain.set(plainBytes);

  const cipherBuf = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: utf8ToArrayBufferBytes(aad),
    },
    key,
    safePlain
  );

  const cipherBytes = new Uint8Array(cipherBuf);
  const out = new Uint8Array(BIN_MAGIC.length + IV_BYTES + cipherBytes.length);
  out.set(BIN_MAGIC, 0);
  out.set(iv, BIN_MAGIC.length);
  out.set(cipherBytes, BIN_MAGIC.length + IV_BYTES);
  return out;
}

export function isEncryptedBinary(bytes: Uint8Array): boolean {
  if (bytes.length < BIN_MAGIC.length + IV_BYTES + 16) return false;
  for (let i = 0; i < BIN_MAGIC.length; i += 1) {
    if (bytes[i] !== BIN_MAGIC[i]) return false;
  }
  return true;
}

/**
 * Decrypts binary payloads encrypted by `encryptBinary`.
 * Passes through legacy unencrypted images gracefully if magic header is absent.
 */
export async function decryptBinary(
  storedBytes: Uint8Array,
  aad: string,
  env: Env,
  reqUrl?: string
): Promise<Uint8Array> {
  if (!isEncryptedBinary(storedBytes)) {
    return storedBytes;
  }
  const ivStart = BIN_MAGIC.length;
  const iv = storedBytes.slice(ivStart, ivStart + IV_BYTES);
  const ciphertext = storedBytes.slice(ivStart + IV_BYTES);
  const key = await getAes256GcmKey(env, reqUrl);

  const plainBuf = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: utf8ToArrayBufferBytes(aad),
    },
    key,
    ciphertext
  );
  return new Uint8Array(plainBuf);
}
