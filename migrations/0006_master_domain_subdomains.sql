-- 0006_master_domain_subdomains.sql
-- Additive migration for Automated Subdomain Routing & SSL System.
-- Adds branded subdomain tracking & Cloudflare DNS record IDs to reseller deployments and demo hosts.

ALTER TABLE deployments ADD COLUMN branded_subdomain TEXT;
ALTER TABLE deployments ADD COLUMN cf_dns_record_id TEXT;
ALTER TABLE deployments ADD COLUMN subdomain_dns_status TEXT DEFAULT 'propagating';
ALTER TABLE deployments ADD COLUMN subdomain_dns_error TEXT;

ALTER TABLE demo_deployments ADD COLUMN branded_subdomain TEXT;
ALTER TABLE demo_deployments ADD COLUMN cf_dns_record_id TEXT;
ALTER TABLE demo_deployments ADD COLUMN subdomain_dns_status TEXT DEFAULT 'propagating';
ALTER TABLE demo_deployments ADD COLUMN subdomain_dns_error TEXT;
ALTER TABLE demo_deployments ADD COLUMN expires_at TEXT;

CREATE INDEX IF NOT EXISTS idx_deployments_branded_subdomain
  ON deployments (branded_subdomain);

CREATE INDEX IF NOT EXISTS idx_demo_deployments_expires
  ON demo_deployments (expires_at, status);
