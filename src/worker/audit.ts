import { encryptField } from './crypto';
import type { Env } from './types';

let auditTableReady = false;

export async function ensureAuditLogsTable(db: D1Database): Promise<void> {
  if (auditTableReady) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        trip_id TEXT,
        actor_user_id TEXT NOT NULL,
        actor_name TEXT NOT NULL DEFAULT '',
        action TEXT NOT NULL,
        target_id TEXT,
        summary TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      )`
    )
    .run();
  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_audit_logs_trip_created
       ON audit_logs(trip_id, created_at DESC)`
    )
    .run();
  auditTableReady = true;
}

export async function recordAuditLog(
  db: D1Database,
  params: {
    tripId?: string | null;
    actorUserId: string;
    actorName: string;
    action: string;
    targetId?: string | null;
    summary: string;
    nowIso: string;
    env?: Env;
  }
): Promise<void> {
  try {
    await ensureAuditLogsTable(db);
    const id = crypto.randomUUID();
    const rawSummary = params.summary.slice(0, 200);
    const storedSummary =
      params.env?.DATA_ENCRYPTION_KEY && params.tripId
        ? await encryptField(
            rawSummary,
            `audit:${params.tripId}:${id}:summary`,
            params.env
          )
        : rawSummary;
    await db
      .prepare(
        `INSERT INTO audit_logs (id, trip_id, actor_user_id, actor_name, action, target_id, summary, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        params.tripId ?? null,
        params.actorUserId,
        params.actorName.slice(0, 64),
        params.action.slice(0, 48),
        params.targetId ?? null,
        storedSummary,
        params.nowIso
      )
      .run();
  } catch {
    // Audit logging is best-effort and must never break primary mutations
  }
}
