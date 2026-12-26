import type { Context, Hono } from 'hono';
import { checkRateLimit, getExternalRequestUrl } from './security';
import { resolvePrimaryDeviceContext } from './session';
import type { AppDeps, AppVariables, Env } from './types';
import {
  isAllowedWebPushEndpoint,
  isWebPushConfigured,
  notifyUsersPush,
} from './web-push';

function requireAuth(c: Context<{ Bindings: Env; Variables: AppVariables }>) {
  const user = c.get('authUser');
  const session = c.get('authSession');
  if (!user || !session) return null;
  return { user, session };
}

const pushTableCheckedDbs = new WeakSet<D1Database>();

export async function ensurePushSubscriptionsTable(
  db: D1Database
): Promise<void> {
  if (pushTableCheckedDbs.has(db)) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        session_id TEXT,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        device_label TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`
    )
    .run();
  try {
    await db
      .prepare(`ALTER TABLE push_subscriptions ADD COLUMN session_id TEXT`)
      .run();
  } catch {
    // column already exists
  }
  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user
       ON push_subscriptions(user_id)`
    )
    .run();
  pushTableCheckedDbs.add(db);
}

export function registerPushRoutes(
  app: Hono<{ Bindings: Env; Variables: AppVariables }>,
  deps: AppDeps
) {
  app.get('/api/push/config', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    await ensurePushSubscriptionsTable(c.env.DB);
    const nowIso = deps.now().toISOString();
    const configured = isWebPushConfigured(c.env);
    const endpointQuery = c.req.query('endpoint')?.trim() || '';

    // Automatically prune stale push subscriptions whose login session is expired/revoked
    await c.env.DB.prepare(
      `DELETE FROM push_subscriptions
       WHERE user_id = ?
         AND session_id IS NOT NULL
         AND session_id NOT IN (
           SELECT id FROM sessions
           WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
         )`
    )
      .bind(auth.user.id, auth.user.id, nowIso)
      .run()
      .catch(() => null);

    // Check whether the current device is the single earliest primary device
    const [primaryCtx, rows] = await Promise.all([
      resolvePrimaryDeviceContext(c.env.DB, auth.user.id, auth.session, nowIso),
      c.env.DB.prepare(
        `SELECT id, endpoint, session_id, device_label, created_at, updated_at
         FROM push_subscriptions
         WHERE user_id = ?
         ORDER BY updated_at DESC`
      )
        .bind(auth.user.id)
        .all<{
          id: string;
          endpoint: string;
          session_id: string | null;
          device_label: string;
          created_at: string;
          updated_at: string;
        }>(),
    ]);
    const { currentIsPrimary } = primaryCtx;

    const list = rows.results ?? [];
    const currentEndpointSubscribed = endpointQuery
      ? list.some((r) => r.endpoint === endpointQuery)
      : false;

    return c.json({
      configured,
      vapidPublicKey: configured ? c.env.VAPID_PUBLIC_KEY!.trim() : null,
      subscriptionCount: list.length,
      currentEndpointSubscribed,
      currentIsPrimary,
      subscriptions: list.map((r) => {
        const isCurrent = endpointQuery
          ? r.endpoint === endpointQuery
          : r.session_id === auth.session.id;
        return {
          id: r.id,
          session_id: r.session_id,
          device_label: r.device_label || '推播裝置',
          updated_at: r.updated_at,
          is_current: isCurrent,
          can_remove: isCurrent || currentIsPrimary,
        };
      }),
    });
  });

  app.post('/api/push/subscribe', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);
    if (!isWebPushConfigured(c.env)) {
      return c.json(
        { error: '伺服器尚未設定 VAPID 推播金鑰（VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY）' },
        503
      );
    }

    const body = (await c.req.json().catch(() => ({}))) as {
      endpoint?: string;
      keys?: { p256dh?: string; auth?: string };
      deviceLabel?: string;
    };

    const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
    const p256dh = typeof body.keys?.p256dh === 'string' ? body.keys.p256dh.trim() : '';
    const authKey = typeof body.keys?.auth === 'string' ? body.keys.auth.trim() : '';
    const appOrigin = new URL(getExternalRequestUrl(c)).origin;

    if (
      !isAllowedWebPushEndpoint(endpoint, appOrigin) ||
      p256dh.length < 32 ||
      p256dh.length > 256 ||
      !/^[A-Za-z0-9+/_=-]+$/.test(p256dh) ||
      authKey.length < 16 ||
      authKey.length > 128 ||
      !/^[A-Za-z0-9+/_=-]+$/.test(authKey)
    ) {
      return c.json({ error: '無效的推播訂閱資料或不受信任的推播端點' }, 400);
    }

    await ensurePushSubscriptionsTable(c.env.DB);
    const nowIso = deps.now().toISOString();
    const deviceLabel = (body.deviceLabel || auth.session.deviceLabel || '已登入裝置').slice(0, 64);

    // Block cross-user endpoint hijacking if the endpoint is actively bound to another logged-in user
    const existingOwner = await c.env.DB.prepare(
      `SELECT ps.user_id, ps.session_id, s.revoked_at, s.expires_at
       FROM push_subscriptions ps
       LEFT JOIN sessions s ON s.id = ps.session_id
       WHERE ps.endpoint = ?`
    )
      .bind(endpoint)
      .first<{
        user_id: string;
        session_id: string | null;
        revoked_at: string | null;
        expires_at: string | null;
      }>();

    if (existingOwner && existingOwner.user_id !== auth.user.id) {
      const otherSessionStillActive =
        existingOwner.session_id === null ||
        (existingOwner.revoked_at === null &&
          typeof existingOwner.expires_at === 'string' &&
          existingOwner.expires_at > nowIso);
      if (otherSessionStillActive) {
        return c.json({ error: '此推播端點已綁定其他登入中的帳號' }, 409);
      }
    }

    // Replace any stale endpoint previously bound to this same login session
    await c.env.DB.prepare(
      `DELETE FROM push_subscriptions
       WHERE user_id = ? AND session_id = ? AND endpoint != ?`
    )
      .bind(auth.user.id, auth.session.id, endpoint)
      .run();

    await c.env.DB.prepare(
      `INSERT INTO push_subscriptions (id, user_id, session_id, endpoint, p256dh, auth, device_label, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET
         user_id = excluded.user_id,
         session_id = excluded.session_id,
         p256dh = excluded.p256dh,
         auth = excluded.auth,
         device_label = excluded.device_label,
         updated_at = excluded.updated_at`
    )
      .bind(
        crypto.randomUUID(),
        auth.user.id,
        auth.session.id,
        endpoint,
        p256dh,
        authKey,
        deviceLabel,
        nowIso,
        nowIso
      )
      .run();

    const countRow = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM push_subscriptions WHERE user_id = ?`
    )
      .bind(auth.user.id)
      .first<{ cnt: number }>();

    return c.json({ ok: true, subscriptionCount: countRow?.cnt ?? 1 });
  });

  app.delete('/api/push/subscribe', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);

    await ensurePushSubscriptionsTable(c.env.DB);
    const nowIso = deps.now().toISOString();
    const body = (await c.req.json().catch(() => ({}))) as {
      id?: string;
      endpoint?: string;
      all?: boolean;
    };

    const { currentIsPrimary } = await resolvePrimaryDeviceContext(
      c.env.DB,
      auth.user.id,
      auth.session,
      nowIso
    );

    if (body.all) {
      if (!currentIsPrimary) {
        return c.json({ error: '僅主要裝置可一鍵關閉所有裝置的推播' }, 403);
      }
      await c.env.DB.prepare(
        `DELETE FROM push_subscriptions WHERE user_id = ?`
      )
        .bind(auth.user.id)
        .run();
    } else if (typeof body.id === 'string' && body.id.trim()) {
      const target = await c.env.DB.prepare(
        `SELECT id, session_id, endpoint FROM push_subscriptions WHERE user_id = ? AND id = ?`
      )
        .bind(auth.user.id, body.id.trim())
        .first<{ id: string; session_id: string | null; endpoint: string }>();
      if (target) {
        const isSelf =
          target.session_id === auth.session.id ||
          (typeof body.endpoint === 'string' &&
            body.endpoint.trim() === target.endpoint);
        if (!isSelf && !currentIsPrimary) {
          return c.json(
            { error: '僅能移除目前裝置的推播，或由主要裝置關閉其他裝置' },
            403
          );
        }
        await c.env.DB.prepare(
          `DELETE FROM push_subscriptions WHERE user_id = ? AND id = ?`
        )
          .bind(auth.user.id, target.id)
          .run();
      }
    } else if (typeof body.endpoint === 'string' && body.endpoint.trim()) {
      await c.env.DB.prepare(
        `DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?`
      )
        .bind(auth.user.id, body.endpoint.trim())
        .run();
    }

    const countRow = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM push_subscriptions WHERE user_id = ?`
    )
      .bind(auth.user.id)
      .first<{ cnt: number }>();

    return c.json({ ok: true, subscriptionCount: countRow?.cnt ?? 0 });
  });

  app.post('/api/push/test', async (c) => {
    const auth = requireAuth(c);
    if (!auth) return c.json({ error: '請先登入' }, 401);
    if (!isWebPushConfigured(c.env)) {
      return c.json(
        { error: '伺服器尚未設定 VAPID 推播金鑰' },
        503
      );
    }

    const now = deps.now();
    const testLimit = await checkRateLimit(
      c.env.DB,
      `push_test:${auth.user.id}`,
      5,
      60,
      now
    );
    if (!testLimit.allowed) {
      return c.json({ error: '測試通知發送過於頻繁，請稍候再試' }, 429);
    }

    await ensurePushSubscriptionsTable(c.env.DB);
    const result = await notifyUsersPush(
      c.env.DB,
      c.env,
      [auth.user.id],
      {
        title: 'Kairos 旅遊助手 · 測試通知',
        body: `${auth.user.displayName}，這台裝置已成功啟用系統推播通知！`,
        url: '/',
        tag: 'family-trip-test',
      },
      now.toISOString()
    );

    if (result.sent === 0) {
      return c.json(
        {
          ok: false,
          error:
            result.removed > 0
              ? '推播訂閱已失效並自動清除，請重新開啟推播'
              : '尚未在此裝置啟用推播，或推播服務暫時無回應',
          ...result,
        },
        400
      );
    }

    return c.json({ ok: true, ...result });
  });
}
