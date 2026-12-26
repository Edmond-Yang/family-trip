import type { Context } from 'hono';
import type { AppVariables, Env } from './types';

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const padded = input
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function utf8ToArrayBufferBytes(input: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(input);
  const out = new Uint8Array(new ArrayBuffer(encoded.length));
  out.set(encoded);
  return out;
}

export function randomBase64Url(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export async function sha256Base64Url(input: string): Promise<string> {
  const data = utf8ToArrayBufferBytes(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToBase64Url(new Uint8Array(digest));
}

/**
 * CNSA 2.0 quantum-resistant HMAC-SHA512 keyed hash using server-side Pepper
 * (Cloudflare Worker Secret SESSION_SECRET) via native Web Crypto API.
 */
export async function hmacSha512Base64Url(
  input: string,
  pepper: string
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    utf8ToArrayBufferBytes(pepper),
    { name: 'HMAC', hash: 'SHA-512' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    utf8ToArrayBufferBytes(input)
  );
  return bytesToBase64Url(new Uint8Array(signature));
}

export function resolveTokenPepper(env: Env, reqUrl?: string): string {
  const secret = env.SESSION_SECRET?.trim();
  if (secret && secret.length >= 16) {
    return secret;
  }
  if (reqUrl && isHttpsUrl(reqUrl)) {
    throw new Error('SESSION_SECRET must be configured on HTTPS deployments');
  }
  return 'local-dev-only-pepper-do-not-use-in-prod';
}

export async function hashSecretToken(
  domain: 'session' | 'invite' | 'recovery',
  rawValue: string,
  env: Env,
  reqUrl?: string
): Promise<string> {
  const pepper = resolveTokenPepper(env, reqUrl);
  return hmacSha512Base64Url(`${domain}:${rawValue}`, pepper);
}

const RECOVERY_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/**
 * Generates 16-character recovery codes (80-bit entropy) formatted in 4 groups.
 */
export function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    let raw = '';
    for (let j = 0; j < 16; j += 1) {
      raw += RECOVERY_ALPHABET[bytes[j]! % RECOVERY_ALPHABET.length];
    }
    codes.push(
      `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`
    );
  }
  return codes;
}

export function normalizeRecoveryCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function getExternalRequestUrl(
  c: Context<{ Bindings: Env; Variables: AppVariables }>
): string {
  const url = new URL(c.req.url);
  if (url.protocol === 'http:') {
    const forwardedProto = c.req
      .header('x-forwarded-proto')
      ?.split(',')[0]
      ?.trim()
      .toLowerCase();
    const cfVisitor = c.req.header('cf-visitor') || '';
    if (forwardedProto === 'https' || cfVisitor.includes('"https"')) {
      url.protocol = 'https:';
    }
    const forwardedHost = c.req
      .header('x-forwarded-host')
      ?.split(',')[0]
      ?.trim();
    if (forwardedHost && /^[a-zA-Z0-9.-]+(?::\d+)?$/.test(forwardedHost)) {
      url.host = forwardedHost;
    }
  }
  return url.toString();
}

export function resolveRpConfig(reqUrl: string, env: Env): {
  rpID: string;
  origin: string;
  rpName: string;
} {
  const parsed = new URL(reqUrl);
  return {
    rpID: env.RP_ID?.trim() || parsed.hostname,
    origin: env.RP_ORIGIN?.trim() || parsed.origin,
    rpName: env.RP_NAME || 'Kairos 旅遊助手',
  };
}

export function isHttpsUrl(reqUrl: string): boolean {
  return new URL(reqUrl).protocol === 'https:';
}

export function getSessionCookieName(reqUrl: string): string {
  return isHttpsUrl(reqUrl) ? '__Host-ft_session' : 'ft_session';
}

