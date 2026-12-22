-- Family Trip 2027 - Initial Cloudflare D1 (SQLite) Schema
-- Security-first design:
--   - No plaintext invite tokens, session tokens, or recovery codes in DB (SHA-256 hashes only)
--   - Strict trip_id and visibility ('trip' | 'private') scoping
--   - Integer minor units for JPY/TWD financial calculations

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  is_owner INTEGER NOT NULL DEFAULT 0 CHECK (is_owner IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('active', 'pending_approval', 'disabled')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS webauthn_credentials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports_json TEXT NOT NULL DEFAULT '[]',
  device_label TEXT NOT NULL DEFAULT 'iPhone Safari',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_webauthn_credentials_user
  ON webauthn_credentials(user_id, revoked_at);

CREATE TABLE IF NOT EXISTS webauthn_challenges (
  id TEXT PRIMARY KEY,
  challenge TEXT NOT NULL UNIQUE,
  purpose TEXT NOT NULL CHECK (purpose IN ('owner_init', 'invite_register', 'login', 'rebind', 'step_up')),
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  invite_id TEXT,
  payload_json TEXT,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_webauthn_challenges_expires
  ON webauthn_challenges(expires_at);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_label TEXT NOT NULL DEFAULT 'iPhone Safari',
  rotated_at TEXT NOT NULL,
  step_up_verified_at TEXT,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_sessions_user
  ON sessions(user_id, expires_at);

CREATE TABLE IF NOT EXISTS recovery_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_expires
  ON rate_limits(expires_at);

CREATE TABLE IF NOT EXISTS trips (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  target_language TEXT NOT NULL DEFAULT 'ja' CHECK (target_language IN ('ja', 'ko', 'en', 'other')),
  base_currency TEXT NOT NULL DEFAULT 'TWD',
  default_foreign_currency TEXT NOT NULL DEFAULT 'JPY',
  default_fx_rate REAL NOT NULL DEFAULT 0.215 CHECK (default_fx_rate > 0),
  default_fx_fee_bps INTEGER NOT NULL DEFAULT 150 CHECK (default_fx_fee_bps >= 0),
  default_cashback_bps INTEGER NOT NULL DEFAULT 0 CHECK (default_cashback_bps >= 0),
  default_cashback_shared INTEGER NOT NULL DEFAULT 0 CHECK (default_cashback_shared IN (0, 1)),
  default_tax_refund_bps INTEGER NOT NULL DEFAULT 1000 CHECK (default_tax_refund_bps >= 0),
  custom_categories_json TEXT NOT NULL DEFAULT '["餐飲","交通","住宿","購物藥妝","門票體驗","伴手禮","其他"]',
  custom_phrases_json TEXT NOT NULL DEFAULT '[]',
  ai_models_json TEXT NOT NULL DEFAULT '{}',
  start_date TEXT,
  end_date TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS trip_members (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
  status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('active', 'pending_approval', 'revoked')),
  personal_cash_fx_rate REAL,
  joined_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (trip_id, user_id)
);

CREATE TABLE IF NOT EXISTS trip_invites (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  purpose TEXT NOT NULL DEFAULT 'join_trip' CHECK (purpose IN ('join_trip', 'rebind_passkey')),
  target_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  max_uses INTEGER NOT NULL DEFAULT 1 CHECK (max_uses >= 1),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  requires_approval INTEGER NOT NULL DEFAULT 1 CHECK (requires_approval IN (0, 1)),
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_trip_invites_trip
  ON trip_invites(trip_id, expires_at);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL REFERENCES users(id),
  paid_by TEXT REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'pending_split' CHECK (status IN ('pending_split', 'settled_split', 'personal')),
  visibility TEXT NOT NULL DEFAULT 'trip' CHECK (visibility IN ('trip', 'private')),
  split_mode TEXT NOT NULL DEFAULT 'equal' CHECK (split_mode IN ('equal', 'itemized', 'shares', 'exact')),
  title TEXT NOT NULL,
  merchant TEXT,
  category TEXT NOT NULL DEFAULT '旅遊',
  note TEXT NOT NULL DEFAULT '',
  spent_at TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'JPY',
  subtotal_minor INTEGER NOT NULL CHECK (subtotal_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  tip_minor INTEGER NOT NULL DEFAULT 0 CHECK (tip_minor >= 0),
  discount_minor INTEGER NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  tax_refund_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_refund_minor >= 0),
  tax_refund_mode TEXT NOT NULL DEFAULT 'proportional' CHECK (tax_refund_mode IN ('proportional', 'equal')),
  fx_rate REAL NOT NULL CHECK (fx_rate > 0),
  fx_source TEXT NOT NULL DEFAULT 'auto' CHECK (fx_source IN ('auto', 'cash_avg', 'manual')),
  fx_fee_bps INTEGER NOT NULL DEFAULT 150 CHECK (fx_fee_bps >= 0),
  cashback_bps INTEGER NOT NULL DEFAULT 0 CHECK (cashback_bps >= 0),
  cashback_fixed_base INTEGER NOT NULL DEFAULT 0 CHECK (cashback_fixed_base >= 0),
  cashback_shared INTEGER NOT NULL DEFAULT 0 CHECK (cashback_shared IN (0, 1)),
  actual_base_before_fee_minor INTEGER CHECK (actual_base_before_fee_minor IS NULL OR actual_base_before_fee_minor >= 0),
  actual_fx_fee_base_minor INTEGER CHECK (actual_fx_fee_base_minor IS NULL OR actual_fx_fee_base_minor >= 0),
  override_base_total_minor INTEGER CHECK (override_base_total_minor IS NULL OR override_base_total_minor >= 0),
  split_config_json TEXT NOT NULL DEFAULT '{}',
  receipt_r2_keys_json TEXT NOT NULL DEFAULT '[]',
  idempotency_key TEXT UNIQUE,
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_expenses_trip_active
  ON expenses(trip_id, deleted_at, spent_at DESC);

CREATE TABLE IF NOT EXISTS expense_items (
  id TEXT PRIMARY KEY,
  expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  translated_label TEXT,
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  participant_ids_json TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_expense_items_expense
  ON expense_items(expense_id, sort_order);

CREATE TABLE IF NOT EXISTS expense_splits (
  id TEXT PRIMARY KEY,
  expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  share_weight REAL NOT NULL DEFAULT 1,
  owed_foreign_minor INTEGER NOT NULL,
  owed_base_minor INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_expense_splits_unique
  ON expense_splits(expense_id, user_id);

CREATE TABLE IF NOT EXISTS settlement_marks (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  from_user_id TEXT NOT NULL REFERENCES users(id),
  to_user_id TEXT NOT NULL REFERENCES users(id),
  amount_base_minor INTEGER NOT NULL CHECK (amount_base_minor > 0),
  note TEXT NOT NULL DEFAULT '',
  marked_by TEXT NOT NULL REFERENCES users(id),
  marked_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS exchange_rates (
  currency_pair TEXT PRIMARY KEY,
  rate REAL NOT NULL CHECK (rate > 0),
  source TEXT NOT NULL,
  fetched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS ai_usage_logs (
  id TEXT PRIMARY KEY,
  trip_id TEXT REFERENCES trips(id) ON DELETE SET NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('translate_text', 'translate_image', 'parse_receipt')),
  model TEXT NOT NULL,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_user_time
  ON ai_usage_logs(user_id, created_at DESC);
