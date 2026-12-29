-- Migration 0004: Automated Custom Domain & SSL Checker + Live Resource Metering
-- Safe additive migration (no destructive drops).

-- Track live Cloudflare DNS & SSL verification state on deployments
ALTER TABLE deployments ADD COLUMN ssl_status TEXT DEFAULT 'checking';
ALTER TABLE deployments ADD COLUMN ssl_last_checked_at TEXT;
ALTER TABLE deployments ADD COLUMN ssl_detail TEXT;

-- Daily & Monthly resource metering counters per reseller host (D1 atomic counters)
CREATE TABLE IF NOT EXISTS reseller_usage_metrics (
  id                  TEXT PRIMARY KEY,
  deployment_id       TEXT NOT NULL,
  period_key          TEXT NOT NULL,
  period_type         TEXT NOT NULL CHECK (period_type IN ('daily', 'monthly')),
  api_requests        INTEGER NOT NULL DEFAULT 0,
  bandwidth_mb        REAL NOT NULL DEFAULT 0,
  topup_count         INTEGER NOT NULL DEFAULT 0,
  quota_requests      INTEGER NOT NULL DEFAULT 100000,
  quota_bandwidth_mb  REAL NOT NULL DEFAULT 5120,
  quota_topups        INTEGER NOT NULL DEFAULT 2000,
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (deployment_id, period_key, period_type),
  FOREIGN KEY (deployment_id) REFERENCES deployments(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_reseller_usage_dep_period
  ON reseller_usage_metrics (deployment_id, period_type, period_key);
