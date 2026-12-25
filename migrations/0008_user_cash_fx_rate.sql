-- Per-user fixed cash exchange rate (NULL = follow trip/live FX rate)
ALTER TABLE users ADD COLUMN personal_cash_fx_rate REAL;
