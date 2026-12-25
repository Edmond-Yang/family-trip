-- Add per-expense recorded timezone and explicit pre-trip flag
ALTER TABLE expenses ADD COLUMN spent_timezone TEXT;
ALTER TABLE expenses ADD COLUMN is_pre_trip INTEGER NOT NULL DEFAULT 0;
