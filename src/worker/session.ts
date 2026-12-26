import type { Context } from 'hono';
import {
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  getExternalRequestUrl,
  getSessionCookieName,
  hashSecretToken,
  parseCookie,
  randomBase64Url,
} from './security';
import type { AppVariables, AuthSession, AuthUser, Env } from './types';

export const SESSION_TTL_SECONDS = 14 * 24 * 60 * 60; // 14 days sliding
export const SESSION_ABSOLUTE_MAX_MS = 30 * 24 * 60 * 60 * 1000; // 30 days absolute max
export const SESSION_ROTATE_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const STEP_UP_TTL_MS = 3 * 60 * 1000; // 3 minutes for sensitive actions
export const CHALLENGE_TTL_MS = 3 * 60 * 1000; // 3 minutes

const checkedSessionCredDbs = new WeakSet<D1Database>();

export async function ensureSessionCredentialColumn(db: D1Database): Promise<void> {
  if (checkedSessionCredDbs.has(db)) return;
  try {
    await db.prepare(`ALTER TABLE sessions ADD COLUMN credential_id TEXT`).run();
  } catch {
    // already exists
  }
  try {
    await db.prepare(`ALTER TABLE sessions ADD COLUMN rotated_replaced_at TEXT`).run();
  } catch {
    // already exists
  }
  checkedSessionCredDbs.add(db);
}

export async function resolvePrimaryDeviceContext(
  db: D1Database,
  userId: string,
  currentSession: { id: string; credentialId?: string | null },
  nowIso: string
): Promise<{
  primaryCredentialId: string | null;
  primarySessionId: string | null;
  isSessionPrimary: (s: { id: string; credential_id?: string | null }) => boolean;
  currentIsPrimary: boolean;
}> {
  await ensureSessionCredentialColumn(db);
  const primaryCredRow = await db
    .prepare(
      `SELECT id FROM webauthn_credentials
       WHERE user_id = ? AND revoked_at IS NULL
       ORDER BY created_at ASC, id ASC
       LIMIT 1`
    )
    .bind(userId)
    .first<{ id: string }>();

  const primaryCredentialId = primaryCredRow?.id ?? null;

  const primarySessionRow = await db
    .prepare(
      `SELECT id FROM sessions
       WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
       ORDER BY
         CASE WHEN ? IS NOT NULL AND credential_id = ? THEN 0 ELSE 1 END ASC,
         created_at ASC,
         id ASC
       LIMIT 1`
    )
    .bind(userId, nowIso, primaryCredentialId, primaryCredentialId)
    .first<{ id: string }>();

  const primarySessionId = primarySessionRow?.id ?? null;
  const isSessionPrimary = (s: { id: string }) =>
    primarySessionId !== null && s.id === primarySessionId;
  const currentIsPrimary = isSessionPrimary({ id: currentSession.id });

  return {
    primaryCredentialId,
    primarySessionId,
    isSessionPrimary,
    currentIsPrimary,
  };
}

