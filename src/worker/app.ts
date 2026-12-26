import { Hono } from 'hono';
import type { Context } from 'hono';
import type {
  AuthenticationResponseJSON,
  AuthenticatorTransportFuture,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import {
  base64UrlToBytes,
  buildClearSessionCookieHeader,
  buildGateCookieHeader,
  buildSessionCookieHeader,
  bytesToBase64Url,
  checkRateLimit,
  computeGateToken,
  constantTimeEqual,
  constantTimeSecretEqual,
  generateRecoveryCodes,
  getClientIpHash,
  getExternalRequestUrl,
  getGateCookieName,
  hashSecretToken,
  isCsrfValid,
  normalizeRecoveryCode,
  parseCookie,
  randomBase64Url,
  resolveRpConfig,
  utf8ToArrayBufferBytes,
} from './security';
import {
  CHALLENGE_TTL_MS,
  SESSION_TTL_SECONDS,
  STEP_UP_TTL_MS,
  createSession,
  ensureSessionCredentialColumn,
  getStepUpExpiresAt,
  isStepUpActive,
  loadAuthSession,
  resolvePrimaryDeviceContext,
} from './session';
import { getUserAiStatus, registerAiRoutes } from './ai-routes';
import { ensureAuditLogsTable, recordAuditLog } from './audit';
import { decryptField } from './crypto';
import { registerExpenseAndSettlementRoutes } from './expenses-routes';
import { createDefaultFxClient } from './fx';
import { createDefaultGeminiClient } from './gemini';
import {
  ensurePushSubscriptionsTable,
  registerPushRoutes,
} from './push-routes';
import { isWebPushConfigured, notifyUsersPush } from './web-push';
import { registerReceiptRoutes } from './receipts-routes';
import {
  DEVICE_LABEL_REFRESH_DB_PREFIX,
  DEVICE_LABEL_REFRESH_DB_VERSION_PREFIX,
  ENABLE_ONE_TIME_DEVICE_LABEL_REFRESH,
} from '../shared/device-label-refresh';
import type { AppDeps, AppVariables, Env } from './types';
import { createDefaultWebAuthnAdapter } from './webauthn';

type AppContext = Context<{ Bindings: Env; Variables: AppVariables }>;

interface ChallengeRow {
  id: string;
  challenge: string;
  purpose: string;
  user_id: string | null;
  invite_id: string | null;
  payload_json: string | null;
  expires_at: string;
  used_at: string | null;
}

async function consumeChallenge(
  db: D1Database,
  challengeId: string,
  expectedPurpose: string,
  nowIso: string
): Promise<ChallengeRow | null> {
  const row = await db
    .prepare(
      `SELECT id, challenge, purpose, user_id, invite_id, payload_json, expires_at, used_at
       FROM webauthn_challenges
       WHERE id = ? AND purpose = ?`
    )
    .bind(challengeId, expectedPurpose)
    .first<ChallengeRow>();

  if (!row || row.used_at !== null || row.expires_at <= nowIso) {
    return null;
  }

  const updateRes = await db
    .prepare(
      `UPDATE webauthn_challenges
       SET used_at = ?
       WHERE id = ? AND purpose = ? AND used_at IS NULL AND expires_at > ?`
    )
    .bind(nowIso, challengeId, expectedPurpose, nowIso)
    .run();

  if ((updateRes.meta.changes ?? 0) !== 1) {
    return null;
  }

  return row;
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

async function hasDuplicateTripMemberName(
  db: D1Database,
  tripId: string,
  displayName: string,
  excludeUserId?: string
): Promise<boolean> {
  const normalized = displayName.trim().toLowerCase();
  if (!normalized) return false;
  if (excludeUserId) {
    const row = await db
      .prepare(
        `SELECT 1 AS found
         FROM trip_members tm
         JOIN users u ON u.id = tm.user_id
         WHERE tm.trip_id = ?
           AND tm.status IN ('active', 'pending_approval')
           AND tm.user_id != ?
           AND LOWER(TRIM(u.display_name)) = ?
         LIMIT 1`
      )
      .bind(tripId, excludeUserId, normalized)
      .first<{ found: number }>();
    return Boolean(row?.found);
  }
  const row = await db
    .prepare(
      `SELECT 1 AS found
       FROM trip_members tm
       JOIN users u ON u.id = tm.user_id
       WHERE tm.trip_id = ?
         AND tm.status IN ('active', 'pending_approval')
         AND LOWER(TRIM(u.display_name)) = ?
       LIMIT 1`
    )
    .bind(tripId, normalized)
    .first<{ found: number }>();
  return Boolean(row?.found);
}

function parseTransports(raw: string): AuthenticatorTransportFuture[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? (parsed as AuthenticatorTransportFuture[])
      : [];
  } catch {
    return [];
  }
}

interface TripSetupPayload {
  targetLanguage: 'ja' | 'ko' | 'en' | 'other';
  destination: string;
  homeCountry: string;
  defaultForeignCurrency: string;
  defaultFxRate: number;
  defaultFxFeeBps: number;
  defaultCashbackBps: number;
  defaultCashbackShared: boolean;
  defaultTaxRefundBps: number;
  customCategories: string[];
}

const checkedContextDbs = new WeakSet<D1Database>();
const checkedAvatarDbs = new WeakSet<D1Database>();
const checkedSystemSettingsDbs = new WeakSet<D1Database>();
const checkedDeviceBindLinksDbs = new WeakSet<D1Database>();

export async function ensureSystemSettingsTable(db: D1Database): Promise<void> {
  if (checkedSystemSettingsDbs.has(db)) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS system_settings (
         key TEXT PRIMARY KEY,
         value TEXT NOT NULL,
         updated_at TEXT NOT NULL
       )`
    )
    .run();
  checkedSystemSettingsDbs.add(db);
}

export async function ensureDeviceBindLinksTable(db: D1Database): Promise<void> {
  if (checkedDeviceBindLinksDbs.has(db)) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS device_bind_links (
         id TEXT PRIMARY KEY,
         user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
         token_hash TEXT NOT NULL UNIQUE,
         expires_at TEXT NOT NULL,
         used_at TEXT,
         revoked_at TEXT,
         created_at TEXT NOT NULL
       )`
    )
    .run();
  checkedDeviceBindLinksDbs.add(db);
}

export async function isJoinChannelPaused(db: D1Database): Promise<boolean> {
  await ensureSystemSettingsTable(db);
  const row = await db
    .prepare(`SELECT value FROM system_settings WHERE key = 'join_channel_paused'`)
    .first<{ value: string }>();
  return row?.value === '1';
}

