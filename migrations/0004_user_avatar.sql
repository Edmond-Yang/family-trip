-- Add custom user avatar (preset color+icon token or compressed square image data URL)
ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT '';