export async function createSession(
  db: D1Database,
  env: Env,
  reqUrl: string,
  params: {
    userId: string;
    deviceLabel: string;
    credentialId?: string | null;
    now: Date;
    withStepUp: boolean;
    preserveStepUpAt?: string | null;
    preserveCreatedAt?: string | null;
  }
): Promise<{ sessionId: string; rawToken: string; session: AuthSession }> {
  await ensureSessionCredentialColumn(db);
  const sessionId = crypto.randomUUID();
  const rawToken = randomBase64Url(32);
  const tokenHash = await hashSecretToken('session', rawToken, env, reqUrl);
  const nowIso = params.now.toISOString();
  const originCreatedAt = params.preserveCreatedAt || nowIso;
  const originCreatedMs = Date.parse(originCreatedAt);
  const slidingExpiryMs = params.now.getTime() + SESSION_TTL_SECONDS * 1000;
  const absoluteExpiryMs = Number.isFinite(originCreatedMs)
    ? originCreatedMs + SESSION_ABSOLUTE_MAX_MS
    : slidingExpiryMs;
  const expiresAt = new Date(
    Math.min(slidingExpiryMs, absoluteExpiryMs)
  ).toISOString();
  const stepUpVerifiedAt = params.withStepUp
    ? nowIso
    : (params.preserveStepUpAt ?? null);

  await db
    .prepare(
      `INSERT INTO sessions (id, token_hash, user_id, device_label, credential_id, rotated_at, step_up_verified_at, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      sessionId,
      tokenHash,
      params.userId,
      params.deviceLabel.slice(0, 64),
      params.credentialId ?? null,
      nowIso,
      stepUpVerifiedAt,
      expiresAt,
      originCreatedAt
    )
    .run();

  return {
    sessionId,
    rawToken,
    session: {
      id: sessionId,
      userId: params.userId,
      deviceLabel: params.deviceLabel.slice(0, 64),
      credentialId: params.credentialId ?? null,
      rotatedAt: nowIso,
      stepUpVerifiedAt,
      expiresAt,
    },
  };
}

export function isStepUpActive(
  session: AuthSession | null,
  now: Date
): boolean {
  if (!session?.stepUpVerifiedAt) return false;
  const verifiedMs = Date.parse(session.stepUpVerifiedAt);
  if (!Number.isFinite(verifiedMs)) return false;
  return now.getTime() - verifiedMs <= STEP_UP_TTL_MS;
}

export function getStepUpExpiresAt(
  session: AuthSession | null,
  now: Date
): string | null {
  if (!session?.stepUpVerifiedAt) return null;
  const verifiedMs = Date.parse(session.stepUpVerifiedAt);
  if (!Number.isFinite(verifiedMs)) return null;
  const expiresMs = verifiedMs + STEP_UP_TTL_MS;
  if (expiresMs <= now.getTime()) return null;
  return new Date(expiresMs).toISOString();
}

export async function loadAuthSession(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  now: Date
): Promise<void> {
  c.set('authUser', null);
  c.set('authSession', null);

  const reqUrl = getExternalRequestUrl(c);
  const cookieName = getSessionCookieName(reqUrl);
  const rawToken = parseCookie(c.req.header('cookie'), cookieName);
  if (!rawToken) return;

  await ensureSessionCredentialColumn(c.env.DB);
  const tokenHash = await hashSecretToken('session', rawToken, c.env, reqUrl);
  const nowIso = now.toISOString();

  const row = await c.env.DB.prepare(
    `SELECT
       s.id AS session_id,
       s.user_id,
       s.device_label,
       s.credential_id,
       s.rotated_at,
       s.step_up_verified_at,
       s.expires_at,
       s.created_at,
       s.revoked_at,
       s.rotated_replaced_at,
       u.display_name,
       u.is_owner,
       u.status AS user_status
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`
  )
    .bind(tokenHash)
    .first<{
      session_id: string;
      user_id: string;
      device_label: string;
      credential_id: string | null;
      rotated_at: string;
      step_up_verified_at: string | null;
      expires_at: string;
      created_at: string;
      revoked_at: string | null;
      rotated_replaced_at: string | null;
      display_name: string;
      is_owner: number;
      user_status: AuthUser['status'];
    }>();

  const createdMs = row ? Date.parse(row.created_at) : NaN;
  const exceededAbsoluteMax =
    Number.isFinite(createdMs) &&
    now.getTime() - createdMs >= SESSION_ABSOLUTE_MAX_MS;

  if (
    !row ||
    row.revoked_at !== null ||
    row.expires_at <= nowIso ||
    exceededAbsoluteMax ||
    row.user_status !== 'active'
  ) {
    if (!row || row.rotated_replaced_at === null) {
      c.header('Set-Cookie', buildClearSessionCookieHeader(reqUrl), {
        append: true,
      });
    }
    return;
  }

  const user: AuthUser = {
    id: row.user_id,
    displayName: row.display_name,
    isOwner: row.is_owner === 1,
    status: row.user_status,
  };

  let session: AuthSession = {
    id: row.session_id,
    userId: row.user_id,
    deviceLabel: row.device_label,
    credentialId: row.credential_id,
    rotatedAt: row.rotated_at,
    stepUpVerifiedAt: row.step_up_verified_at,
    expiresAt: row.expires_at,
  };

  // Transparent background session rotation every 24h (sliding 14-day lifetime)
  const rotatedMs = Date.parse(row.rotated_at);
  if (
    Number.isFinite(rotatedMs) &&
    now.getTime() - rotatedMs >= SESSION_ROTATE_INTERVAL_MS
  ) {
    const rotClaim = await c.env.DB.prepare(
      `UPDATE sessions SET revoked_at = ?, rotated_replaced_at = ? WHERE id = ? AND revoked_at IS NULL`
    )
      .bind(nowIso, nowIso, row.session_id)
      .run();

    if ((rotClaim.meta.changes ?? 0) !== 1) {
      return;
    }

    const rotated = await createSession(c.env.DB, c.env, reqUrl, {
      userId: row.user_id,
      deviceLabel: row.device_label,
      credentialId: row.credential_id,
      now,
      withStepUp: false,
      preserveStepUpAt: row.step_up_verified_at,
      preserveCreatedAt: row.created_at,
    });

    await c.env.DB.prepare(
      `UPDATE push_subscriptions SET session_id = ? WHERE user_id = ? AND session_id = ?`
    )
      .bind(rotated.sessionId, row.user_id, row.session_id)
      .run()
      .catch(() => null);

    session = rotated.session;
    c.header(
      'Set-Cookie',
      buildSessionCookieHeader(
        reqUrl,
        rotated.rawToken,
        SESSION_TTL_SECONDS
      ),
      { append: true }
    );
  }

  c.set('authUser', user);
  c.set('authSession', session);
}
