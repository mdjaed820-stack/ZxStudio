-- Migration 0011: External Admin & Automation API (API Keys, Wallet Transactions, Installed Plugins)
-- Strictly idempotent (CREATE TABLE IF NOT EXISTS, CREATE INDEX IF NOT EXISTS).
-- Note: buyers.wallet_balance is added idempotently via ensureSchema() safeAlterAddColumn at runtime.

CREATE TABLE IF NOT EXISTS api_keys (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  key_hash     TEXT NOT NULL UNIQUE,
  key_prefix   TEXT NOT NULL,
  scopes       TEXT NOT NULL DEFAULT '["users:read","users:write","products:read","orders:write","demos:read","demos:write","plugins:read","plugins:write"]',
  is_active    INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  last_used_at TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL,
  type          TEXT NOT NULL CHECK (type IN ('credit', 'debit')),
  amount        REAL NOT NULL CHECK (amount > 0),
  balance_after REAL NOT NULL,
  reason        TEXT NOT NULL,
  actor         TEXT NOT NULL DEFAULT 'admin_api',
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (user_id) REFERENCES buyers(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS installed_plugins (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  version       TEXT NOT NULL,
  source_url    TEXT NOT NULL UNIQUE,
  manifest_json TEXT NOT NULL,
  is_enabled    INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
  installed_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_api_keys_active_hash
  ON api_keys (is_active, key_hash);

CREATE INDEX IF NOT EXISTS idx_wallet_tx_user_created
  ON wallet_transactions (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_installed_plugins_enabled
  ON installed_plugins (is_enabled, installed_at DESC);
