-- 0009_demo_account_permissions.sql
-- Adds Demo / Production account mode & granular production permission flags on buyers,
-- plus a dedicated admin_audit_logs table so permission upgrades/downgrades are persisted
-- independently of deployment_logs foreign keys.

ALTER TABLE buyers ADD COLUMN account_mode TEXT NOT NULL DEFAULT 'production' CHECK (account_mode IN ('demo', 'production'));
ALTER TABLE buyers ADD COLUMN allow_production_build INTEGER NOT NULL DEFAULT 0 CHECK (allow_production_build IN (0, 1));
ALTER TABLE buyers ADD COLUMN allow_custom_domain INTEGER NOT NULL DEFAULT 0 CHECK (allow_custom_domain IN (0, 1));
ALTER TABLE buyers ADD COLUMN allow_live_api INTEGER NOT NULL DEFAULT 0 CHECK (allow_live_api IN (0, 1));

CREATE INDEX IF NOT EXISTS idx_buyers_account_mode ON buyers(account_mode, allow_production_build);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id           TEXT PRIMARY KEY,
  actor        TEXT NOT NULL DEFAULT 'admin',
  action       TEXT NOT NULL,
  target_type  TEXT NOT NULL DEFAULT 'buyer',
  target_id    TEXT NOT NULL,
  target_label TEXT,
  level        TEXT NOT NULL DEFAULT 'info' CHECK (level IN ('info', 'warn', 'error', 'success')),
  message      TEXT NOT NULL,
  meta_json    TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created ON admin_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_target ON admin_audit_logs(target_type, target_id, created_at DESC);
