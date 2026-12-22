-- Add pin support for expense items (pinned items stay at top of list)
ALTER TABLE expenses ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_expenses_trip_pinned
  ON expenses(trip_id, is_pinned DESC, spent_at DESC, created_at DESC);
