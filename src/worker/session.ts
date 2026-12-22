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
export const SESSION_ROTATE_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const STEP_UP_TTL_MS = 5 * 60 * 1000; // 5 minutes for sensitive actions
export const CHALLENGE_TTL_MS = 3 * 60 * 1000; // 3 minutes

export async function createSession(
  db: D1Database,
  env: Env,
  reqUrl: string,
  params: {
    userId: string;
    deviceLabel: string;
    now: Date;
    withStepUp: boolean;
    preserveStepUpAt?: string | null;
  }
): Promise<{ sessionId: string; rawToken: string; session: AuthSession }> {
  const sessionId = crypto.randomUUID();
  const rawToken = randomBase64Url(32);
  const tokenHash = await hashSecretToken('session', rawToken, env, reqUrl);
  const nowIso = params.now.toISOString();
  const expiresAt = new Date(
    params.now.getTime() + SESSION_TTL_SECONDS * 1000
  ).toISOString();
  const stepUpVerifiedAt = params.withStepUp
    ? nowIso
    : (params.preserveStepUpAt ?? null);

  await db
    .prepare(
      `INSERT INTO sessions (id, token_hash, user_id, device_label, rotated_at, step_up_verified_at, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      sessionId,
      tokenHash,
      params.userId,
      params.deviceLabel.slice(0, 64),
      nowIso,
      stepUpVerifiedAt,
      expiresAt,
      nowIso
    )
    .run();

  return {
    sessionId,
    rawToken,
    session: {
      id: sessionId,
      userId: params.userId,
      deviceLabel: params.deviceLabel.slice(0, 64),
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

  const tokenHash = await hashSecretToken('session', rawToken, c.env, reqUrl);
  const nowIso = now.toISOString();

  const row = await c.env.DB.prepare(
    `SELECT
       s.id AS session_id,
       s.user_id,
       s.device_label,
       s.rotated_at,
       s.step_up_verified_at,
       s.expires_at,
       s.revoked_at,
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
      rotated_at: string;
      step_up_verified_at: string | null;
      expires_at: string;
      revoked_at: string | null;
      display_name: string;
      is_owner: number;
      user_status: AuthUser['status'];
    }>();

  if (
    !row ||
    row.revoked_at !== null ||
    row.expires_at <= nowIso ||
    row.user_status !== 'active'
  ) {
    c.header('Set-Cookie', buildClearSessionCookieHeader(reqUrl), {
      append: true,
    });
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
    await c.env.DB.prepare(
      `UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`
    )
      .bind(nowIso, row.session_id)
      .run();

    const rotated = await createSession(c.env.DB, c.env, reqUrl, {
      userId: row.user_id,
      deviceLabel: row.device_label,
      now,
      withStepUp: false,
      preserveStepUpAt: row.step_up_verified_at,
    });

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
