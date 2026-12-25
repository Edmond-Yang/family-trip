-- Lightweight audit logs for expenses & security events + AI grant usage quota
CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  trip_id TEXT,
  actor_user_id TEXT NOT NULL,
  actor_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  target_id TEXT,
  summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_trip_created
  ON audit_logs(trip_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created
  ON audit_logs(actor_user_id, created_at DESC);
