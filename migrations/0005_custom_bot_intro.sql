-- 0005_custom_bot_intro.sql
-- Additive migration for Custom Introduction & Branding (Admin Dashboard + Telegram Bot /start webhook).

CREATE TABLE IF NOT EXISTS bot_intro_configs (
  bot_id              TEXT PRIMARY KEY,
  bot_name            TEXT NOT NULL DEFAULT '',
  bot_tagline         TEXT NOT NULL DEFAULT '',
  welcome_message     TEXT NOT NULL DEFAULT '',
  parse_mode          TEXT NOT NULL DEFAULT 'HTML',
  banner_image_url    TEXT NOT NULL DEFAULT '',
  inline_buttons_json TEXT NOT NULL DEFAULT '[]',
  bot_token_enc       TEXT NOT NULL DEFAULT '',
  bot_token_hint      TEXT NOT NULL DEFAULT '',
  webhook_secret_enc  TEXT NOT NULL DEFAULT '',
  webhook_secret_hint TEXT NOT NULL DEFAULT '',
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_bot_intro_configs_updated
  ON bot_intro_configs (updated_at DESC);
