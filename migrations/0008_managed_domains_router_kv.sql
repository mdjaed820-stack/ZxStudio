-- Add Reverse Proxy Router Worker (ROUTES_KV) credentials to managed_domains
-- Enables automatic subdomain -> live Worker URL syncing in Cloudflare Workers KV
-- without cross-account CNAME Error 1014 conflicts.

ALTER TABLE managed_domains ADD COLUMN router_account_id TEXT NOT NULL DEFAULT '';
ALTER TABLE managed_domains ADD COLUMN router_kv_namespace_id TEXT NOT NULL DEFAULT '';
ALTER TABLE managed_domains ADD COLUMN router_api_token_enc TEXT NOT NULL DEFAULT '';
ALTER TABLE managed_domains ADD COLUMN router_api_token_hint TEXT;
