-- Performance indexes for settlement marks, member status lookups, and AI usage queries
CREATE INDEX IF NOT EXISTS idx_settlement_marks_trip
  ON settlement_marks(trip_id, marked_at DESC);

CREATE INDEX IF NOT EXISTS idx_trip_members_user_status
  ON trip_members(user_id, status);

CREATE INDEX IF NOT EXISTS idx_ai_usage_trip
  ON ai_usage_logs(trip_id);

-- Support direct TWD (base currency) tax refund amount in addition to foreign tax_refund_minor
ALTER TABLE expenses ADD COLUMN tax_refund_base_minor INTEGER NOT NULL DEFAULT 0;
