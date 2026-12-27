-- Master Auto-Provisioning SaaS Control Panel (Cloudflare D1 / SQLite)
-- Migration: 0001_master_saas.sql
--
-- RULES:
--   1. Never run CREATE TABLE inside API handlers; apply via `wrangler d1 migrations apply`.
--   2. Free pool accounts NEVER get R2 buckets. All client assets share the single
--      Master R2 bucket under prefix `sites/{deployment_id}/`.
--   3. Cloudflare API tokens are stored strictly as Web Crypto AES-GCM ciphertext (`api_token_enc`).
--   4. No account allocation or DNS zone creation happens until payment is verified.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- 1. Catalog Projects (templates with Best-Fit capacity weight)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS catalog_projects (
  id                 TEXT PRIMARY KEY,
  slug               TEXT NOT NULL UNIQUE,
  name               TEXT NOT NULL,
  tagline            TEXT NOT NULL,
  description        TEXT NOT NULL,
  tier_name          TEXT NOT NULL CHECK (tier_name IN ('dedicated', 'shared_medium', 'shared_light')),
  capacity_weight    INTEGER NOT NULL CHECK (capacity_weight IN (20, 50, 100)),
  price_bdt          INTEGER NOT NULL CHECK (price_bdt >= 0),
  renewal_bdt        INTEGER NOT NULL CHECK (renewal_bdt >= 0),
  billing_days       INTEGER NOT NULL DEFAULT 30 CHECK (billing_days > 0),
  demo_url           TEXT,
  thumbnail_url      TEXT,
  github_repo        TEXT NOT NULL,
  github_workflow    TEXT NOT NULL DEFAULT 'provision.yml',
  github_ref         TEXT NOT NULL DEFAULT 'main',
  bundle_version     TEXT NOT NULL DEFAULT '1.0.0',
  domain_mode        TEXT NOT NULL DEFAULT 'custom_domain' CHECK (domain_mode IN ('custom_domain', 'free_subdomain')),
  features_json      TEXT NOT NULL DEFAULT '[]',
  release_notes_json TEXT NOT NULL DEFAULT '[]',
  is_active          INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS releases (
  id                    TEXT PRIMARY KEY,
  project_id            TEXT NOT NULL,
  version               TEXT NOT NULL,
  title                 TEXT NOT NULL DEFAULT '',
  release_notes         TEXT NOT NULL DEFAULT '',
  highlights_json       TEXT NOT NULL DEFAULT '[]',
  d1_migration_required INTEGER NOT NULL DEFAULT 0 CHECK (d1_migration_required IN (0, 1)),
  breaking              INTEGER NOT NULL DEFAULT 0 CHECK (breaking IN (0, 1)),
  released_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (project_id) REFERENCES catalog_projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_releases_project
  ON releases (project_id, released_at DESC);

-- Multi-Version Release Tag Selector (legacy vs latest purchasable versions)
CREATE TABLE IF NOT EXISTS product_releases (
  id              TEXT PRIMARY KEY,
  product_id      TEXT NOT NULL,
  version_label   TEXT NOT NULL,
  release_tag     TEXT NOT NULL,
  price_bdt       INTEGER NOT NULL DEFAULT 0 CHECK (price_bdt >= 0),
  changelog_short TEXT NOT NULL DEFAULT '',
  is_latest       INTEGER NOT NULL DEFAULT 0 CHECK (is_latest IN (0, 1)),
  is_active       INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (product_id) REFERENCES catalog_projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_product_releases_product
  ON product_releases (product_id, is_latest DESC, created_at DESC);

-- ---------------------------------------------------------------------------
-- 2. Cloudflare Free Account Pool (100 capacity units per free account)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cf_accounts (
  id                TEXT PRIMARY KEY,
  label             TEXT NOT NULL,
  cf_email          TEXT NOT NULL,
  cf_account_id     TEXT NOT NULL UNIQUE,
  account_subdomain TEXT, -- Free *.workers.dev subdomain slug for this pool account
  api_token_enc     TEXT NOT NULL, -- AES-GCM encrypted format: v1:<iv_b64>:<ct_b64>
  token_hint        TEXT NOT NULL, -- Last 4 chars only for operator identification
  max_capacity      INTEGER NOT NULL DEFAULT 100 CHECK (max_capacity > 0),
  used_capacity     INTEGER NOT NULL DEFAULT 0 CHECK (used_capacity >= 0 AND used_capacity <= max_capacity),
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled', 'flagged', 'full')),
  purpose           TEXT NOT NULL DEFAULT 'production' CHECK (purpose IN ('production', 'demo')),
  notes             TEXT,
  last_checked_at   TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Best-Fit Packing index: filters active production accounts and orders by smallest remaining headroom first
CREATE INDEX IF NOT EXISTS idx_cf_accounts_best_fit
  ON cf_accounts (purpose, status, (max_capacity - used_capacity) ASC);

-- ---------------------------------------------------------------------------
-- 3. Buyers (never given source code, GitHub access, or Cloudflare access)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS buyers (
  id                TEXT PRIMARY KEY,
  email             TEXT NOT NULL UNIQUE,
  full_name         TEXT NOT NULL,
  phone             TEXT,
  avatar_url        TEXT,
  auth_provider     TEXT NOT NULL DEFAULT 'password' CHECK (auth_provider IN ('password', 'google')),
  password_hash     TEXT NOT NULL DEFAULT '', -- PBKDF2 / scrypt hash stored server-side
  role              TEXT NOT NULL DEFAULT 'buyer' CHECK (role IN ('buyer', 'admin')),
  is_active         INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ---------------------------------------------------------------------------
-- 4. Deployments (payment-gated lifecycle from order to live site)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS deployments (
  id                  TEXT PRIMARY KEY,
  buyer_id            TEXT NOT NULL,
  project_id          TEXT NOT NULL,
  cf_account_id       TEXT, -- NULL until payment verified & Best-Fit allocation runs
  domain              TEXT NOT NULL,
  domain_normalized   TEXT NOT NULL UNIQUE,
  domain_mode         TEXT NOT NULL DEFAULT 'custom_domain' CHECK (domain_mode IN ('custom_domain', 'free_subdomain')),
  buyer_domain        TEXT, -- Optional attached custom domain; cleared safely on Remove Domain
  workers_dev         INTEGER NOT NULL DEFAULT 0 CHECK (workers_dev IN (0, 1)),
  workers_dev_url     TEXT, -- Live https://{worker_name}.{account_subdomain}.workers.dev fallback/primary URL
  is_preview_subdomain INTEGER NOT NULL DEFAULT 0 CHECK (is_preview_subdomain IN (0, 1)),
  capacity_weight     INTEGER NOT NULL CHECK (capacity_weight IN (20, 50, 100)),
  r2_prefix           TEXT NOT NULL, -- Centralized Master R2 prefix: sites/{deployment_id}/

  -- Payment tracking (Central TakaPulse checkout + manual TrxID fallback)
  amount_bdt           INTEGER NOT NULL CHECK (amount_bdt >= 0),
  payment_provider     TEXT DEFAULT 'takapulse' CHECK (payment_provider IN ('takapulse', 'manual')),
  gateway_invoice_id   TEXT UNIQUE,
  gateway_checkout_url TEXT,
  payment_method       TEXT CHECK (payment_method IN ('bkash', 'nagad', 'rocket', 'usdt_bep20')),
  payment_sender       TEXT,
  payment_trx_id       TEXT UNIQUE,
  payment_verified_at  TEXT,
  payment_verified_by  TEXT,

  -- Lifecycle state machine
  status              TEXT NOT NULL DEFAULT 'awaiting_payment' CHECK (
    status IN (
      'awaiting_payment',
      'payment_submitted',
      'awaiting_ns',
      'provisioning',
      'updating',
      'live',
      'suspended',
      'suspended_expired',
      'failed',
      'cancelled_ns_expired'
    )
  ),

  -- Cloudflare Zone / Nameservers (created only after payment verification)
  cf_zone_id          TEXT,
  cf_nameservers_json TEXT, -- JSON array of 2 nameservers assigned by Cloudflare
  ns_verified_at      TEXT,
  ns_deadline_at      TEXT, -- +48h to +72h deadline before Cron deletes pending zone & releases capacity

  -- Provisioned resources (inside owner's pool account)
  client_d1_id        TEXT,
  client_d1_name      TEXT,
  client_worker_name  TEXT,
  deployed_version    TEXT,
  product_release_id  TEXT,
  release_tag         TEXT,
  version_label       TEXT,
  live_url            TEXT,
  admin_setup_url     TEXT, -- One-time setup link handed to buyer
  admin_setup_used_at TEXT,

  -- Zero-leak one-time GitHub Actions job token (SHA-256 hex digest only)
  job_token_hash      TEXT,
  job_token_expires   TEXT,
  job_token_used_at   TEXT,
  update_token_hash   TEXT, -- SHA-256 hex digest of per-deployment client update token
  update_available    INTEGER NOT NULL DEFAULT 0 CHECK (update_available IN (0, 1)),
  github_run_url      TEXT,
  last_error          TEXT,

  -- Subscription expiry
  expires_at          TEXT,
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),

  FOREIGN KEY (buyer_id) REFERENCES buyers(id) ON DELETE RESTRICT,
  FOREIGN KEY (project_id) REFERENCES catalog_projects(id) ON DELETE RESTRICT,
  FOREIGN KEY (cf_account_id) REFERENCES cf_accounts(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_deployments_buyer
  ON deployments (buyer_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_deployments_status_deadline
  ON deployments (status, ns_deadline_at);

CREATE INDEX IF NOT EXISTS idx_deployments_expiry
  ON deployments (status, expires_at);

CREATE INDEX IF NOT EXISTS idx_deployments_account
  ON deployments (cf_account_id, status);

-- ---------------------------------------------------------------------------
-- 5. Deployment Audit & Provisioning Logs
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS deployment_logs (
  id                TEXT PRIMARY KEY,
  deployment_id     TEXT NOT NULL,
  level             TEXT NOT NULL DEFAULT 'info' CHECK (level IN ('info', 'warn', 'error', 'success')),
  stage             TEXT NOT NULL, -- order | payment | allocation | dns | dispatch | deploy | cron | lifecycle
  message           TEXT NOT NULL,
  meta_json         TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),

  FOREIGN KEY (deployment_id) REFERENCES deployments(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_deploy_logs_dep
  ON deployment_logs (deployment_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 6. Buyer Support Tickets (order-linked support requests)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS support_tickets (
  id                TEXT PRIMARY KEY,
  deployment_id     TEXT NOT NULL,
  buyer_id          TEXT NOT NULL,
  subject           TEXT NOT NULL,
  message           TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),

  FOREIGN KEY (deployment_id) REFERENCES deployments(id) ON DELETE CASCADE,
  FOREIGN KEY (buyer_id) REFERENCES buyers(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_support_tickets_buyer
  ON support_tickets (buyer_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 7. White-Label Site Branding & Encrypted OAuth / System Settings
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS settings (
  key               TEXT PRIMARY KEY,
  value             TEXT,
  is_encrypted      INTEGER NOT NULL DEFAULT 0 CHECK (is_encrypted IN (0, 1)),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ---------------------------------------------------------------------------
-- 8. Dedicated Demo Deployment Jobs (isolated from buyer orders)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS demo_deployments (
  id                  TEXT PRIMARY KEY,
  project_id          TEXT NOT NULL,
  cf_account_id       TEXT NOT NULL,
  client_worker_name  TEXT NOT NULL,
  client_d1_id        TEXT,
  client_d1_name      TEXT NOT NULL,
  workers_dev_url     TEXT NOT NULL,
  r2_prefix           TEXT NOT NULL,
  status              TEXT NOT NULL DEFAULT 'provisioning',
  job_token_hash      TEXT,
  job_token_expires   TEXT,
  job_token_used_at   TEXT,
  last_error          TEXT,
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (project_id) REFERENCES catalog_projects(id) ON DELETE CASCADE,
  FOREIGN KEY (cf_account_id) REFERENCES cf_accounts(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_demo_deployments_project
  ON demo_deployments (project_id, updated_at DESC);
