-- Multi-Domain Pool & Strict Root Domain Protection
-- Supports multiple base domains across the same or different Cloudflare accounts,
-- per-domain encrypted DNS API tokens, demo/reseller eligibility flags, and
-- linking deployments / demo_deployments to their managed_domain_id for automated DNS cleanup.

CREATE TABLE IF NOT EXISTS managed_domains (
  id TEXT PRIMARY KEY,
  domain_name TEXT NOT NULL UNIQUE,
  zone_id TEXT NOT NULL,
  dns_api_token_enc TEXT NOT NULL DEFAULT '',
  dns_api_token_hint TEXT,
  default_cname_target TEXT NOT NULL DEFAULT '',
  allow_for_demo INTEGER NOT NULL DEFAULT 1,
  allow_for_reseller INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_managed_domains_active_flags
  ON managed_domains (is_active, allow_for_demo, allow_for_reseller);

ALTER TABLE deployments ADD COLUMN managed_domain_id TEXT;
ALTER TABLE demo_deployments ADD COLUMN managed_domain_id TEXT;
ALTER TABLE demo_deployments ADD COLUMN custom_domain TEXT;

CREATE INDEX IF NOT EXISTS idx_deployments_managed_domain
  ON deployments (managed_domain_id);

CREATE INDEX IF NOT EXISTS idx_demo_deployments_managed_domain
  ON demo_deployments (managed_domain_id);
