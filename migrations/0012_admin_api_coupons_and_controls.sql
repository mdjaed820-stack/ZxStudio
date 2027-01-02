-- Migration 0012: External Admin API Extensions (Coupons & Pricing Controls)
-- Strictly idempotent (CREATE TABLE IF NOT EXISTS, CREATE INDEX IF NOT EXISTS).
-- Note: buyers.api_role and catalog_projects.maintenance_mode are added idempotently via ensureSchema() safeAlterAddColumn at runtime.

CREATE TABLE IF NOT EXISTS coupons (
  id             TEXT PRIMARY KEY,
  code           TEXT NOT NULL UNIQUE,
  discount_type  TEXT NOT NULL CHECK (discount_type IN ('percent', 'fixed')),
  discount_value REAL NOT NULL CHECK (discount_value > 0),
  max_uses       INTEGER,
  used_count     INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  is_active      INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  expires_at     TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_coupons_code_active
  ON coupons (code, is_active);

CREATE INDEX IF NOT EXISTS idx_coupons_expires
  ON coupons (is_active, expires_at);