export function buildSessionCookieHeader(
  reqUrl: string,
  rawToken: string,
  maxAgeSeconds: number
): string {
  const name = getSessionCookieName(reqUrl);
  const secureAttr = isHttpsUrl(reqUrl) ? '; Secure' : '';
  return `${name}=${rawToken}; Path=/; HttpOnly${secureAttr}; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

export function buildClearSessionCookieHeader(reqUrl: string): string {
  const name = getSessionCookieName(reqUrl);
  const secureAttr = isHttpsUrl(reqUrl) ? '; Secure' : '';
  return `${name}=; Path=/; HttpOnly${secureAttr}; SameSite=Lax; Max-Age=0`;
}

export const GATE_COOKIE_TTL_SECONDS = 90 * 24 * 60 * 60;

export function getGateCookieName(reqUrl: string): string {
  return isHttpsUrl(reqUrl) ? '__Host-ft_gate' : 'ft_gate';
}

export async function computeGateToken(gateKey: string): Promise<string> {
  return hmacSha512Base64Url('ft-gate-v1', gateKey);
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function constantTimeSecretEqual(
  a: string,
  b: string
): Promise<boolean> {
  const [ha, hb] = await Promise.all([
    sha256Base64Url(`ct-secret-v1:${a}`),
    sha256Base64Url(`ct-secret-v1:${b}`),
  ]);
  return constantTimeEqual(ha, hb);
}

export function buildGateCookieHeader(reqUrl: string, token: string): string {
  const name = getGateCookieName(reqUrl);
  const secureAttr = isHttpsUrl(reqUrl) ? '; Secure' : '';
  return `${name}=${token}; Path=/; HttpOnly${secureAttr}; SameSite=Lax; Max-Age=${GATE_COOKIE_TTL_SECONDS}`;
}

export function parseCookie(
  cookieHeader: string | undefined,
  name: string
): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === name) {
      return part.slice(eqIdx + 1).trim();
    }
  }
  return null;
}

export function isCsrfValid(
  c: Context<{ Bindings: Env; Variables: AppVariables }>
): boolean {
  const method = c.req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }

  const fetchSite = c.req.header('sec-fetch-site')?.toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return false;
  }

  const origin = c.req.header('origin');
  if (!origin) {
    return false;
  }

  const reqOrigin = new URL(getExternalRequestUrl(c)).origin;
  const configuredOrigin = c.env.RP_ORIGIN?.trim();
  return origin === reqOrigin || (!!configuredOrigin && origin === configuredOrigin);
}

export async function getClientIpHash(
  c: Context<{ Bindings: Env; Variables: AppVariables }>
): Promise<string> {
  const rawIp =
    c.req.header('cf-connecting-ip') ||
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
    'local';
  return (await sha256Base64Url(`ip:${rawIp}`)).slice(0, 24);
}

export async function checkRateLimit(
  db: D1Database,
  bucketKey: string,
  limit: number,
  windowSeconds: number,
  now: Date
): Promise<{ allowed: boolean; count: number }> {
  const nowIso = now.toISOString();
  const nextExpiryIso = new Date(
    now.getTime() + windowSeconds * 1000
  ).toISOString();

  const row = await db
    .prepare(
      `INSERT INTO rate_limits (bucket_key, count, expires_at)
       VALUES (?, 1, ?)
       ON CONFLICT(bucket_key) DO UPDATE SET
         count = CASE WHEN expires_at <= ? THEN 1 ELSE count + 1 END,
         expires_at = CASE WHEN expires_at <= ? THEN ? ELSE expires_at END
       RETURNING count`
    )
    .bind(bucketKey, nextExpiryIso, nowIso, nowIso, nextExpiryIso)
    .first<{ count: number }>();

  const count = row?.count ?? 1;
  if ((count === 1 && bucketKey.charCodeAt(0) % 16 === 0) || count === limit + 1) {
    await db
      .prepare(`DELETE FROM rate_limits WHERE expires_at <= ?`)
      .bind(nowIso)
      .run()
      .catch(() => null);
  }
  return { allowed: count <= limit, count };
}