async function setJoinChannelPaused(
  db: D1Database,
  paused: boolean,
  nowIso: string
): Promise<void> {
  await ensureSystemSettingsTable(db);
  await db
    .prepare(
      `INSERT INTO system_settings (key, value, updated_at)
       VALUES ('join_channel_paused', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .bind(paused ? '1' : '0', nowIso)
    .run();
}

export async function isDeviceBindPaused(db: D1Database): Promise<boolean> {
  await ensureSystemSettingsTable(db);
  const row = await db
    .prepare(`SELECT value FROM system_settings WHERE key = 'device_bind_paused'`)
    .first<{ value: string }>();
  return row?.value === '1';
}

async function setDeviceBindPaused(
  db: D1Database,
  paused: boolean,
  nowIso: string
): Promise<void> {
  await ensureSystemSettingsTable(db);
  await db
    .prepare(
      `INSERT INTO system_settings (key, value, updated_at)
       VALUES ('device_bind_paused', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .bind(paused ? '1' : '0', nowIso)
    .run();
}

export async function isMaintenanceMode(db: D1Database): Promise<boolean> {
  await ensureSystemSettingsTable(db);
  const row = await db
    .prepare(`SELECT value FROM system_settings WHERE key = 'maintenance_mode'`)
    .first<{ value: string }>();
  return row?.value === '1';
}

async function setMaintenanceMode(
  db: D1Database,
  enabled: boolean,
  nowIso: string
): Promise<void> {
  await ensureSystemSettingsTable(db);
  await db
    .prepare(
      `INSERT INTO system_settings (key, value, updated_at)
       VALUES ('maintenance_mode', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .bind(enabled ? '1' : '0', nowIso)
    .run();
}

async function isLoginPaused(db: D1Database): Promise<boolean> {
  await ensureSystemSettingsTable(db);
  const row = await db
    .prepare(`SELECT value FROM system_settings WHERE key = 'login_paused'`)
    .first<{ value: string }>();
  return row?.value === '1';
}

async function setLoginPaused(
  db: D1Database,
  paused: boolean,
  nowIso: string
): Promise<void> {
  await ensureSystemSettingsTable(db);
  await db
    .prepare(
      `INSERT INTO system_settings (key, value, updated_at)
       VALUES ('login_paused', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .bind(paused ? '1' : '0', nowIso)
    .run();
}

async function isTripJoinPaused(
  db: D1Database,
  tripId: string
): Promise<boolean> {
  await ensureTripContextColumns(db);
  const row = await db
    .prepare(`SELECT join_paused FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<{ join_paused: number }>();
  return row?.join_paused === 1;
}

export async function ensureUserAvatarColumn(db: D1Database): Promise<void> {
  if (checkedAvatarDbs.has(db)) return;
  for (const sql of [
    `ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE users ADD COLUMN personal_fx_fee_bps INTEGER`,
    `ALTER TABLE users ADD COLUMN personal_cashback_bps INTEGER`,
    `ALTER TABLE users ADD COLUMN personal_cashback_shared INTEGER`,
    `ALTER TABLE users ADD COLUMN personal_default_currency TEXT`,
    `ALTER TABLE users ADD COLUMN personal_cash_fx_rate REAL`,
    `ALTER TABLE users ADD COLUMN is_proxy INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE users ADD COLUMN proxy_created_by TEXT`,
    `ALTER TABLE users ADD COLUMN proxy_is_public INTEGER NOT NULL DEFAULT 0`,
  ]) {
    try {
      await db.prepare(sql).run();
    } catch {
      // already exists
    }
  }
  checkedAvatarDbs.add(db);
}

function sanitizeAvatarValue(raw: unknown): string | null {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^preset:[a-z]{3,12}:[a-z0-9-]{2,20}$/.test(trimmed)) {
    return trimmed;
  }
  if (
    /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(trimmed) &&
    trimmed.length <= 68_000
  ) {
    return trimmed;
  }
  return null;
}

export async function ensureTripContextColumns(db: D1Database): Promise<void> {
  if (checkedContextDbs.has(db)) return;
  for (const sql of [
    `ALTER TABLE trips ADD COLUMN destination TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE trips ADD COLUMN home_country TEXT NOT NULL DEFAULT '台灣'`,
    `ALTER TABLE trips ADD COLUMN join_paused INTEGER NOT NULL DEFAULT 0`,
  ]) {
    try {
      await db.prepare(sql).run();
    } catch {
      // already exists
    }
  }
  checkedContextDbs.add(db);
}

function normalizeTripSetup(
  input: {
    targetLanguage?: 'ja' | 'ko' | 'en' | 'other';
    destination?: string;
    homeCountry?: string;
    defaultForeignCurrency?: string;
    defaultFxRate?: number;
    defaultFxFeeBps?: number;
    defaultCashbackBps?: number;
    defaultCashbackShared?: boolean;
    defaultTaxRefundBps?: number;
    customCategories?: string[];
  },
  envDefaultFeeBps: number
): TripSetupPayload {
  const targetLanguage =
    input.targetLanguage === 'ko' ||
    input.targetLanguage === 'en' ||
    input.targetLanguage === 'other'
      ? input.targetLanguage
      : 'ja';
  const destination = (input.destination || '').trim().slice(0, 120);
  const homeCountry = (input.homeCountry || '').trim().slice(0, 32) || '台灣';
  const defaultForeignCurrency =
    input.defaultForeignCurrency?.trim().toUpperCase().slice(0, 8) ||
    (targetLanguage === 'ko'
      ? 'KRW'
      : targetLanguage === 'en'
        ? 'USD'
        : 'JPY');
  const defaultFxRate =
    typeof input.defaultFxRate === 'number' &&
    Number.isFinite(input.defaultFxRate) &&
    input.defaultFxRate > 0
      ? input.defaultFxRate
      : defaultForeignCurrency === 'TWD'
        ? 1
        : defaultForeignCurrency === 'KRW'
          ? 0.0235
          : defaultForeignCurrency === 'USD'
            ? 32.5
            : 0.215;
  const defaultFxFeeBps = Math.max(
    0,
    Math.round(input.defaultFxFeeBps ?? envDefaultFeeBps)
  );
  const defaultCashbackBps = Math.max(
    0,
    Math.round(input.defaultCashbackBps ?? 0)
  );
  const defaultCashbackShared = Boolean(input.defaultCashbackShared);
  const defaultTaxRefundBps = Math.max(
    0,
    Math.round(
      input.defaultTaxRefundBps ??
        (targetLanguage === 'ko' ? 700 : targetLanguage === 'ja' ? 1000 : 0)
    )
  );
  const cleanedCategories = Array.isArray(input.customCategories)
    ? input.customCategories
        .map((s) => String(s).trim().slice(0, 20))
        .filter(Boolean)
        .slice(0, 20)
    : [];
  const customCategories =
    cleanedCategories.length > 0
      ? cleanedCategories
      : ['餐飲', '交通', '住宿', '購物藥妝', '門票體驗', '伴手禮', '其他'];

  return {
    targetLanguage,
    destination,
    homeCountry,
    defaultForeignCurrency,
    defaultFxRate,
    defaultFxFeeBps,
    defaultCashbackBps,
    defaultCashbackShared,
    defaultTaxRefundBps,
    customCategories,
  };
}

const LEGACY_GENERIC_DEVICE_LABELS = new Set([
  '',
  'owner iphone',
  'iphone safari',
  'family browser',
  'family iphone',
  '復原新裝置',
  'web 裝置',
  '已登入裝置',
  '已綁定平台',
  '通行密鑰平台',
  '推播裝置',
]);

function isLegacyGenericDeviceLabel(label: string | null | undefined): boolean {
  const normalized = (label || '').trim().toLowerCase();
  return LEGACY_GENERIC_DEVICE_LABELS.has(normalized);
}

function stripDeviceBrowserSuffix(label: string | null | undefined): string {
  const cleaned = (label || '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim();
  if (!cleaned) return '';
  const stripped = cleaned
    .replace(
      /\s*·\s*(?:PWA|主畫面\s*App|Safari|Chrome|Edge|Firefox|Opera|Brave|Samsung Browser|Browser)$/i,
      ''
    )
    .trim();
  return (stripped || cleaned).slice(0, 64);
}

function inferPlatformFamilyFromLabel(
  label: string | null | undefined
): 'apple' | 'android' | 'windows' | 'other' {
  const raw = (label || '').trim();
  if (!raw || isLegacyGenericDeviceLabel(raw)) return 'other';
  if (/apple\s*icloud|iphone|ipad|ipod|ios|mac|safari|apple/i.test(raw)) {
    return 'apple';
  }
  if (
    /google\s*密碼管理|android|galaxy|pixel|xperia|zenfone|rog phone|redmi|xiaomi|oppo|vivo|poco|nothing|chromebook|cros/i.test(
      raw
    )
  ) {
    return 'android';
  }
  if (/windows/i.test(raw)) return 'windows';
  return 'other';
}

function isCanonicalPasskeyPlatformLabel(
  label: string | null | undefined
): boolean {
  const trimmed = (label || '').trim();
  return (
    trimmed === 'Apple iCloud' ||
    trimmed === 'Google 密碼管理' ||
    trimmed === 'Windows Hello'
  );
}

function resolvePasskeyPlatformLabel(
  platformLabel?: string | null,
  platform?: string | null,
  deviceLabelHint?: string | null
): string {
  const cleanExplicit = (platformLabel || '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, 64);
  if (isCanonicalPasskeyPlatformLabel(cleanExplicit)) {
    return cleanExplicit;
  }
  if (platform === 'apple') return 'Apple iCloud';
  if (platform === 'android') return 'Google 密碼管理';
  if (platform === 'windows') return 'Windows Hello';

  const inferred = inferPlatformFamilyFromLabel(
    cleanExplicit || deviceLabelHint
  );
  if (inferred === 'apple') return 'Apple iCloud';
  if (inferred === 'android') return 'Google 密碼管理';
  if (inferred === 'windows') return 'Windows Hello';

  if (/iphone|ipad|apple|mac/i.test(deviceLabelHint || '')) {
    return 'Apple iCloud';
  }
  return cleanExplicit || '通行密鑰平台';
}

export function createApp(partialDeps?: Partial<AppDeps>) {
  const deps: AppDeps = {
    now: partialDeps?.now ?? (() => new Date()),
    webauthn: partialDeps?.webauthn ?? createDefaultWebAuthnAdapter(),
    gemini: partialDeps?.gemini ?? createDefaultGeminiClient(),
    fx: partialDeps?.fx ?? createDefaultFxClient(),
    enableOneTimeDeviceLabelRefresh:
      partialDeps?.enableOneTimeDeviceLabelRefresh ??
      ENABLE_ONE_TIME_DEVICE_LABEL_REFRESH,
  };
  const purgedDeviceLabelRefreshDbs = new WeakSet<D1Database>();

  async function purgeDisabledDeviceLabelRefreshState(
    db: D1Database
  ): Promise<void> {
    if (deps.enableOneTimeDeviceLabelRefresh) return;
    if (purgedDeviceLabelRefreshDbs.has(db)) return;
    await ensureSystemSettingsTable(db);
    await db
      .prepare(`DELETE FROM system_settings WHERE key LIKE ?`)
      .bind(`${DEVICE_LABEL_REFRESH_DB_PREFIX}%`)
      .run();
    purgedDeviceLabelRefreshDbs.add(db);
  }

  const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

  // 1. Global security headers on all responses (HTML + API, Cloudflare-hardened)
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Cross-Origin-Opener-Policy', 'same-origin');
    c.header('Cross-Origin-Resource-Policy', 'same-origin');
    c.header('Permissions-Policy', 'geolocation=(), payment=(), usb=()');
    c.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self'; font-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
    );
    if (c.req.path.startsWith('/api/')) {
      c.header('Cache-Control', 'no-store');
    }
    if (new URL(getExternalRequestUrl(c)).protocol === 'https:') {
      c.header(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains'
      );
    }
  });

  // 1b. Emergency Kill Switch (set MAINTENANCE_MODE=1 in Cloudflare Dashboard to halt all traffic)
  app.use('*', async (c, next) => {
    const mode = (c.env.MAINTENANCE_MODE || '').trim().toLowerCase();
    if (mode === '1' || mode === 'true' || mode === 'on') {
      c.header('Cache-Control', 'no-store');
      c.header('Retry-After', '300');
      if (c.req.path.startsWith('/api/')) {
        return c.json(
          { error: '系統緊急維護中，已暫停所有服務', code: 'MAINTENANCE_MODE' },
          503
        );
      }
      return c.html(
        '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>系統維護中</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:-apple-system,BlinkMacSystemFont,sans-serif;background:#f5f6f8;color:#111827;padding:24px;text-align:center}.card{max-width:360px;background:#fff;border-radius:20px;padding:28px 24px;box-shadow:0 8px 24px rgba(0,0,0,.06)}h1{margin:0 0 8px;font-size:20px}p{margin:0;font-size:14px;color:#6b7280;line-height:1.6}</style></head><body><div class="card"><h1>系統維護中</h1><p>服務目前暫時停用，請稍後再試。</p></div></body></html>',
        503
      );
    }
    await next();
  });

  // 1c. Optional Secret Access Gate (set ACCESS_GATE_KEY secret to return 404 to strangers)
  const PUBLIC_PWA_ASSET_PATHS = new Set([
    '/theme-init.js',
    '/manifest.webmanifest',
    '/apple-touch-icon.png',
    '/apple-touch-icon-dark.png',
    '/icon-192.png',
    '/icon-512.png',
    '/icon-dark-192.png',
    '/icon-dark-512.png',
    '/favicon-64.png',
    '/favicon-dark-64.png',
  ]);
  app.use('*', async (c, next) => {
    const gateKey = c.env.ACCESS_GATE_KEY?.trim();
    if (!gateKey) {
      await next();
      return;
    }
    const method = c.req.method.toUpperCase();
    if (
      (method === 'GET' || method === 'HEAD') &&
      PUBLIC_PWA_ASSET_PATHS.has(c.req.path)
    ) {
      await next();
      return;
    }
    const extUrl = getExternalRequestUrl(c);
    const expectedToken = await computeGateToken(gateKey);
    const cookieVal = parseCookie(
      c.req.header('cookie'),
      getGateCookieName(extUrl)
    );
    if (cookieVal && constantTimeEqual(cookieVal, expectedToken)) {
      await next();
      return;
    }
    if (
      c.req.method.toUpperCase() === 'POST' &&
      c.req.path === '/api/gate/unlock'
    ) {
      if (!isCsrfValid(c)) {
        return c.json(
          { error: '跨站或無效來源請求已被攔截', code: 'CSRF_REJECTED' },
          403
        );
      }
      const ipHash = await getClientIpHash(c);
      const rl = await checkRateLimit(
        c.env.DB,
        `gate_unlock:${ipHash}`,
        10,
        300,
        deps.now()
      );
      if (!rl.allowed) {
        c.header('Cache-Control', 'no-store');
        return c.text('Not Found', 404);
      }
      const body = (await c.req.json().catch(() => ({}))) as { gate?: string };
      const providedGate = typeof body.gate === 'string' ? body.gate.trim() : '';
      if (providedGate && (await constantTimeSecretEqual(providedGate, gateKey))) {
        c.header('Set-Cookie', buildGateCookieHeader(extUrl, expectedToken));
        c.header('Cache-Control', 'no-store');
        return c.json({ ok: true });
      }
      c.header('Cache-Control', 'no-store');
      return c.text('Not Found', 404);
    }
    if (c.req.method.toUpperCase() === 'GET') {
      const urlObj = new URL(extUrl);
      const providedGate = urlObj.searchParams.get('gate')?.trim();
      if (providedGate) {
        const ipHash = await getClientIpHash(c);
        const rl = await checkRateLimit(
          c.env.DB,
          `gate_unlock:${ipHash}`,
          10,
          300,
          deps.now()
        );
        if (
          rl.allowed &&
          (await constantTimeSecretEqual(providedGate, gateKey))
        ) {
          urlObj.searchParams.delete('gate');
          const cleanPath = `/${urlObj.pathname.replace(/^\/+/, '')}`;
          c.header('Set-Cookie', buildGateCookieHeader(extUrl, expectedToken));
          c.header('Cache-Control', 'no-store');
          return c.redirect(cleanPath + urlObj.search, 302);
        }
      }
    }
    c.header('Cache-Control', 'no-store');
    return c.text('Not Found', 404);
  });

  // 2. Strict Origin / Fetch-Metadata CSRF guard on mutating API calls
  app.use('/api/*', async (c, next) => {
    if (!isCsrfValid(c)) {
      return c.json(
        { error: '跨站或無效來源請求已被攔截', code: 'CSRF_REJECTED' },
        403
      );
    }
    await loadAuthSession(c, deps.now());
    const reqPath = c.req.path;
    const isMaintenanceExempt =
      reqPath === '/api/health' ||
      reqPath === '/api/auth/status' ||
      reqPath === '/api/auth/logout' ||
      reqPath.startsWith('/api/auth/login/') ||
      reqPath.startsWith('/api/auth/recovery/');
    if (!isMaintenanceExempt && !c.get('authUser')?.isOwner) {
      if (await isMaintenanceMode(c.env.DB)) {
        return c.json(
          {
            error: '系統目前暫停營運進行維修服務，請稍後再試',
            code: 'MAINTENANCE_MODE',
          },
          503
        );
      }
    }
    await next();
  });

  function requireAuth(c: AppContext) {
    const user = c.get('authUser');
    const session = c.get('authSession');
    if (!user || !session) {
      return null;
    }
    return { user, session };
  }

  function requireStepUp(c: AppContext): boolean {
    return isStepUpActive(c.get('authSession'), deps.now());
  }

  async function dispatchMemberJoinPushNotification(
    c: AppContext,
    params: {
      tripId: string;
      actorUserId: string;
      actorName: string;
      memberStatus: 'pending_approval' | 'active';
      tripName?: string;
    }
  ): Promise<void> {
    if (!isWebPushConfigured(c.env)) return;
    const pushTask = (async () => {
      const [adminsRes, tripRow] = await Promise.all([
        c.env.DB.prepare(
          `SELECT user_id FROM trip_members
           WHERE trip_id = ? AND status = 'active' AND role IN ('owner', 'admin') AND user_id != ?`
        )
          .bind(params.tripId, params.actorUserId)
          .all<{ user_id: string }>(),
        params.tripName
          ? Promise.resolve({ name: params.tripName })
          : c.env.DB.prepare(`SELECT name FROM trips WHERE id = ?`)
              .bind(params.tripId)
              .first<{ name: string }>(),
      ]);
      const targetIds = (adminsRes.results ?? []).map((r) => r.user_id);
      if (targetIds.length === 0) return;
      const tripTitle = (tripRow?.name || '行程帳本').trim();
      const isPending = params.memberStatus === 'pending_approval';
      await notifyUsersPush(c.env.DB, c.env, targetIds, {
        title: isPending ? '新成員申請加入帳本' : '新成員已加入帳本',
        body: isPending
          ? `${params.actorName} 申請加入「${tripTitle}」，點擊前往核准`
          : `${params.actorName} 已加入「${tripTitle}」`,
        url: '/?tab=family',
        tag: `member-join-${params.tripId}`,
      });
    })();
    try {
      c.executionCtx.waitUntil(pushTask);
    } catch {
      await pushTask.catch(() => undefined);
    }
  }

  // -------------------------------------------------------------------------
  // Health & Auth Status
  // -------------------------------------------------------------------------
  app.get('/api/health', async (c) => {
    const { rpID, origin, rpName } = resolveRpConfig(getExternalRequestUrl(c), c.env);
    let dbOk = false;
    let dbError: string | null = null;
    try {
      const row = await c.env.DB.prepare('SELECT 1 AS ok').first<{
        ok: number;
      }>();
      dbOk = row?.ok === 1;
    } catch (err) {
      dbError = err instanceof Error ? err.message : 'Unknown D1 error';
    }

    return c.json({
      ok: dbOk,
      service: 'family-trip-worker',
      rpID,
      origin,
      rpName,
      geminiModel: c.env.GEMINI_MODEL || 'gemini-helium',
      defaultFxFeeBps: Number(c.env.DEFAULT_FX_FEE_BPS ?? '150'),
      dbOk,
      dbError,
      workerVersionId: c.env.CF_VERSION_METADATA?.id ?? null,
      workerVersionTimestamp: c.env.CF_VERSION_METADATA?.timestamp ?? null,
      timestamp: deps.now().toISOString(),
    });
  });

  // Live Exchange Rate Lookup (authenticated users or uninitialized Owner setup)
  app.get('/api/fx/latest', async (c) => {
    const auth = requireAuth(c);
    if (!auth) {
      const ownerRow = await c.env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM users WHERE is_owner = 1`
      ).first<{ cnt: number }>();
      if ((ownerRow?.cnt ?? 0) > 0) {
        return c.json({ error: '請先登入' }, 401);
      }
    }

    const ipHash = await getClientIpHash(c);
    const limit = await checkRateLimit(
      c.env.DB,
      `fx_lookup:${auth?.user.id ?? ipHash}`,
      30,
      60,
      deps.now()
    );
    if (!limit.allowed) {
      return c.json({ error: '匯率查詢過於頻繁，請稍後再試' }, 429);
    }

    const from = (c.req.query('from') || 'JPY').trim().toUpperCase();
    const to = (c.req.query('to') || 'TWD').trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) {
      return c.json({ error: '幣別代碼格式不正確' }, 400);
    }

    try {
      const fxClient = deps.fx ?? createDefaultFxClient();
      const quote = await fxClient.getRate(from, to, deps.now());
      return c.json(quote);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : '無法抓取即時匯率' },
        502
      );
    }
  });

  app.get('/api/auth/status', async (c) => {
    const ownerRow = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM users WHERE is_owner = 1`
    ).first<{ cnt: number }>();
    const initialized = (ownerRow?.cnt ?? 0) > 0;
    const [joinChannelPaused, deviceBindPaused, maintenanceMode, loginPaused] = await Promise.all([
      isJoinChannelPaused(c.env.DB),
      isDeviceBindPaused(c.env.DB),
      isMaintenanceMode(c.env.DB),
      isLoginPaused(c.env.DB),
      purgeDisabledDeviceLabelRefreshState(c.env.DB),
    ]);
    const auth = requireAuth(c);

    const workerVersionId = c.env.CF_VERSION_METADATA?.id ?? null;
    const workerVersionTimestamp = c.env.CF_VERSION_METADATA?.timestamp ?? null;

    if (!auth) {
      return c.json({
        initialized,
        authenticated: false,
        joinChannelPaused,
        deviceBindPaused,
        maintenanceMode,
        loginPaused,
        workerVersionId,
        workerVersionTimestamp,
      });
    }

    await ensureUserAvatarColumn(c.env.DB);
    const profileRow = await c.env.DB.prepare(
      `SELECT avatar, personal_fx_fee_bps, personal_cashback_bps, personal_cashback_shared, personal_default_currency, personal_cash_fx_rate FROM users WHERE id = ?`
    )
      .bind(auth.user.id)
      .first<{
        avatar: string;
        personal_fx_fee_bps: number | null;
        personal_cashback_bps: number | null;
        personal_cashback_shared: number | null;
        personal_default_currency: string | null;
        personal_cash_fx_rate: number | null;
      }>();

    return c.json({
      initialized,
      authenticated: true,
      joinChannelPaused,
      deviceBindPaused,
      maintenanceMode,
      loginPaused,
      workerVersionId,
      workerVersionTimestamp,
      user: {
        id: auth.user.id,
        displayName: auth.user.displayName,
        avatar: profileRow?.avatar ?? '',
        isOwner: auth.user.isOwner,
        personalFxFeeBps: profileRow?.personal_fx_fee_bps ?? null,
        personalCashbackBps: profileRow?.personal_cashback_bps ?? null,
        personalCashbackShared:
          profileRow?.personal_cashback_shared === null ||
          profileRow?.personal_cashback_shared === undefined
            ? null
            : profileRow.personal_cashback_shared === 1,
        personalDefaultCurrency: profileRow?.personal_default_currency ?? null,
        personalCashFxRate: profileRow?.personal_cash_fx_rate ?? null,
      },
      stepUpActive: isStepUpActive(auth.session, deps.now()),
      stepUpExpiresAt: getStepUpExpiresAt(auth.session, deps.now()),
    });
  });

  // Global Initial Owner Kill-Switch for New Account Registration
  app.patch('/api/system/join-channel', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);
    if (!auth.user.isOwner) {
      return c.json({ error: '僅限最初始系統管理員可開關新帳號註冊' }, 403);
    }
    if (!requireStepUp(c)) {
      return c.json(
        { error: '切換新帳號註冊開關前請先驗證 Passkey', code: 'STEP_UP_REQUIRED' },
        403
      );
    }
    const body = await c.req
      .json<{ paused?: boolean }>()
      .catch(() => ({ paused: undefined }));
    if (typeof body.paused !== 'boolean') {
      return c.json({ error: '缺少 paused 布林參數' }, 400);
    }
    const nowIso = deps.now().toISOString();
    await setJoinChannelPaused(c.env.DB, body.paused, nowIso);
    return c.json({ ok: true, joinChannelPaused: body.paused });
  });

  // Global Initial Owner Kill-Switch for Adding / Rebinding New Devices
  app.patch('/api/system/device-bind', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);
    if (!auth.user.isOwner) {
      return c.json({ error: '僅限最初始系統管理員可開關新增裝置功能' }, 403);
    }
    if (!requireStepUp(c)) {
      return c.json(
        { error: '切換新增裝置開關前請先驗證 Passkey', code: 'STEP_UP_REQUIRED' },
        403
      );
    }
    const body = await c.req
      .json<{ paused?: boolean }>()
      .catch(() => ({ paused: undefined }));
    if (typeof body.paused !== 'boolean') {
      return c.json({ error: '缺少 paused 布林參數' }, 400);
    }
    const nowIso = deps.now().toISOString();
    await setDeviceBindPaused(c.env.DB, body.paused, nowIso);
    if (body.paused) {
      await ensureDeviceBindLinksTable(c.env.DB);
      await Promise.all([
        c.env.DB.prepare(
          `UPDATE trip_invites SET revoked_at = ?
           WHERE purpose = 'rebind_passkey' AND revoked_at IS NULL`
        )
          .bind(nowIso)
          .run(),
        c.env.DB.prepare(
          `UPDATE device_bind_links SET revoked_at = ?
           WHERE revoked_at IS NULL AND used_at IS NULL`
        )
          .bind(nowIso)
          .run(),
      ]);
    }
    return c.json({ ok: true, deviceBindPaused: body.paused });
  });

  // Global Initial Owner Kill-Switch for Maintenance Mode (Non-owners blocked with 503)
  app.patch('/api/system/maintenance', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);
    if (!auth.user.isOwner) {
      return c.json({ error: '僅限最初始系統管理員可切換暫停營運維修模式' }, 403);
    }
    if (!requireStepUp(c)) {
      return c.json(
        { error: '切換維修模式前請先驗證 Passkey', code: 'STEP_UP_REQUIRED' },
        403
      );
    }
    const body = await c.req
      .json<{ paused?: boolean }>()
      .catch(() => ({ paused: undefined }));
    if (typeof body.paused !== 'boolean') {
      return c.json({ error: '缺少 paused 布林參數' }, 400);
    }
    const nowIso = deps.now().toISOString();
    await setMaintenanceMode(c.env.DB, body.paused, nowIso);
    return c.json({ ok: true, maintenanceMode: body.paused });
  });

  // Global Initial Owner Kill-Switch for New Logins (Existing sessions stay logged in; logged-out non-owners cannot sign in)
  app.patch('/api/system/login-channel', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);
    if (!auth.user.isOwner) {
      return c.json({ error: '僅限最初始系統管理員可切換暫停他人登入' }, 403);
    }
    if (!requireStepUp(c)) {
      return c.json(
        { error: '切換登入限制前請先驗證 Passkey', code: 'STEP_UP_REQUIRED' },
        403
      );
    }
    const body = await c.req
      .json<{ paused?: boolean }>()
      .catch(() => ({ paused: undefined }));
    if (typeof body.paused !== 'boolean') {
      return c.json({ error: '缺少 paused 布林參數' }, 400);
    }
    const nowIso = deps.now().toISOString();
    await setLoginPaused(c.env.DB, body.paused, nowIso);
    return c.json({ ok: true, loginPaused: body.paused });
  });

  app.patch('/api/auth/profile', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    const body = await c.req
      .json<{
        avatar?: string;
        displayName?: string;
        personalFxFeeBps?: number | null;
        personalCashbackBps?: number | null;
        personalCashbackShared?: boolean | null;
        personalDefaultCurrency?: string | null;
        personalCashFxRate?: number | null;
      }>()
      .catch(
        () =>
          ({} as {
            avatar?: string;
            displayName?: string;
            personalFxFeeBps?: number | null;
            personalCashbackBps?: number | null;
            personalCashbackShared?: boolean | null;
            personalDefaultCurrency?: string | null;
            personalCashFxRate?: number | null;
          })
      );

    await ensureUserAvatarColumn(c.env.DB);
    const sets: string[] = [];
    const values: unknown[] = [];

    if (body.avatar !== undefined) {
      const sanitized = sanitizeAvatarValue(body.avatar);
      if (sanitized === null) {
        return c.json({ error: '頭像格式無效或檔案過大' }, 400);
      }
      sets.push('avatar = ?');
      values.push(sanitized);
    }
    if (body.displayName !== undefined) {
      const nextName = body.displayName.trim().slice(0, 32);
      if (nextName) {
        const dupRow = await c.env.DB.prepare(
          `SELECT 1 AS found
           FROM trip_members my_tm
           JOIN trip_members other_tm
             ON other_tm.trip_id = my_tm.trip_id
            AND other_tm.user_id != my_tm.user_id
           JOIN users other_u ON other_u.id = other_tm.user_id
           WHERE my_tm.user_id = ?
             AND my_tm.status IN ('active', 'pending_approval')
             AND other_tm.status IN ('active', 'pending_approval')
             AND LOWER(TRIM(other_u.display_name)) = ?
           LIMIT 1`
        )
          .bind(auth.user.id, nextName.toLowerCase())
          .first<{ found: number }>();
        if (dupRow?.found) {
          return c.json(
            {
              error: `你所在的帳本裡已有成員使用「${nextName}」，請換一個不重複的稱呼`,
              code: 'DUPLICATE_MEMBER_NAME',
            },
            409
          );
        }
        sets.push('display_name = ?');
        values.push(nextName);
      }
    }
    if (body.personalFxFeeBps !== undefined) {
      const nextFee =
        body.personalFxFeeBps === null
          ? null
          : Math.min(2000, Math.max(0, Math.round(body.personalFxFeeBps)));
      sets.push('personal_fx_fee_bps = ?');
      values.push(nextFee);
    }
    if (body.personalCashbackBps !== undefined) {
      const nextCashback =
        body.personalCashbackBps === null
          ? null
          : Math.min(5000, Math.max(0, Math.round(body.personalCashbackBps)));
      sets.push('personal_cashback_bps = ?');
      values.push(nextCashback);
    }
    if (body.personalCashbackShared !== undefined) {
      const nextShared =
        body.personalCashbackShared === null
          ? null
          : body.personalCashbackShared
            ? 1
            : 0;
      sets.push('personal_cashback_shared = ?');
      values.push(nextShared);
    }
    if (body.personalDefaultCurrency !== undefined) {
      const nextCur =
        body.personalDefaultCurrency === null
          ? null
          : /^[A-Z]{3}$/.test(body.personalDefaultCurrency.trim().toUpperCase())
            ? body.personalDefaultCurrency.trim().toUpperCase()
            : null;
      sets.push('personal_default_currency = ?');
      values.push(nextCur);
    }
    if (body.personalCashFxRate !== undefined) {
      const nextRate =
        body.personalCashFxRate === null
          ? null
          : typeof body.personalCashFxRate === 'number' &&
              Number.isFinite(body.personalCashFxRate) &&
              body.personalCashFxRate > 0 &&
              body.personalCashFxRate <= 1000
            ? Number(body.personalCashFxRate.toFixed(6))
            : null;
      sets.push('personal_cash_fx_rate = ?');
      values.push(nextRate);
    }

    if (sets.length > 0) {
      values.push(auth.user.id);
      await c.env.DB.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`)
        .bind(...values)
        .run();
    }

    const updated = await c.env.DB.prepare(
      `SELECT id, display_name, avatar, is_owner, personal_fx_fee_bps, personal_cashback_bps, personal_cashback_shared, personal_default_currency, personal_cash_fx_rate FROM users WHERE id = ?`
    )
      .bind(auth.user.id)
      .first<{
        id: string;
        display_name: string;
        avatar: string;
        is_owner: number;
        personal_fx_fee_bps: number | null;
        personal_cashback_bps: number | null;
        personal_cashback_shared: number | null;
        personal_default_currency: string | null;
        personal_cash_fx_rate: number | null;
      }>();

    return c.json({
      user: {
        id: updated?.id ?? auth.user.id,
        displayName: updated?.display_name ?? auth.user.displayName,
        avatar: updated?.avatar ?? '',
        isOwner: (updated?.is_owner ?? 0) === 1,
        personalFxFeeBps: updated?.personal_fx_fee_bps ?? null,
        personalCashbackBps: updated?.personal_cashback_bps ?? null,
        personalCashbackShared:
          updated?.personal_cashback_shared === null ||
          updated?.personal_cashback_shared === undefined
            ? null
            : updated.personal_cashback_shared === 1,
        personalDefaultCurrency: updated?.personal_default_currency ?? null,
        personalCashFxRate: updated?.personal_cash_fx_rate ?? null,
      },
    });
  });

  app.delete('/api/auth/account', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);
    if (auth.user.isOwner) {
      return c.json(
        {
          error: '系統初始管理員帳號無法自行刪除，以確保系統設定與復原機制正常運作',
          code: 'OWNER_CANNOT_DELETE',
        },
        403
      );
    }
    if (!requireStepUp(c)) {
      return c.json(
        {
          error: '刪除帳號前請先驗證 Passkey（Face ID / Touch ID）',
          code: 'STEP_UP_REQUIRED',
        },
        403
      );
    }

    const userId = auth.user.id;
    const nowIso = deps.now().toISOString();

    await ensureDeviceBindLinksTable(c.env.DB);
    await ensureUserAvatarColumn(c.env.DB);

    await Promise.all([
      c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(userId).run(),
      c.env.DB.prepare(`DELETE FROM webauthn_credentials WHERE user_id = ?`).bind(userId).run(),
      c.env.DB.prepare(`DELETE FROM recovery_codes WHERE user_id = ?`).bind(userId).run(),
      c.env.DB.prepare(`DELETE FROM device_bind_links WHERE user_id = ?`).bind(userId).run(),
      c.env.DB.prepare(`DELETE FROM push_subscriptions WHERE user_id = ?`).bind(userId).run().catch(() => null),
      c.env.DB.prepare(`DELETE FROM user_ai_secrets WHERE user_id = ?`).bind(userId).run().catch(() => null),
      c.env.DB.prepare(
        `UPDATE ai_key_grants SET status = 'revoked', revoked_at = ?
         WHERE (lender_user_id = ? OR borrower_user_id = ?) AND status IN ('pending', 'active')`
      )
        .bind(nowIso, userId, userId)
        .run()
        .catch(() => null),
    ]);

    const [refTrip, refInvite, refExpense, refSplit, refMark] = await Promise.all([
      c.env.DB.prepare(`SELECT 1 AS found FROM trips WHERE created_by = ? LIMIT 1`).bind(userId).first<{ found: number }>(),
      c.env.DB.prepare(`SELECT 1 AS found FROM trip_invites WHERE created_by = ? LIMIT 1`).bind(userId).first<{ found: number }>(),
      c.env.DB.prepare(`SELECT 1 AS found FROM expenses WHERE created_by = ? OR paid_by = ? LIMIT 1`).bind(userId, userId).first<{ found: number }>(),
      c.env.DB.prepare(`SELECT 1 AS found FROM expense_splits WHERE user_id = ? LIMIT 1`).bind(userId).first<{ found: number }>(),
      c.env.DB.prepare(
        `SELECT 1 AS found FROM settlement_marks WHERE from_user_id = ? OR to_user_id = ? OR marked_by = ? LIMIT 1`
      )
        .bind(userId, userId, userId)
        .first<{ found: number }>(),
    ]);

    const hasHistory = Boolean(
      refTrip?.found ||
        refInvite?.found ||
        refExpense?.found ||
        refSplit?.found ||
        refMark?.found
    );

    let mode: 'deleted' | 'anonymized' = 'deleted';
    if (!hasHistory) {
      await c.env.DB.prepare(`DELETE FROM trip_members WHERE user_id = ?`).bind(userId).run();
      await c.env.DB.prepare(`DELETE FROM users WHERE id = ?`).bind(userId).run();
    } else {
      mode = 'anonymized';
      await c.env.DB.prepare(`UPDATE trip_members SET status = 'revoked' WHERE user_id = ?`)
        .bind(userId)
        .run();
      await c.env.DB.prepare(
        `UPDATE users
         SET status = 'disabled',
             display_name = '已刪除使用者',
             avatar = '',
             personal_fx_fee_bps = NULL,
             personal_cashback_bps = NULL,
             personal_default_currency = NULL,
             personal_cash_fx_rate = NULL
         WHERE id = ?`
      )
        .bind(userId)
        .run();
    }

    c.header('Set-Cookie', buildClearSessionCookieHeader(getExternalRequestUrl(c)));
    return c.json({ ok: true, mode });
  });

  // -------------------------------------------------------------------------
  // Owner Single-Time Initialization (Permanently locked once created)
  // -------------------------------------------------------------------------
  app.post('/api/auth/owner-init/options', async (c) => {
    const ownerRow = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM users WHERE is_owner = 1`
    ).first<{ cnt: number }>();
    if ((ownerRow?.cnt ?? 0) > 0) {
      return c.json(
        { error: '系統已完成初始化，無法重複建立管理員', code: 'ALREADY_INITIALIZED' },
        403
      );
    }

    const body = await c.req
      .json<{
        displayName?: string;
        avatar?: string;
        skipInitialTrip?: boolean;
        tripName?: string;
        targetLanguage?: 'ja' | 'ko' | 'en' | 'other';
        destination?: string;
        homeCountry?: string;
        defaultForeignCurrency?: string;
        defaultFxRate?: number;
        defaultFxFeeBps?: number;
        defaultCashbackBps?: number;
        defaultCashbackShared?: boolean;
        defaultTaxRefundBps?: number;
        customCategories?: string[];
      }>()
      .catch(() => ({} as Record<string, never>));
    const displayName = (body.displayName || '').trim().slice(0, 32);
    const avatar = sanitizeAvatarValue(body.avatar) ?? '';
    const skipInitialTrip = Boolean(body.skipInitialTrip);
    const currentYear = deps.now().getFullYear();
    const tripName = (body.tripName || `${currentYear} 日本自由行`)
      .trim()
      .slice(0, 48);
    if (!displayName) {
      return c.json({ error: '請輸入管理員顯示名稱' }, 400);
    }

    const tripSetup = normalizeTripSetup(
      body,
      Number(c.env.DEFAULT_FX_FEE_BPS ?? '150')
    );

    const { rpID, rpName } = resolveRpConfig(getExternalRequestUrl(c), c.env);
    const pendingUserId = crypto.randomUUID();
    const options = await deps.webauthn.generateRegistrationOptions({
      rpName,
      rpID,
      userIdBytes: utf8ToArrayBufferBytes(pendingUserId),
      userName: `owner-${pendingUserId.slice(0, 8)}@family-trip.local`,
      userDisplayName: displayName,
    });

    const now = deps.now();
    const challengeId = crypto.randomUUID();
    const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS).toISOString();

    await c.env.DB.prepare(
      `INSERT INTO webauthn_challenges (id, challenge, purpose, payload_json, expires_at, created_at)
       VALUES (?, ?, 'owner_init', ?, ?, ?)`
    )
      .bind(
        challengeId,
        options.challenge,
        JSON.stringify({ pendingUserId, displayName, avatar, skipInitialTrip, tripName, tripSetup }),
        expiresAt,
        now.toISOString()
      )
      .run();

    return c.json({ challengeId, options });
  });

  app.post('/api/auth/owner-init/verify', async (c) => {
    const ownerRow = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM users WHERE is_owner = 1`
    ).first<{ cnt: number }>();
    if ((ownerRow?.cnt ?? 0) > 0) {
      return c.json(
        { error: '系統已完成初始化，無法重複建立管理員', code: 'ALREADY_INITIALIZED' },
        403
      );
    }

    const body = await c.req.json<{
      challengeId?: string;
      deviceLabel?: string;
      platformLabel?: string;
      platform?: 'apple' | 'android' | 'windows' | 'other';
      response?: RegistrationResponseJSON;
    }>();

    if (!body.challengeId || !body.response) {
      return c.json({ error: '缺少必要驗證參數' }, 400);
    }

    const now = deps.now();
    const nowIso = now.toISOString();
    const challengeRow = await consumeChallenge(
      c.env.DB,
      body.challengeId,
      'owner_init',
      nowIso
    );
    if (!challengeRow || !challengeRow.payload_json) {
      return c.json({ error: '初始化挑戰已過期或已使用' }, 400);
    }

    const payload = JSON.parse(challengeRow.payload_json) as {
      pendingUserId: string;
      displayName: string;
      avatar?: string;
      skipInitialTrip?: boolean;
      tripName: string;
      tripSetup?: TripSetupPayload;
    };

    const { rpID, origin } = resolveRpConfig(getExternalRequestUrl(c), c.env);
    let verification;
    try {
      verification = await deps.webauthn.verifyRegistrationResponse({
        response: body.response,
        expectedChallenge: challengeRow.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Passkey 驗證失敗' },
        400
      );
    }

    if (!verification.verified || !verification.credential) {
      return c.json({ error: 'Passkey 註冊驗證未通過' }, 400);
    }

    // Double-check single owner right before inserting
    const recheck = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM users WHERE is_owner = 1`
    ).first<{ cnt: number }>();
    if ((recheck?.cnt ?? 0) > 0) {
      return c.json(
        { error: '系統已完成初始化', code: 'ALREADY_INITIALIZED' },
        403
      );
    }

    const userId = payload.pendingUserId;
    const deviceLabel =
      stripDeviceBrowserSuffix(body.deviceLabel) || 'iPhone';
    const platformLabel = resolvePasskeyPlatformLabel(
      body.platformLabel,
      body.platform,
      body.deviceLabel || 'Owner iPhone'
    );

    await ensureUserAvatarColumn(c.env.DB);
    await c.env.DB.prepare(
      `INSERT INTO users (id, display_name, avatar, is_owner, status, created_at)
       VALUES (?, ?, ?, 1, 'active', ?)`
    )
      .bind(userId, payload.displayName, payload.avatar ?? '', nowIso)
      .run();

    await c.env.DB.prepare(
      `INSERT INTO webauthn_credentials (id, user_id, public_key, counter, transports_json, device_label, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        verification.credential.id,
        userId,
        bytesToBase64Url(verification.credential.publicKey),
        verification.credential.counter,
        JSON.stringify(verification.credential.transports),
        platformLabel,
        nowIso
      )
      .run();

    let createdTrip: { id: string; name: string } | null = null;
    if (!payload.skipInitialTrip) {
      const tripId = crypto.randomUUID();
      const setup = normalizeTripSetup(
        payload.tripSetup ?? {},
        Number(c.env.DEFAULT_FX_FEE_BPS ?? '150')
      );

      await ensureTripContextColumns(c.env.DB);
      await c.env.DB.prepare(
        `INSERT INTO trips (
           id, name, target_language, destination, home_country, base_currency,
           default_foreign_currency, default_fx_rate, default_fx_fee_bps,
           default_cashback_bps, default_cashback_shared, default_tax_refund_bps,
           custom_categories_json, created_by, created_at
         )
         VALUES (?, ?, ?, ?, ?, 'TWD', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          tripId,
          payload.tripName,
          setup.targetLanguage,
          setup.destination,
          setup.homeCountry,
          setup.defaultForeignCurrency,
          setup.defaultFxRate,
          setup.defaultFxFeeBps,
          setup.defaultCashbackBps,
          setup.defaultCashbackShared ? 1 : 0,
          setup.defaultTaxRefundBps,
          JSON.stringify(setup.customCategories),
          userId,
          nowIso
        )
        .run();

      await c.env.DB.prepare(
        `INSERT INTO trip_members (trip_id, user_id, role, status, joined_at)
         VALUES (?, ?, 'owner', 'active', ?)`
      )
        .bind(tripId, userId, nowIso)
        .run();

      createdTrip = { id: tripId, name: payload.tripName };
    }

    // Generate 8 one-time offline recovery codes (16 chars, HMAC-SHA512 + Pepper hashes only)
    const recoveryCodes = generateRecoveryCodes(8);
    for (const code of recoveryCodes) {
      const codeHash = await hashSecretToken(
        'recovery',
        normalizeRecoveryCode(code),
        c.env,
        c.req.url
      );
      await c.env.DB.prepare(
        `INSERT INTO recovery_codes (id, user_id, code_hash, created_at)
         VALUES (?, ?, ?, ?)`
      )
        .bind(crypto.randomUUID(), userId, codeHash, nowIso)
        .run();
    }

    const createdSession = await createSession(c.env.DB, c.env, c.req.url, {
      userId,
      deviceLabel,
      credentialId: verification.credential.id,
      now,
      withStepUp: true,
    });

    c.header(
      'Set-Cookie',
      buildSessionCookieHeader(
        getExternalRequestUrl(c),
        createdSession.rawToken,
        SESSION_TTL_SECONDS
      )
    );

    return c.json({
      verified: true,
      user: { id: userId, displayName: payload.displayName, isOwner: true },
      trip: createdTrip,
      recoveryCodes,
    });
  });

  // -------------------------------------------------------------------------
  // Member Self-Registration (Passkey-only, gated by Owner Join Channel)
  // -------------------------------------------------------------------------
  app.post('/api/auth/register/options', async (c) => {
    const ownerRow = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM users WHERE is_owner = 1`
    ).first<{ cnt: number }>();
    if ((ownerRow?.cnt ?? 0) === 0) {
      return c.json({ error: '系統尚未初始化，請先建立首位管理員' }, 400);
    }

    if (await isJoinChannelPaused(c.env.DB)) {
      return c.json(
        { error: '管理員已暫停新成員註冊', code: 'JOIN_CHANNEL_PAUSED' },
        403
      );
    }

    const now = deps.now();
    const ipHash = await getClientIpHash(c);
    const rl = await checkRateLimit(
      c.env.DB,
      `register_opt:${ipHash}`,
      15,
      60,
      now
    );
    if (!rl.allowed) {
      return c.json({ error: '嘗試次數過多，請稍後再試' }, 429);
    }

    const body = await c.req
      .json<{ displayName?: string; avatar?: string }>()
      .catch(() => ({ displayName: undefined, avatar: undefined }));
    const displayName = (body.displayName || '').trim().slice(0, 32);
    const avatar = sanitizeAvatarValue(body.avatar) ?? '';
    if (!displayName) {
      return c.json({ error: '請輸入你的稱呼' }, 400);
    }

    const { rpID, rpName } = resolveRpConfig(getExternalRequestUrl(c), c.env);
    const pendingUserId = crypto.randomUUID();
    const options = await deps.webauthn.generateRegistrationOptions({
      rpName,
      rpID,
      userIdBytes: utf8ToArrayBufferBytes(pendingUserId),
      userName: `${displayName}-${pendingUserId.slice(0, 6)}@family-trip.local`,
      userDisplayName: displayName,
    });

    const challengeId = crypto.randomUUID();
    const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS).toISOString();

    await c.env.DB.prepare(
      `INSERT INTO webauthn_challenges (id, challenge, purpose, payload_json, expires_at, created_at)
       VALUES (?, ?, 'invite_register', ?, ?, ?)`
    )
      .bind(
        challengeId,
        options.challenge,
        JSON.stringify({
          kind: 'self_register',
          pendingUserId,
          displayName,
          avatar,
        }),
        expiresAt,
        now.toISOString()
      )
      .run();

    return c.json({ challengeId, options });
  });

  app.post('/api/auth/register/verify', async (c) => {
    if (await isJoinChannelPaused(c.env.DB)) {
      return c.json(
        { error: '管理員已暫停新成員註冊', code: 'JOIN_CHANNEL_PAUSED' },
        403
      );
    }

    const now = deps.now();
    const nowIso = now.toISOString();
    const ipHash = await getClientIpHash(c);
    const rl = await checkRateLimit(
      c.env.DB,
      `register_verify:${ipHash}`,
      15,
      60,
      now
    );
    if (!rl.allowed) {
      return c.json({ error: '嘗試次數過多，請稍後再試' }, 429);
    }

    const body = await c.req.json<{
      challengeId?: string;
      deviceLabel?: string;
      response?: RegistrationResponseJSON;
    }>();
    if (!body.challengeId || !body.response) {
      return c.json({ error: '缺少註冊驗證參數' }, 400);
    }

    const challengeRow = await consumeChallenge(
      c.env.DB,
      body.challengeId,
      'invite_register',
      nowIso
    );
    if (
      !challengeRow ||
      challengeRow.invite_id !== null ||
      !challengeRow.payload_json
    ) {
      return c.json({ error: '註冊挑戰已過期或無效' }, 400);
    }

    const payload = JSON.parse(challengeRow.payload_json) as {
      kind?: string;
      pendingUserId?: string;
      displayName?: string;
      avatar?: string;
    };
    if (
      payload.kind !== 'self_register' ||
      !payload.pendingUserId ||
      !payload.displayName
    ) {
      return c.json({ error: '註冊挑戰格式無效' }, 400);
    }

    const { rpID, origin } = resolveRpConfig(getExternalRequestUrl(c), c.env);
    let verification;
    try {
      verification = await deps.webauthn.verifyRegistrationResponse({
        response: body.response,
        expectedChallenge: challengeRow.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Passkey 驗證失敗' },
        400
      );
    }

    if (!verification.verified || !verification.credential) {
      return c.json({ error: 'Passkey 註冊驗證未通過' }, 400);
    }

    const userId = payload.pendingUserId;
    const regBodyExtra = body as {
      platformLabel?: string;
      platform?: 'apple' | 'android' | 'windows' | 'other';
    };
    const deviceLabel =
      stripDeviceBrowserSuffix(body.deviceLabel) || '已登入裝置';
    const platformLabel = resolvePasskeyPlatformLabel(
      regBodyExtra.platformLabel,
      regBodyExtra.platform,
      body.deviceLabel
    );

    await ensureUserAvatarColumn(c.env.DB);
    await c.env.DB.prepare(
      `INSERT INTO users (id, display_name, avatar, is_owner, status, created_at)
       VALUES (?, ?, ?, 0, 'active', ?)`
    )
      .bind(userId, payload.displayName, payload.avatar ?? '', nowIso)
      .run();

    await c.env.DB.prepare(
      `INSERT INTO webauthn_credentials (id, user_id, public_key, counter, transports_json, device_label, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        verification.credential.id,
        userId,
        bytesToBase64Url(verification.credential.publicKey),
        verification.credential.counter,
        JSON.stringify(verification.credential.transports),
        platformLabel,
        nowIso
      )
      .run();

    const createdSession = await createSession(c.env.DB, c.env, c.req.url, {
      userId,
      deviceLabel,
      credentialId: verification.credential.id,
      now,
      withStepUp: true,
    });

    c.header(
      'Set-Cookie',
      buildSessionCookieHeader(
        getExternalRequestUrl(c),
        createdSession.rawToken,
        SESSION_TTL_SECONDS
      )
    );

    return c.json({
      verified: true,
      user: {
        id: userId,
        displayName: payload.displayName,
        isOwner: false,
      },
    });
  });

  // -------------------------------------------------------------------------
  // Passkey Login, Step-Up, and Logout
  // -------------------------------------------------------------------------
  app.post('/api/auth/login/options', async (c) => {
    const now = deps.now();
    const ipHash = await getClientIpHash(c);
    const rl = await checkRateLimit(
      c.env.DB,
      `login_opt:${ipHash}`,
      20,
      60,
      now
    );
    if (!rl.allowed) {
      return c.json({ error: '嘗試次數過多，請稍後再試' }, 429);
    }

    const { rpID } = resolveRpConfig(getExternalRequestUrl(c), c.env);
    const options = await deps.webauthn.generateAuthenticationOptions({ rpID });
    const challengeId = crypto.randomUUID();
    const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS).toISOString();

    await c.env.DB.prepare(
      `INSERT INTO webauthn_challenges (id, challenge, purpose, expires_at, created_at)
       VALUES (?, ?, 'login', ?, ?)`
    )
      .bind(challengeId, options.challenge, expiresAt, now.toISOString())
      .run();

    return c.json({ challengeId, options });
  });

  app.post('/api/auth/login/verify', async (c) => {
    const now = deps.now();
    const nowIso = now.toISOString();
    const ipHash = await getClientIpHash(c);
    const rl = await checkRateLimit(
      c.env.DB,
      `login_verify:${ipHash}`,
      20,
      60,
      now
    );
    if (!rl.allowed) {
      return c.json({ error: '登入嘗試次數過多，請稍後再試' }, 429);
    }

    const body = await c.req.json<{
      challengeId?: string;
      deviceLabel?: string;
      response?: AuthenticationResponseJSON;
    }>();
    if (!body.challengeId || !body.response?.id) {
      return c.json({ error: '缺少登入驗證參數' }, 400);
    }

    const challengeRow = await consumeChallenge(
      c.env.DB,
      body.challengeId,
      'login',
      nowIso
    );
    if (!challengeRow) {
      return c.json({ error: '登入挑戰已過期或已使用，請重試' }, 400);
    }

    const credRow = await c.env.DB.prepare(
      `SELECT c.id, c.user_id, c.public_key, c.counter, c.transports_json, c.revoked_at,
              u.display_name, u.is_owner, u.status AS user_status
       FROM webauthn_credentials c
       JOIN users u ON u.id = c.user_id
       WHERE c.id = ?`
    )
      .bind(body.response.id)
      .first<{
        id: string;
        user_id: string;
        public_key: string;
        counter: number;
        transports_json: string;
        revoked_at: string | null;
        display_name: string;
        is_owner: number;
        user_status: 'active' | 'pending_approval' | 'disabled';
      }>();

    if (!credRow || credRow.revoked_at !== null) {
      return c.json({ error: '憑證無效或已被撤銷' }, 401);
    }

    const { rpID, origin } = resolveRpConfig(getExternalRequestUrl(c), c.env);
    let verification;
    try {
      verification = await deps.webauthn.verifyAuthenticationResponse({
        response: body.response,
        expectedChallenge: challengeRow.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        credential: {
          id: credRow.id,
          publicKey: base64UrlToBytes(credRow.public_key),
          counter: credRow.counter,
          transports: parseTransports(credRow.transports_json),
        },
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Passkey 登入失敗' },
        401
      );
    }

    if (!verification.verified) {
      return c.json({ error: 'Passkey 登入驗證未通過' }, 401);
    }

    await c.env.DB.prepare(
      `UPDATE webauthn_credentials SET counter = ? WHERE id = ?`
    )
      .bind(verification.newCounter ?? credRow.counter, credRow.id)
      .run();

    if (credRow.is_owner !== 1 && (await isLoginPaused(c.env.DB))) {
      return c.json(
        {
          error:
            '系統管理員目前已暫停其他帳號登入；既已登入裝置不受影響，登出後需等管理員重新開放才能登入',
          code: 'LOGIN_PAUSED',
        },
        403
      );
    }

    if (credRow.user_status === 'pending_approval') {
      return c.json(
        {
          error: '帳號等待管理員核准中，請通知行程建立者按核准',
          code: 'PENDING_APPROVAL',
        },
        403
      );
    }

    if (credRow.user_status !== 'active') {
      return c.json({ error: '帳號已被停用' }, 403);
    }

    const createdSession = await createSession(c.env.DB, c.env, c.req.url, {
      userId: credRow.user_id,
      deviceLabel: stripDeviceBrowserSuffix(body.deviceLabel) || 'iPhone',
      credentialId: credRow.id,
      now,
      withStepUp: true,
    });

    c.header(
      'Set-Cookie',
      buildSessionCookieHeader(
        getExternalRequestUrl(c),
        createdSession.rawToken,
        SESSION_TTL_SECONDS
      )
    );

    return c.json({
      verified: true,
      user: {
        id: credRow.user_id,
        displayName: credRow.display_name,
        isOwner: credRow.is_owner === 1,
      },
    });
  });

  app.post('/api/auth/step-up/options', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    const creds = await c.env.DB.prepare(
      `SELECT id, transports_json FROM webauthn_credentials
       WHERE user_id = ? AND revoked_at IS NULL`
    )
      .bind(auth.user.id)
      .all<{ id: string; transports_json: string }>();

    const { rpID } = resolveRpConfig(getExternalRequestUrl(c), c.env);
    const options = await deps.webauthn.generateAuthenticationOptions({
      rpID,
      allowCredentials: creds.results.map((r) => ({
        id: r.id,
        transports: parseTransports(r.transports_json),
      })),
    });

    const now = deps.now();
    const challengeId = crypto.randomUUID();
    const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS).toISOString();

    await c.env.DB.prepare(
      `INSERT INTO webauthn_challenges (id, challenge, purpose, user_id, expires_at, created_at)
       VALUES (?, ?, 'step_up', ?, ?, ?)`
    )
      .bind(
        challengeId,
        options.challenge,
        auth.user.id,
        expiresAt,
        now.toISOString()
      )
      .run();

    return c.json({ challengeId, options });
  });

  app.post('/api/auth/step-up/verify', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    const body = await c.req.json<{
      challengeId?: string;
      response?: AuthenticationResponseJSON;
    }>();
    if (!body.challengeId || !body.response?.id) {
      return c.json({ error: '缺少二次驗證參數' }, 400);
    }

    const now = deps.now();
    const nowIso = now.toISOString();
    const challengeRow = await consumeChallenge(
      c.env.DB,
      body.challengeId,
      'step_up',
      nowIso
    );
    if (!challengeRow || challengeRow.user_id !== auth.user.id) {
      return c.json({ error: '二次驗證挑戰已過期或無效' }, 400);
    }

    const credRow = await c.env.DB.prepare(
      `SELECT id, public_key, counter, transports_json, revoked_at
       FROM webauthn_credentials
       WHERE id = ? AND user_id = ?`
    )
      .bind(body.response.id, auth.user.id)
      .first<{
        id: string;
        public_key: string;
        counter: number;
        transports_json: string;
        revoked_at: string | null;
      }>();

    if (!credRow || credRow.revoked_at !== null) {
      return c.json({ error: '找不到有效憑證' }, 401);
    }

    const { rpID, origin } = resolveRpConfig(getExternalRequestUrl(c), c.env);
    let verification;
    try {
      verification = await deps.webauthn.verifyAuthenticationResponse({
        response: body.response,
        expectedChallenge: challengeRow.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        credential: {
          id: credRow.id,
          publicKey: base64UrlToBytes(credRow.public_key),
          counter: credRow.counter,
          transports: parseTransports(credRow.transports_json),
        },
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Passkey（Face ID / Touch ID）確認失敗' },
        401
      );
    }

    if (!verification.verified) {
      return c.json({ error: 'Passkey（Face ID / Touch ID）二次驗證未通過' }, 401);
    }

    await c.env.DB.prepare(
      `UPDATE webauthn_credentials SET counter = ? WHERE id = ?`
    )
      .bind(verification.newCounter ?? credRow.counter, credRow.id)
      .run();

    await c.env.DB.prepare(
      `UPDATE sessions SET step_up_verified_at = ? WHERE id = ?`
    )
      .bind(nowIso, auth.session.id)
      .run();

    return c.json({
      verified: true,
      stepUpVerifiedAt: nowIso,
      stepUpExpiresAt: new Date(now.getTime() + STEP_UP_TTL_MS).toISOString(),
    });
  });

  app.post('/api/auth/logout', async (c) => {
    const auth = requireAuth(c);
    if (auth) {
      await c.env.DB.prepare(
        `UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`
      )
        .bind(deps.now().toISOString(), auth.session.id)
        .run();
      await c.env.DB.prepare(
        `DELETE FROM push_subscriptions WHERE user_id = ? AND session_id = ?`
      )
        .bind(auth.user.id, auth.session.id)
        .run()
        .catch(() => null);
    }
    c.header('Set-Cookie', buildClearSessionCookieHeader(getExternalRequestUrl(c)));
    return c.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Passkey Recovery Codes & Device Management (Backup Passkeys / Revocation)
  // -------------------------------------------------------------------------
  app.post('/api/auth/recovery/options', async (c) => {
    const now = deps.now();
    const ipHash = await getClientIpHash(c);
    const rl = await checkRateLimit(
      c.env.DB,
      `recovery:${ipHash}`,
      5,
      15 * 60,
      now
    );
    if (!rl.allowed) {
      return c.json({ error: '復原碼嘗試次數過多，請 15 分鐘後再試' }, 429);
    }

    const body = await c.req
      .json<{ recoveryCode?: string }>()
      .catch(() => ({ recoveryCode: undefined }));
    const normalized = normalizeRecoveryCode(body.recoveryCode || '');
    if (normalized.length < 8) {
      return c.json({ error: '復原碼格式不正確' }, 400);
    }

    const codeHash = await hashSecretToken(
      'recovery',
      normalized,
      c.env,
      c.req.url
    );
    const row = await c.env.DB.prepare(
      `SELECT rc.id AS recovery_code_id, rc.user_id, u.display_name, u.status
       FROM recovery_codes rc
       JOIN users u ON u.id = rc.user_id
       WHERE rc.code_hash = ? AND rc.used_at IS NULL`
    )
      .bind(codeHash)
      .first<{
        recovery_code_id: string;
        user_id: string;
        display_name: string;
        status: string;
      }>();

    if (!row || row.status !== 'active') {
      return c.json({ error: '復原碼無效或已使用' }, 401);
    }

    const existingCreds = await c.env.DB.prepare(
      `SELECT id FROM webauthn_credentials WHERE user_id = ? AND revoked_at IS NULL`
    )
      .bind(row.user_id)
      .all<{ id: string }>();

    const { rpID, rpName } = resolveRpConfig(getExternalRequestUrl(c), c.env);
    const options = await deps.webauthn.generateRegistrationOptions({
      rpName,
      rpID,
      userIdBytes: utf8ToArrayBufferBytes(row.user_id),
      userName: `${row.display_name}@family-trip.local`,
      userDisplayName: row.display_name,
      excludeCredentialIds: existingCreds.results.map((r) => r.id),
    });

    const challengeId = crypto.randomUUID();
    const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS).toISOString();

    await c.env.DB.prepare(
      `INSERT INTO webauthn_challenges (id, challenge, purpose, user_id, payload_json, expires_at, created_at)
       VALUES (?, ?, 'rebind', ?, ?, ?, ?)`
    )
      .bind(
        challengeId,
        options.challenge,
        row.user_id,
        JSON.stringify({ recoveryCodeId: row.recovery_code_id }),
        expiresAt,
        now.toISOString()
      )
      .run();

    return c.json({ challengeId, options });
  });

  app.post('/api/auth/recovery/verify', async (c) => {
    const body = await c.req.json<{
      challengeId?: string;
      deviceLabel?: string;
      response?: RegistrationResponseJSON;
    }>();
    if (!body.challengeId || !body.response) {
      return c.json({ error: '缺少復原驗證參數' }, 400);
    }

    const now = deps.now();
    const nowIso = now.toISOString();
    const challengeRow = await consumeChallenge(
      c.env.DB,
      body.challengeId,
      'rebind',
      nowIso
    );
    if (!challengeRow || !challengeRow.user_id || !challengeRow.payload_json) {
      return c.json({ error: '復原挑戰已過期或無效' }, 400);
    }

    const payload = JSON.parse(challengeRow.payload_json) as {
      recoveryCodeId?: string;
    };
    if (!payload.recoveryCodeId) {
      return c.json({ error: '無效的復原請求' }, 400);
    }

    const { rpID, origin } = resolveRpConfig(getExternalRequestUrl(c), c.env);
    let verification;
    try {
      verification = await deps.webauthn.verifyRegistrationResponse({
        response: body.response,
        expectedChallenge: challengeRow.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : '新裝置綁定失敗' },
        400
      );
    }

    if (!verification.verified || !verification.credential) {
      return c.json({ error: '新裝置 Passkey 驗證未通過' }, 400);
    }

    // Atomically mark recovery code used
    const useCode = await c.env.DB.prepare(
      `UPDATE recovery_codes SET used_at = ? WHERE id = ? AND used_at IS NULL`
    )
      .bind(nowIso, payload.recoveryCodeId)
      .run();
    if ((useCode.meta.changes ?? 0) !== 1) {
      return c.json({ error: '復原碼已被使用' }, 409);
    }

    const recBodyExtra = body as {
      platformLabel?: string;
      platform?: 'apple' | 'android' | 'windows' | 'other';
    };
    const deviceLabel =
      stripDeviceBrowserSuffix(body.deviceLabel) || '復原新裝置';
    const platformLabel = resolvePasskeyPlatformLabel(
      recBodyExtra.platformLabel,
      recBodyExtra.platform,
      body.deviceLabel
    );
    await c.env.DB.prepare(
      `INSERT INTO webauthn_credentials (id, user_id, public_key, counter, transports_json, device_label, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        verification.credential.id,
        challengeRow.user_id,
        bytesToBase64Url(verification.credential.publicKey),
        verification.credential.counter,
        JSON.stringify(verification.credential.transports),
        platformLabel,
        nowIso
      )
      .run();

    const createdSession = await createSession(c.env.DB, c.env, c.req.url, {
      userId: challengeRow.user_id,
      deviceLabel,
      credentialId: verification.credential.id,
      now,
      withStepUp: true,
    });

    c.header(
      'Set-Cookie',
      buildSessionCookieHeader(
        getExternalRequestUrl(c),
        createdSession.rawToken,
        SESSION_TTL_SECONDS
      )
    );

    return c.json({ verified: true, credentialId: verification.credential.id });
  });

  const MAX_ACTIVE_DEVICES_PER_USER = 2;

  app.get('/api/auth/devices', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    const nowIso = deps.now().toISOString();
    await ensureSessionCredentialColumn(c.env.DB);
    const [rows, sessionRows, primaryCtx] = await Promise.all([
      c.env.DB.prepare(
        `SELECT id, device_label, created_at, revoked_at
         FROM webauthn_credentials
         WHERE user_id = ?
         ORDER BY created_at ASC`
      )
        .bind(auth.user.id)
        .all<{
          id: string;
          device_label: string;
          created_at: string;
          revoked_at: string | null;
        }>(),
      c.env.DB.prepare(
        `SELECT id, device_label, credential_id, created_at, rotated_at, expires_at
         FROM sessions
         WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
         ORDER BY rotated_at DESC`
      )
        .bind(auth.user.id, nowIso)
        .all<{
          id: string;
          device_label: string;
          credential_id: string | null;
          created_at: string;
          rotated_at: string;
          expires_at: string;
        }>(),
      resolvePrimaryDeviceContext(c.env.DB, auth.user.id, auth.session, nowIso),
    ]);

    return c.json({
      devices: rows.results.map((d) => ({
        ...d,
        is_primary:
          d.revoked_at === null && d.id === primaryCtx.primaryCredentialId,
      })),
      sessions: sessionRows.results.map((s) => ({
        id: s.id,
        device_label: s.device_label,
        created_at: s.created_at,
        rotated_at: s.rotated_at,
        expires_at: s.expires_at,
        is_current: s.id === auth.session.id,
        is_primary: primaryCtx.isSessionPrimary(s),
      })),
      currentIsPrimary: primaryCtx.currentIsPrimary,
      maxDevices: MAX_ACTIVE_DEVICES_PER_USER,
    });
  });

  app.post('/api/auth/devices/refresh-label', async (c) => {
    if (!deps.enableOneTimeDeviceLabelRefresh) {
      await purgeDisabledDeviceLabelRefreshState(c.env.DB);
      return c.json({
        ok: true,
        disabled: true,
        sessionUpdated: false,
        credentialUpdated: false,
      });
    }

    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    const now = deps.now();
    const rl = await checkRateLimit(
      c.env.DB,
      `device_label_refresh:${auth.user.id}`,
      30,
      60,
      now
    );
    if (!rl.allowed) {
      return c.json({ error: '操作過於頻繁，請稍後再試' }, 429);
    }

    const body = await c.req
      .json<{
        deviceLabel?: string;
        platformLabel?: string;
        platform?: 'apple' | 'android' | 'windows' | 'other';
      }>()
      .catch(
        () =>
          ({} as {
            deviceLabel?: string;
            platformLabel?: string;
            platform?: 'apple' | 'android' | 'windows' | 'other';
          })
      );

    const deviceLabel = stripDeviceBrowserSuffix(body.deviceLabel);
    if (!deviceLabel) {
      return c.json({ error: '缺少有效裝置名稱' }, 400);
    }

    const clientPlatform: 'apple' | 'android' | 'windows' | 'other' =
      body.platform === 'apple' ||
      body.platform === 'android' ||
      body.platform === 'windows' ||
      body.platform === 'other'
        ? body.platform
        : inferPlatformFamilyFromLabel(body.platformLabel || deviceLabel);
    const resolvedPlatformLabel = resolvePasskeyPlatformLabel(
      body.platformLabel,
      clientPlatform,
      deviceLabel
    );

    const nowIso = now.toISOString();
    await Promise.all([
      ensureSystemSettingsTable(c.env.DB),
      ensureSessionCredentialColumn(c.env.DB),
      ensurePushSubscriptionsTable(c.env.DB),
    ]);

    // Clean up any pre-v3 tracking keys so v3 runs cleanly once
    await c.env.DB.prepare(
      `DELETE FROM system_settings
       WHERE key LIKE 'device_label_refresh:so:%'
          OR key LIKE 'device_label_refresh:c:%'`
    ).run();

    const sessionRow = await c.env.DB.prepare(
      `SELECT id, credential_id, created_at, device_label
       FROM sessions
       WHERE id = ? AND user_id = ? AND revoked_at IS NULL`
    )
      .bind(auth.session.id, auth.user.id)
      .first<{
        id: string;
        credential_id: string | null;
        created_at: string;
        device_label: string;
      }>();
    if (!sessionRow) {
      return c.json({ error: '登入階段已失效' }, 401);
    }

    const sessionOriginKey = `${DEVICE_LABEL_REFRESH_DB_VERSION_PREFIX}so:${auth.user.id}:${sessionRow.created_at}`;
    const sessionDoneRow = await c.env.DB.prepare(
      `SELECT value FROM system_settings WHERE key = ?`
    )
      .bind(sessionOriginKey)
      .first<{ value: string }>();

    let sessionUpdated = false;
    if (!sessionDoneRow) {
      await c.env.DB.prepare(
        `UPDATE sessions SET device_label = ?
         WHERE id = ? AND user_id = ? AND revoked_at IS NULL`
      )
        .bind(deviceLabel, sessionRow.id, auth.user.id)
        .run();
      await c.env.DB.prepare(
        `UPDATE push_subscriptions SET device_label = ?, updated_at = ?
         WHERE user_id = ? AND session_id = ?`
      )
        .bind(deviceLabel, nowIso, auth.user.id, sessionRow.id)
        .run()
        .catch(() => null);
      await c.env.DB.prepare(
        `INSERT INTO system_settings (key, value, updated_at)
         VALUES (?, '1', ?)
         ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = excluded.updated_at`
      )
        .bind(sessionOriginKey, nowIso)
        .run();
      sessionUpdated = true;
    }

    const [activeCredRows, activeSessionRows] = await Promise.all([
      c.env.DB.prepare(
        `SELECT id, device_label, created_at
         FROM webauthn_credentials
         WHERE user_id = ? AND revoked_at IS NULL
         ORDER BY created_at ASC`
      )
        .bind(auth.user.id)
        .all<{ id: string; device_label: string; created_at: string }>(),
      c.env.DB.prepare(
        `SELECT id, credential_id, device_label, created_at
         FROM sessions
         WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
         ORDER BY created_at ASC`
      )
        .bind(auth.user.id, nowIso)
        .all<{
          id: string;
          credential_id: string | null;
          device_label: string;
          created_at: string;
        }>(),
    ]);

    const activeCreds = activeCredRows.results ?? [];
    const activeSessions = activeSessionRows.results ?? [];

    // Strip any leftover browser/PWA suffix (e.g. " · PWA", " · Safari") on other active sessions of this user
    for (const otherSess of activeSessions) {
      if (otherSess.id === sessionRow.id) continue;
      const strippedOther = stripDeviceBrowserSuffix(otherSess.device_label);
      if (strippedOther && strippedOther !== otherSess.device_label) {
        await c.env.DB.prepare(
          `UPDATE sessions SET device_label = ? WHERE id = ? AND user_id = ?`
        )
          .bind(strippedOther, otherSess.id, auth.user.id)
          .run();
        await c.env.DB.prepare(
          `UPDATE push_subscriptions SET device_label = ?, updated_at = ?
           WHERE user_id = ? AND session_id = ?`
        )
          .bind(strippedOther, nowIso, auth.user.id, otherSess.id)
          .run()
          .catch(() => null);
      }
    }

    let targetCred =
      (sessionRow.credential_id
        ? activeCreds.find((cr) => cr.id === sessionRow.credential_id)
        : undefined) ?? null;

    if (!targetCred && activeCreds.length > 0) {
      if (activeCreds.length === 1) {
        targetCred = activeCreds[0]!;
      } else {
        const claimedByOthers = new Set(
          activeSessions
            .filter((s) => s.id !== sessionRow.id && s.credential_id)
            .map((s) => s.credential_id!)
        );
        const unclaimed = activeCreds.filter(
          (cr) => !claimedByOthers.has(cr.id)
        );
        if (unclaimed.length === 1) {
          targetCred = unclaimed[0]!;
        } else {
          const samePlatformUnclaimed = unclaimed.filter(
            (cr) =>
              inferPlatformFamilyFromLabel(cr.device_label) === clientPlatform
          );
          if (samePlatformUnclaimed.length === 1) {
            targetCred = samePlatformUnclaimed[0]!;
          } else if (activeSessions[0]?.id === sessionRow.id) {
            targetCred = activeCreds[0]!;
          } else if (unclaimed.length > 0) {
            targetCred = unclaimed[0]!;
          }
        }
      }

      if (targetCred && !sessionRow.credential_id) {
        await c.env.DB.prepare(
          `UPDATE sessions SET credential_id = ?
           WHERE id = ? AND user_id = ? AND credential_id IS NULL`
        )
          .bind(targetCred.id, sessionRow.id, auth.user.id)
          .run();
      }
    }

    let credentialUpdated = false;
    if (targetCred) {
      const credKey = `${DEVICE_LABEL_REFRESH_DB_VERSION_PREFIX}c:${targetCred.id}`;
      const credDoneRow = await c.env.DB.prepare(
        `SELECT value FROM system_settings WHERE key = ?`
      )
        .bind(credKey)
        .first<{ value: string }>();

      if (!credDoneRow) {
        const sessionsOnTargetCred = activeSessions.filter(
          (s) =>
            s.credential_id === targetCred!.id ||
            (!s.credential_id && activeCreds.length === 1)
        );
        const isEarliestOnCred =
          sessionsOnTargetCred.length <= 1 ||
          sessionsOnTargetCred[0]?.id === sessionRow.id;
        const existingCredPlatform = inferPlatformFamilyFromLabel(
          targetCred.device_label
        );
        const crossPlatformSecondaryMismatch =
          !isEarliestOnCred &&
          !isLegacyGenericDeviceLabel(targetCred.device_label) &&
          existingCredPlatform !== 'other' &&
          clientPlatform !== 'other' &&
          existingCredPlatform !== clientPlatform;

        if (!crossPlatformSecondaryMismatch) {
          await c.env.DB.prepare(
            `UPDATE webauthn_credentials SET device_label = ?
             WHERE id = ? AND user_id = ? AND revoked_at IS NULL`
          )
            .bind(resolvedPlatformLabel, targetCred.id, auth.user.id)
            .run();
          await c.env.DB.prepare(
            `INSERT INTO system_settings (key, value, updated_at)
             VALUES (?, '1', ?)
             ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = excluded.updated_at`
          )
            .bind(credKey, nowIso)
            .run();
          credentialUpdated = true;
        }
      }
    }

    // Also normalize any other active Passkey credential of this user that still holds a device/browser label
    for (const otherCred of activeCreds) {
      if (targetCred && otherCred.id === targetCred.id) continue;
      if (isCanonicalPasskeyPlatformLabel(otherCred.device_label)) continue;
      const otherCredKey = `${DEVICE_LABEL_REFRESH_DB_VERSION_PREFIX}c:${otherCred.id}`;
      const otherDone = await c.env.DB.prepare(
        `SELECT value FROM system_settings WHERE key = ?`
      )
        .bind(otherCredKey)
        .first<{ value: string }>();
      if (otherDone) continue;
      const inferredFamily = inferPlatformFamilyFromLabel(
        otherCred.device_label
      );
      if (inferredFamily !== 'other') {
        const normalizedPlatform = resolvePasskeyPlatformLabel(
          null,
          inferredFamily,
          otherCred.device_label
        );
        await c.env.DB.prepare(
          `UPDATE webauthn_credentials SET device_label = ?
           WHERE id = ? AND user_id = ? AND revoked_at IS NULL`
        )
          .bind(normalizedPlatform, otherCred.id, auth.user.id)
          .run();
        await c.env.DB.prepare(
          `INSERT INTO system_settings (key, value, updated_at)
           VALUES (?, '1', ?)
           ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = excluded.updated_at`
        )
          .bind(otherCredKey, nowIso)
          .run();
        credentialUpdated = true;
      }
    }

    return c.json({
      ok: true,
      sessionUpdated,
      credentialUpdated,
      deviceLabel,
      platformLabel: resolvedPlatformLabel,
    });
  });

  app.post('/api/auth/devices/add-link', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);
    if (await isDeviceBindPaused(c.env.DB)) {
      return c.json(
        {
          error: '系統管理員已暫停新增裝置，目前無法綁定新裝置',
          code: 'DEVICE_BIND_PAUSED',
        },
        403
      );
    }
    if (!requireStepUp(c)) {
      return c.json(
        {
          error: '新增裝置前請先驗證 Passkey（Face ID / Touch ID）',
          code: 'STEP_UP_REQUIRED',
        },
        403
      );
    }

    const activeCountRow = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM webauthn_credentials
       WHERE user_id = ? AND revoked_at IS NULL`
    )
      .bind(auth.user.id)
      .first<{ cnt: number }>();
    const activeCount = activeCountRow?.cnt ?? 0;
    if (activeCount >= MAX_ACTIVE_DEVICES_PER_USER) {
      return c.json(
        {
          error: `每個帳號最多綁定 ${MAX_ACTIVE_DEVICES_PER_USER} 個 Passkey 平台，請先撤銷不再使用的舊平台`,
          code: 'DEVICE_LIMIT_REACHED',
        },
        400
      );
    }

    await ensureDeviceBindLinksTable(c.env.DB);
    const now = deps.now();
    const expiresInSeconds = 30;
    const expiresAt = new Date(
      now.getTime() + expiresInSeconds * 1000
    ).toISOString();
    const inviteId = crypto.randomUUID();
    const rawToken = randomBase64Url(32);
    const tokenHash = await hashSecretToken(
      'invite',
      rawToken,
      c.env,
      c.req.url
    );

    await c.env.DB.prepare(
      `INSERT INTO device_bind_links (id, user_id, token_hash, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`
    )
      .bind(inviteId, auth.user.id, tokenHash, expiresAt, now.toISOString())
      .run();

    const { origin } = resolveRpConfig(getExternalRequestUrl(c), c.env);
    const gateKey = c.env.ACCESS_GATE_KEY?.trim();
    const gateParam = gateKey ? `&gate=${encodeURIComponent(gateKey)}` : '';
    return c.json({
      inviteId,
      expiresAt,
      expiresInSeconds,
      activeDeviceCount: activeCount,
      maxDevices: MAX_ACTIVE_DEVICES_PER_USER,
      inviteToken: rawToken,
      inviteUrl: `${origin}/invite?token=${encodeURIComponent(rawToken)}${gateParam}`,
    });
  });

  app.delete('/api/auth/devices/:credentialId', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);
    if (!requireStepUp(c)) {
      return c.json(
        { error: '撤銷裝置前請先重新驗證 Passkey（Face ID / Touch ID）', code: 'STEP_UP_REQUIRED' },
        403
      );
    }

    const credentialId = c.req.param('credentialId');
    const nowIso = deps.now().toISOString();
    const primaryCtx = await resolvePrimaryDeviceContext(
      c.env.DB,
      auth.user.id,
      auth.session,
      nowIso
    );
    if (
      !primaryCtx.currentIsPrimary &&
      primaryCtx.primaryCredentialId === credentialId
    ) {
      return c.json(
        {
          error: '次要裝置無法撤銷主要裝置的 Passkey，請改用主要裝置操作',
          code: 'PRIMARY_DEVICE_PROTECTED',
        },
        403
      );
    }

    const activeCount = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM webauthn_credentials
       WHERE user_id = ? AND revoked_at IS NULL`
    )
      .bind(auth.user.id)
      .first<{ cnt: number }>();

    if ((activeCount?.cnt ?? 0) <= 1) {
      return c.json(
        { error: '至少須保留一把有效 Passkey，請先新增備用裝置再撤銷舊裝置' },
        400
      );
    }

    const res = await c.env.DB.prepare(
      `UPDATE webauthn_credentials SET revoked_at = ?
       WHERE id = ? AND user_id = ? AND revoked_at IS NULL`
    )
      .bind(nowIso, credentialId, auth.user.id)
      .run();

    if ((res.meta.changes ?? 0) !== 1) {
      return c.json({ error: '找不到指定的有效憑證' }, 404);
    }

    await ensureSessionCredentialColumn(c.env.DB);
    const otherSessions = await c.env.DB.prepare(
      `SELECT id FROM sessions
       WHERE user_id = ? AND credential_id = ? AND id != ? AND revoked_at IS NULL`
    )
      .bind(auth.user.id, credentialId, auth.session.id)
      .all<{ id: string }>();
    const revokedSessionIds = (otherSessions.results ?? []).map((s) => s.id);
    if (revokedSessionIds.length > 0) {
      await c.env.DB.prepare(
        `UPDATE sessions SET revoked_at = ?
         WHERE user_id = ? AND credential_id = ? AND id != ? AND revoked_at IS NULL`
      )
        .bind(nowIso, auth.user.id, credentialId, auth.session.id)
        .run();
      for (const sid of revokedSessionIds) {
        await c.env.DB.prepare(
          `DELETE FROM push_subscriptions WHERE user_id = ? AND session_id = ?`
        )
          .bind(auth.user.id, sid)
          .run()
          .catch(() => null);
      }
    }

    return c.json({ ok: true });
  });

  app.delete('/api/auth/sessions/:sessionId', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);
    if (!requireStepUp(c)) {
      return c.json(
        { error: '遠端登出其他裝置前請先驗證 Passkey', code: 'STEP_UP_REQUIRED' },
        403
      );
    }

    const sessionId = c.req.param('sessionId');
    if (sessionId === auth.session.id) {
      return c.json({ error: '若要登出目前裝置，請使用右上角登出' }, 400);
    }

    const nowIso = deps.now().toISOString();
    await ensureSessionCredentialColumn(c.env.DB);
    const [targetSession, primaryCtx] = await Promise.all([
      c.env.DB.prepare(
        `SELECT id, credential_id FROM sessions
         WHERE id = ? AND user_id = ? AND revoked_at IS NULL`
      )
        .bind(sessionId, auth.user.id)
        .first<{ id: string; credential_id: string | null }>(),
      resolvePrimaryDeviceContext(c.env.DB, auth.user.id, auth.session, nowIso),
    ]);
    if (!targetSession) {
      return c.json({ error: '找不到指定的登入裝置' }, 404);
    }
    if (!primaryCtx.currentIsPrimary) {
      return c.json(
        {
          error: '僅主要裝置可遠端登出其他裝置',
          code: 'PRIMARY_DEVICE_PROTECTED',
        },
        403
      );
    }

    const res = await c.env.DB.prepare(
      `UPDATE sessions SET revoked_at = ?
       WHERE id = ? AND user_id = ? AND revoked_at IS NULL`
    )
      .bind(nowIso, sessionId, auth.user.id)
      .run();

    if ((res.meta.changes ?? 0) !== 1) {
      return c.json({ error: '找不到指定的登入裝置' }, 404);
    }

    await c.env.DB.prepare(
      `DELETE FROM push_subscriptions WHERE user_id = ? AND session_id = ?`
    )
      .bind(auth.user.id, sessionId)
      .run()
      .catch(() => null);

    return c.json({ ok: true });
  });

  // Owner Panic Button: force-logout all active sessions for a member (e.g. lost phone abroad)
  app.post('/api/admin/users/:userId/force-logout', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);
    if (!auth.user.isOwner) {
      return c.json({ error: '僅限系統擁有者可執行強制登出' }, 403);
    }
    if (!requireStepUp(c)) {
      return c.json(
        { error: '強制登出成員裝置前請先驗證 Passkey', code: 'STEP_UP_REQUIRED' },
        403
      );
    }

    const targetUserId = c.req.param('userId');
    if (targetUserId === auth.user.id) {
      return c.json({ error: '請使用個人設定管理自己的登入裝置' }, 400);
    }

    const targetUser = await c.env.DB.prepare(
      `SELECT id, display_name FROM users WHERE id = ?`
    )
      .bind(targetUserId)
      .first<{ id: string; display_name: string }>();
    if (!targetUser) {
      return c.json({ error: '找不到指定的成員' }, 404);
    }

    const nowIso = deps.now().toISOString();
    const res = await c.env.DB.prepare(
      `UPDATE sessions SET revoked_at = ?
       WHERE user_id = ? AND revoked_at IS NULL`
    )
      .bind(nowIso, targetUserId)
      .run();

    await c.env.DB.prepare(
      `DELETE FROM push_subscriptions WHERE user_id = ?`
    )
      .bind(targetUserId)
      .run()
      .catch(() => null);

    await recordAuditLog(c.env.DB, {
      actorUserId: auth.user.id,
      actorName: auth.user.displayName,
      action: 'force_logout_user',
      targetId: targetUserId,
      summary: `強制登出 ${targetUser.display_name} 的所有裝置（共 ${res.meta.changes ?? 0} 台）`,
      nowIso,
    });

    return c.json({ ok: true, revokedCount: res.meta.changes ?? 0 });
  });

  // Owner-only 1-tap copy of site entry URL (auto-includes ?gate= when ACCESS_GATE_KEY is set)
  app.get('/api/admin/gate-link', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);
    if (!auth.user.isOwner) {
      return c.json({ error: '僅限系統擁有者可取得隱藏入口連結' }, 403);
    }
    if (!requireStepUp(c)) {
      return c.json(
        { error: '複製隱藏入口連結前請先驗證 Passkey', code: 'STEP_UP_REQUIRED' },
        403
      );
    }
    const { origin } = resolveRpConfig(getExternalRequestUrl(c), c.env);
    const gateKey = c.env.ACCESS_GATE_KEY?.trim();
    return c.json({
      configured: Boolean(gateKey),
      gateUrl: gateKey
        ? `${origin}/?gate=${encodeURIComponent(gateKey)}`
        : `${origin}/`,
    });
  });

  // Trip Audit Logs (latest 30 expense & security events for transparency)
  app.get('/api/trips/:tripId/audit-logs', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const membership = await c.env.DB.prepare(
      `SELECT role FROM trip_members WHERE trip_id = ? AND user_id = ? AND status = 'active'`
    )
      .bind(tripId, auth.user.id)
      .first<{ role: string }>();
    if (!membership) return c.json({ error: '無權存取此行程' }, 403);

    await ensureAuditLogsTable(c.env.DB);
    const rows = await c.env.DB.prepare(
      `SELECT id, actor_user_id, actor_name, action, target_id, summary, created_at
       FROM audit_logs
       WHERE trip_id = ?
       ORDER BY created_at DESC
       LIMIT 30`
    )
      .bind(tripId)
      .all<{
        id: string;
        actor_user_id: string;
        actor_name: string;
        action: string;
        target_id: string | null;
        summary: string;
        created_at: string;
      }>();

    const logs = await Promise.all(
      (rows.results ?? []).map(async (r) => ({
        ...r,
        summary: await decryptField(
          r.summary,
          `audit:${tripId}:${r.id}:summary`,
          c.env
        ).catch(() => r.summary),
      }))
    );

    return c.json({ logs });
  });

  // -------------------------------------------------------------------------
  // Time-Limited Invites (Join Trip & Rebind Passkey for Family/Elders)
  // -------------------------------------------------------------------------
  app.post('/api/trips/:tripId/invites', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);
    if (!requireStepUp(c)) {
      return c.json(
        { error: '產生邀請前請先驗證 Passkey（Face ID / Touch ID）', code: 'STEP_UP_REQUIRED' },
        403
      );
    }

    const tripId = c.req.param('tripId');
    const role = await getTripRole(c.env.DB, tripId, auth.user.id);
    if (role !== 'owner' && role !== 'admin') {
      return c.json({ error: '僅限行程管理員可建立邀請' }, 403);
    }

    const body = await c.req
      .json<{
        purpose?: 'join_trip' | 'rebind_passkey';
        targetUserId?: string;
        role?: 'admin' | 'member';
        expiresInSeconds?: number;
        expiresInMinutes?: number;
        maxUses?: number;
        requiresApproval?: boolean;
      }>()
      .catch(() => ({} as Record<string, never>));

    const purpose =
      body.purpose === 'rebind_passkey' ? 'rebind_passkey' : 'join_trip';
    if (purpose === 'join_trip' && (await isTripJoinPaused(c.env.DB, tripId))) {
      return c.json(
        {
          error: '此帳本已停止加入新成員，請先重新開啟後再產生邀請',
          code: 'TRIP_JOIN_PAUSED',
        },
        403
      );
    }
    if (purpose === 'rebind_passkey' && (await isDeviceBindPaused(c.env.DB))) {
      return c.json(
        {
          error: '系統管理員已暫停新增裝置，目前無法產生換機重綁 QR Code',
          code: 'DEVICE_BIND_PAUSED',
        },
        403
      );
    }
    const inviteRole = body.role === 'admin' ? 'admin' : 'member';
    const expiresInSeconds =
      body.expiresInSeconds !== undefined
        ? Math.min(600, Math.max(15, Math.round(body.expiresInSeconds)))
        : body.expiresInMinutes !== undefined
          ? Math.min(600, Math.max(30, Math.round(body.expiresInMinutes * 60)))
          : 60;
    const maxUses =
      purpose === 'rebind_passkey'
        ? 1
        : Math.min(20, Math.max(1, Math.round(body.maxUses ?? 1)));
    const requiresApproval =
      purpose === 'rebind_passkey' ? 0 : body.requiresApproval === false ? 0 : 1;

    if (purpose === 'rebind_passkey') {
      if (!auth.user.isOwner) {
        return c.json(
          { error: '僅限系統初始管理員可簽發成員換機重綁連結', code: 'GLOBAL_OWNER_ONLY' },
          403
        );
      }
      if (!body.targetUserId) {
        return c.json({ error: '重綁定邀請必須指定成員 targetUserId' }, 400);
      }
      const targetMember = await c.env.DB.prepare(
        `SELECT tm.user_id, u.is_owner
         FROM trip_members tm
         JOIN users u ON u.id = tm.user_id
         WHERE tm.trip_id = ? AND tm.user_id = ?`
      )
        .bind(tripId, body.targetUserId)
        .first<{ user_id: string; is_owner: number }>();
      if (!targetMember) {
        return c.json({ error: '找不到該行程成員' }, 404);
      }
      if (targetMember.is_owner === 1) {
        return c.json(
          { error: '系統初始管理員請使用專屬復原碼或個人裝置綁定', code: 'OWNER_PROTECTED' },
          403
        );
      }
    }

    const now = deps.now();
    const expiresAt = new Date(
      now.getTime() + expiresInSeconds * 1000
    ).toISOString();
    const inviteId = crypto.randomUUID();
    const rawToken = randomBase64Url(32); // 256-bit high entropy
    const tokenHash = await hashSecretToken(
      'invite',
      rawToken,
      c.env,
      c.req.url
    );

    await c.env.DB.prepare(
      `INSERT INTO trip_invites (
         id, trip_id, token_hash, purpose, target_user_id, role,
         max_uses, used_count, requires_approval, expires_at, created_by, created_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
    )
      .bind(
        inviteId,
        tripId,
        tokenHash,
        purpose,
        purpose === 'rebind_passkey' ? body.targetUserId! : null,
        inviteRole,
        maxUses,
        requiresApproval,
        expiresAt,
        auth.user.id,
        now.toISOString()
      )
      .run();

    const { origin } = resolveRpConfig(getExternalRequestUrl(c), c.env);
    const gateKey = c.env.ACCESS_GATE_KEY?.trim();
    const gateParam = gateKey ? `&gate=${encodeURIComponent(gateKey)}` : '';
    return c.json({
      inviteId,
      purpose,
      expiresAt,
      expiresInSeconds,
      maxUses,
      requiresApproval: requiresApproval === 1,
      inviteToken: rawToken,
      inviteUrl: `${origin}/invite?token=${encodeURIComponent(rawToken)}${gateParam}`,
    });
  });

  app.get('/api/trips/:tripId/invites', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const role = await getTripRole(c.env.DB, tripId, auth.user.id);
    if (role !== 'owner' && role !== 'admin') {
      return c.json({ error: '僅限行程管理員可檢視邀請紀錄' }, 403);
    }

    const rows = await c.env.DB.prepare(
      `SELECT id, purpose, target_user_id, role, max_uses, used_count,
              requires_approval, expires_at, revoked_at, created_at
       FROM trip_invites
       WHERE trip_id = ?
       ORDER BY created_at DESC`
    )
      .bind(tripId)
      .all();

    return c.json({ invites: rows.results });
  });

  app.post('/api/trips/:tripId/invites/:inviteId/revoke', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);
    if (!requireStepUp(c)) {
      return c.json(
        { error: '撤銷邀請前請先驗證 Passkey（Face ID / Touch ID）', code: 'STEP_UP_REQUIRED' },
        403
      );
    }

    const tripId = c.req.param('tripId');
    const inviteId = c.req.param('inviteId');
    const role = await getTripRole(c.env.DB, tripId, auth.user.id);
    if (role !== 'owner' && role !== 'admin') {
      return c.json({ error: '僅限行程管理員可撤銷邀請' }, 403);
    }

    const res = await c.env.DB.prepare(
      `UPDATE trip_invites SET revoked_at = ?
       WHERE id = ? AND trip_id = ? AND revoked_at IS NULL`
    )
      .bind(deps.now().toISOString(), inviteId, tripId)
      .run();

    if ((res.meta.changes ?? 0) !== 1) {
      return c.json({ error: '邀請不存在或已撤銷' }, 404);
    }
    return c.json({ ok: true });
  });

  // Public invite preview (strictly minimal info; never leaks members or expenses)
  app.get('/api/invites/preview', async (c) => {
    const now = deps.now();
    const ipHash = await getClientIpHash(c);
    const rl = await checkRateLimit(
      c.env.DB,
      `invite_preview:${ipHash}`,
      20,
      60,
      now
    );
    if (!rl.allowed) {
      return c.json({ error: '查詢過於頻繁，請稍後再試' }, 429);
    }

    const token = c.req.query('token')?.trim();
    if (!token) {
      return c.json({ valid: false, error: '缺少邀請碼' }, 400);
    }

    const tokenHash = await hashSecretToken('invite', token, c.env, c.req.url);
    let row = await c.env.DB.prepare(
      `SELECT i.id, i.trip_id, i.purpose, i.target_user_id, i.max_uses, i.used_count,
              i.requires_approval, i.expires_at, i.revoked_at, t.name AS trip_name
       FROM trip_invites i
       JOIN trips t ON t.id = i.trip_id
       WHERE i.token_hash = ?`
    )
      .bind(tokenHash)
      .first<{
        id: string;
        trip_id: string;
        purpose: 'join_trip' | 'rebind_passkey';
        target_user_id: string | null;
        max_uses: number;
        used_count: number;
        requires_approval: number;
        expires_at: string;
        revoked_at: string | null;
        trip_name: string;
      }>();
    if (!row) {
      await ensureDeviceBindLinksTable(c.env.DB);
      const devLink = await c.env.DB.prepare(
        `SELECT id, user_id, expires_at, used_at, revoked_at
         FROM device_bind_links
         WHERE token_hash = ?`
      )
        .bind(tokenHash)
        .first<{
          id: string;
          user_id: string;
          expires_at: string;
          used_at: string | null;
          revoked_at: string | null;
        }>();
      if (devLink) {
        row = {
          id: devLink.id,
          trip_id: '',
          purpose: 'rebind_passkey',
          target_user_id: devLink.user_id,
          max_uses: 1,
          used_count: devLink.used_at ? 1 : 0,
          requires_approval: 0,
          expires_at: devLink.expires_at,
          revoked_at: devLink.revoked_at,
          trip_name: '個人帳號裝置綁定',
        };
      }
    }

    const nowIso = now.toISOString();
    if (
      !row ||
      row.revoked_at !== null ||
      row.expires_at <= nowIso ||
      row.used_count >= row.max_uses
    ) {
      return c.json(
        { valid: false, error: '邀請連結無效、已過期或已達使用上限' },
        410
      );
    }
    if (row.purpose === 'join_trip' && (await isTripJoinPaused(c.env.DB, row.trip_id))) {
      return c.json(
        {
          valid: false,
          error: '此帳本已停止加入新成員',
          code: 'TRIP_JOIN_PAUSED',
        },
        403
      );
    }
    if (row.purpose === 'rebind_passkey' && (await isDeviceBindPaused(c.env.DB))) {
      return c.json(
        {
          valid: false,
          error: '系統管理員目前已暫停新增裝置',
          code: 'DEVICE_BIND_PAUSED',
        },
        403
      );
    }

    let existingPlatforms: Array<'apple' | 'android' | 'windows' | 'other'> | undefined;
    if (row.purpose === 'rebind_passkey' && row.target_user_id) {
      const creds = await c.env.DB.prepare(
        `SELECT device_label FROM webauthn_credentials
         WHERE user_id = ? AND revoked_at IS NULL`
      )
        .bind(row.target_user_id)
        .all<{ device_label: string | null }>();
      const platformSet = new Set<'apple' | 'android' | 'windows' | 'other'>();
      for (const cred of creds.results) {
        const label = cred.device_label || '';
        if (/apple\s*icloud|iphone|ipad|ipod|ios|mac|safari|apple/i.test(label)) {
          platformSet.add('apple');
        } else if (
          /google\s*密碼管理|android|galaxy|pixel|xperia|zenfone|rog phone|redmi|xiaomi|oppo|vivo|poco|nothing|chromebook|cros/i.test(
            label
          )
        ) {
          platformSet.add('android');
        } else if (/windows/i.test(label)) {
          platformSet.add('windows');
        } else {
          platformSet.add('other');
        }
      }
      existingPlatforms = Array.from(platformSet);
    }

    return c.json({
      valid: true,
      purpose: row.purpose,
      tripName: row.trip_name,
      expiresAt: row.expires_at,
      requiresApproval: row.requires_approval === 1,
      ...(existingPlatforms ? { existingPlatforms } : {}),
    });
  });

  app.post('/api/invites/redeem/options', async (c) => {
    const now = deps.now();
    const nowIso = now.toISOString();
    const ipHash = await getClientIpHash(c);
    const rl = await checkRateLimit(
      c.env.DB,
      `invite_redeem:${ipHash}`,
      15,
      60,
      now
    );
    if (!rl.allowed) {
      return c.json({ error: '嘗試過於頻繁，請稍後再試' }, 429);
    }

    const body = await c.req
      .json<{ token?: string; displayName?: string; avatar?: string }>()
      .catch(() => ({ token: undefined, displayName: undefined, avatar: undefined }));
    const token = body.token?.trim();
    const avatar = sanitizeAvatarValue(body.avatar) ?? '';
    if (!token) return c.json({ error: '缺少邀請碼' }, 400);

    const tokenHash = await hashSecretToken('invite', token, c.env, c.req.url);
    let inviteSource: 'trip_invites' | 'device_bind_links' = 'trip_invites';
    let invite = await c.env.DB.prepare(
      `SELECT id, trip_id, purpose, target_user_id, role, max_uses, used_count,
              requires_approval, expires_at, revoked_at
       FROM trip_invites
       WHERE token_hash = ?`
    )
      .bind(tokenHash)
      .first<{
        id: string;
        trip_id: string;
        purpose: 'join_trip' | 'rebind_passkey';
        target_user_id: string | null;
        role: 'admin' | 'member';
        max_uses: number;
        used_count: number;
        requires_approval: number;
        expires_at: string;
        revoked_at: string | null;
      }>();
    if (!invite) {
      await ensureDeviceBindLinksTable(c.env.DB);
      const devLink = await c.env.DB.prepare(
        `SELECT id, user_id, expires_at, used_at, revoked_at
         FROM device_bind_links
         WHERE token_hash = ?`
      )
        .bind(tokenHash)
        .first<{
          id: string;
          user_id: string;
          expires_at: string;
          used_at: string | null;
          revoked_at: string | null;
        }>();
      if (devLink) {
        inviteSource = 'device_bind_links';
        invite = {
          id: devLink.id,
          trip_id: '',
          purpose: 'rebind_passkey',
          target_user_id: devLink.user_id,
          role: 'member',
          max_uses: 1,
          used_count: devLink.used_at ? 1 : 0,
          requires_approval: 0,
          expires_at: devLink.expires_at,
          revoked_at: devLink.revoked_at,
        };
      }
    }

    if (
      !invite ||
      invite.revoked_at !== null ||
      invite.expires_at <= nowIso ||
      invite.used_count >= invite.max_uses
    ) {
      return c.json({ error: '邀請連結無效、已過期或名額已滿' }, 410);
    }
    if (invite.purpose === 'join_trip') {
      if (await isTripJoinPaused(c.env.DB, invite.trip_id)) {
        return c.json(
          {
            error: '此帳本已停止加入新成員',
            code: 'TRIP_JOIN_PAUSED',
          },
          403
        );
      }
      if (await isJoinChannelPaused(c.env.DB)) {
        return c.json(
          {
            error: '系統管理員已暫停新帳號註冊',
            code: 'JOIN_CHANNEL_PAUSED',
          },
          403
        );
      }
    }
    if (invite.purpose === 'rebind_passkey' && (await isDeviceBindPaused(c.env.DB))) {
      return c.json(
        {
          error: '系統管理員目前已暫停新增裝置',
          code: 'DEVICE_BIND_PAUSED',
        },
        403
      );
    }

    const { rpID, rpName } = resolveRpConfig(getExternalRequestUrl(c), c.env);

    let userIdForWebAuthn: string;
    let displayName: string;
    let excludeIds: string[] = [];

    if (invite.purpose === 'rebind_passkey') {
      if (!invite.target_user_id) {
        return c.json({ error: '重綁定邀請設定異常' }, 400);
      }
      const targetUser = await c.env.DB.prepare(
        `SELECT id, display_name FROM users WHERE id = ?`
      )
        .bind(invite.target_user_id)
        .first<{ id: string; display_name: string }>();
      if (!targetUser) {
        return c.json({ error: '找不到目標成員' }, 404);
      }
      userIdForWebAuthn = targetUser.id;
      displayName = targetUser.display_name;
      const existingCreds = await c.env.DB.prepare(
        `SELECT id FROM webauthn_credentials WHERE user_id = ? AND revoked_at IS NULL`
      )
        .bind(targetUser.id)
        .all<{ id: string }>();
      excludeIds = existingCreds.results.map((r) => r.id);
    } else {
      displayName = (body.displayName || '').trim().slice(0, 32);
      if (!displayName) {
        return c.json({ error: '請輸入你在行程中的暱稱（例如：爸爸、妹妹）' }, 400);
      }
      if (await hasDuplicateTripMemberName(c.env.DB, invite.trip_id, displayName)) {
        return c.json(
          {
            error: `這個帳本裡已經有「${displayName}」了，請換一個不重複的稱呼`,
            code: 'DUPLICATE_MEMBER_NAME',
          },
          409
        );
      }
      userIdForWebAuthn = crypto.randomUUID();
    }

    const options = await deps.webauthn.generateRegistrationOptions({
      rpName,
      rpID,
      userIdBytes: utf8ToArrayBufferBytes(userIdForWebAuthn),
      userName: `${displayName}-${userIdForWebAuthn.slice(0, 6)}@family-trip.local`,
      userDisplayName: displayName,
      excludeCredentialIds: excludeIds,
    });

    const challengeId = crypto.randomUUID();
    const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS).toISOString();

    await c.env.DB.prepare(
      `INSERT INTO webauthn_challenges (id, challenge, purpose, user_id, invite_id, payload_json, expires_at, created_at)
       VALUES (?, ?, 'invite_register', ?, ?, ?, ?, ?)`
    )
      .bind(
        challengeId,
        options.challenge,
        invite.purpose === 'rebind_passkey' ? userIdForWebAuthn : null,
        invite.id,
        JSON.stringify({
          pendingUserId: userIdForWebAuthn,
          displayName,
          avatar,
          invitePurpose: invite.purpose,
          inviteSource,
        }),
        expiresAt,
        nowIso
      )
      .run();

    return c.json({ challengeId, options });
  });

  app.post('/api/invites/redeem/verify', async (c) => {
    const now = deps.now();
    const nowIso = now.toISOString();
    const body = await c.req.json<{
      challengeId?: string;
      deviceLabel?: string;
      response?: RegistrationResponseJSON;
    }>();

    if (!body.challengeId || !body.response) {
      return c.json({ error: '缺少邀請驗證參數' }, 400);
    }

    const challengeRow = await consumeChallenge(
      c.env.DB,
      body.challengeId,
      'invite_register',
      nowIso
    );
    if (!challengeRow || !challengeRow.invite_id || !challengeRow.payload_json) {
      return c.json({ error: '註冊挑戰已過期或已使用' }, 400);
    }

    const parsedPayload = JSON.parse(challengeRow.payload_json) as {
      pendingUserId: string;
      displayName: string;
      avatar?: string;
      invitePurpose: 'join_trip' | 'rebind_passkey';
      inviteSource?: 'trip_invites' | 'device_bind_links';
    };
    const isStandaloneDeviceLink =
      parsedPayload.inviteSource === 'device_bind_links';
    let invite: {
      id: string;
      trip_id: string;
      purpose: 'join_trip' | 'rebind_passkey';
      target_user_id: string | null;
      role: 'admin' | 'member';
      max_uses: number;
      used_count: number;
      requires_approval: number;
      expires_at: string;
      revoked_at: string | null;
    } | null = null;
    if (isStandaloneDeviceLink) {
      await ensureDeviceBindLinksTable(c.env.DB);
      const devLink = await c.env.DB.prepare(
        `SELECT id, user_id, expires_at, used_at, revoked_at
         FROM device_bind_links
         WHERE id = ?`
      )
        .bind(challengeRow.invite_id)
        .first<{
          id: string;
          user_id: string;
          expires_at: string;
          used_at: string | null;
          revoked_at: string | null;
        }>();
      if (devLink) {
        invite = {
          id: devLink.id,
          trip_id: '',
          purpose: 'rebind_passkey',
          target_user_id: devLink.user_id,
          role: 'member',
          max_uses: 1,
          used_count: devLink.used_at ? 1 : 0,
          requires_approval: 0,
          expires_at: devLink.expires_at,
          revoked_at: devLink.revoked_at,
        };
      }
    } else {
      invite = await c.env.DB.prepare(
        `SELECT id, trip_id, purpose, target_user_id, role, max_uses, used_count,
                requires_approval, expires_at, revoked_at
         FROM trip_invites
         WHERE id = ?`
      )
        .bind(challengeRow.invite_id)
        .first<{
          id: string;
          trip_id: string;
          purpose: 'join_trip' | 'rebind_passkey';
          target_user_id: string | null;
          role: 'admin' | 'member';
          max_uses: number;
          used_count: number;
          requires_approval: number;
          expires_at: string;
          revoked_at: string | null;
        }>();
    }

    if (!invite) {
      return c.json({ error: '找不到對應邀請' }, 404);
    }
    if (invite.purpose === 'join_trip') {
      if (await isTripJoinPaused(c.env.DB, invite.trip_id)) {
        return c.json(
          {
            error: '此帳本已停止加入新成員',
            code: 'TRIP_JOIN_PAUSED',
          },
          403
        );
      }
      if (await isJoinChannelPaused(c.env.DB)) {
        return c.json(
          {
            error: '系統管理員已暫停新帳號註冊',
            code: 'JOIN_CHANNEL_PAUSED',
          },
          403
        );
      }
    }
    if (invite.purpose === 'rebind_passkey' && (await isDeviceBindPaused(c.env.DB))) {
      return c.json(
        {
          error: '系統管理員目前已暫停新增裝置',
          code: 'DEVICE_BIND_PAUSED',
        },
        403
      );
    }

    const { rpID, origin } = resolveRpConfig(getExternalRequestUrl(c), c.env);
    let verification;
    try {
      verification = await deps.webauthn.verifyRegistrationResponse({
        response: body.response,
        expectedChallenge: challengeRow.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Passkey 驗證失敗' },
        400
      );
    }

    if (!verification.verified || !verification.credential) {
      return c.json({ error: 'Passkey 驗證未通過' }, 400);
    }

    const payload = parsedPayload;
    const redeemBodyExtra = body as {
      platformLabel?: string;
      platform?: 'apple' | 'android' | 'windows' | 'other';
    };
    const deviceLabel =
      stripDeviceBrowserSuffix(body.deviceLabel) || 'iPhone';
    const platformLabel = resolvePasskeyPlatformLabel(
      redeemBodyExtra.platformLabel,
      redeemBodyExtra.platform,
      body.deviceLabel || 'iPhone Safari'
    );

    // Pre-validate device limit / duplicate member name BEFORE consuming one-time invite quota ([L-02], [C-01])
    if (invite.purpose === 'rebind_passkey') {
      const targetUserId = invite.target_user_id!;
      if (!isStandaloneDeviceLink) {
        const targetOwnerRow = await c.env.DB.prepare(
          `SELECT is_owner FROM users WHERE id = ?`
        )
          .bind(targetUserId)
          .first<{ is_owner: number }>();
        if (targetOwnerRow?.is_owner === 1) {
          return c.json(
            { error: '系統初始管理員無法透過帳本邀請重綁', code: 'OWNER_PROTECTED' },
            403
          );
        }
      }
      const activeCountRow = await c.env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM webauthn_credentials
         WHERE user_id = ? AND revoked_at IS NULL`
      )
        .bind(targetUserId)
        .first<{ cnt: number }>();
      if ((activeCountRow?.cnt ?? 0) >= MAX_ACTIVE_DEVICES_PER_USER) {
        return c.json(
          {
            error: `此帳號已達 ${MAX_ACTIVE_DEVICES_PER_USER} 個 Passkey 平台上限，請先撤銷舊平台後再新增`,
            code: 'DEVICE_LIMIT_REACHED',
          },
          400
        );
      }
    } else if (
      await hasDuplicateTripMemberName(
        c.env.DB,
        invite.trip_id,
        payload.displayName
      )
    ) {
      return c.json(
        {
          error: `這個帳本裡已經有「${payload.displayName}」了，請換一個不重複的稱呼`,
          code: 'DUPLICATE_MEMBER_NAME',
        },
        409
      );
    }

    // Atomic quota/expiry/revocation enforcement (prevents race condition)
    const consumeInvite = isStandaloneDeviceLink
      ? await c.env.DB.prepare(
          `UPDATE device_bind_links
           SET used_at = ?
           WHERE id = ?
             AND revoked_at IS NULL
             AND used_at IS NULL
             AND expires_at > ?`
        )
          .bind(nowIso, invite.id, nowIso)
          .run()
      : await c.env.DB.prepare(
          `UPDATE trip_invites
           SET used_count = used_count + 1
           WHERE id = ?
             AND revoked_at IS NULL
             AND expires_at > ?
             AND used_count < max_uses`
        )
          .bind(invite.id, nowIso)
          .run();

    if ((consumeInvite.meta.changes ?? 0) !== 1) {
      return c.json(
        { error: '邀請連結已過期、已撤銷或名額已滿', code: 'INVITE_EXHAUSTED' },
        409
      );
    }

    if (invite.purpose === 'rebind_passkey') {
      const targetUserId = invite.target_user_id!;
      await c.env.DB.prepare(
        `INSERT INTO webauthn_credentials (id, user_id, public_key, counter, transports_json, device_label, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          verification.credential.id,
          targetUserId,
          bytesToBase64Url(verification.credential.publicKey),
          verification.credential.counter,
          JSON.stringify(verification.credential.transports),
          platformLabel,
          nowIso
        )
        .run();

      await c.env.DB.prepare(
        `UPDATE users SET status = 'active' WHERE id = ? AND status != 'disabled'`
      )
        .bind(targetUserId)
        .run();

      const createdSession = await createSession(c.env.DB, c.env, c.req.url, {
        userId: targetUserId,
        deviceLabel,
        credentialId: verification.credential.id,
        now,
        withStepUp: true,
      });
      c.header(
        'Set-Cookie',
        buildSessionCookieHeader(
          getExternalRequestUrl(c),
          createdSession.rawToken,
          SESSION_TTL_SECONDS
        )
      );

      return c.json({
        verified: true,
        status: 'active',
        rebound: true,
        userId: targetUserId,
      });
    }

    const memberStatus =
      invite.requires_approval === 1 ? 'pending_approval' : 'active';
    const userId = payload.pendingUserId;

    await ensureUserAvatarColumn(c.env.DB);
    await c.env.DB.prepare(
      `INSERT INTO users (id, display_name, avatar, is_owner, status, created_at)
       VALUES (?, ?, ?, 0, ?, ?)`
    )
      .bind(userId, payload.displayName, payload.avatar ?? '', memberStatus, nowIso)
      .run();

    await c.env.DB.prepare(
      `INSERT INTO webauthn_credentials (id, user_id, public_key, counter, transports_json, device_label, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        verification.credential.id,
        userId,
        bytesToBase64Url(verification.credential.publicKey),
        verification.credential.counter,
        JSON.stringify(verification.credential.transports),
        platformLabel,
        nowIso
      )
      .run();

    await c.env.DB.prepare(
      `INSERT INTO trip_members (trip_id, user_id, role, status, joined_at)
       VALUES (?, ?, ?, ?, ?)`
    )
      .bind(invite.trip_id, userId, invite.role, memberStatus, nowIso)
      .run();

    await dispatchMemberJoinPushNotification(c, {
      tripId: invite.trip_id,
      actorUserId: userId,
      actorName: payload.displayName,
      memberStatus,
    });

    let approvalPollToken: string | undefined;
    if (memberStatus === 'active') {
      const createdSession = await createSession(c.env.DB, c.env, c.req.url, {
        userId,
        deviceLabel,
        credentialId: verification.credential.id,
        now,
        withStepUp: true,
      });
      c.header(
        'Set-Cookie',
        buildSessionCookieHeader(
          getExternalRequestUrl(c),
          createdSession.rawToken,
          SESSION_TTL_SECONDS
        )
      );
    } else {
      // Issue a 15-minute one-time poll token so the joining device auto-enters Home right after Owner approves
      approvalPollToken = randomBase64Url(32);
      const pollHash = `aw:${await hashSecretToken(
        'invite',
        `approval:${approvalPollToken}`,
        c.env,
        getExternalRequestUrl(c)
      )}`;
      const pollExpiresAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString();
      await c.env.DB.prepare(
        `INSERT INTO webauthn_challenges (id, challenge, purpose, user_id, payload_json, expires_at, created_at)
         VALUES (?, ?, 'invite_register', ?, ?, ?, ?)`
      )
        .bind(
          crypto.randomUUID(),
          pollHash,
          userId,
          JSON.stringify({
            kind: 'approval_wait',
            deviceLabel,
            credentialId: verification.credential.id,
          }),
          pollExpiresAt,
          nowIso
        )
        .run();
    }

    return c.json({
      verified: true,
      status: memberStatus,
      user: { id: userId, displayName: payload.displayName },
      ...(approvalPollToken ? { approvalPollToken } : {}),
    });
  });

  // Auto-exchange one-time approval poll token into HttpOnly session the moment Owner clicks Approve
  app.post('/api/invites/approval-status', async (c) => {
    const now = deps.now();
    const nowIso = now.toISOString();
    const ipHash = await getClientIpHash(c);
    const rl = await checkRateLimit(
      c.env.DB,
      `approval_poll:${ipHash}`,
      60,
      60,
      now
    );
    if (!rl.allowed) {
      return c.json({ error: '查詢過於頻繁，請稍候再試' }, 429);
    }
    const body = await c.req
      .json<{ approvalPollToken?: string }>()
      .catch(() => ({ approvalPollToken: undefined }));
    const rawToken = body.approvalPollToken?.trim();
    if (!rawToken) {
      return c.json({ error: '缺少等待驗證憑證' }, 400);
    }
    const reqUrl = getExternalRequestUrl(c);
    const pollHash = `aw:${await hashSecretToken(
      'invite',
      `approval:${rawToken}`,
      c.env,
      reqUrl
    )}`;
    const row = await c.env.DB.prepare(
      `SELECT id, user_id, payload_json, expires_at, used_at
       FROM webauthn_challenges
       WHERE challenge = ? AND purpose = 'invite_register'`
    )
      .bind(pollHash)
      .first<{
        id: string;
        user_id: string | null;
        payload_json: string | null;
        expires_at: string;
        used_at: string | null;
      }>();

    if (!row || !row.user_id || row.used_at !== null || row.expires_at <= nowIso) {
      return c.json({ status: 'expired' }, 410);
    }

    const userRow = await c.env.DB.prepare(
      `SELECT id, display_name, status FROM users WHERE id = ?`
    )
      .bind(row.user_id)
      .first<{ id: string; display_name: string; status: string }>();

    if (!userRow) {
      return c.json({ status: 'expired' }, 410);
    }
    if (userRow.status === 'pending_approval') {
      return c.json({ status: 'pending_approval' });
    }
    if (userRow.status !== 'active') {
      return c.json({ status: 'revoked' }, 403);
    }

    // Atomically consume poll token and mint session cookie so the member lands straight in Home!
    const consumed = await c.env.DB.prepare(
      `UPDATE webauthn_challenges SET used_at = ? WHERE id = ? AND used_at IS NULL`
    )
      .bind(nowIso, row.id)
      .run();
    if ((consumed.meta.changes ?? 0) !== 1) {
      return c.json({ status: 'expired' }, 410);
    }

    let deviceLabel = 'iPhone';
    let credentialId: string | null = null;
    try {
      const p = JSON.parse(row.payload_json || '{}') as {
        deviceLabel?: string;
        credentialId?: string;
      };
      if (p.deviceLabel) {
        deviceLabel = stripDeviceBrowserSuffix(p.deviceLabel) || 'iPhone';
      }
      if (typeof p.credentialId === 'string' && p.credentialId) {
        credentialId = p.credentialId;
      }
    } catch {
      // ignore
    }

    const createdSession = await createSession(c.env.DB, c.env, reqUrl, {
      userId: userRow.id,
      deviceLabel,
      credentialId,
      now,
      withStepUp: true,
    });
    c.header(
      'Set-Cookie',
      buildSessionCookieHeader(
        reqUrl,
        createdSession.rawToken,
        SESSION_TTL_SECONDS
      )
    );
    return c.json({
      status: 'approved',
      user: { id: userRow.id, displayName: userRow.display_name },
    });
  });

  // Authenticated existing member joins another room by scanning its QR code
  app.post('/api/invites/join-existing', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    const now = deps.now();
    const nowIso = now.toISOString();
    const rl = await checkRateLimit(
      c.env.DB,
      `invite_join_existing:${auth.user.id}`,
      15,
      60,
      now
    );
    if (!rl.allowed) {
      return c.json({ error: '嘗試過於頻繁，請稍後再試' }, 429);
    }

    const body = await c.req
      .json<{ token?: string }>()
      .catch(() => ({ token: undefined }));
    const token = body.token?.trim();
    if (!token) return c.json({ error: '缺少帳本邀請碼' }, 400);

    const tokenHash = await hashSecretToken('invite', token, c.env, c.req.url);
    const invite = await c.env.DB.prepare(
      `SELECT i.id, i.trip_id, i.purpose, i.role, i.max_uses, i.used_count,
              i.requires_approval, i.expires_at, i.revoked_at, t.name AS trip_name
       FROM trip_invites i
       JOIN trips t ON t.id = i.trip_id
       WHERE i.token_hash = ?`
    )
      .bind(tokenHash)
      .first<{
        id: string;
        trip_id: string;
        purpose: 'join_trip' | 'rebind_passkey';
        role: 'admin' | 'member';
        max_uses: number;
        used_count: number;
        requires_approval: number;
        expires_at: string;
        revoked_at: string | null;
        trip_name: string;
      }>();

    if (
      !invite ||
      invite.purpose !== 'join_trip' ||
      invite.revoked_at !== null ||
      invite.expires_at <= nowIso ||
      invite.used_count >= invite.max_uses
    ) {
      return c.json({ error: '帳本 QR Code 無效、已過期或名額已滿' }, 410);
    }
    if (await isTripJoinPaused(c.env.DB, invite.trip_id)) {
      return c.json(
        {
          error: '此帳本已停止加入新成員',
          code: 'TRIP_JOIN_PAUSED',
        },
        403
      );
    }

    const existingMember = await c.env.DB.prepare(
      `SELECT status FROM trip_members WHERE trip_id = ? AND user_id = ?`
    )
      .bind(invite.trip_id, auth.user.id)
      .first<{ status: string }>();

    if (existingMember?.status === 'active') {
      return c.json({
        ok: true,
        alreadyMember: true,
        status: 'active',
        tripId: invite.trip_id,
        tripName: invite.trip_name,
      });
    }

    if (
      await hasDuplicateTripMemberName(
        c.env.DB,
        invite.trip_id,
        auth.user.displayName,
        auth.user.id
      )
    ) {
      return c.json(
        {
          error: `「${invite.trip_name}」裡已有叫「${auth.user.displayName}」的成員，請先到個人設定改名後再加入`,
          code: 'DUPLICATE_MEMBER_NAME',
        },
        409
      );
    }

    const consumeInvite = await c.env.DB.prepare(
      `UPDATE trip_invites
       SET used_count = used_count + 1
       WHERE id = ?
         AND revoked_at IS NULL
         AND expires_at > ?
         AND used_count < max_uses`
    )
      .bind(invite.id, nowIso)
      .run();

    if ((consumeInvite.meta.changes ?? 0) !== 1) {
      return c.json(
        { error: '帳本 QR Code 已過期或名額已滿', code: 'INVITE_EXHAUSTED' },
        409
      );
    }

    const memberStatus =
      invite.requires_approval === 1 ? 'pending_approval' : 'active';

    if (existingMember) {
      await c.env.DB.prepare(
        `UPDATE trip_members SET role = ?, status = ?, joined_at = ?
         WHERE trip_id = ? AND user_id = ?`
      )
        .bind(invite.role, memberStatus, nowIso, invite.trip_id, auth.user.id)
        .run();
    } else {
      await c.env.DB.prepare(
        `INSERT INTO trip_members (trip_id, user_id, role, status, joined_at)
         VALUES (?, ?, ?, ?, ?)`
      )
        .bind(invite.trip_id, auth.user.id, invite.role, memberStatus, nowIso)
        .run();
    }

    await dispatchMemberJoinPushNotification(c, {
      tripId: invite.trip_id,
      actorUserId: auth.user.id,
      actorName: auth.user.displayName,
      memberStatus,
      tripName: invite.trip_name,
    });

    return c.json({
      ok: true,
      alreadyMember: false,
      status: memberStatus,
      tripId: invite.trip_id,
      tripName: invite.trip_name,
    });
  });

  // -------------------------------------------------------------------------
  // Trips & Member Administration (Strict Trip Isolation + Approval/Revoke)
  // -------------------------------------------------------------------------
  app.get('/api/trips', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    await ensureTripContextColumns(c.env.DB);
    for (const ddl of [
      `ALTER TABLE trips ADD COLUMN lock_fx_rate INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE trips ADD COLUMN fx_rate_mode TEXT NOT NULL DEFAULT 'fixed'`,
      `ALTER TABLE trip_members ADD COLUMN personal_fx_rate REAL`,
      `ALTER TABLE trip_members ADD COLUMN personal_fx_rate_mode TEXT`,
      `ALTER TABLE trip_members ADD COLUMN personal_fx_fee_bps INTEGER`,
      `ALTER TABLE trip_members ADD COLUMN personal_cashback_bps INTEGER`,
      `ALTER TABLE trip_members ADD COLUMN personal_cashback_shared INTEGER`,
    ]) {
      try {
        await c.env.DB.prepare(ddl).run();
      } catch {
        // column already exists
      }
    }
    const rows = await c.env.DB.prepare(
      `SELECT t.id, t.name, t.target_language, t.destination, t.home_country,
              t.base_currency, t.default_foreign_currency, t.default_fx_rate,
              t.default_fx_fee_bps, t.default_cashback_bps,
              t.default_cashback_shared, t.default_tax_refund_bps,
              t.custom_categories_json, t.custom_phrases_json,
              t.ai_models_json, t.join_paused, t.start_date,
              COALESCE(t.lock_fx_rate, 0) AS lock_fx_rate,
              COALESCE(t.fx_rate_mode, 'fixed') AS fx_rate_mode, tm.role,
              tm.personal_fx_rate, tm.personal_fx_rate_mode, tm.personal_fx_fee_bps, tm.personal_cashback_bps,
              tm.personal_cashback_shared
       FROM trips t
       JOIN trip_members tm ON tm.trip_id = t.id
       WHERE tm.user_id = ? AND tm.status = 'active'
       ORDER BY t.created_at DESC`
    )
      .bind(auth.user.id)
      .all<{
        id: string;
        name: string;
        target_language: 'ja' | 'ko' | 'en' | 'other';
        destination: string;
        home_country: string;
        base_currency: string;
        default_foreign_currency: string;
        default_fx_rate: number;
        default_fx_fee_bps: number;
        default_cashback_bps: number;
        default_cashback_shared: number;
        default_tax_refund_bps: number;
        custom_categories_json: string;
        custom_phrases_json: string;
        ai_models_json: string;
        join_paused: number;
        start_date: string | null;
        lock_fx_rate: number;
        fx_rate_mode: string;
        role: 'owner' | 'admin' | 'member';
        personal_fx_rate: number | null;
        personal_fx_rate_mode: string | null;
        personal_fx_fee_bps: number | null;
        personal_cashback_bps: number | null;
        personal_cashback_shared: number | null;
      }>();

    const defaultModel = c.env.GEMINI_MODEL || 'gemini-helium';
    const nowIso = deps.now().toISOString();
    const trips = await Promise.all(
      rows.results.map(async (r) => {
        let customCategories: string[] = [];
        let customPhrases: unknown[] = [];
        let rawAiModels: Record<string, unknown> = {};
        try {
          customCategories = JSON.parse(r.custom_categories_json) as string[];
        } catch {
          customCategories = [
            '餐飲',
            '交通',
            '住宿',
            '購物藥妝',
            '門票體驗',
            '伴手禮',
            '其他',
          ];
        }
        try {
          const decryptedPhrases = await decryptField(
            r.custom_phrases_json,
            `trip:${r.id}:custom_phrases`,
            c.env,
            c.req.url
          );
          customPhrases = JSON.parse(decryptedPhrases) as unknown[];
        } catch {
          customPhrases = [];
        }
        if (r.role === 'owner') {
          try {
            rawAiModels = JSON.parse(
              r.ai_models_json || '{}'
            ) as Record<string, unknown>;
          } catch {
            rawAiModels = {};
          }
        }
        const aiStatus = await getUserAiStatus(
          c.env.DB,
          auth.user.id,
          r.ai_models_json,
          c.env.GEMINI_MODEL,
          nowIso
        );
        return {
          id: r.id,
          name: r.name,
          targetLanguage: r.target_language,
          destination: r.destination ?? '',
          homeCountry: r.home_country || '台灣',
          baseCurrency: r.base_currency,
          defaultForeignCurrency: r.default_foreign_currency,
          defaultFxRate: r.default_fx_rate,
          defaultFxFeeBps: r.default_fx_fee_bps,
          defaultCashbackBps: r.default_cashback_bps,
          lockFxRate: r.lock_fx_rate === 1,
          fxRateMode: r.fx_rate_mode === 'live' ? 'live' : 'fixed',
          myFxRate: r.personal_fx_rate ?? null,
          myFxRateMode:
            r.personal_fx_rate_mode === 'live'
              ? 'live'
              : r.personal_fx_rate_mode === 'fixed'
                ? 'fixed'
                : null,
          myFxFeeBps: r.personal_fx_fee_bps ?? null,
          myCashbackBps: r.personal_cashback_bps ?? null,
          myCashbackShared:
            r.personal_cashback_shared === null ||
            r.personal_cashback_shared === undefined
              ? null
              : r.personal_cashback_shared === 1,
          defaultCashbackShared: r.default_cashback_shared === 1,
          defaultTaxRefundBps: r.default_tax_refund_bps,
          customCategories,
          customPhrases,
          joinPaused: r.join_paused === 1,
          startDate: r.start_date ?? null,
          aiStatus,
          ...(r.role === 'owner'
            ? {
                aiModels: {
                  chat: (typeof rawAiModels.chat === 'string' && rawAiModels.chat) || defaultModel,
                  translate: (typeof rawAiModels.translate === 'string' && rawAiModels.translate) || defaultModel,
                  voice: (typeof rawAiModels.voice === 'string' && rawAiModels.voice) || defaultModel,
                  parseText: (typeof rawAiModels.parseText === 'string' && rawAiModels.parseText) || defaultModel,
                  parseImage: (typeof rawAiModels.parseImage === 'string' && rawAiModels.parseImage) || defaultModel,
                  thinkingLevel:
                    rawAiModels.thinkingLevel === 'low' ||
                    rawAiModels.thinkingLevel === 'medium' ||
                    rawAiModels.thinkingLevel === 'high'
                      ? rawAiModels.thinkingLevel
                      : 'off',
                  applyToTrip: rawAiModels.applyToTrip !== false,
                },
              }
            : {}),
          role: r.role,
        };
      })
    );

    return c.json({ trips });
  });

  // Per-Trip Join Channel Pause (Trip Owner / Admin)
  app.patch('/api/trips/:tripId/join-paused', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);
    if (!requireStepUp(c)) {
      return c.json(
        { error: '切換帳本加人設定前請先驗證 Passkey', code: 'STEP_UP_REQUIRED' },
        403
      );
    }

    const tripId = c.req.param('tripId');
    const role = await getTripRole(c.env.DB, tripId, auth.user.id);
    if (role !== 'owner' && role !== 'admin') {
      return c.json({ error: '僅限帳本管理員可停止或開放加人' }, 403);
    }
    const body = await c.req
      .json<{ paused?: boolean }>()
      .catch(() => ({ paused: undefined }));
    if (typeof body.paused !== 'boolean') {
      return c.json({ error: '缺少 paused 布林參數' }, 400);
    }

    await ensureTripContextColumns(c.env.DB);
    const nowIso = deps.now().toISOString();
    await c.env.DB.prepare(`UPDATE trips SET join_paused = ? WHERE id = ?`)
      .bind(body.paused ? 1 : 0, tripId)
      .run();

    if (body.paused) {
      await c.env.DB.prepare(
        `UPDATE trip_invites SET revoked_at = ?
         WHERE trip_id = ? AND purpose = 'join_trip' AND revoked_at IS NULL`
      )
        .bind(nowIso, tripId)
        .run();
    }
    return c.json({ ok: true, joinPaused: body.paused });
  });

  app.post('/api/trips', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    const body = await c.req
      .json<{
        name?: string;
        targetLanguage?: 'ja' | 'ko' | 'en' | 'other';
        destination?: string;
        homeCountry?: string;
        defaultForeignCurrency?: string;
        defaultFxRate?: number;
        defaultFxFeeBps?: number;
        defaultCashbackBps?: number;
        defaultCashbackShared?: boolean;
        defaultTaxRefundBps?: number;
        customCategories?: string[];
      }>()
      .catch(() => ({} as Record<string, never>));
    const name = (body.name || '').trim().slice(0, 48);
    if (!name) return c.json({ error: '請輸入帳本名稱' }, 400);

    const setup = normalizeTripSetup(
      body,
      Number(c.env.DEFAULT_FX_FEE_BPS ?? '150')
    );

    const tripId = crypto.randomUUID();
    const nowIso = deps.now().toISOString();

    const rawStartDate =
      typeof (body as { startDate?: unknown }).startDate === 'string'
        ? (body as { startDate: string }).startDate.trim()
        : '';
    const startDate = /^\d{4}-\d{2}-\d{2}$/.test(rawStartDate)
      ? rawStartDate
      : null;

    await ensureTripContextColumns(c.env.DB);
    await c.env.DB.prepare(
      `INSERT INTO trips (
         id, name, target_language, destination, home_country, base_currency,
         default_foreign_currency, default_fx_rate, default_fx_fee_bps,
         default_cashback_bps, default_cashback_shared, default_tax_refund_bps,
         custom_categories_json, start_date, created_by, created_at
       )
       VALUES (?, ?, ?, ?, ?, 'TWD', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        tripId,
        name,
        setup.targetLanguage,
        setup.destination,
        setup.homeCountry,
        setup.defaultForeignCurrency,
        setup.defaultFxRate,
        setup.defaultFxFeeBps,
        setup.defaultCashbackBps,
        setup.defaultCashbackShared ? 1 : 0,
        setup.defaultTaxRefundBps,
        JSON.stringify(setup.customCategories),
        startDate,
        auth.user.id,
        nowIso
      )
      .run();

    await c.env.DB.prepare(
      `INSERT INTO trip_members (trip_id, user_id, role, status, joined_at)
       VALUES (?, ?, 'owner', 'active', ?)`
    )
      .bind(tripId, auth.user.id, nowIso)
      .run();

    return c.json(
      {
        trip: {
          id: tripId,
          name,
          startDate,
          ...setup,
        },
      },
      201
    );
  });

  // Owner-only complete deletion of a trip ledger (requires fresh Passkey Step-Up)
  app.delete('/api/trips/:tripId', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);
    if (!requireStepUp(c)) {
      return c.json(
        {
          error: '刪除整個帳本前請先驗證 Passkey（Face ID / Touch ID）',
          code: 'STEP_UP_REQUIRED',
        },
        403
      );
    }

    const tripId = c.req.param('tripId');
    const membership = await c.env.DB.prepare(
      `SELECT role FROM trip_members WHERE trip_id = ? AND user_id = ? AND status = 'active'`
    )
      .bind(tripId, auth.user.id)
      .first<{ role: string }>();
    if (!membership || membership.role !== 'owner') {
      return c.json({ error: '僅限此帳本擁有者可完全刪除帳本' }, 403);
    }

    // Best-effort purge of all R2 receipt objects belonging to this trip
    if (c.env.RECEIPTS_BUCKET) {
      const expRows = await c.env.DB.prepare(
        `SELECT receipt_r2_keys_json FROM expenses WHERE trip_id = ?`
      )
        .bind(tripId)
        .all<{ receipt_r2_keys_json: string }>();
      const keysToDelete: string[] = [];
      for (const row of expRows.results) {
        try {
          const parsed = JSON.parse(row.receipt_r2_keys_json || '[]') as unknown;
          if (Array.isArray(parsed)) {
            for (const k of parsed) {
              if (typeof k === 'string' && k) keysToDelete.push(k);
            }
          }
        } catch {
          // ignore malformed json
        }
      }
      if (keysToDelete.length > 0) {
        await Promise.allSettled(
          keysToDelete.map((k) => c.env.RECEIPTS_BUCKET!.delete(k))
        );
      }
    }

    // Delete non-FK or dependent tables safely, then delete the trip (cascades remaining tables)
    for (const sql of [
      `DELETE FROM audit_logs WHERE trip_id = ?`,
      `DELETE FROM trip_prepayments WHERE trip_id = ?`,
      `DELETE FROM settlement_marks WHERE trip_id = ?`,
      `DELETE FROM trip_invites WHERE trip_id = ?`,
      `DELETE FROM expenses WHERE trip_id = ?`,
      `DELETE FROM trip_members WHERE trip_id = ?`,
      `DELETE FROM trips WHERE id = ?`,
    ]) {
      try {
        await c.env.DB.prepare(sql).bind(tripId).run();
      } catch {
        // table may not exist yet on older schemas
      }
    }

    return c.json({ ok: true, deletedTripId: tripId });
  });

  app.post('/api/trips/suggest-name', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    const now = deps.now();
    const rl = await checkRateLimit(
      c.env.DB,
      `trip_name:${auth.user.id}`,
      15,
      60,
      now
    );
    if (!rl.allowed) {
      return c.json({ error: '命名次數過於頻繁，請稍後再試' }, 429);
    }

    const body = await c.req
      .json<{
        targetLanguage?: 'ja' | 'ko' | 'en' | 'other';
        destination?: string;
        year?: number;
      }>()
      .catch(() => ({} as Record<string, never>));

    const year =
      typeof body.year === 'number' && body.year >= 2020 && body.year <= 2100
        ? Math.round(body.year)
        : now.getFullYear();
    const month = now.getMonth() + 1;
    const season =
      month >= 3 && month <= 5
        ? '春日'
        : month >= 6 && month <= 8
          ? '夏日'
          : month >= 9 && month <= 11
            ? '秋日'
            : '冬日';
    const region =
      body.targetLanguage === 'ko'
        ? '韓國'
        : body.targetLanguage === 'en'
          ? '海外'
          : body.targetLanguage === 'other'
            ? '台灣'
            : '日本';
    const dest = (body.destination || '').trim().slice(0, 60);
    const firstCity = dest.split(/[、,，/]/)[0]?.trim();
    const fallbackName = firstCity
      ? `${year} ${firstCity}${season}旅`
      : `${year} ${region}${season}自由行`;

    return c.json({ name: fallbackName, source: 'fallback' });
  });

  app.patch('/api/trips/:tripId/my-prefs', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);
    const tripId = c.req.param('tripId');
    const membership = await c.env.DB.prepare(
      `SELECT role FROM trip_members WHERE trip_id = ? AND user_id = ? AND status = 'active'`
    )
      .bind(tripId, auth.user.id)
      .first<{ role: string }>();
    if (!membership) return c.json({ error: '無權限存取此帳本' }, 403);

    for (const ddl of [
      `ALTER TABLE trip_members ADD COLUMN personal_fx_rate REAL`,
      `ALTER TABLE trip_members ADD COLUMN personal_fx_rate_mode TEXT`,
      `ALTER TABLE trip_members ADD COLUMN personal_fx_fee_bps INTEGER`,
      `ALTER TABLE trip_members ADD COLUMN personal_cashback_bps INTEGER`,
      `ALTER TABLE trip_members ADD COLUMN personal_cashback_shared INTEGER`,
    ]) {
      try {
        await c.env.DB.prepare(ddl).run();
      } catch {
        // column already exists
      }
    }

    const body = await c.req.json<{
      myFxRate?: number | null;
      myFxRateMode?: 'fixed' | 'live' | null;
      myFxFeeBps?: number | null;
      myCashbackBps?: number | null;
      myCashbackShared?: boolean | null;
    }>();

    const sets: string[] = [];
    const params: unknown[] = [];

    if (body.myFxRate !== undefined) {
      if (body.myFxRate === null) {
        sets.push('personal_fx_rate = NULL');
      } else {
        const rate = Number(body.myFxRate);
        if (!Number.isFinite(rate) || rate <= 0 || rate > 10000) {
          return c.json({ error: '個人預設匯率需為大於 0 的有效數字' }, 400);
        }
        sets.push('personal_fx_rate = ?');
        params.push(Number(rate.toFixed(6)));
      }
    }
    if (body.myFxRateMode !== undefined) {
      if (body.myFxRateMode === null) {
        sets.push('personal_fx_rate_mode = NULL');
      } else if (body.myFxRateMode === 'live' || body.myFxRateMode === 'fixed') {
        sets.push('personal_fx_rate_mode = ?');
        params.push(body.myFxRateMode);
      } else {
        return c.json({ error: '個人匯率模式格式無效' }, 400);
      }
    }
    if (body.myFxFeeBps !== undefined) {
      if (body.myFxFeeBps === null) {
        sets.push('personal_fx_fee_bps = NULL');
      } else {
        const bps = Math.min(2000, Math.max(0, Math.round(Number(body.myFxFeeBps))));
        sets.push('personal_fx_fee_bps = ?');
        params.push(bps);
      }
    }
    if (body.myCashbackBps !== undefined) {
      if (body.myCashbackBps === null) {
        sets.push('personal_cashback_bps = NULL');
      } else {
        const bps = Math.min(5000, Math.max(0, Math.round(Number(body.myCashbackBps))));
        sets.push('personal_cashback_bps = ?');
        params.push(bps);
      }
    }
    if (body.myCashbackShared !== undefined) {
      if (body.myCashbackShared === null) {
        sets.push('personal_cashback_shared = NULL');
      } else {
        sets.push('personal_cashback_shared = ?');
        params.push(body.myCashbackShared ? 1 : 0);
      }
    }

    if (sets.length > 0) {
      params.push(tripId, auth.user.id);
      await c.env.DB.prepare(
        `UPDATE trip_members SET ${sets.join(', ')} WHERE trip_id = ? AND user_id = ?`
      )
        .bind(...params)
        .run();
    }

    const updated = await c.env.DB.prepare(
      `SELECT personal_fx_rate, personal_fx_rate_mode, personal_fx_fee_bps, personal_cashback_bps, personal_cashback_shared
       FROM trip_members WHERE trip_id = ? AND user_id = ?`
    )
      .bind(tripId, auth.user.id)
      .first<{
        personal_fx_rate: number | null;
        personal_fx_rate_mode: string | null;
        personal_fx_fee_bps: number | null;
        personal_cashback_bps: number | null;
        personal_cashback_shared: number | null;
      }>();

    return c.json({
      ok: true,
      myFxRate: updated?.personal_fx_rate ?? null,
      myFxRateMode:
        updated?.personal_fx_rate_mode === 'live'
          ? 'live'
          : updated?.personal_fx_rate_mode === 'fixed'
            ? 'fixed'
            : null,
      myFxFeeBps: updated?.personal_fx_fee_bps ?? null,
      myCashbackBps: updated?.personal_cashback_bps ?? null,
      myCashbackShared:
        updated?.personal_cashback_shared === null ||
        updated?.personal_cashback_shared === undefined
          ? null
          : updated.personal_cashback_shared === 1,
    });
  });

  app.get('/api/trips/:tripId/members', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const role = await getTripRole(c.env.DB, tripId, auth.user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    await ensureUserAvatarColumn(c.env.DB);
    for (const ddl of [
      `ALTER TABLE trip_members ADD COLUMN personal_fx_rate REAL`,
      `ALTER TABLE trip_members ADD COLUMN personal_fx_rate_mode TEXT`,
      `ALTER TABLE trip_members ADD COLUMN personal_fx_fee_bps INTEGER`,
      `ALTER TABLE trip_members ADD COLUMN personal_cashback_bps INTEGER`,
      `ALTER TABLE trip_members ADD COLUMN personal_cashback_shared INTEGER`,
    ]) {
      try {
        await c.env.DB.prepare(ddl).run();
      } catch {
        // column already exists
      }
    }
    const isAdmin = role === 'owner' || role === 'admin';
    const sql = isAdmin
      ? `SELECT tm.user_id, u.display_name, u.avatar, u.is_owner, u.is_proxy, u.proxy_created_by, COALESCE(u.proxy_is_public, 0) AS proxy_is_public, tm.role, tm.status, tm.joined_at,
                tm.personal_fx_rate, tm.personal_fx_rate_mode, tm.personal_fx_fee_bps, tm.personal_cashback_bps, tm.personal_cashback_shared,
                u.personal_fx_fee_bps AS user_fx_fee_bps, u.personal_cashback_bps AS user_cashback_bps, u.personal_cashback_shared AS user_cashback_shared
         FROM trip_members tm
         JOIN users u ON u.id = tm.user_id
         WHERE tm.trip_id = ?
         ORDER BY u.is_proxy ASC, tm.joined_at ASC`
      : `SELECT tm.user_id, u.display_name, u.avatar, u.is_owner, u.is_proxy, u.proxy_created_by, COALESCE(u.proxy_is_public, 0) AS proxy_is_public, tm.role, tm.status, tm.joined_at,
                tm.personal_fx_rate, tm.personal_fx_rate_mode, tm.personal_fx_fee_bps, tm.personal_cashback_bps, tm.personal_cashback_shared,
                u.personal_fx_fee_bps AS user_fx_fee_bps, u.personal_cashback_bps AS user_cashback_bps, u.personal_cashback_shared AS user_cashback_shared
         FROM trip_members tm
         JOIN users u ON u.id = tm.user_id
         WHERE tm.trip_id = ? AND tm.status = 'active'
         ORDER BY u.is_proxy ASC, tm.joined_at ASC`;

    const rows = await c.env.DB.prepare(sql).bind(tripId).all<{
      user_id: string;
      display_name: string;
      avatar: string;
      is_owner: number;
      is_proxy: number;
      proxy_created_by: string | null;
      proxy_is_public: number;
      role: string;
      status: string;
      joined_at: string;
      personal_fx_rate: number | null;
      personal_fx_rate_mode: string | null;
      personal_fx_fee_bps: number | null;
      personal_cashback_bps: number | null;
      personal_cashback_shared: number | null;
      user_fx_fee_bps: number | null;
      user_cashback_bps: number | null;
      user_cashback_shared: number | null;
    }>();

    // Proxy members are private to their creator unless marked public (proxy_is_public=1) or referenced in a shared expense
    const foreignProxies = rows.results.filter(
      (r) =>
        r.is_proxy === 1 &&
        r.proxy_is_public !== 1 &&
        r.proxy_created_by &&
        r.proxy_created_by !== auth.user.id
    );
    const sharedProxyIds = new Set<string>();
    if (foreignProxies.length > 0) {
      const sharedExpenses = await c.env.DB.prepare(
        `SELECT paid_by, split_config_json FROM expenses
         WHERE trip_id = ? AND deleted_at IS NULL AND visibility = 'trip'`
      )
        .bind(tripId)
        .all<{ paid_by: string | null; split_config_json: string }>();
      const sharedItems = await c.env.DB.prepare(
        `SELECT ei.participant_ids_json
         FROM expense_items ei
         JOIN expenses e ON e.id = ei.expense_id
         WHERE e.trip_id = ? AND e.deleted_at IS NULL AND e.visibility = 'trip'`
      )
        .bind(tripId)
        .all<{ participant_ids_json: string }>();
      const blob =
        sharedExpenses.results
          .map((e) => `${e.paid_by ?? ''}|${e.split_config_json}`)
          .join('\n') +
        '\n' +
        sharedItems.results.map((i) => i.participant_ids_json).join('\n');
      for (const p of foreignProxies) {
        if (blob.includes(p.user_id)) {
          sharedProxyIds.add(p.user_id);
        }
      }
    }

    const visibleMembers = rows.results
      .filter(
        (r) =>
          r.is_proxy !== 1 ||
          r.proxy_is_public === 1 ||
          !r.proxy_created_by ||
          r.proxy_created_by === auth.user.id ||
          sharedProxyIds.has(r.user_id)
      )
      .map(
        ({
          proxy_created_by,
          personal_fx_rate,
          personal_fx_rate_mode,
          personal_fx_fee_bps,
          personal_cashback_bps,
          personal_cashback_shared,
          user_fx_fee_bps,
          user_cashback_bps,
          user_cashback_shared,
          ...rest
        }) => {
          const effectiveSharedRaw =
            personal_cashback_shared ?? user_cashback_shared ?? null;
          return {
            ...rest,
            is_proxy_creator:
              rest.is_proxy === 1 && (!proxy_created_by || proxy_created_by === auth.user.id),
            trip_fx_rate: personal_fx_rate ?? null,
            trip_fx_rate_mode:
              personal_fx_rate_mode === 'live'
                ? 'live'
                : personal_fx_rate_mode === 'fixed'
                  ? 'fixed'
                  : null,
            effective_fx_fee_bps: personal_fx_fee_bps ?? user_fx_fee_bps ?? null,
            effective_cashback_bps: personal_cashback_bps ?? user_cashback_bps ?? null,
            effective_cashback_shared:
              effectiveSharedRaw === null ? null : effectiveSharedRaw === 1,
          };
        }
      );

    return c.json({ members: visibleMembers });
  });

  // Any active trip member can add a proxy (代購) virtual member (private to creator unless shared)
  app.post('/api/trips/:tripId/proxy-members', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const role = await getTripRole(c.env.DB, tripId, auth.user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    const body = await c.req
      .json<{ displayName?: string; isPublic?: boolean }>()
      .catch(() => ({ displayName: undefined, isPublic: undefined }));
    const displayName = (body.displayName || '').trim().slice(0, 32);
    const isPublic = Boolean(body.isPublic);
    if (!displayName) {
      return c.json({ error: '請輸入代購對象的稱呼（例如：小美、阿姨）' }, 400);
    }

    await ensureUserAvatarColumn(c.env.DB);
    const dupRow = await c.env.DB.prepare(
      `SELECT 1 AS found
       FROM trip_members tm
       JOIN users u ON u.id = tm.user_id
       WHERE tm.trip_id = ?
         AND tm.status IN ('active', 'pending_approval')
         AND (COALESCE(u.is_proxy, 0) = 0 OR COALESCE(u.proxy_is_public, 0) = 1 OR u.proxy_created_by = ? OR u.proxy_created_by IS NULL)
         AND LOWER(TRIM(u.display_name)) = ?
       LIMIT 1`
    )
      .bind(tripId, auth.user.id, displayName.toLowerCase())
      .first<{ found: number }>();
    if (dupRow?.found) {
      return c.json(
        {
          error: `已經有「${displayName}」了，請換一個不重複的稱呼`,
          code: 'DUPLICATE_MEMBER_NAME',
        },
        409
      );
    }

    const proxyUserId = crypto.randomUUID();
    const nowIso = deps.now().toISOString();

    await c.env.DB.prepare(
      `INSERT INTO users (id, display_name, avatar, is_owner, is_proxy, proxy_created_by, proxy_is_public, status, created_at)
       VALUES (?, ?, '', 0, 1, ?, ?, 'active', ?)`
    )
      .bind(proxyUserId, displayName, auth.user.id, isPublic ? 1 : 0, nowIso)
      .run();

    await c.env.DB.prepare(
      `INSERT INTO trip_members (trip_id, user_id, role, status, joined_at)
       VALUES (?, ?, 'member', 'active', ?)`
    )
      .bind(tripId, proxyUserId, nowIso)
      .run();

    return c.json(
      {
        member: {
          user_id: proxyUserId,
          display_name: displayName,
          avatar: '',
          is_owner: 0,
          is_proxy: 1,
          proxy_is_public: isPublic ? 1 : 0,
          is_proxy_creator: true,
          role: 'member',
          status: 'active',
          joined_at: nowIso,
        },
      },
      201
    );
  });

  // Creator or trip admin/owner can toggle whether a proxy (代購) member is public to the whole trip
  app.patch('/api/trips/:tripId/proxy-members/:userId', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const targetUserId = c.req.param('userId');
    const role = await getTripRole(c.env.DB, tripId, auth.user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    const body = await c.req
      .json<{ isPublic?: boolean }>()
      .catch(() => ({ isPublic: undefined }));
    if (typeof body.isPublic !== 'boolean') {
      return c.json({ error: '請提供有效的公開設定' }, 400);
    }

    await ensureUserAvatarColumn(c.env.DB);
    const target = await c.env.DB.prepare(
      `SELECT u.id, u.display_name, u.is_proxy, u.proxy_created_by
       FROM trip_members tm
       JOIN users u ON u.id = tm.user_id
       WHERE tm.trip_id = ? AND tm.user_id = ?`
    )
      .bind(tripId, targetUserId)
      .first<{
        id: string;
        display_name: string;
        is_proxy: number;
        proxy_created_by: string | null;
      }>();
    if (!target || target.is_proxy !== 1) {
      return c.json({ error: '找不到此代購對象' }, 404);
    }

    const canManage =
      !target.proxy_created_by ||
      target.proxy_created_by === auth.user.id ||
      role === 'owner' ||
      role === 'admin';
    if (!canManage) {
      return c.json({ error: '僅限建立者或帳本管理員可變更公開設定' }, 403);
    }

    const nextPublic = body.isPublic ? 1 : 0;
    await c.env.DB.prepare(
      `UPDATE users SET proxy_is_public = ? WHERE id = ? AND is_proxy = 1`
    )
      .bind(nextPublic, targetUserId)
      .run();

    return c.json({
      ok: true,
      userId: targetUserId,
      proxy_is_public: nextPublic,
    });
  });

  // Creator (or admin for legacy) can remove an unused proxy (代購) member
  app.delete('/api/trips/:tripId/proxy-members/:userId', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const targetUserId = c.req.param('userId');
    const role = await getTripRole(c.env.DB, tripId, auth.user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    await ensureUserAvatarColumn(c.env.DB);
    const target = await c.env.DB.prepare(
      `SELECT u.id, u.display_name, u.is_proxy, u.proxy_created_by
       FROM trip_members tm
       JOIN users u ON u.id = tm.user_id
       WHERE tm.trip_id = ? AND tm.user_id = ?`
    )
      .bind(tripId, targetUserId)
      .first<{
        id: string;
        display_name: string;
        is_proxy: number;
        proxy_created_by: string | null;
      }>();

    if (!target || target.is_proxy !== 1) {
      return c.json({ error: '找不到指定的代購對象' }, 404);
    }
    if (
      target.proxy_created_by &&
      target.proxy_created_by !== auth.user.id &&
      role !== 'owner' &&
      role !== 'admin'
    ) {
      return c.json({ error: '僅限建立者可移除此代購對象' }, 403);
    }

    // Prevent deleting a proxy member who still has active expenses
    const refExpense = await c.env.DB.prepare(
      `SELECT id FROM expenses
       WHERE trip_id = ? AND deleted_at IS NULL
         AND (paid_by = ? OR split_config_json LIKE ?)
       LIMIT 1`
    )
      .bind(tripId, targetUserId, `%${targetUserId}%`)
      .first<{ id: string }>();

    const refItem = !refExpense
      ? await c.env.DB.prepare(
          `SELECT ei.id
           FROM expense_items ei
           JOIN expenses e ON e.id = ei.expense_id
           WHERE e.trip_id = ? AND e.deleted_at IS NULL
             AND ei.participant_ids_json LIKE ?
           LIMIT 1`
        )
          .bind(tripId, `%${targetUserId}%`)
          .first<{ id: string }>()
      : null;

    if (refExpense || refItem) {
      return c.json(
        {
          error: `「${target.display_name}」已有代購消費紀錄，請先修改或刪除相關帳目後再移除`,
          code: 'PROXY_IN_USE',
        },
        409
      );
    }

    await c.env.DB.prepare(
      `DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?`
    )
      .bind(tripId, targetUserId)
      .run();

    await c.env.DB.prepare(`DELETE FROM users WHERE id = ? AND is_proxy = 1`)
      .bind(targetUserId)
      .run();

    return c.json({ ok: true });
  });

  // Lightweight background auto-sync state fingerprint (no sensitive plaintext)
  app.get('/api/trips/:tripId/sync-state', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const role = await getTripRole(c.env.DB, tripId, auth.user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    const isAdmin = role === 'owner' || role === 'admin';
    const [
      expStats,
      memStats,
      markStats,
      joinChannelPaused,
      deviceBindPaused,
      maintenanceMode,
      loginPaused,
      tripJoinPaused,
    ] = await Promise.all([
      c.env.DB.prepare(
        `SELECT COUNT(*) AS cnt, MAX(updated_at) AS latest_updated_at, MAX(created_at) AS latest_created_at
         FROM expenses
         WHERE trip_id = ? AND deleted_at IS NULL AND (visibility = 'trip' OR created_by = ?)`
      )
        .bind(tripId, auth.user.id)
        .first<{
          cnt: number;
          latest_updated_at: string | null;
          latest_created_at: string | null;
        }>(),
      c.env.DB.prepare(
        `SELECT
           SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active_cnt,
           SUM(CASE WHEN status = 'pending_approval' THEN 1 ELSE 0 END) AS pending_cnt
         FROM trip_members
         WHERE trip_id = ?`
      )
        .bind(tripId)
        .first<{ active_cnt: number | null; pending_cnt: number | null }>(),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS cnt, MAX(marked_at) AS latest_marked_at
         FROM settlement_marks
         WHERE trip_id = ?`
      )
        .bind(tripId)
        .first<{ cnt: number; latest_marked_at: string | null }>(),
      isJoinChannelPaused(c.env.DB),
      isDeviceBindPaused(c.env.DB),
      isMaintenanceMode(c.env.DB),
      isLoginPaused(c.env.DB),
      isTripJoinPaused(c.env.DB, tripId),
    ]);

    return c.json({
      expenseCount: expStats?.cnt ?? 0,
      latestExpenseUpdatedAt: expStats?.latest_updated_at ?? '',
      latestExpenseCreatedAt: expStats?.latest_created_at ?? '',
      activeMemberCount: memStats?.active_cnt ?? 0,
      pendingMemberCount: isAdmin ? (memStats?.pending_cnt ?? 0) : 0,
      markCount: markStats?.cnt ?? 0,
      latestMarkAt: markStats?.latest_marked_at ?? '',
      joinChannelPaused,
      deviceBindPaused,
      maintenanceMode,
      loginPaused,
      tripJoinPaused,
    });
  });

  app.patch('/api/trips/:tripId/members/:userId/avatar', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const targetUserId = c.req.param('userId');
    const role = await getTripRole(c.env.DB, tripId, auth.user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    const isSelf = targetUserId === auth.user.id;
    if (!isSelf) {
      return c.json({ error: '僅限本人可更換自己的專屬頭像' }, 403);
    }

    const memberExists = await c.env.DB.prepare(
      `SELECT user_id FROM trip_members WHERE trip_id = ? AND user_id = ?`
    )
      .bind(tripId, targetUserId)
      .first<{ user_id: string }>();
    if (!memberExists) {
      return c.json({ error: '找不到該成員' }, 404);
    }

    const body = await c.req
      .json<{ avatar?: string }>()
      .catch(() => ({ avatar: undefined }));
    const sanitized = sanitizeAvatarValue(body.avatar);
    if (sanitized === null) {
      return c.json({ error: '頭像格式無效或檔案過大' }, 400);
    }

    await ensureUserAvatarColumn(c.env.DB);
    await c.env.DB.prepare(`UPDATE users SET avatar = ? WHERE id = ?`)
      .bind(sanitized, targetUserId)
      .run();

    return c.json({ ok: true, userId: targetUserId, avatar: sanitized });
  });

  app.post('/api/trips/:tripId/members/:userId/approve', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);
    if (!requireStepUp(c)) {
      return c.json(
        { error: '核准成員前請先驗證 Passkey（Face ID / Touch ID）', code: 'STEP_UP_REQUIRED' },
        403
      );
    }

    const tripId = c.req.param('tripId');
    const targetUserId = c.req.param('userId');
    const role = await getTripRole(c.env.DB, tripId, auth.user.id);
    if (role !== 'owner' && role !== 'admin') {
      return c.json({ error: '僅限行程管理員可核准成員' }, 403);
    }

    const res = await c.env.DB.prepare(
      `UPDATE trip_members SET status = 'active'
       WHERE trip_id = ? AND user_id = ? AND status = 'pending_approval'`
    )
      .bind(tripId, targetUserId)
      .run();

    if ((res.meta.changes ?? 0) !== 1) {
      return c.json({ error: '找不到待審核的成員' }, 404);
    }

    await c.env.DB.prepare(
      `UPDATE users SET status = 'active' WHERE id = ? AND status = 'pending_approval'`
    )
      .bind(targetUserId)
      .run();

    return c.json({ ok: true });
  });

  app.post('/api/trips/:tripId/members/:userId/revoke', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);
    if (!requireStepUp(c)) {
      return c.json(
        { error: '撤銷成員權限前請先驗證 Passkey（Face ID / Touch ID）', code: 'STEP_UP_REQUIRED' },
        403
      );
    }

    const tripId = c.req.param('tripId');
    const targetUserId = c.req.param('userId');
    const role = await getTripRole(c.env.DB, tripId, auth.user.id);
    if (role !== 'owner' && role !== 'admin') {
      return c.json({ error: '僅限行程管理員可撤銷成員' }, 403);
    }
    if (targetUserId === auth.user.id) {
      return c.json({ error: '無法撤銷自己的權限' }, 400);
    }

    const target = await c.env.DB.prepare(
      `SELECT tm.role, u.is_owner
       FROM trip_members tm
       JOIN users u ON u.id = tm.user_id
       WHERE tm.trip_id = ? AND tm.user_id = ?`
    )
      .bind(tripId, targetUserId)
      .first<{ role: string; is_owner: number }>();
    if (!target) {
      return c.json({ error: '找不到該成員' }, 404);
    }
    if (target.role === 'owner') {
      return c.json({ error: '無法撤銷行程擁有者' }, 403);
    }

    const nowIso = deps.now().toISOString();
    await c.env.DB.prepare(
      `UPDATE trip_members SET status = 'revoked' WHERE trip_id = ? AND user_id = ?`
    )
      .bind(tripId, targetUserId)
      .run();

    const body = await c.req
      .json<{ revokePasskeys?: boolean }>()
      .catch(() => ({ revokePasskeys: false }));

    // Global session & Passkey lock is strictly permitted ONLY for the Global System Owner
    // acting on a non-global-owner account ([C-01]); regular trip admins only remove trip access.
    if (auth.user.isOwner && target.is_owner !== 1) {
      await c.env.DB.prepare(
        `UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`
      )
        .bind(nowIso, targetUserId)
        .run();
      await c.env.DB.prepare(
        `DELETE FROM push_subscriptions WHERE user_id = ?`
      )
        .bind(targetUserId)
        .run()
        .catch(() => null);

      if (body.revokePasskeys) {
        await c.env.DB.prepare(
          `UPDATE webauthn_credentials SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`
        )
          .bind(nowIso, targetUserId)
          .run();
      }
    }

    return c.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // M2 Trip Settings, Expenses, Settlement & Export + M3 AI & R2 Receipts
  // -------------------------------------------------------------------------
  registerExpenseAndSettlementRoutes(app, deps);
  registerReceiptRoutes(app, deps);
  registerAiRoutes(app, deps);
  registerPushRoutes(app, deps);

  // -------------------------------------------------------------------------
  // SPA Static Assets Fallback (Prevent stale HTML & missing chunk blank screens!)
  // -------------------------------------------------------------------------
  app.all('*', async (c) => {
    if (c.req.path.startsWith('/api/')) {
      return c.json({ error: 'Not Found' }, 404);
    }
    if (!c.env.ASSETS) {
      return c.text('Static assets binding unavailable', 404);
    }
    const res = await c.env.ASSETS.fetch(c.req.raw);
    const contentType = res.headers.get('content-type') || '';
    // Never return HTML for a missing hashed JS/CSS asset (causes React.lazy blank screen)
    if (
      c.req.path.startsWith('/assets/') &&
      contentType.includes('text/html')
    ) {
      return c.text('Asset Not Found', 404);
    }
    // Clone safely (handle 204/304 null-body responses without throwing in workerd)
    const out = new Response(
      res.status === 204 || res.status === 304 ? null : res.body,
      {
        status: res.status,
        statusText: res.statusText,
        headers: res.headers,
      }
    );
    if (contentType.includes('text/html')) {
      out.headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    } else if (c.req.path.startsWith('/assets/') && res.status === 200) {
      out.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    }
    return out;
  });

  return app;
}
