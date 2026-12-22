-- Add trip destination (for location-aware AI prompts) and home country (for customs/bring-back checks)
ALTER TABLE trips ADD COLUMN destination TEXT NOT NULL DEFAULT '';
ALTER TABLE trips ADD COLUMN home_country TEXT NOT NULL DEFAULT '台灣';
