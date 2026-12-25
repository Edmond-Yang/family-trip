-- Per-user personal credit card FX fee and cashback preferences (NULL = inherit trip default)
ALTER TABLE users ADD COLUMN personal_fx_fee_bps INTEGER;
ALTER TABLE users ADD COLUMN personal_cashback_bps INTEGER;
