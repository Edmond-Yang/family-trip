-- Isolated per-trip secret store (values are AES-256-GCM encrypted at rest via Worker secret DATA_ENCRYPTION_KEY).
CREATE TABLE IF NOT EXISTS trip_secrets (
  trip_id TEXT NOT NULL,
  secret_key TEXT NOT NULL,
  encrypted_value TEXT NOT NULL,
  key_last4 TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (trip_id, secret_key),
  FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE
);
