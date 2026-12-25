-- Per-user default currency preference (NULL = follow trip default foreign currency)
ALTER TABLE users ADD COLUMN personal_default_currency TEXT;
