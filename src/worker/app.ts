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
  buildSessionCookieHeader,
  bytesToBase64Url,
  checkRateLimit,
  generateRecoveryCodes,
  getClientIpHash,
  getExternalRequestUrl,
  hashSecretToken,
  isCsrfValid,
  normalizeRecoveryCode,
  randomBase64Url,
  resolveRpConfig,
  utf8ToArrayBufferBytes,
} from './security';
import {
  CHALLENGE_TTL_MS,
  SESSION_TTL_SECONDS,
  createSession,
  isStepUpActive,
  loadAuthSession,
} from './session';
import { registerAiRoutes } from './ai-routes';
import { decryptField } from './crypto';
import { registerExpenseAndSettlementRoutes } from './expenses-routes';
import { createDefaultFxClient } from './fx';
import { createDefaultGeminiClient } from './gemini';
import { registerReceiptRoutes } from './receipts-routes';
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

export async function ensureUserAvatarColumn(db: D1Database): Promise<void> {
  if (checkedAvatarDbs.has(db)) return;
  try {
    await db
      .prepare(`ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT ''`)
      .run();
  } catch {
    // already exists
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
  try {
    await db
      .prepare(`ALTER TABLE trips ADD COLUMN destination TEXT NOT NULL DEFAULT ''`)
      .run();
  } catch {
    // already exists
  }
  try {
    await db
      .prepare(`ALTER TABLE trips ADD COLUMN home_country TEXT NOT NULL DEFAULT '台灣'`)
      .run();
  } catch {
    // already exists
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
    (targetLanguage === 'ko' ? 'KRW' : 'JPY');
  const defaultFxRate =
    typeof input.defaultFxRate === 'number' &&
    Number.isFinite(input.defaultFxRate) &&
    input.defaultFxRate > 0
      ? input.defaultFxRate
      : defaultForeignCurrency === 'TWD'
        ? 1
        : defaultForeignCurrency === 'KRW'
          ? 0.0235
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

export function createApp(partialDeps?: Partial<AppDeps>) {
  const deps: AppDeps = {
    now: partialDeps?.now ?? (() => new Date()),
    webauthn: partialDeps?.webauthn ?? createDefaultWebAuthnAdapter(),
    gemini: partialDeps?.gemini ?? createDefaultGeminiClient(),
    fx: partialDeps?.fx ?? createDefaultFxClient(),
  };

  const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

  // 1. Global security headers on all responses (HTML + API)
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Permissions-Policy', 'geolocation=(), payment=(), usb=()');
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

  // 2. Strict Origin / Fetch-Metadata CSRF guard on mutating API calls
  app.use('/api/*', async (c, next) => {
    if (!isCsrfValid(c)) {
      return c.json(
        { error: '跨站或無效來源請求已被攔截', code: 'CSRF_REJECTED' },
        403
      );
    }
    await loadAuthSession(c, deps.now());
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
    const auth = requireAuth(c);

    if (!auth) {
      return c.json({
        initialized,
        authenticated: false,
      });
    }

    await ensureUserAvatarColumn(c.env.DB);
    const avatarRow = await c.env.DB.prepare(
      `SELECT avatar FROM users WHERE id = ?`
    )
      .bind(auth.user.id)
      .first<{ avatar: string }>();

    return c.json({
      initialized,
      authenticated: true,
      user: {
        id: auth.user.id,
        displayName: auth.user.displayName,
        avatar: avatarRow?.avatar ?? '',
        isOwner: auth.user.isOwner,
      },
      stepUpActive: isStepUpActive(auth.session, deps.now()),
    });
  });

  app.patch('/api/auth/profile', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    const body = await c.req
      .json<{ avatar?: string; displayName?: string }>()
      .catch(() => ({} as { avatar?: string; displayName?: string }));

    await ensureUserAvatarColumn(c.env.DB);
    let nextAvatar: string | undefined;
    if (body.avatar !== undefined) {
      const sanitized = sanitizeAvatarValue(body.avatar);
      if (sanitized === null) {
        return c.json({ error: '頭像格式無效或檔案過大' }, 400);
      }
      nextAvatar = sanitized;
    }
    const nextName =
      body.displayName !== undefined
        ? body.displayName.trim().slice(0, 32)
        : undefined;

    if (nextAvatar !== undefined && nextName) {
      await c.env.DB.prepare(
        `UPDATE users SET avatar = ?, display_name = ? WHERE id = ?`
      )
        .bind(nextAvatar, nextName, auth.user.id)
        .run();
    } else if (nextAvatar !== undefined) {
      await c.env.DB.prepare(`UPDATE users SET avatar = ? WHERE id = ?`)
        .bind(nextAvatar, auth.user.id)
        .run();
    } else if (nextName) {
      await c.env.DB.prepare(`UPDATE users SET display_name = ? WHERE id = ?`)
        .bind(nextName, auth.user.id)
        .run();
    }

    const updated = await c.env.DB.prepare(
      `SELECT id, display_name, avatar, is_owner FROM users WHERE id = ?`
    )
      .bind(auth.user.id)
      .first<{
        id: string;
        display_name: string;
        avatar: string;
        is_owner: number;
      }>();

    return c.json({
      user: {
        id: updated?.id ?? auth.user.id,
        displayName: updated?.display_name ?? auth.user.displayName,
        avatar: updated?.avatar ?? '',
        isOwner: (updated?.is_owner ?? 0) === 1,
      },
    });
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
    const tripName = (body.tripName || '2027 日本家族旅').trim().slice(0, 48);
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
        JSON.stringify({ pendingUserId, displayName, avatar, tripName, tripSetup }),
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
    const tripId = crypto.randomUUID();
    const deviceLabel = (body.deviceLabel || 'Owner iPhone').slice(0, 64);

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
        deviceLabel,
        nowIso
      )
      .run();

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
      trip: { id: tripId, name: payload.tripName },
      recoveryCodes,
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

    const createdSession = await createSession(c.env.DB, c.env, c.req.url, {
      userId: credRow.user_id,
      deviceLabel: (body.deviceLabel || 'iPhone Safari').slice(0, 64),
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

    return c.json({ verified: true, stepUpVerifiedAt: nowIso });
  });

  app.post('/api/auth/logout', async (c) => {
    const auth = requireAuth(c);
    if (auth) {
      await c.env.DB.prepare(
        `UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`
      )
        .bind(deps.now().toISOString(), auth.session.id)
        .run();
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

    const deviceLabel = (body.deviceLabel || '復原新裝置').slice(0, 64);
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
        deviceLabel,
        nowIso
      )
      .run();

    const createdSession = await createSession(c.env.DB, c.env, c.req.url, {
      userId: challengeRow.user_id,
      deviceLabel,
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

  app.get('/api/auth/devices', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    const rows = await c.env.DB.prepare(
      `SELECT id, device_label, created_at, revoked_at
       FROM webauthn_credentials
       WHERE user_id = ?
       ORDER BY created_at DESC`
    )
      .bind(auth.user.id)
      .all<{
        id: string;
        device_label: string;
        created_at: string;
        revoked_at: string | null;
      }>();

    return c.json({ devices: rows.results });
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
      .bind(deps.now().toISOString(), credentialId, auth.user.id)
      .run();

    if ((res.meta.changes ?? 0) !== 1) {
      return c.json({ error: '找不到指定的有效憑證' }, 404);
    }

    return c.json({ ok: true });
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
      if (!body.targetUserId) {
        return c.json({ error: '重綁定邀請必須指定成員 targetUserId' }, 400);
      }
      const targetMember = await c.env.DB.prepare(
        `SELECT user_id FROM trip_members WHERE trip_id = ? AND user_id = ?`
      )
        .bind(tripId, body.targetUserId)
        .first<{ user_id: string }>();
      if (!targetMember) {
        return c.json({ error: '找不到該行程成員' }, 404);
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
    return c.json({
      inviteId,
      purpose,
      expiresAt,
      expiresInSeconds,
      maxUses,
      requiresApproval: requiresApproval === 1,
      inviteToken: rawToken,
      inviteUrl: `${origin}/invite?token=${encodeURIComponent(rawToken)}`,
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
    const row = await c.env.DB.prepare(
      `SELECT i.id, i.purpose, i.max_uses, i.used_count, i.requires_approval,
              i.expires_at, i.revoked_at, t.name AS trip_name
       FROM trip_invites i
       JOIN trips t ON t.id = i.trip_id
       WHERE i.token_hash = ?`
    )
      .bind(tokenHash)
      .first<{
        id: string;
        purpose: 'join_trip' | 'rebind_passkey';
        max_uses: number;
        used_count: number;
        requires_approval: number;
        expires_at: string;
        revoked_at: string | null;
        trip_name: string;
      }>();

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

    return c.json({
      valid: true,
      purpose: row.purpose,
      tripName: row.trip_name,
      expiresAt: row.expires_at,
      requiresApproval: row.requires_approval === 1,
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
    const invite = await c.env.DB.prepare(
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

    if (
      !invite ||
      invite.revoked_at !== null ||
      invite.expires_at <= nowIso ||
      invite.used_count >= invite.max_uses
    ) {
      return c.json({ error: '邀請連結無效、已過期或名額已滿' }, 410);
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

    const invite = await c.env.DB.prepare(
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

    if (!invite) {
      return c.json({ error: '找不到對應邀請' }, 404);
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

    // Atomic quota/expiry/revocation enforcement (prevents race condition)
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
        { error: '邀請連結已過期、已撤銷或名額已滿', code: 'INVITE_EXHAUSTED' },
        409
      );
    }

    const payload = JSON.parse(challengeRow.payload_json) as {
      pendingUserId: string;
      displayName: string;
      avatar?: string;
      invitePurpose: 'join_trip' | 'rebind_passkey';
    };
    const deviceLabel = (body.deviceLabel || 'iPhone Safari').slice(0, 64);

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
          deviceLabel,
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
        deviceLabel,
        nowIso
      )
      .run();

    await c.env.DB.prepare(
      `INSERT INTO trip_members (trip_id, user_id, role, status, joined_at)
       VALUES (?, ?, ?, ?, ?)`
    )
      .bind(invite.trip_id, userId, invite.role, memberStatus, nowIso)
      .run();

    let approvalPollToken: string | undefined;
    if (memberStatus === 'active') {
      const createdSession = await createSession(c.env.DB, c.env, c.req.url, {
        userId,
        deviceLabel,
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
          JSON.stringify({ kind: 'approval_wait', deviceLabel }),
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

    let deviceLabel = 'Family iPhone';
    try {
      const p = JSON.parse(row.payload_json || '{}') as { deviceLabel?: string };
      if (p.deviceLabel) deviceLabel = p.deviceLabel;
    } catch {
      // ignore
    }

    const createdSession = await createSession(c.env.DB, c.env, reqUrl, {
      userId: userRow.id,
      deviceLabel,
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

  // -------------------------------------------------------------------------
  // Trips & Member Administration (Strict Trip Isolation + Approval/Revoke)
  // -------------------------------------------------------------------------
  app.get('/api/trips', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    await ensureTripContextColumns(c.env.DB);
    const rows = await c.env.DB.prepare(
      `SELECT t.id, t.name, t.target_language, t.destination, t.home_country,
              t.base_currency, t.default_foreign_currency, t.default_fx_rate,
              t.default_fx_fee_bps, t.default_cashback_bps,
              t.default_cashback_shared, t.default_tax_refund_bps,
              t.custom_categories_json, t.custom_phrases_json,
              t.ai_models_json, tm.role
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
        role: 'owner' | 'admin' | 'member';
      }>();

    const defaultModel = c.env.GEMINI_MODEL || 'gemini-helium';
    const trips = await Promise.all(
      rows.results.map(async (r) => {
        let customCategories: string[] = [];
        let customPhrases: unknown[] = [];
        let rawAiModels: Record<string, string> = {};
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
            ) as Record<string, string>;
          } catch {
            rawAiModels = {};
          }
        }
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
          defaultCashbackShared: r.default_cashback_shared === 1,
          defaultTaxRefundBps: r.default_tax_refund_bps,
          customCategories,
          customPhrases,
          ...(r.role === 'owner'
            ? {
                aiModels: {
                  chat: rawAiModels.chat || defaultModel,
                  translate: rawAiModels.translate || defaultModel,
                  voice: rawAiModels.voice || defaultModel,
                  parseText: rawAiModels.parseText || defaultModel,
                  parseImage: rawAiModels.parseImage || defaultModel,
                  thinkingLevel:
                    rawAiModels.thinkingLevel === 'low' ||
                    rawAiModels.thinkingLevel === 'medium' ||
                    rawAiModels.thinkingLevel === 'high'
                      ? rawAiModels.thinkingLevel
                      : 'off',
                },
              }
            : {}),
          role: r.role,
        };
      })
    );

    return c.json({ trips });
  });

  app.post('/api/trips', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);
    if (!auth.user.isOwner) {
      return c.json({ error: '僅限 Owner 可建立新行程' }, 403);
    }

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
          ...setup,
        },
      },
      201
    );
  });

  app.get('/api/trips/:tripId/members', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const role = await getTripRole(c.env.DB, tripId, auth.user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    await ensureUserAvatarColumn(c.env.DB);
    const isAdmin = role === 'owner' || role === 'admin';
    const sql = isAdmin
      ? `SELECT tm.user_id, u.display_name, u.avatar, tm.role, tm.status, tm.joined_at
         FROM trip_members tm
         JOIN users u ON u.id = tm.user_id
         WHERE tm.trip_id = ?
         ORDER BY tm.joined_at ASC`
      : `SELECT tm.user_id, u.display_name, u.avatar, tm.role, tm.status, tm.joined_at
         FROM trip_members tm
         JOIN users u ON u.id = tm.user_id
         WHERE tm.trip_id = ? AND tm.status = 'active'
         ORDER BY tm.joined_at ASC`;

    const rows = await c.env.DB.prepare(sql).bind(tripId).all();
    return c.json({ members: rows.results });
  });

  // Lightweight background auto-sync state fingerprint (no sensitive plaintext)
  app.get('/api/trips/:tripId/sync-state', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    const tripId = c.req.param('tripId');
    const role = await getTripRole(c.env.DB, tripId, auth.user.id);
    if (!role) return c.json({ error: '無權存取此行程' }, 403);

    const isAdmin = role === 'owner' || role === 'admin';
    const [expStats, memStats, markStats] = await Promise.all([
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
    ]);

    return c.json({
      expenseCount: expStats?.cnt ?? 0,
      latestExpenseUpdatedAt: expStats?.latest_updated_at ?? '',
      latestExpenseCreatedAt: expStats?.latest_created_at ?? '',
      activeMemberCount: memStats?.active_cnt ?? 0,
      pendingMemberCount: isAdmin ? (memStats?.pending_cnt ?? 0) : 0,
      markCount: markStats?.cnt ?? 0,
      latestMarkAt: markStats?.latest_marked_at ?? '',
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
      `SELECT role FROM trip_members WHERE trip_id = ? AND user_id = ?`
    )
      .bind(tripId, targetUserId)
      .first<{ role: string }>();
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

    // Immediately invalidate all active sessions of the revoked user
    await c.env.DB.prepare(
      `UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`
    )
      .bind(nowIso, targetUserId)
      .run();

    const body = await c.req
      .json<{ revokePasskeys?: boolean }>()
      .catch(() => ({ revokePasskeys: false }));
    if (body.revokePasskeys) {
      await c.env.DB.prepare(
        `UPDATE webauthn_credentials SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`
      )
        .bind(nowIso, targetUserId)
        .run();
    }

    return c.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // M2 Trip Settings, Expenses, Settlement & Export + M3 AI & R2 Receipts
  // -------------------------------------------------------------------------
  registerExpenseAndSettlementRoutes(app, deps);
  registerReceiptRoutes(app, deps);
  registerAiRoutes(app, deps);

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
    }
    return out;
  });

  return app;
}
