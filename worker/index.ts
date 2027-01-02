/**
 * Auto Web Delivery — Master Control Panel API (Cloudflare Workers + Hono v5 + D1 + Master R2)
 *
 * Security invariants:
 *   1. Zero runtime CREATE TABLE statements; schema is managed strictly via migrations/0001_master_saas.sql.
 *   2. All SQL uses parameterized D1 `.prepare(...).bind(...)` statements.
 *   3. Cloudflare API tokens are encrypted at rest with Web Crypto AES-GCM (`api_token_enc`).
 *   4. Payment-gated: No pool account allocation or DNS zone creation before TrxID verification.
 *   5. Centralized Master R2 prefix `sites/{deployment_id}/` — zero R2 buckets on free pool accounts.
 *   6. Zero-leak GitHub Actions dispatch using 1-time SHA-256 hashed `job_token`.
 *
 * Deploy with: `npm i hono && wrangler deploy`
 */

import { Hono, type Context, type Next } from 'hono';
import {
  addCloudflareZone,
  attachWorkerCustomDomain,
  checkSubdomainDnsRecordStatus,
  checkZoneActiveStatus,
  checkZoneDnsAndSslStatus,
  createProxiedCnameRecord,
  type CloudflareDnsRecordResult,
  deleteCloudflareDnsRecord,
  deleteCloudflareZone,
  deletePendingZone,
  extractCleanOutputHostname,
  fetchAccountWorkersSubdomain,
  fetchZoneDetails,
  isStrictSubdomainHost,
  lookupCloudflareZoneByName,
  normalizeKvSubdomainKey,
  parseRouterKvRouteRef,
  parseWorkerCustomDomainRef,
  resolveWorkerOutputHostnameFromCloudflare,
  upsertRouterKvRoute,
  verifyCloudflareAccount,
  verifyCloudflareMasterZone,
  verifyRouterKvNamespace,
} from '../lib/cloudflare-api';
import {
  decryptToken,
  encryptToken,
  generateJobToken,
  getTokenHint,
  sha256Hex,
  timingSafeEqual,
} from '../lib/crypto';
import {
  fetchApkBuildStatus,
  fetchWorkflowRunAndExtractWorkersUrl,
  isValidGithubRepoSlug,
  pollWorkflowCompletionAndWorkersUrl,
  triggerApkBuildWorkflow,
  triggerProvisionWorkflow,
  type WorkflowWorkersUrlLookupResult,
} from '../lib/github-actions';
import {
  createTakaPulseCheckout,
  validateGatewayOrigin,
  verifyTakaPulseWebhook,
  type TakaPulseWebhookPayload,
} from '../lib/takapulse-api';
import {
  fetchAndValidateRemoteManifest,
  generateExternalApiKey,
  hasAnyRequiredApiScope,
  hasRequiredApiScope,
  mapExternalDemoStatus,
  matchSameOriginPluginUrl,
  normalizeAdminApiScopes,
  normalizeCouponCode,
  normalizePluginSlug,
  parseStoredApiScopes,
  validateOutgoingWebhookUrl,
  validatePluginManifest,
  validateTelegramChatId,
} from '../lib/external-admin-api';
import {
  buildAutoProductDetails,
  buildWorkersDevUrl,
  DEFAULT_MANAGED_ROOT_DOMAIN,
  formatBotIntroMessage,
  generateSubdomainLabel,
  canAccessLiveApi,
  canDeployCustomDomain,
  canRunProductionBuild,
  getPublicSiteHost,
  isDemoAccount,
  isNativeCustomDomainHost,
  isSafeBrandAssetUrl,
  isSafeIntroBannerUrl,
  isSafeTelegramButtonUrl,
  isUpgradeAvailable,
  LEGACY_GENERIC_PRODUCT_DESCRIPTION,
  makeR2Prefix,
  normalizeAccountMode,
  normalizeBotIdSlug,
  normalizeCnameTargetHost,
  normalizeCustomSubdomainLabel,
  normalizeDomain,
  normalizeFlag,
  normalizePreviewSlug,
  PROTECTED_ROOT_DOMAINS,
  resolveProductDetails,
  resolveSafeSupportChannels,
  ROOT_DOMAIN_BLOCKED_ERROR,
  safeHttpsUrl,
  validateHostAgainstProtectedRoots,
  validateTrxId,
  type AccountMode,
  type AllApisTestResult,
  type ApiDiagnosticCheckResult,
  type BotIntroButton,
  type BotIntroConfig,
  type BotIntroParseMode,
  type CapacityWeight,
  type CfAccountPurpose,
  type CfAccountRecord,
  type CfAccountStatus,
  type D1DatabaseLike,
  type D1PreparedLike,
  type DomainMode,
  type ExternalReleaseFeedItem,
  type HonoAppEnv,
  type LogLevel,
  type LogStage,
  type ManagedDomainRecord,
  type MasterDomainConfig,
  type PaymentMethod,
  type PublicManagedDomainOption,
  type SubdomainDnsStatus,
  type TierName,
  type AdminApiKeyRecord,
  type AdminApiScope,
  type CatalogPluginManifestItem,
  type CouponDiscountType,
  type CouponRecord,
  type DeploymentStatus,
  type ExternalOrderActionType,
  type ExternalUserRole,
  type ExternalUserStatus,
  type InstalledPluginRecord,
  type OutgoingWebhookConfig,
  type PluginManifestSchema,
  type PurchaseForUserBillingMode,
} from '../lib/types';

type AppContext = Context<HonoAppEnv>;

const app = new Hono<HonoAppEnv>();

// ---------------------------------------------------------------------------
// Utility & Logging Helpers
// ---------------------------------------------------------------------------

const PUBLIC_EDGE_CACHE_CONTROL =
  'public, max-age=60, s-maxage=300, stale-while-revalidate=600';

function newId(prefix: string): string {
  const rand = crypto.getRandomValues(new Uint8Array(8));
  const hex = Array.from(rand, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

function addHoursIso(hours: number): string {
  return new Date(Date.now() + hours * 3600 * 1000).toISOString();
}

function addDaysIso(days: number): string {
  return new Date(Date.now() + days * 86400 * 1000).toISOString();
}

async function writeLog(
  c: AppContext | HonoAppEnv['Bindings'],
  deploymentId: string,
  level: LogLevel,
  stage: LogStage,
  message: string,
  meta?: Record<string, string | number | boolean | null>
): Promise<void> {
  const db = 'env' in c ? c.env.MASTER_DB : c.MASTER_DB;
  await db
    .prepare(
      `INSERT INTO deployment_logs (id, deployment_id, level, stage, message, meta_json, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
    )
    .bind(
      newId('log'),
      deploymentId,
      level,
      stage,
      message,
      meta ? JSON.stringify(meta) : null,
      nowIso()
    )
    .run();
}

async function writeAdminAuditLog(
  c: AppContext | HonoAppEnv['Bindings'],
  input: {
    actor?: string;
    action: string;
    targetType?: string;
    targetId: string;
    targetLabel?: string | null;
    level?: LogLevel;
    message: string;
    meta?: Record<string, unknown> | null;
  }
): Promise<void> {
  const db = 'env' in c ? c.env.MASTER_DB : c.MASTER_DB;
  if (!db) return;
  try {
    await db
      .prepare(
        `INSERT INTO admin_audit_logs
           (id, actor, action, target_type, target_id, target_label, level, message, meta_json, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`
      )
      .bind(
        newId('audit'),
        input.actor ?? 'admin',
        input.action,
        input.targetType ?? 'buyer',
        input.targetId,
        input.targetLabel ?? null,
        input.level ?? 'info',
        input.message,
        input.meta ? JSON.stringify(input.meta) : null,
        nowIso()
      )
      .run();
  } catch {
    // Non-fatal: audit log table may still be initializing in transient environments
  }
}

function normalizeBuyerPublicRow(row: Record<string, unknown>) {
  const accountMode = normalizeAccountMode(
    typeof row.account_mode === 'string' ? row.account_mode : undefined
  );
  const isProd = accountMode === 'production';
  return {
    id: String(row.id ?? ''),
    email: String(row.email ?? ''),
    full_name: String(row.full_name ?? ''),
    phone: typeof row.phone === 'string' ? row.phone : null,
    avatar_url: typeof row.avatar_url === 'string' ? row.avatar_url : null,
    auth_provider: row.auth_provider === 'google' ? 'google' : 'password',
    role: row.role === 'admin' ? 'admin' : 'buyer',
    is_active: row.is_active === 1 || row.is_active === true,
    account_mode: accountMode,
    allow_production_build: isProd
      ? true
      : normalizeFlag(row.allow_production_build as boolean | number | null | undefined),
    allow_custom_domain: isProd
      ? true
      : normalizeFlag(row.allow_custom_domain as boolean | number | null | undefined),
    allow_live_api: isProd
      ? true
      : normalizeFlag(row.allow_live_api as boolean | number | null | undefined),
    created_at: String(row.created_at ?? nowIso()),
    updated_at: typeof row.updated_at === 'string' ? row.updated_at : undefined,
  };
}

function parseJsonStringArray(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function isValidWeight(w: unknown): w is CapacityWeight {
  return w === 20 || w === 50 || w === 100;
}

function isValidPaymentMethod(m: unknown): m is PaymentMethod {
  return m === 'bkash' || m === 'nagad' || m === 'rocket' || m === 'usdt_bep20';
}

function isValidAccountStatus(s: unknown): s is CfAccountStatus {
  return s === 'active' || s === 'disabled' || s === 'flagged' || s === 'full';
}

function isValidDomainMode(m: unknown): m is DomainMode {
  return m === 'custom_domain' || m === 'free_subdomain';
}

// ---------------------------------------------------------------------------
// Runtime Origin Auto-Detection, Settings Helpers & Signed Cookie Sessions
// ---------------------------------------------------------------------------

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

let schemaReady = false;

const RAW_DB_BY_WRAPPED = new WeakMap<object, D1DatabaseLike>();
const RAW_STMT_BY_WRAPPED = new WeakMap<object, D1PreparedLike>();

function unwrapD1(db: D1DatabaseLike): D1DatabaseLike {
  return RAW_DB_BY_WRAPPED.get(db) ?? db;
}

function isSchemaMismatchError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
  return msg.includes('no such table') || msg.includes('no such column');
}

async function runWithSchemaRetry<T>(
  rawDb: D1DatabaseLike,
  attempt: () => Promise<T>,
  retryAttempt: () => Promise<T> = attempt
): Promise<T> {
  try {
    return await attempt();
  } catch (err) {
    if (!isSchemaMismatchError(err)) {
      throw err;
    }
    schemaReady = false;
    await ensureSchema(rawDb, true);
    return await retryAttempt();
  }
}

function wrapPreparedStatement(
  rawDb: D1DatabaseLike,
  nativeStmt: D1PreparedLike,
  rebuildNative: () => D1PreparedLike
): D1PreparedLike {
  const wrapped: D1PreparedLike = {
    bind(...values: unknown[]) {
      const boundNative = nativeStmt.bind(...values);
      return wrapPreparedStatement(rawDb, boundNative, () => rebuildNative().bind(...values));
    },
    first<T = Record<string, unknown>>(colName?: string) {
      return runWithSchemaRetry(
        rawDb,
        () => (colName !== undefined ? nativeStmt.first<T>(colName) : nativeStmt.first<T>()),
        () => (colName !== undefined ? rebuildNative().first<T>(colName) : rebuildNative().first<T>())
      );
    },
    all<T = Record<string, unknown>>() {
      return runWithSchemaRetry(
        rawDb,
        () => nativeStmt.all<T>(),
        () => rebuildNative().all<T>()
      );
    },
    run() {
      return runWithSchemaRetry(
        rawDb,
        () => nativeStmt.run(),
        () => rebuildNative().run()
      );
    },
  };
  RAW_STMT_BY_WRAPPED.set(wrapped, nativeStmt);
  return wrapped;
}

function wrapD1WithSchemaRetry(db: D1DatabaseLike): D1DatabaseLike {
  if (RAW_DB_BY_WRAPPED.has(db)) {
    return db;
  }
  const wrapped: D1DatabaseLike = {
    prepare(query: string) {
      const nativeStmt = db.prepare(query);
      return wrapPreparedStatement(db, nativeStmt, () => db.prepare(query));
    },
    batch(statements: D1PreparedLike[]) {
      const nativeStatements = statements.map((stmt) => RAW_STMT_BY_WRAPPED.get(stmt) ?? stmt);
      return runWithSchemaRetry(db, () => db.batch(nativeStatements));
    },
  };
  RAW_DB_BY_WRAPPED.set(wrapped, db);
  return wrapped;
}

const ALLOWED_SCHEMA_TABLES = new Set([
  'settings',
  'catalog_projects',
  'releases',
  'product_releases',
  'cf_accounts',
  'buyers',
  'deployments',
  'deployment_logs',
  'support_tickets',
  'demo_deployments',
  'managed_domains',
]);

async function getTableColumns(
  db: HonoAppEnv['Bindings']['MASTER_DB'],
  tableName: string
): Promise<Set<string>> {
  if (!ALLOWED_SCHEMA_TABLES.has(tableName)) {
    return new Set();
  }
  try {
    const info = await db.prepare(`PRAGMA table_info(${tableName})`).all<{ name: string }>();
    return new Set((info.results ?? []).map((row) => row.name));
  } catch {
    return new Set();
  }
}

async function safeAlterAddColumn(
  db: HonoAppEnv['Bindings']['MASTER_DB'],
  sql: string
): Promise<void> {
  try {
    await db.prepare(sql).run();
  } catch {
    // Column already exists or table constraint prevents redundant add; preserve existing data
  }
}

async function safeCreateIndex(
  db: HonoAppEnv['Bindings']['MASTER_DB'],
  sql: string
): Promise<void> {
  try {
    await db.prepare(sql).run();
  } catch {
    // Index already exists or legacy table missing referenced column
  }
}

/**
 * Safely and idempotently ensures every D1 table, column, and index required by the
 * Master Control Panel exists without ever running DROP TABLE, DELETE, or seed INSERTs.
 */
async function ensureSchema(
  dbInput: HonoAppEnv['Bindings']['MASTER_DB'] | undefined,
  force = false
): Promise<void> {
  if (!dbInput) {
    throw new Error(
      'D1 database binding (DB / MASTER_DB) is not configured in Cloudflare Workers.'
    );
  }
  if (schemaReady && !force) return;

  const db = unwrapD1(dbInput);
  try {
    // 1. Create all core tables (exact schema, CREATE TABLE IF NOT EXISTS only)
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS settings (
           key TEXT PRIMARY KEY,
           value TEXT,
           is_encrypted INTEGER NOT NULL DEFAULT 0 CHECK (is_encrypted IN (0, 1)),
           updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         )`
      )
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS catalog_projects (
           id                 TEXT PRIMARY KEY,
           slug               TEXT NOT NULL UNIQUE,
           name               TEXT NOT NULL,
           tagline            TEXT NOT NULL DEFAULT '',
           description        TEXT NOT NULL DEFAULT '',
           tier_name          TEXT NOT NULL DEFAULT 'shared_medium' CHECK (tier_name IN ('dedicated', 'shared_medium', 'shared_light')),
           capacity_weight    INTEGER NOT NULL DEFAULT 50 CHECK (capacity_weight IN (20, 50, 100)),
           price_bdt          INTEGER NOT NULL DEFAULT 0 CHECK (price_bdt >= 0),
           renewal_bdt        INTEGER NOT NULL DEFAULT 0 CHECK (renewal_bdt >= 0),
           billing_days       INTEGER NOT NULL DEFAULT 30 CHECK (billing_days > 0),
           demo_url           TEXT,
           release_feed_url   TEXT,
           thumbnail_url      TEXT,
           github_repo        TEXT NOT NULL DEFAULT '',
           github_workflow    TEXT NOT NULL DEFAULT 'provision.yml',
           github_ref         TEXT NOT NULL DEFAULT 'main',
           bundle_version     TEXT NOT NULL DEFAULT '1.0.0',
           domain_mode        TEXT NOT NULL DEFAULT 'custom_domain' CHECK (domain_mode IN ('custom_domain', 'free_subdomain')),
           features_json      TEXT NOT NULL DEFAULT '[]',
           release_notes_json TEXT NOT NULL DEFAULT '[]',
           is_active          INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
           created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
           updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         )`
      )
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS releases (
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
         )`
      )
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS product_releases (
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
         )`
      )
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS cf_accounts (
           id                TEXT PRIMARY KEY,
           label             TEXT NOT NULL,
           cf_email          TEXT NOT NULL,
           cf_account_id     TEXT NOT NULL UNIQUE,
           account_subdomain TEXT,
           api_token_enc     TEXT NOT NULL,
           token_hint        TEXT NOT NULL,
           max_capacity      INTEGER NOT NULL DEFAULT 100 CHECK (max_capacity > 0),
           used_capacity     INTEGER NOT NULL DEFAULT 0 CHECK (used_capacity >= 0 AND used_capacity <= max_capacity),
           status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled', 'flagged', 'full')),
           purpose           TEXT NOT NULL DEFAULT 'production' CHECK (purpose IN ('production', 'demo')),
           notes             TEXT,
           last_checked_at   TEXT,
           created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
           updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         )`
      )
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS buyers (
           id                     TEXT PRIMARY KEY,
           email                  TEXT NOT NULL UNIQUE,
           full_name              TEXT NOT NULL,
           phone                  TEXT,
           avatar_url             TEXT,
           auth_provider          TEXT NOT NULL DEFAULT 'password' CHECK (auth_provider IN ('password', 'google')),
           password_hash          TEXT NOT NULL DEFAULT '',
           role                   TEXT NOT NULL DEFAULT 'buyer' CHECK (role IN ('buyer', 'admin')),
           is_active              INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
           account_mode           TEXT NOT NULL DEFAULT 'production' CHECK (account_mode IN ('demo', 'production')),
           allow_production_build INTEGER NOT NULL DEFAULT 0 CHECK (allow_production_build IN (0, 1)),
           allow_custom_domain    INTEGER NOT NULL DEFAULT 0 CHECK (allow_custom_domain IN (0, 1)),
           allow_live_api         INTEGER NOT NULL DEFAULT 0 CHECK (allow_live_api IN (0, 1)),
           wallet_balance         REAL NOT NULL DEFAULT 0,
           created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
           updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         )`
      )
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS deployments (
           id                   TEXT PRIMARY KEY,
           buyer_id             TEXT NOT NULL,
           project_id           TEXT NOT NULL,
           cf_account_id        TEXT,
           domain               TEXT NOT NULL,
           domain_normalized    TEXT NOT NULL UNIQUE,
           domain_mode          TEXT NOT NULL DEFAULT 'custom_domain' CHECK (domain_mode IN ('custom_domain', 'free_subdomain')),
           buyer_domain         TEXT,
           workers_dev          INTEGER NOT NULL DEFAULT 0 CHECK (workers_dev IN (0, 1)),
           workers_dev_url      TEXT,
           is_preview_subdomain INTEGER NOT NULL DEFAULT 0 CHECK (is_preview_subdomain IN (0, 1)),
           capacity_weight      INTEGER NOT NULL CHECK (capacity_weight IN (20, 50, 100)),
           r2_prefix            TEXT NOT NULL,
           amount_bdt           INTEGER NOT NULL CHECK (amount_bdt >= 0),
           payment_provider     TEXT DEFAULT 'takapulse' CHECK (payment_provider IN ('takapulse', 'manual')),
           gateway_invoice_id   TEXT UNIQUE,
           gateway_checkout_url TEXT,
           payment_method       TEXT CHECK (payment_method IN ('bkash', 'nagad', 'rocket', 'usdt_bep20')),
           payment_sender       TEXT,
           payment_trx_id       TEXT UNIQUE,
           payment_verified_at  TEXT,
           payment_verified_by  TEXT,
           status               TEXT NOT NULL DEFAULT 'awaiting_payment' CHECK (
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
           cf_zone_id           TEXT,
           cf_nameservers_json  TEXT,
           ns_verified_at       TEXT,
           ns_deadline_at       TEXT,
           client_d1_id         TEXT,
           client_d1_name       TEXT,
           client_worker_name   TEXT,
           deployed_version     TEXT,
           product_release_id   TEXT,
           release_tag          TEXT,
           version_label        TEXT,
           live_url             TEXT,
           admin_setup_url      TEXT,
           admin_setup_used_at  TEXT,
           job_token_hash       TEXT,
           job_token_expires    TEXT,
           job_token_used_at    TEXT,
           update_token_hash    TEXT,
           update_available     INTEGER NOT NULL DEFAULT 0 CHECK (update_available IN (0, 1)),
           github_run_url       TEXT,
           last_error           TEXT,
           expires_at           TEXT,
           created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
           updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
           FOREIGN KEY (buyer_id) REFERENCES buyers(id) ON DELETE RESTRICT,
           FOREIGN KEY (project_id) REFERENCES catalog_projects(id) ON DELETE RESTRICT,
           FOREIGN KEY (cf_account_id) REFERENCES cf_accounts(id) ON DELETE RESTRICT
         )`
      )
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS deployment_logs (
           id            TEXT PRIMARY KEY,
           deployment_id TEXT NOT NULL,
           level         TEXT NOT NULL DEFAULT 'info' CHECK (level IN ('info', 'warn', 'error', 'success')),
           stage         TEXT NOT NULL,
           message       TEXT NOT NULL,
           meta_json     TEXT,
           created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
           FOREIGN KEY (deployment_id) REFERENCES deployments(id) ON DELETE CASCADE
         )`
      )
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS support_tickets (
           id            TEXT PRIMARY KEY,
           deployment_id TEXT NOT NULL,
           buyer_id      TEXT NOT NULL,
           subject       TEXT NOT NULL,
           message       TEXT NOT NULL,
           status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
           created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
           FOREIGN KEY (deployment_id) REFERENCES deployments(id) ON DELETE CASCADE,
           FOREIGN KEY (buyer_id) REFERENCES buyers(id) ON DELETE CASCADE
         )`
      )
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS demo_deployments (
           id                 TEXT PRIMARY KEY,
           project_id         TEXT NOT NULL,
           cf_account_id      TEXT NOT NULL,
           client_worker_name TEXT NOT NULL DEFAULT '',
           client_d1_id       TEXT,
           client_d1_name     TEXT NOT NULL DEFAULT '',
           workers_dev_url    TEXT NOT NULL DEFAULT '',
           r2_prefix          TEXT NOT NULL DEFAULT '',
           status             TEXT NOT NULL DEFAULT 'provisioning',
           job_token_hash     TEXT,
           job_token_expires  TEXT,
           job_token_used_at  TEXT,
           github_run_url     TEXT,
           last_error         TEXT,
           created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
           updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
           FOREIGN KEY (project_id) REFERENCES catalog_projects(id) ON DELETE CASCADE,
           FOREIGN KEY (cf_account_id) REFERENCES cf_accounts(id) ON DELETE CASCADE
         )`
      )
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS reseller_usage_metrics (
           id                 TEXT PRIMARY KEY,
           deployment_id      TEXT NOT NULL,
           period_key         TEXT NOT NULL,
           period_type        TEXT NOT NULL CHECK (period_type IN ('daily', 'monthly')),
           api_requests       INTEGER NOT NULL DEFAULT 0,
           bandwidth_mb       REAL NOT NULL DEFAULT 0,
           topup_count        INTEGER NOT NULL DEFAULT 0,
           quota_requests     INTEGER NOT NULL DEFAULT 100000,
           quota_bandwidth_mb REAL NOT NULL DEFAULT 5120,
           quota_topups       INTEGER NOT NULL DEFAULT 2000,
           updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
           UNIQUE (deployment_id, period_key, period_type),
           FOREIGN KEY (deployment_id) REFERENCES deployments(id) ON DELETE CASCADE
         )`
      )
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS bot_intro_configs (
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
           updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         )`
      )
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS managed_domains (
           id                     TEXT PRIMARY KEY,
           domain_name            TEXT NOT NULL UNIQUE,
           zone_id                TEXT NOT NULL,
           dns_api_token_enc      TEXT NOT NULL DEFAULT '',
           dns_api_token_hint     TEXT,
           router_account_id      TEXT NOT NULL DEFAULT '',
           router_kv_namespace_id TEXT NOT NULL DEFAULT '',
           router_api_token_enc   TEXT NOT NULL DEFAULT '',
           router_api_token_hint  TEXT,
           default_cname_target   TEXT NOT NULL DEFAULT '',
           allow_for_demo         INTEGER NOT NULL DEFAULT 1,
           allow_for_reseller     INTEGER NOT NULL DEFAULT 1,
           is_active              INTEGER NOT NULL DEFAULT 1,
           created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
           updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         )`
      )
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS admin_audit_logs (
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
         )`
      )
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS api_keys (
           id           TEXT PRIMARY KEY,
           name         TEXT NOT NULL,
           key_hash     TEXT NOT NULL UNIQUE,
           key_prefix   TEXT NOT NULL,
           scopes       TEXT NOT NULL DEFAULT '["users:read","users:write","products:read","products:write","orders:read","orders:write","stats:read","coupons:read","coupons:write","demos:read","demos:write","plugins:read","plugins:write"]',
           is_active    INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
           last_used_at TEXT,
           created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         )`
      )
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS wallet_transactions (
           id            TEXT PRIMARY KEY,
           user_id       TEXT NOT NULL,
           type          TEXT NOT NULL CHECK (type IN ('credit', 'debit')),
           amount        REAL NOT NULL CHECK (amount > 0),
           balance_after REAL NOT NULL,
           reason        TEXT NOT NULL,
           actor         TEXT NOT NULL DEFAULT 'admin_api',
           created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
           FOREIGN KEY (user_id) REFERENCES buyers(id) ON DELETE CASCADE
         )`
      )
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS installed_plugins (
           id            TEXT PRIMARY KEY,
           name          TEXT NOT NULL,
           version       TEXT NOT NULL,
           source_url    TEXT NOT NULL UNIQUE,
           manifest_json TEXT NOT NULL,
           is_enabled    INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
           installed_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         )`
      )
      .run();

    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS coupons (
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
         )`
      )
      .run();

    // 2. Safely add any missing columns to pre-existing tables (never drops or overwrites data)
    const alterStatements = [
      // cf_accounts
      `ALTER TABLE cf_accounts ADD COLUMN purpose TEXT NOT NULL DEFAULT 'production'`,
      `ALTER TABLE cf_accounts ADD COLUMN account_subdomain TEXT`,
      `ALTER TABLE cf_accounts ADD COLUMN notes TEXT`,
      `ALTER TABLE cf_accounts ADD COLUMN last_checked_at TEXT`,
      `ALTER TABLE cf_accounts ADD COLUMN updated_at TEXT`,
      // catalog_projects
      `ALTER TABLE catalog_projects ADD COLUMN thumbnail_url TEXT`,
      `ALTER TABLE catalog_projects ADD COLUMN demo_url TEXT`,
      `ALTER TABLE catalog_projects ADD COLUMN release_feed_url TEXT`,
      `ALTER TABLE catalog_projects ADD COLUMN billing_days INTEGER NOT NULL DEFAULT 30`,
      `ALTER TABLE catalog_projects ADD COLUMN github_workflow TEXT NOT NULL DEFAULT 'provision.yml'`,
      `ALTER TABLE catalog_projects ADD COLUMN github_ref TEXT NOT NULL DEFAULT 'main'`,
      `ALTER TABLE catalog_projects ADD COLUMN bundle_version TEXT NOT NULL DEFAULT '1.0.0'`,
      `ALTER TABLE catalog_projects ADD COLUMN domain_mode TEXT NOT NULL DEFAULT 'custom_domain'`,
      `ALTER TABLE catalog_projects ADD COLUMN features_json TEXT NOT NULL DEFAULT '[]'`,
      `ALTER TABLE catalog_projects ADD COLUMN release_notes_json TEXT NOT NULL DEFAULT '[]'`,
      `ALTER TABLE catalog_projects ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1`,
      `ALTER TABLE catalog_projects ADD COLUMN maintenance_mode INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE catalog_projects ADD COLUMN updated_at TEXT`,
      // releases
      `ALTER TABLE releases ADD COLUMN title TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE releases ADD COLUMN release_notes TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE releases ADD COLUMN highlights_json TEXT NOT NULL DEFAULT '[]'`,
      `ALTER TABLE releases ADD COLUMN d1_migration_required INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE releases ADD COLUMN breaking INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE releases ADD COLUMN updated_at TEXT`,
      // buyers
      `ALTER TABLE buyers ADD COLUMN phone TEXT`,
      `ALTER TABLE buyers ADD COLUMN avatar_url TEXT`,
      `ALTER TABLE buyers ADD COLUMN auth_provider TEXT NOT NULL DEFAULT 'password'`,
      `ALTER TABLE buyers ADD COLUMN password_hash TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE buyers ADD COLUMN role TEXT NOT NULL DEFAULT 'buyer'`,
      `ALTER TABLE buyers ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1`,
      `ALTER TABLE buyers ADD COLUMN account_mode TEXT NOT NULL DEFAULT 'production'`,
      `ALTER TABLE buyers ADD COLUMN allow_production_build INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE buyers ADD COLUMN allow_custom_domain INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE buyers ADD COLUMN allow_live_api INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE buyers ADD COLUMN wallet_balance REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE buyers ADD COLUMN api_role TEXT NOT NULL DEFAULT 'user'`,
      `ALTER TABLE buyers ADD COLUMN updated_at TEXT`,
      // deployments
      `ALTER TABLE deployments ADD COLUMN domain_mode TEXT NOT NULL DEFAULT 'custom_domain'`,
      `ALTER TABLE deployments ADD COLUMN buyer_domain TEXT`,
      `ALTER TABLE deployments ADD COLUMN workers_dev INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE deployments ADD COLUMN workers_dev_url TEXT`,
      `ALTER TABLE deployments ADD COLUMN is_preview_subdomain INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE deployments ADD COLUMN payment_provider TEXT DEFAULT 'takapulse'`,
      `ALTER TABLE deployments ADD COLUMN gateway_invoice_id TEXT`,
      `ALTER TABLE deployments ADD COLUMN gateway_checkout_url TEXT`,
      `ALTER TABLE deployments ADD COLUMN payment_method TEXT`,
      `ALTER TABLE deployments ADD COLUMN payment_sender TEXT`,
      `ALTER TABLE deployments ADD COLUMN payment_trx_id TEXT`,
      `ALTER TABLE deployments ADD COLUMN payment_verified_at TEXT`,
      `ALTER TABLE deployments ADD COLUMN payment_verified_by TEXT`,
      `ALTER TABLE deployments ADD COLUMN cf_zone_id TEXT`,
      `ALTER TABLE deployments ADD COLUMN cf_nameservers_json TEXT`,
      `ALTER TABLE deployments ADD COLUMN ns_verified_at TEXT`,
      `ALTER TABLE deployments ADD COLUMN ns_deadline_at TEXT`,
      `ALTER TABLE deployments ADD COLUMN client_d1_id TEXT`,
      `ALTER TABLE deployments ADD COLUMN client_d1_name TEXT`,
      `ALTER TABLE deployments ADD COLUMN client_worker_name TEXT`,
      `ALTER TABLE deployments ADD COLUMN deployed_version TEXT`,
      `ALTER TABLE deployments ADD COLUMN product_release_id TEXT`,
      `ALTER TABLE deployments ADD COLUMN release_tag TEXT`,
      `ALTER TABLE deployments ADD COLUMN version_label TEXT`,
      `ALTER TABLE deployments ADD COLUMN live_url TEXT`,
      `ALTER TABLE deployments ADD COLUMN admin_setup_url TEXT`,
      `ALTER TABLE deployments ADD COLUMN admin_setup_used_at TEXT`,
      `ALTER TABLE deployments ADD COLUMN job_token_hash TEXT`,
      `ALTER TABLE deployments ADD COLUMN job_token_expires TEXT`,
      `ALTER TABLE deployments ADD COLUMN job_token_used_at TEXT`,
      `ALTER TABLE deployments ADD COLUMN update_token_hash TEXT`,
      `ALTER TABLE deployments ADD COLUMN update_available INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE deployments ADD COLUMN github_run_url TEXT`,
      `ALTER TABLE deployments ADD COLUMN last_error TEXT`,
      `ALTER TABLE deployments ADD COLUMN ssl_status TEXT DEFAULT 'checking'`,
      `ALTER TABLE deployments ADD COLUMN ssl_last_checked_at TEXT`,
      `ALTER TABLE deployments ADD COLUMN ssl_detail TEXT`,
      `ALTER TABLE deployments ADD COLUMN branded_subdomain TEXT`,
      `ALTER TABLE deployments ADD COLUMN cf_dns_record_id TEXT`,
      `ALTER TABLE deployments ADD COLUMN managed_domain_id TEXT`,
      `ALTER TABLE deployments ADD COLUMN subdomain_dns_status TEXT DEFAULT 'propagating'`,
      `ALTER TABLE deployments ADD COLUMN subdomain_dns_error TEXT`,
      `ALTER TABLE deployments ADD COLUMN expires_at TEXT`,
      `ALTER TABLE deployments ADD COLUMN updated_at TEXT`,
      // demo_deployments (covers upgrades from older worker_name/demo_url schema)
      `ALTER TABLE demo_deployments ADD COLUMN client_worker_name TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE demo_deployments ADD COLUMN client_d1_id TEXT`,
      `ALTER TABLE demo_deployments ADD COLUMN client_d1_name TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE demo_deployments ADD COLUMN workers_dev_url TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE demo_deployments ADD COLUMN branded_subdomain TEXT`,
      `ALTER TABLE demo_deployments ADD COLUMN cf_dns_record_id TEXT`,
      `ALTER TABLE demo_deployments ADD COLUMN managed_domain_id TEXT`,
      `ALTER TABLE demo_deployments ADD COLUMN custom_domain TEXT`,
      `ALTER TABLE demo_deployments ADD COLUMN subdomain_dns_status TEXT DEFAULT 'propagating'`,
      `ALTER TABLE demo_deployments ADD COLUMN subdomain_dns_error TEXT`,
      `ALTER TABLE demo_deployments ADD COLUMN expires_at TEXT`,
      `ALTER TABLE demo_deployments ADD COLUMN r2_prefix TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE demo_deployments ADD COLUMN status TEXT NOT NULL DEFAULT 'provisioning'`,
      `ALTER TABLE demo_deployments ADD COLUMN job_token_hash TEXT`,
      `ALTER TABLE demo_deployments ADD COLUMN job_token_expires TEXT`,
      `ALTER TABLE demo_deployments ADD COLUMN job_token_used_at TEXT`,
      `ALTER TABLE demo_deployments ADD COLUMN github_run_url TEXT`,
      `ALTER TABLE demo_deployments ADD COLUMN last_error TEXT`,
      `ALTER TABLE demo_deployments ADD COLUMN updated_at TEXT`,
      // managed_domains (Reverse Proxy Router ROUTES_KV configuration)
      `ALTER TABLE managed_domains ADD COLUMN router_account_id TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE managed_domains ADD COLUMN router_kv_namespace_id TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE managed_domains ADD COLUMN router_api_token_enc TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE managed_domains ADD COLUMN router_api_token_hint TEXT`,
    ];

    for (const stmt of alterStatements) {
      await safeAlterAddColumn(db, stmt);
    }

    // 3. Create all indexes safely after columns are guaranteed present
    const indexStatements = [
      `CREATE INDEX IF NOT EXISTS idx_releases_project ON releases (project_id, released_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_product_releases_product ON product_releases (product_id, is_latest DESC, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_cf_accounts_best_fit ON cf_accounts (purpose, status, (max_capacity - used_capacity) ASC)`,
      `CREATE INDEX IF NOT EXISTS idx_deployments_buyer ON deployments (buyer_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_deployments_status_deadline ON deployments (status, ns_deadline_at)`,
      `CREATE INDEX IF NOT EXISTS idx_deployments_expiry ON deployments (status, expires_at)`,
      `CREATE INDEX IF NOT EXISTS idx_deployments_account ON deployments (cf_account_id, status)`,
      `CREATE INDEX IF NOT EXISTS idx_deployments_branded_subdomain ON deployments (branded_subdomain)`,
      `CREATE INDEX IF NOT EXISTS idx_deployments_managed_domain ON deployments (managed_domain_id)`,
      `CREATE INDEX IF NOT EXISTS idx_buyers_account_mode ON buyers (account_mode, allow_production_build)`,
      `CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created ON admin_audit_logs (created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_target ON admin_audit_logs (target_type, target_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_deploy_logs_dep ON deployment_logs (deployment_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_support_tickets_buyer ON support_tickets (buyer_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_demo_deployments_project ON demo_deployments (project_id, updated_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_demo_deployments_expires ON demo_deployments (expires_at, status)`,
      `CREATE INDEX IF NOT EXISTS idx_demo_deployments_managed_domain ON demo_deployments (managed_domain_id)`,
      `CREATE INDEX IF NOT EXISTS idx_catalog_projects_active_sort ON catalog_projects (is_active, capacity_weight DESC, price_bdt DESC, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_catalog_projects_tier_active ON catalog_projects (is_active, tier_name, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_product_releases_active_lookup ON product_releases (is_active, product_id, is_latest DESC, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_managed_domains_active_flags ON managed_domains (is_active, allow_for_demo, allow_for_reseller)`,
      `CREATE INDEX IF NOT EXISTS idx_reseller_usage_dep_period ON reseller_usage_metrics (deployment_id, period_type, period_key)`,
      `CREATE INDEX IF NOT EXISTS idx_bot_intro_configs_updated ON bot_intro_configs (updated_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_api_keys_active_hash ON api_keys (is_active, key_hash)`,
      `CREATE INDEX IF NOT EXISTS idx_wallet_tx_user_created ON wallet_transactions (user_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_installed_plugins_enabled ON installed_plugins (is_enabled, installed_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_coupons_code_active ON coupons (code, is_active)`,
      `CREATE INDEX IF NOT EXISTS idx_coupons_expires ON coupons (is_active, expires_at)`,
    ];

    for (const sql of indexStatements) {
      await safeCreateIndex(db, sql);
    }

    schemaReady = true;
  } catch (err) {
    schemaReady = false;
    throw err;
  }
}

async function ensureSettingsTable(
  db: HonoAppEnv['Bindings']['MASTER_DB'] | undefined
): Promise<void> {
  await ensureSchema(db);
}

async function readSettingsMap(
  db: HonoAppEnv['Bindings']['MASTER_DB'] | undefined
): Promise<Record<string, string>> {
  if (!db) return {};
  try {
    await ensureSettingsTable(db);
    const rows = await db
      .prepare(`SELECT key, value FROM settings`)
      .all<{ key: string; value: string | null }>();
    const map: Record<string, string> = {};
    for (const row of rows.results) {
      if (row.key) map[row.key] = row.value ?? '';
    }
    return map;
  } catch {
    return {};
  }
}

async function upsertSetting(
  db: HonoAppEnv['Bindings']['MASTER_DB'],
  key: string,
  value: string,
  isEncrypted = false
): Promise<void> {
  await ensureSettingsTable(db);
  await db
    .prepare(
      `INSERT INTO settings (key, value, is_encrypted, updated_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         is_encrypted = excluded.is_encrypted,
         updated_at = excluded.updated_at`
    )
    .bind(key, value, isEncrypted ? 1 : 0, nowIso())
    .run();
}

// ---------------------------------------------------------------------------
// Custom Introduction & Telegram Bot Branding — Worker Memory Cache (90s TTL)
// ---------------------------------------------------------------------------

const BOT_INTRO_CACHE_TTL_MS = 90_000; // 90 seconds (within 60–120s TTL window)
const DEFAULT_BOT_WELCOME_MESSAGE =
  'Welcome, <b>{user}</b>!\n\nYou are connected to <b>{bot_name}</b>. Use the buttons below to explore our channel, storefront, or reach support.';

interface BotIntroRuntimeRecord {
  bot_id: string;
  bot_name: string;
  bot_tagline: string;
  welcome_message: string;
  parse_mode: BotIntroParseMode;
  banner_image_url: string;
  inline_buttons: BotIntroButton[];
  bot_token: string;
  bot_token_configured: boolean;
  bot_token_hint: string | null;
  webhook_secret: string;
  webhook_secret_configured: boolean;
  webhook_secret_hint: string | null;
  updated_at: string;
}

const botIntroMemoryCache = new Map<
  string,
  { value: BotIntroRuntimeRecord; expiresAt: number }
>();

function invalidateBotIntroCache(botId?: string): void {
  if (!botId) {
    botIntroMemoryCache.clear();
    return;
  }
  const normalized = normalizeBotIdSlug(botId);
  botIntroMemoryCache.delete(normalized);
  botIntroMemoryCache.delete('default');
  if (normalized === 'default') {
    // Clearing default also invalidates any botId that fell back to 'default'
    botIntroMemoryCache.clear();
  }
}

function normalizeBotParseMode(raw: unknown): BotIntroParseMode {
  if (raw === 'Markdown' || raw === 'plain' || raw === 'HTML') return raw;
  return 'HTML';
}

function parseBotIntroButtons(raw: unknown): BotIntroButton[] {
  let items: unknown[] = [];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) items = parsed;
    } catch {
      return [];
    }
  } else if (Array.isArray(raw)) {
    items = raw;
  }

  const out: BotIntroButton[] = [];
  for (const entry of items) {
    if (out.length >= 8) break;
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as { id?: unknown; label?: unknown; url?: unknown };
    const label = typeof rec.label === 'string' ? rec.label.trim().slice(0, 64) : '';
    const url = typeof rec.url === 'string' ? rec.url.trim().slice(0, 2048) : '';
    if (!label || !isSafeTelegramButtonUrl(url)) continue;
    out.push({
      id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim().slice(0, 48) : `btn_${out.length + 1}`,
      label,
      url,
    });
  }
  return out;
}

async function readBotIntroFromDb(
  db: HonoAppEnv['Bindings']['MASTER_DB'] | undefined,
  env: HonoAppEnv['Bindings'],
  rawBotId: string
): Promise<BotIntroRuntimeRecord> {
  const botId = normalizeBotIdSlug(rawBotId);
  const envToken = (env.TELEGRAM_BOT_TOKEN ?? '').trim();
  const envWebhookSecret = (env.TELEGRAM_WEBHOOK_SECRET ?? '').trim();

  const fallback: BotIntroRuntimeRecord = {
    bot_id: botId,
    bot_name: '',
    bot_tagline: '',
    welcome_message: DEFAULT_BOT_WELCOME_MESSAGE,
    parse_mode: 'HTML',
    banner_image_url: '',
    inline_buttons: [],
    bot_token: envToken,
    bot_token_configured: Boolean(envToken),
    bot_token_hint: envToken ? getTokenHint(envToken) : null,
    webhook_secret: envWebhookSecret,
    webhook_secret_configured: Boolean(envWebhookSecret),
    webhook_secret_hint: envWebhookSecret ? getTokenHint(envWebhookSecret) : null,
    updated_at: nowIso(),
  };

  if (!db) return fallback;

  try {
    await ensureSchema(db);
    const rows = await db
      .prepare(
        `SELECT bot_id, bot_name, bot_tagline, welcome_message, parse_mode,
                banner_image_url, inline_buttons_json,
                bot_token_enc, bot_token_hint,
                webhook_secret_enc, webhook_secret_hint, updated_at
         FROM bot_intro_configs
         WHERE bot_id IN (?1, 'default')`
      )
      .bind(botId)
      .all<{
        bot_id: string;
        bot_name: string | null;
        bot_tagline: string | null;
        welcome_message: string | null;
        parse_mode: string | null;
        banner_image_url: string | null;
        inline_buttons_json: string | null;
        bot_token_enc: string | null;
        bot_token_hint: string | null;
        webhook_secret_enc: string | null;
        webhook_secret_hint: string | null;
        updated_at: string | null;
      }>();

    const exact = rows.results.find((r) => r.bot_id === botId);
    const def = rows.results.find((r) => r.bot_id === 'default');
    const row = exact ?? def;
    if (!row) return fallback;

    let botToken = envToken;
    let botTokenHint = row.bot_token_hint || (envToken ? getTokenHint(envToken) : null);
    if (row.bot_token_enc && row.bot_token_enc.trim()) {
      try {
        const aesSecret = await resolveEncryptionSecret(env);
        const decrypted = (await decryptToken(row.bot_token_enc, aesSecret)).trim();
        if (decrypted) {
          botToken = decrypted;
          botTokenHint = row.bot_token_hint || getTokenHint(decrypted);
        }
      } catch {
        // Keep env fallback if decryption fails
      }
    }

    let webhookSecret = envWebhookSecret;
    let webhookSecretHint =
      row.webhook_secret_hint || (envWebhookSecret ? getTokenHint(envWebhookSecret) : null);
    if (row.webhook_secret_enc && row.webhook_secret_enc.trim()) {
      try {
        const aesSecret = await resolveEncryptionSecret(env);
        const decrypted = (await decryptToken(row.webhook_secret_enc, aesSecret)).trim();
        if (decrypted) {
          webhookSecret = decrypted;
          webhookSecretHint = row.webhook_secret_hint || getTokenHint(decrypted);
        }
      } catch {
        // Keep env fallback if decryption fails
      }
    }

    const bannerUrl = (row.banner_image_url ?? '').trim();

    return {
      bot_id: row.bot_id || botId,
      bot_name: (row.bot_name ?? '').trim(),
      bot_tagline: (row.bot_tagline ?? '').trim(),
      welcome_message: (row.welcome_message ?? '').trim() || DEFAULT_BOT_WELCOME_MESSAGE,
      parse_mode: normalizeBotParseMode(row.parse_mode),
      banner_image_url: isSafeIntroBannerUrl(bannerUrl) ? bannerUrl : '',
      inline_buttons: parseBotIntroButtons(row.inline_buttons_json),
      bot_token: botToken,
      bot_token_configured: Boolean(botToken || (row.bot_token_enc && row.bot_token_enc.trim())),
      bot_token_hint: botTokenHint,
      webhook_secret: webhookSecret,
      webhook_secret_configured: Boolean(
        webhookSecret || (row.webhook_secret_enc && row.webhook_secret_enc.trim())
      ),
      webhook_secret_hint: webhookSecretHint,
      updated_at: row.updated_at || nowIso(),
    };
  } catch {
    return fallback;
  }
}

async function getCachedBotIntro(
  db: HonoAppEnv['Bindings']['MASTER_DB'] | undefined,
  env: HonoAppEnv['Bindings'],
  rawBotId: string
): Promise<BotIntroRuntimeRecord> {
  const key = normalizeBotIdSlug(rawBotId);
  const now = Date.now();
  const cached = botIntroMemoryCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }
  const fresh = await readBotIntroFromDb(db, env, key);
  botIntroMemoryCache.set(key, {
    value: fresh,
    expiresAt: now + BOT_INTRO_CACHE_TTL_MS,
  });
  return fresh;
}

function serializePublicBotIntro(rec: BotIntroRuntimeRecord, origin: string): BotIntroConfig {
  return {
    bot_id: rec.bot_id,
    bot_name: rec.bot_name,
    bot_tagline: rec.bot_tagline,
    welcome_message: rec.welcome_message,
    parse_mode: rec.parse_mode,
    banner_image_url: rec.banner_image_url,
    inline_buttons: rec.inline_buttons,
    bot_token_configured: rec.bot_token_configured,
    bot_token_hint: rec.bot_token_hint,
    webhook_secret_configured: rec.webhook_secret_configured,
    webhook_secret_hint: rec.webhook_secret_hint,
    webhook_url: `${origin}/api/webhook/telegram/${encodeURIComponent(rec.bot_id || 'default')}`,
    updated_at: rec.updated_at,
  };
}

// ---------------------------------------------------------------------------
// Cloudflare Master Domain Automated Subdomain Routing & SSL Helpers
// ---------------------------------------------------------------------------

interface MasterDomainRuntimeConfig {
  master_domain: string;
  cloudflare_zone_id: string;
  default_cname_target: string;
  api_token: string;
  has_dns_api_token: boolean;
  dns_api_token_hint: string | null;
  router_account_id: string;
  router_kv_namespace_id: string;
  router_api_token: string;
  has_router_api_token: boolean;
  router_api_token_hint: string | null;
  enabled: boolean;
}

async function resolveMasterDomainRuntimeConfig(
  env: HonoAppEnv['Bindings'],
  existingSettingsMap?: Record<string, string>
): Promise<MasterDomainRuntimeConfig> {
  const settingsMap = existingSettingsMap ?? (await readSettingsMap(env.MASTER_DB));
  const masterDomain = (settingsMap.master_domain || env.MASTER_DOMAIN || '')
    .trim()
    .toLowerCase()
    .replace(/\.$/, '');
  const zoneId = (settingsMap.cloudflare_zone_id || env.CLOUDFLARE_ZONE_ID || '').trim();
  const defaultCnameTarget = (
    settingsMap.default_cname_target ||
    env.DEFAULT_CNAME_TARGET ||
    ''
  )
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/\.$/, '');

  let apiToken = (env.CLOUDFLARE_DNS_API_TOKEN ?? '').trim();
  let tokenHint =
    settingsMap.cloudflare_dns_api_token_hint ||
    (apiToken ? getTokenHint(apiToken) : null);

  if (settingsMap.cloudflare_dns_api_token_enc && settingsMap.cloudflare_dns_api_token_enc.trim()) {
    try {
      const aesSecret = await resolveEncryptionSecret(env);
      const decrypted = (
        await decryptToken(settingsMap.cloudflare_dns_api_token_enc, aesSecret)
      ).trim();
      if (decrypted) {
        apiToken = decrypted;
        tokenHint = settingsMap.cloudflare_dns_api_token_hint || getTokenHint(decrypted);
      }
    } catch {
      // Fall back to env.CLOUDFLARE_DNS_API_TOKEN if decryption fails
    }
  }

  const routerAccountId = (settingsMap.router_account_id || env.ROUTER_ACCOUNT_ID || '').trim();
  const routerKvNamespaceId = (
    settingsMap.router_kv_namespace_id ||
    env.ROUTER_KV_NAMESPACE_ID ||
    ''
  ).trim();
  let routerApiToken = (env.ROUTER_API_TOKEN ?? '').trim();
  let routerTokenHint =
    settingsMap.router_api_token_hint ||
    (routerApiToken ? getTokenHint(routerApiToken) : null);

  if (settingsMap.router_api_token_enc && settingsMap.router_api_token_enc.trim()) {
    try {
      const aesSecret = await resolveEncryptionSecret(env);
      const decrypted = (await decryptToken(settingsMap.router_api_token_enc, aesSecret)).trim();
      if (decrypted) {
        routerApiToken = decrypted;
        routerTokenHint = settingsMap.router_api_token_hint || getTokenHint(decrypted);
      }
    } catch {
      // Fall back to env.ROUTER_API_TOKEN if decryption fails
    }
  }

  const hasToken = Boolean(
    apiToken || (settingsMap.cloudflare_dns_api_token_enc && settingsMap.cloudflare_dns_api_token_enc.trim())
  );
  const hasRouterToken = Boolean(
    routerApiToken || (settingsMap.router_api_token_enc && settingsMap.router_api_token_enc.trim())
  );

  return {
    master_domain: masterDomain,
    cloudflare_zone_id: zoneId,
    default_cname_target: defaultCnameTarget,
    api_token: apiToken,
    has_dns_api_token: hasToken,
    dns_api_token_hint: tokenHint,
    router_account_id: routerAccountId,
    router_kv_namespace_id: routerKvNamespaceId,
    router_api_token: routerApiToken,
    has_router_api_token: hasRouterToken,
    router_api_token_hint: routerTokenHint,
    enabled: Boolean(
      masterDomain &&
        ((zoneId && apiToken) || (routerAccountId && routerKvNamespaceId && routerApiToken))
    ),
  };
}

function serializePublicMasterDomainConfig(
  cfg: MasterDomainRuntimeConfig
): MasterDomainConfig {
  return {
    master_domain: cfg.master_domain,
    cloudflare_zone_id: cfg.cloudflare_zone_id,
    default_cname_target: cfg.default_cname_target,
    has_dns_api_token: cfg.has_dns_api_token,
    dns_api_token_hint: cfg.dns_api_token_hint,
    router_account_id: cfg.router_account_id,
    router_kv_namespace_id: cfg.router_kv_namespace_id,
    has_router_api_token: cfg.has_router_api_token,
    router_api_token_hint: cfg.router_api_token_hint,
    enabled: cfg.enabled,
  };
}

interface ManagedDomainDbRow {
  id: string;
  domain_name: string;
  zone_id: string;
  dns_api_token_enc: string;
  dns_api_token_hint: string | null;
  router_account_id?: string | null;
  router_kv_namespace_id?: string | null;
  router_api_token_enc?: string | null;
  router_api_token_hint?: string | null;
  default_cname_target: string;
  allow_for_demo: number;
  allow_for_reseller: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

interface ManagedDomainRuntimeRecord extends ManagedDomainRecord {
  api_token: string;
  dns_api_token_enc: string;
  router_api_token: string;
  router_api_token_enc: string;
}

function serializeManagedDomainRow(row: ManagedDomainDbRow): ManagedDomainRecord {
  return {
    id: row.id,
    domain_name: row.domain_name,
    zone_id: row.zone_id,
    default_cname_target: row.default_cname_target || '',
    has_dns_api_token: Boolean(row.dns_api_token_enc && row.dns_api_token_enc.trim()),
    dns_api_token_hint: row.dns_api_token_hint ?? null,
    router_account_id: (row.router_account_id ?? '').trim(),
    router_kv_namespace_id: (row.router_kv_namespace_id ?? '').trim(),
    has_router_api_token: Boolean(row.router_api_token_enc && row.router_api_token_enc.trim()),
    router_api_token_hint: row.router_api_token_hint ?? null,
    allow_for_demo: row.allow_for_demo === 1,
    allow_for_reseller: row.allow_for_reseller === 1,
    is_active: row.is_active === 1,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/**
 * One-time non-destructive migration of legacy single master_domain setting into managed_domains pool.
 */
async function ensureLegacyMasterDomainMigrated(env: HonoAppEnv['Bindings']): Promise<void> {
  if (!env.MASTER_DB) return;
  try {
    const countRow = await env.MASTER_DB.prepare(
      `SELECT COUNT(*) AS cnt FROM managed_domains`
    ).first<{ cnt: number }>();
    if ((countRow?.cnt ?? 0) > 0) return;

    const settingsMap = await readSettingsMap(env.MASTER_DB);
    const legacyDomain = (settingsMap.master_domain || env.MASTER_DOMAIN || '')
      .trim()
      .toLowerCase()
      .replace(/\.$/, '');
    const legacyZone = (settingsMap.cloudflare_zone_id || env.CLOUDFLARE_ZONE_ID || '').trim();
    if (!legacyDomain || !legacyZone) return;

    let tokenEnc = (settingsMap.cloudflare_dns_api_token_enc || '').trim();
    let tokenHint = settingsMap.cloudflare_dns_api_token_hint || null;
    if (!tokenEnc && env.CLOUDFLARE_DNS_API_TOKEN?.trim()) {
      const aesSecret = await resolveEncryptionSecret(env);
      tokenEnc = await encryptToken(env.CLOUDFLARE_DNS_API_TOKEN.trim(), aesSecret);
      tokenHint = getTokenHint(env.CLOUDFLARE_DNS_API_TOKEN.trim());
    }
    const ts = nowIso();
    await env.MASTER_DB.prepare(
      `INSERT OR IGNORE INTO managed_domains (
         id, domain_name, zone_id, dns_api_token_enc, dns_api_token_hint,
         default_cname_target, allow_for_demo, allow_for_reseller, is_active, created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, 1, 1, ?7, ?7)`
    )
      .bind(
        newId('mdom'),
        legacyDomain,
        legacyZone,
        tokenEnc,
        tokenHint,
        (settingsMap.default_cname_target || env.DEFAULT_CNAME_TARGET || '').trim().toLowerCase(),
        ts
      )
      .run();
  } catch {
    // Non-fatal legacy migration check
  }
}

async function hydrateManagedDomainRuntime(
  env: HonoAppEnv['Bindings'],
  row: ManagedDomainDbRow
): Promise<ManagedDomainRuntimeRecord> {
  let apiToken = (env.CLOUDFLARE_DNS_API_TOKEN ?? '').trim();
  if (row.dns_api_token_enc && row.dns_api_token_enc.trim()) {
    try {
      const aesSecret = await resolveEncryptionSecret(env);
      const decrypted = (await decryptToken(row.dns_api_token_enc, aesSecret)).trim();
      if (decrypted) apiToken = decrypted;
    } catch {
      // Fallback to env token if decryption fails
    }
  }

  const isNativeCustom = isNativeCustomDomainHost(row.domain_name);

  let routerAccountId = isNativeCustom ? '' : (row.router_account_id ?? '').trim();
  let routerKvNamespaceId = isNativeCustom ? '' : (row.router_kv_namespace_id ?? '').trim();
  let routerApiToken = isNativeCustom ? '' : (env.ROUTER_API_TOKEN ?? '').trim();

  if (!isNativeCustom && row.router_api_token_enc && row.router_api_token_enc.trim()) {
    try {
      const aesSecret = await resolveEncryptionSecret(env);
      const decryptedRouter = (await decryptToken(row.router_api_token_enc, aesSecret)).trim();
      if (decryptedRouter) routerApiToken = decryptedRouter;
    } catch {
      // Fallback to global/env router token
    }
  }

  if (!isNativeCustom && (!routerAccountId || !routerKvNamespaceId || !routerApiToken)) {
    const globalCfg = await resolveMasterDomainRuntimeConfig(env);
    if (!routerAccountId) routerAccountId = globalCfg.router_account_id;
    if (!routerKvNamespaceId) routerKvNamespaceId = globalCfg.router_kv_namespace_id;
    if (!routerApiToken) routerApiToken = globalCfg.router_api_token;
  }

  return {
    ...serializeManagedDomainRow(row),
    router_account_id: routerAccountId,
    router_kv_namespace_id: routerKvNamespaceId,
    api_token: apiToken,
    dns_api_token_enc: row.dns_api_token_enc || '',
    router_api_token: routerApiToken,
    router_api_token_enc: isNativeCustom ? '' : (row.router_api_token_enc || ''),
  };
}

interface NativeJahidHostZoneInfo {
  managedDomainId: string | null;
  rootDomain: string;
  zoneId: string;
  apiToken: string;
  zoneAccountId: string | null;
  defaultCnameTarget: string;
}

/**
 * Resolves the active `jahid.host` Cloudflare zone for native Workers Custom Domain binding:
 * 1. Checks `managed_domains` for `jahid.host` first.
 * 2. Falls back to `GET /zones?name=jahid.host` using the provided token or active `cf_accounts` tokens.
 */
async function resolveNativeJahidHostZone(
  env: HonoAppEnv['Bindings'],
  preferredToken?: string | null,
  preferredAccountId?: string | null
): Promise<NativeJahidHostZoneInfo | null> {
  const rootDomain = 'jahid.host';
  const existing = await resolveManagedDomainByRootName(env, rootDomain).catch(() => null);
  if (existing && existing.zone_id && existing.api_token) {
    const details = await fetchZoneDetails(existing.api_token, existing.zone_id).catch(() => null);
    if (details?.id) {
      return {
        managedDomainId: existing.id,
        rootDomain,
        zoneId: details.id,
        apiToken: existing.api_token,
        zoneAccountId: details.account_id ?? null,
        defaultCnameTarget: existing.default_cname_target || '',
      };
    }
    if (preferredToken && preferredToken.trim()) {
      const prefDetails = await fetchZoneDetails(preferredToken.trim(), existing.zone_id).catch(() => null);
      if (prefDetails?.id) {
        return {
          managedDomainId: existing.id,
          rootDomain,
          zoneId: prefDetails.id,
          apiToken: preferredToken.trim(),
          zoneAccountId: prefDetails.account_id ?? null,
          defaultCnameTarget: existing.default_cname_target || '',
        };
      }
    }
  }

  const candidateTokens: string[] = [];
  if (preferredToken && preferredToken.trim()) {
    candidateTokens.push(preferredToken.trim());
  }
  if (existing?.api_token && !candidateTokens.includes(existing.api_token)) {
    candidateTokens.push(existing.api_token);
  }

  if (env.MASTER_DB) {
    try {
      const accts = await env.MASTER_DB.prepare(
        `SELECT cf_account_id, api_token_enc, purpose
         FROM cf_accounts
         WHERE status != 'disabled' AND api_token_enc != ''
         ORDER BY CASE WHEN ?1 != '' AND cf_account_id = ?1 THEN 0 WHEN COALESCE(purpose, 'production') = 'demo' THEN 1 ELSE 2 END, created_at ASC`
      )
        .bind((preferredAccountId ?? '').trim())
        .all<{ cf_account_id: string; api_token_enc: string; purpose: string | null }>();
      const encSecret = await resolveEncryptionSecret(env);
      for (const acct of accts.results) {
        if (!acct.api_token_enc) continue;
        try {
          const dec = (await decryptToken(acct.api_token_enc, encSecret)).trim();
          if (dec && !candidateTokens.includes(dec)) {
            candidateTokens.push(dec);
          }
        } catch {
          // Ignore malformed token
        }
      }
    } catch {
      // Ignore DB lookup errors
    }
  }

  const globalCfg = await resolveMasterDomainRuntimeConfig(env).catch(() => null);
  if (globalCfg?.api_token && !candidateTokens.includes(globalCfg.api_token)) {
    candidateTokens.push(globalCfg.api_token);
  }
  if (env.CLOUDFLARE_DNS_API_TOKEN?.trim() && !candidateTokens.includes(env.CLOUDFLARE_DNS_API_TOKEN.trim())) {
    candidateTokens.push(env.CLOUDFLARE_DNS_API_TOKEN.trim());
  }

  for (const token of candidateTokens) {
    const found = await lookupCloudflareZoneByName(token, rootDomain).catch(() => null);
    if (found?.id) {
      return {
        managedDomainId: existing?.id ?? null,
        rootDomain,
        zoneId: found.id,
        apiToken: token,
        zoneAccountId: found.account_id ?? null,
        defaultCnameTarget: existing?.default_cname_target ?? '',
      };
    }
  }

  return null;
}

let managedDomainsRouterColsReady = false;

async function ensureManagedDomainsRouterColumns(
  db: HonoAppEnv['Bindings']['MASTER_DB'] | undefined
): Promise<void> {
  if (!db) return;
  await ensureSchema(db);
  if (managedDomainsRouterColsReady) return;
  const cols = await getTableColumns(db, 'managed_domains');
  const required: Array<[string, string]> = [
    ['router_account_id', `ALTER TABLE managed_domains ADD COLUMN router_account_id TEXT NOT NULL DEFAULT ''`],
    ['router_kv_namespace_id', `ALTER TABLE managed_domains ADD COLUMN router_kv_namespace_id TEXT NOT NULL DEFAULT ''`],
    ['router_api_token_enc', `ALTER TABLE managed_domains ADD COLUMN router_api_token_enc TEXT NOT NULL DEFAULT ''`],
    ['router_api_token_hint', `ALTER TABLE managed_domains ADD COLUMN router_api_token_hint TEXT`],
  ];
  for (const [col, sql] of required) {
    if (!cols.has(col)) {
      await safeAlterAddColumn(db, sql);
    }
  }
  managedDomainsRouterColsReady = true;
}

async function listManagedDomains(env: HonoAppEnv['Bindings']): Promise<ManagedDomainRecord[]> {
  if (!env.MASTER_DB) return [];
  await ensureManagedDomainsRouterColumns(env.MASTER_DB);
  await ensureLegacyMasterDomainMigrated(env);
  const rows = await env.MASTER_DB.prepare(
    `SELECT id, domain_name, zone_id, dns_api_token_enc, dns_api_token_hint,
            router_account_id, router_kv_namespace_id, router_api_token_enc, router_api_token_hint,
            default_cname_target, allow_for_demo, allow_for_reseller, is_active, created_at, updated_at
     FROM managed_domains
     ORDER BY is_active DESC, created_at ASC`
  ).all<ManagedDomainDbRow>();
  return rows.results.map(serializeManagedDomainRow);
}

async function getProtectedManagedRootNames(env: HonoAppEnv['Bindings']): Promise<string[]> {
  const roots = new Set<string>(PROTECTED_ROOT_DOMAINS);
  if (env.MASTER_DOMAIN?.trim()) {
    roots.add(env.MASTER_DOMAIN.trim().toLowerCase().replace(/^www\./, '').replace(/\.+$/, ''));
  }
  if (!env.MASTER_DB) return Array.from(roots);
  try {
    await ensureManagedDomainsRouterColumns(env.MASTER_DB);
    await ensureLegacyMasterDomainMigrated(env);
    const rows = await env.MASTER_DB.prepare(
      `SELECT domain_name FROM managed_domains`
    ).all<{ domain_name: string }>();
    for (const r of rows.results) {
      if (r.domain_name) {
        roots.add(r.domain_name.trim().toLowerCase().replace(/^www\./, '').replace(/\.+$/, ''));
      }
    }
    const legacySetting = await env.MASTER_DB.prepare(
      `SELECT value FROM settings WHERE key = 'master_domain' LIMIT 1`
    ).first<{ value: string | null }>();
    if (legacySetting?.value?.trim()) {
      roots.add(legacySetting.value.trim().toLowerCase().replace(/^www\./, '').replace(/\.+$/, ''));
    }
  } catch {
    // Keep built-in protected roots (jahid.host, jahid.one) even on DB error
  }
  return Array.from(roots);
}

async function resolveManagedDomainById(
  env: HonoAppEnv['Bindings'],
  managedDomainId: string | null | undefined
): Promise<ManagedDomainRuntimeRecord | null> {
  const id = (managedDomainId ?? '').trim();
  if (!id || !env.MASTER_DB) return null;
  await ensureManagedDomainsRouterColumns(env.MASTER_DB);
  await ensureLegacyMasterDomainMigrated(env);
  const row = await env.MASTER_DB.prepare(
    `SELECT * FROM managed_domains WHERE id = ?1 LIMIT 1`
  )
    .bind(id)
    .first<ManagedDomainDbRow>();
  if (!row) return null;
  return hydrateManagedDomainRuntime(env, row);
}

async function resolveManagedDomainByRootName(
  env: HonoAppEnv['Bindings'],
  domainName: string | null | undefined
): Promise<ManagedDomainRuntimeRecord | null> {
  const clean = (domainName ?? '').trim().toLowerCase().replace(/^www\./, '').replace(/\.+$/, '');
  if (!clean || !env.MASTER_DB) return null;
  await ensureManagedDomainsRouterColumns(env.MASTER_DB);
  await ensureLegacyMasterDomainMigrated(env);
  const row = await env.MASTER_DB.prepare(
    `SELECT * FROM managed_domains WHERE LOWER(domain_name) = ?1 LIMIT 1`
  )
    .bind(clean)
    .first<ManagedDomainDbRow>();
  if (!row) return null;
  return hydrateManagedDomainRuntime(env, row);
}

async function pickActiveManagedDomainForPurpose(
  env: HonoAppEnv['Bindings'],
  purpose: 'demo' | 'reseller',
  preferredDomainId?: string | null
): Promise<ManagedDomainRuntimeRecord | null> {
  if (!env.MASTER_DB) return null;
  await ensureManagedDomainsRouterColumns(env.MASTER_DB);
  await ensureLegacyMasterDomainMigrated(env);

  const hasRoutingCredentials = (d: ManagedDomainRuntimeRecord) =>
    Boolean(
      (d.zone_id && d.api_token) ||
        (d.router_account_id && d.router_kv_namespace_id && d.router_api_token)
    );

  if (preferredDomainId && preferredDomainId.trim()) {
    const trimmedPref = preferredDomainId.trim();
    if (trimmedPref === '__native_jahid_host__' || trimmedPref === 'native-jahid-host') {
      const existingJahidHost = await resolveManagedDomainByRootName(env, 'jahid.host');
      if (existingJahidHost && existingJahidHost.is_active) {
        return existingJahidHost;
      }
      const nativeJahidHost = await resolveNativeJahidHostZone(env).catch(() => null);
      if (nativeJahidHost) {
        const ts = nowIso();
        return {
          id: nativeJahidHost.managedDomainId ?? 'native-jahid-host',
          domain_name: nativeJahidHost.rootDomain,
          zone_id: nativeJahidHost.zoneId,
          default_cname_target: nativeJahidHost.defaultCnameTarget,
          has_dns_api_token: Boolean(nativeJahidHost.apiToken),
          dns_api_token_hint: nativeJahidHost.apiToken ? getTokenHint(nativeJahidHost.apiToken) : null,
          router_account_id: '',
          router_kv_namespace_id: '',
          has_router_api_token: false,
          router_api_token_hint: null,
          allow_for_demo: true,
          allow_for_reseller: true,
          is_active: true,
          created_at: ts,
          updated_at: ts,
          api_token: nativeJahidHost.apiToken,
          dns_api_token_enc: '',
          router_api_token: '',
          router_api_token_enc: '',
        };
      }
      return null;
    }

    const preferred = await resolveManagedDomainById(env, trimmedPref);
    if (
      preferred &&
      preferred.is_active &&
      hasRoutingCredentials(preferred) &&
      ((purpose === 'demo' && preferred.allow_for_demo) ||
        (purpose === 'reseller' && preferred.allow_for_reseller))
    ) {
      return preferred;
    }
    return null;
  }

  const sql =
    purpose === 'demo'
      ? `SELECT * FROM managed_domains
         WHERE is_active = 1 AND allow_for_demo = 1
         ORDER BY CASE WHEN LOWER(domain_name) = 'jahid.host' THEN 0 WHEN LOWER(domain_name) = 'jahid.one' THEN 2 ELSE 1 END, created_at ASC`
      : `SELECT * FROM managed_domains
         WHERE is_active = 1 AND allow_for_reseller = 1
         ORDER BY CASE WHEN LOWER(domain_name) = 'jahid.host' THEN 0 WHEN LOWER(domain_name) = 'jahid.one' THEN 2 ELSE 1 END, created_at ASC`;

  const rows = await env.MASTER_DB.prepare(sql).all<ManagedDomainDbRow>();
  let legacyFallback: ManagedDomainRuntimeRecord | null = null;

  for (const row of rows.results) {
    const hydrated = await hydrateManagedDomainRuntime(env, row);
    if (hasRoutingCredentials(hydrated)) {
      if (hydrated.domain_name.toLowerCase() === 'jahid.one') {
        if (!legacyFallback) legacyFallback = hydrated;
        continue;
      }
      return hydrated;
    }
  }

  // Auto-resolve jahid.host directly from Cloudflare if not yet added to managed_domains
  const nativeJahidHost = await resolveNativeJahidHostZone(env).catch(() => null);
  if (nativeJahidHost) {
    const ts = nowIso();
    return {
      id: nativeJahidHost.managedDomainId ?? 'native-jahid-host',
      domain_name: nativeJahidHost.rootDomain,
      zone_id: nativeJahidHost.zoneId,
      default_cname_target: nativeJahidHost.defaultCnameTarget,
      has_dns_api_token: Boolean(nativeJahidHost.apiToken),
      dns_api_token_hint: nativeJahidHost.apiToken ? getTokenHint(nativeJahidHost.apiToken) : null,
      router_account_id: '',
      router_kv_namespace_id: '',
      has_router_api_token: false,
      router_api_token_hint: null,
      allow_for_demo: true,
      allow_for_reseller: true,
      is_active: true,
      created_at: ts,
      updated_at: ts,
      api_token: nativeJahidHost.apiToken,
      dns_api_token_enc: '',
      router_api_token: '',
      router_api_token_enc: '',
    };
  }

  return legacyFallback;
}

interface ProvisionSubdomainOutcome {
  configured: boolean;
  ok: boolean;
  fqdn: string | null;
  live_url: string | null;
  record_id: string | null;
  managed_domain_id: string | null;
  target_host?: string | null;
  dns_status: SubdomainDnsStatus;
  routing_mode?: 'router_kv' | 'worker_custom_domain' | 'dns_cname_proxied' | 'dns_cname_only';
  kv_http_status?: number | null;
  warning?: string;
  error?: string;
}

interface SubdomainTargetResolution {
  configured: boolean;
  ok: boolean;
  fqdn: string | null;
  managed_domain_id: string | null;
  root_domain: string | null;
  zone_id: string;
  api_token: string;
  default_cname_target: string;
  router_account_id: string;
  router_kv_namespace_id: string;
  router_api_token: string;
  error?: string;
}

/**
 * Validates and reserves a collision-free branded subdomain under an active Managed Domain Pool entry
 * WITHOUT touching Cloudflare DNS yet. DNS creation runs strictly AFTER a build succeeds and returns
 * a verified live output URL/hostname.
 */
async function reserveBrandedSubdomainPlan(
  env: HonoAppEnv['Bindings'],
  options: {
    purpose?: 'demo' | 'reseller';
    managedDomainId?: string | null;
    prefix?: string | null;
    exactSubdomainLabel?: string | null;
    exactFqdn?: string | null;
    excludeDeploymentId?: string | null;
    skipPurposeCheck?: boolean;
    workerApiToken?: string | null;
    workerAccountId?: string | null;
  }
): Promise<SubdomainTargetResolution> {
  const purpose = options.purpose ?? 'reseller';
  const protectedRoots = await getProtectedManagedRootNames(env);

  let selectedDomain: ManagedDomainRuntimeRecord | null = null;
  let exactPrefixToUse: string | null = null;

  if (options.exactFqdn && options.exactFqdn.trim()) {
    const hostCheck = validateHostAgainstProtectedRoots(
      normalizeKvSubdomainKey(options.exactFqdn),
      protectedRoots
    );
    if (!hostCheck.valid) {
      const emptyFail = {
        configured: true,
        ok: false,
        fqdn: null,
        managed_domain_id: null,
        root_domain: null,
        zone_id: '',
        api_token: '',
        default_cname_target: '',
        router_account_id: '',
        router_kv_namespace_id: '',
        router_api_token: '',
      };
      return {
        ...emptyFail,
        error: hostCheck.error ?? ROOT_DOMAIN_BLOCKED_ERROR,
      };
    }
    if (hostCheck.matchedManagedRoot) {
      selectedDomain =
        (await resolveManagedDomainByRootName(env, hostCheck.matchedManagedRoot)) ||
        (options.managedDomainId ? await resolveManagedDomainById(env, options.managedDomainId) : null);
      if (!selectedDomain && isNativeCustomDomainHost(hostCheck.matchedManagedRoot)) {
        const nativeJahidHost = await resolveNativeJahidHostZone(
          env,
          options.workerApiToken,
          options.workerAccountId
        ).catch(() => null);
        if (nativeJahidHost) {
          const ts = nowIso();
          selectedDomain = {
            id: nativeJahidHost.managedDomainId ?? 'native-jahid-host',
            domain_name: nativeJahidHost.rootDomain,
            zone_id: nativeJahidHost.zoneId,
            default_cname_target: nativeJahidHost.defaultCnameTarget,
            has_dns_api_token: Boolean(nativeJahidHost.apiToken),
            dns_api_token_hint: nativeJahidHost.apiToken ? getTokenHint(nativeJahidHost.apiToken) : null,
            router_account_id: '',
            router_kv_namespace_id: '',
            has_router_api_token: false,
            router_api_token_hint: null,
            allow_for_demo: true,
            allow_for_reseller: true,
            is_active: true,
            created_at: ts,
            updated_at: ts,
            api_token: nativeJahidHost.apiToken,
            dns_api_token_enc: '',
            router_api_token: '',
            router_api_token_enc: '',
          };
        }
      }
      if (selectedDomain && !selectedDomain.is_active && !options.skipPurposeCheck) {
        return {
          configured: true,
          ok: false,
          fqdn: hostCheck.normalized,
          managed_domain_id:
            selectedDomain.id !== 'native-jahid-host' ? selectedDomain.id : null,
          root_domain: hostCheck.matchedManagedRoot,
          zone_id: '',
          api_token: '',
          default_cname_target: '',
          router_account_id: '',
          router_kv_namespace_id: '',
          router_api_token: '',
          error: `Managed domain "${hostCheck.matchedManagedRoot}" is not active in the Managed Domains Pool.`,
        };
      }
      if (!selectedDomain && !options.skipPurposeCheck) {
        return {
          configured: true,
          ok: false,
          fqdn: hostCheck.normalized,
          managed_domain_id: null,
          root_domain: hostCheck.matchedManagedRoot,
          zone_id: '',
          api_token: '',
          default_cname_target: '',
          router_account_id: '',
          router_kv_namespace_id: '',
          router_api_token: '',
          error: `Managed domain "${hostCheck.matchedManagedRoot}" is not active in the Managed Domains Pool.`,
        };
      }
      if (
        selectedDomain &&
        !options.skipPurposeCheck &&
        ((purpose === 'demo' && !selectedDomain.allow_for_demo) ||
          (purpose === 'reseller' && !selectedDomain.allow_for_reseller))
      ) {
        return {
          configured: true,
          ok: false,
          fqdn: hostCheck.normalized,
          managed_domain_id:
            selectedDomain.id !== 'native-jahid-host' ? selectedDomain.id : null,
          root_domain: selectedDomain.domain_name,
          zone_id: '',
          api_token: '',
          default_cname_target: '',
          router_account_id: '',
          router_kv_namespace_id: '',
          router_api_token: '',
          error: `Managed domain "${selectedDomain.domain_name}" is not enabled for ${purpose} builds.`,
        };
      }
      exactPrefixToUse = hostCheck.subdomainLabel;
    }
  } else {
    selectedDomain = await pickActiveManagedDomainForPurpose(
      env,
      purpose,
      options.managedDomainId ?? null
    );
  }

  let zoneId = selectedDomain?.zone_id ?? '';
  let apiToken = selectedDomain?.api_token ?? '';
  let rootDomain = selectedDomain?.domain_name ?? '';
  let defaultCnameTarget = selectedDomain?.default_cname_target ?? '';
  let routerAccountId = selectedDomain?.router_account_id ?? '';
  let routerKvNamespaceId = selectedDomain?.router_kv_namespace_id ?? '';
  let routerApiToken = selectedDomain?.router_api_token ?? '';
  const managedDomainId: string | null =
    selectedDomain?.id && selectedDomain.id !== 'native-jahid-host'
      ? selectedDomain.id
      : null;

  if (!selectedDomain && !options.managedDomainId) {
    const nativeJahidHost = await resolveNativeJahidHostZone(
      env,
      options.workerApiToken,
      options.workerAccountId
    ).catch(() => null);
    if (nativeJahidHost) {
      zoneId = nativeJahidHost.zoneId;
      apiToken = nativeJahidHost.apiToken;
      rootDomain = nativeJahidHost.rootDomain;
      defaultCnameTarget = nativeJahidHost.defaultCnameTarget;
      routerAccountId = '';
      routerKvNamespaceId = '';
      routerApiToken = '';
    } else {
      const legacy = await resolveMasterDomainRuntimeConfig(env);
      if (legacy.enabled) {
        zoneId = legacy.cloudflare_zone_id;
        apiToken = legacy.api_token;
        rootDomain = legacy.master_domain;
        defaultCnameTarget = legacy.default_cname_target;
        routerAccountId = legacy.router_account_id;
        routerKvNamespaceId = legacy.router_kv_namespace_id;
        routerApiToken = legacy.router_api_token;
      }
    }
  } else if (selectedDomain) {
    if (isNativeCustomDomainHost(rootDomain)) {
      // Bypass ROUTES_KV completely for native *.jahid.host Custom Domains
      routerAccountId = '';
      routerKvNamespaceId = '';
      routerApiToken = '';
      if (!zoneId || !apiToken) {
        const nativeJahidHost = await resolveNativeJahidHostZone(env).catch(() => null);
        if (nativeJahidHost) {
          zoneId = zoneId || nativeJahidHost.zoneId;
          apiToken = apiToken || nativeJahidHost.apiToken;
        }
      }
    } else if (!routerAccountId || !routerKvNamespaceId || !routerApiToken) {
      const legacy = await resolveMasterDomainRuntimeConfig(env).catch(() => null);
      if (legacy) {
        if (!routerAccountId && legacy.router_account_id) routerAccountId = legacy.router_account_id;
        if (!routerKvNamespaceId && legacy.router_kv_namespace_id) {
          routerKvNamespaceId = legacy.router_kv_namespace_id;
        }
        if (!routerApiToken && legacy.router_api_token) routerApiToken = legacy.router_api_token;
      }
      if (!routerAccountId && env.ROUTER_ACCOUNT_ID?.trim()) {
        routerAccountId = env.ROUTER_ACCOUNT_ID.trim();
      }
      if (!routerKvNamespaceId && env.ROUTER_KV_NAMESPACE_ID?.trim()) {
        routerKvNamespaceId = env.ROUTER_KV_NAMESPACE_ID.trim();
      }
      if (!routerApiToken && env.ROUTER_API_TOKEN?.trim()) {
        routerApiToken = env.ROUTER_API_TOKEN.trim();
      }
    }
  }

  const isNativeCustom = isNativeCustomDomainHost(rootDomain);
  const hasRouterKv = !isNativeCustom && Boolean(routerAccountId && routerKvNamespaceId && routerApiToken);
  const hasZoneDns = Boolean(zoneId && apiToken);

  if (!rootDomain || (!hasZoneDns && !hasRouterKv)) {
    return {
      configured: false,
      ok: false,
      fqdn: null,
      managed_domain_id: null,
      root_domain: null,
      zone_id: '',
      api_token: '',
      default_cname_target: '',
      router_account_id: '',
      router_kv_namespace_id: '',
      router_api_token: '',
      error: options.managedDomainId
        ? 'Selected managed domain is inactive or missing Cloudflare DNS / Router KV credentials.'
        : undefined,
    };
  }

  let fqdn = '';
  const requestedExactLabel = exactPrefixToUse ?? (options.exactSubdomainLabel ?? '').trim();
  if (requestedExactLabel) {
    const labelCheck = normalizeCustomSubdomainLabel(requestedExactLabel);
    if (!labelCheck.valid) {
      return {
        configured: true,
        ok: false,
        fqdn: null,
        managed_domain_id: managedDomainId,
        root_domain: rootDomain,
        zone_id: zoneId,
        api_token: apiToken,
        default_cname_target: defaultCnameTarget,
        router_account_id: routerAccountId,
        router_kv_namespace_id: routerKvNamespaceId,
        router_api_token: routerApiToken,
        error: labelCheck.error ?? ROOT_DOMAIN_BLOCKED_ERROR,
      };
    }
    fqdn = `${labelCheck.label}.${rootDomain}`;
    const finalRootGuard = validateHostAgainstProtectedRoots(fqdn, protectedRoots);
    if (!finalRootGuard.valid || !isStrictSubdomainHost(fqdn, rootDomain)) {
      return {
        configured: true,
        ok: false,
        fqdn: null,
        managed_domain_id: managedDomainId,
        root_domain: rootDomain,
        zone_id: zoneId,
        api_token: apiToken,
        default_cname_target: defaultCnameTarget,
        router_account_id: routerAccountId,
        router_kv_namespace_id: routerKvNamespaceId,
        router_api_token: routerApiToken,
        error: finalRootGuard.error ?? ROOT_DOMAIN_BLOCKED_ERROR,
      };
    }
    if (env.MASTER_DB) {
      const existingDep = options.excludeDeploymentId
        ? await env.MASTER_DB.prepare(
            `SELECT id FROM deployments WHERE (branded_subdomain = ?1 OR domain_normalized = ?1) AND id != ?2 AND status != 'cancelled_ns_expired' LIMIT 1`
          )
            .bind(fqdn, options.excludeDeploymentId)
            .first<{ id: string }>()
        : await env.MASTER_DB.prepare(
            `SELECT id FROM deployments WHERE (branded_subdomain = ?1 OR domain_normalized = ?1) AND status != 'cancelled_ns_expired' LIMIT 1`
          )
            .bind(fqdn)
            .first<{ id: string }>();
      if (existingDep) {
        return {
          configured: true,
          ok: false,
          fqdn,
          managed_domain_id: managedDomainId,
          root_domain: rootDomain,
          zone_id: zoneId,
          api_token: apiToken,
          default_cname_target: defaultCnameTarget,
          router_account_id: routerAccountId,
          router_kv_namespace_id: routerKvNamespaceId,
          router_api_token: routerApiToken,
          error: `Subdomain "${fqdn}" is already assigned to another active host.`,
        };
      }
    }
  } else {
    fqdn = `${generateSubdomainLabel(options.prefix)}.${rootDomain}`;
    if (env.MASTER_DB) {
      for (let attempt = 0; attempt < 6; attempt++) {
        const candidate = `${generateSubdomainLabel(options.prefix)}.${rootDomain}`;
        const existingDep = await env.MASTER_DB.prepare(
          `SELECT id FROM deployments WHERE branded_subdomain = ?1 OR domain_normalized = ?1 LIMIT 1`
        )
          .bind(candidate)
          .first<{ id: string }>();
        const existingDemo = await env.MASTER_DB.prepare(
          `SELECT id FROM demo_deployments WHERE branded_subdomain = ?1 LIMIT 1`
        )
          .bind(candidate)
          .first<{ id: string }>();
        if (!existingDep && !existingDemo) {
          fqdn = candidate;
          break;
        }
      }
    }
  }

  // Final strict root-domain guard
  if (!isStrictSubdomainHost(fqdn, rootDomain)) {
    return {
      configured: true,
      ok: false,
      fqdn: null,
      managed_domain_id: managedDomainId,
      root_domain: rootDomain,
      zone_id: zoneId,
      api_token: apiToken,
      default_cname_target: defaultCnameTarget,
      router_account_id: routerAccountId,
      router_kv_namespace_id: routerKvNamespaceId,
      router_api_token: routerApiToken,
      error: ROOT_DOMAIN_BLOCKED_ERROR,
    };
  }

  return {
    configured: true,
    ok: true,
    fqdn,
    managed_domain_id: managedDomainId,
    root_domain: rootDomain,
    zone_id: zoneId,
    api_token: apiToken,
    default_cname_target: defaultCnameTarget,
    router_account_id: routerAccountId,
    router_kv_namespace_id: routerKvNamespaceId,
    router_api_token: routerApiToken,
  };
}

/**
 * Generates (or validates) a collision-free branded subdomain under an active Managed Domain Pool entry
 * and executes a clean Remove-Then-Re-Add DNS cycle pointing to a verified live build output hostname:
 * - Strictly blocks bare root domains (such as `jahid.one`).
 * - Always deletes any stored `existingRecordId` or conflicting DNS record (`GET ?name=` -> `DELETE`) before creating the new record.
 * - Same Cloudflare account as Worker: uses Workers Custom Domain API (`PUT /accounts/{account_id}/workers/domains`)
 *   to avoid `Error 1014`.
 * - Different Cloudflare account: never creates a `proxied: true` CNAME to another account's `*.workers.dev`;
 *   falls back to DNS-only `CNAME` (`proxied: false`) with an explanatory cross-account warning.
 */
async function provisionAutomatedBrandedSubdomain(
  env: HonoAppEnv['Bindings'],
  options: {
    purpose?: 'demo' | 'reseller';
    managedDomainId?: string | null;
    prefix?: string | null;
    exactSubdomainLabel?: string | null;
    exactFqdn?: string | null;
    targetUrlOrHost?: string | null;
    requireLiveOutputTarget?: boolean;
    existingRecordId?: string | null;
    workerAccountId?: string | null;
    workerApiToken?: string | null;
    workerName?: string | null;
    comment?: string;
    excludeDeploymentId?: string | null;
    skipPurposeCheck?: boolean;
  }
): Promise<ProvisionSubdomainOutcome> {
  const plan = await reserveBrandedSubdomainPlan(env, {
    purpose: options.purpose,
    managedDomainId: options.managedDomainId,
    prefix: options.prefix,
    exactSubdomainLabel: options.exactSubdomainLabel,
    exactFqdn: options.exactFqdn,
    excludeDeploymentId: options.excludeDeploymentId,
    skipPurposeCheck: options.skipPurposeCheck,
    workerApiToken: options.workerApiToken,
    workerAccountId: options.workerAccountId,
  });

  if (!plan.configured) {
    const requestedNative = Boolean(
      options.exactFqdn && isNativeCustomDomainHost(normalizeKvSubdomainKey(options.exactFqdn))
    );
    return {
      configured: false,
      ok: false,
      fqdn: requestedNative && options.exactFqdn ? normalizeKvSubdomainKey(options.exactFqdn) : null,
      live_url: null,
      record_id: null,
      managed_domain_id: null,
      dns_status: requestedNative ? 'dns_error' : 'propagating',
      error:
        plan.error ??
        (requestedNative
          ? 'Missing Cloudflare zone_id or API token permissions (Zone:Read, Workers Routes:Edit, DNS:Edit) for jahid.host. Add jahid.host in Admin -> Managed Domains Pool or grant Zone permissions to the Cloudflare pool API token.'
          : undefined),
    };
  }

  if (!plan.ok || !plan.fqdn || !plan.root_domain) {
    return {
      configured: true,
      ok: false,
      fqdn: plan.fqdn,
      live_url: null,
      record_id: null,
      managed_domain_id: plan.managed_domain_id,
      dns_status: 'dns_error',
      error: plan.error ?? ROOT_DOMAIN_BLOCKED_ERROR,
    };
  }

  const fqdn = plan.fqdn;
  const rootDomain = plan.root_domain;
  const zoneId = plan.zone_id;
  const apiToken = plan.api_token;
  const managedDomainId = plan.managed_domain_id;

  const isNativeCustom = isNativeCustomDomainHost(fqdn) || isNativeCustomDomainHost(rootDomain);
  const extractedTarget = extractCleanOutputHostname(options.targetUrlOrHost, fqdn);
  const fallbackTarget = options.requireLiveOutputTarget
    ? null
    : extractCleanOutputHostname(plan.default_cname_target, fqdn);
  const cnameTarget = extractedTarget || fallbackTarget;
  const cleanExplicitWorkerName = (options.workerName ?? '').trim();

  if (!cnameTarget && !(isNativeCustom && cleanExplicitWorkerName)) {
    return {
      configured: true,
      ok: false,
      fqdn,
      live_url: null,
      record_id: null,
      managed_domain_id: managedDomainId,
      dns_status: 'dns_error',
      error: 'No verified live build output hostname was returned; skipped DNS creation.',
    };
  }

  // Final defense-in-depth guard: never delete or overwrite a bare root domain
  if (!isStrictSubdomainHost(fqdn, rootDomain)) {
    return {
      configured: true,
      ok: false,
      fqdn: null,
      live_url: null,
      record_id: null,
      managed_domain_id: managedDomainId,
      dns_status: 'dns_error',
      error: ROOT_DOMAIN_BLOCKED_ERROR,
    };
  }

  const isWorkersDevTarget = Boolean(cnameTarget && cnameTarget.endsWith('.workers.dev'));
  const cleanWorkerAccountId = (options.workerAccountId ?? '').trim() || null;
  const resolvedWorkerName =
    cleanExplicitWorkerName ||
    (isWorkersDevTarget && cnameTarget ? cnameTarget.split('.')[0] : '');

  const hasRouterAccount = !isNativeCustom && Boolean(plan.router_account_id && plan.router_account_id.trim());
  const hasRouterNamespace =
    !isNativeCustom &&
    Boolean(plan.router_kv_namespace_id && plan.router_kv_namespace_id.trim());
  const hasRouterToken = !isNativeCustom && Boolean(plan.router_api_token && plan.router_api_token.trim());
  const hasAnyRouterKv = !isNativeCustom && (hasRouterAccount || hasRouterNamespace || hasRouterToken);
  const hasRouterKv = !isNativeCustom && hasRouterAccount && hasRouterNamespace && hasRouterToken;

  // If admin started configuring ROUTES_KV on a legacy domain/globally, report the exact missing credential
  if (hasAnyRouterKv && !hasRouterKv) {
    const missingFields: string[] = [];
    if (!hasRouterAccount) missingFields.push('router_account_id');
    if (!hasRouterNamespace) missingFields.push('router_kv_namespace_id');
    if (!hasRouterToken) missingFields.push('router_api_token');
    return {
      configured: true,
      ok: false,
      fqdn,
      live_url: null,
      record_id: null,
      managed_domain_id: managedDomainId,
      dns_status: 'dns_error',
      error: `ROUTES_KV sync failed: missing ${missingFields.join(', ')}. Configure all Router KV fields in Admin Settings.`,
    };
  }

  // 1. Reverse Proxy Router (`ROUTES_KV`) enabled on non-native domains: auto-write subdomain -> live output URL
  if (hasRouterKv && cnameTarget) {
    const kvRouted = await upsertRouterKvRoute({
      apiToken: plan.router_api_token,
      accountId: plan.router_account_id,
      namespaceId: plan.router_kv_namespace_id,
      subdomainFqdn: fqdn,
      targetOriginUrl: `https://${cnameTarget}`,
      rootDomain,
      existingRecordId: options.existingRecordId,
      zoneId: zoneId || null,
      zoneApiToken: apiToken || null,
      workerApiToken: options.workerApiToken,
    });

    if (!kvRouted.ok || !kvRouted.record_id) {
      return {
        configured: true,
        ok: false,
        fqdn,
        live_url: null,
        record_id: null,
        managed_domain_id: managedDomainId,
        dns_status: 'dns_error',
        routing_mode: 'router_kv',
        kv_http_status: kvRouted.http_status ?? null,
        error: kvRouted.error ?? 'Failed to sync route to Cloudflare ROUTES_KV.',
      };
    }

    return {
      configured: true,
      ok: true,
      fqdn,
      live_url: `https://${fqdn}`,
      record_id: kvRouted.record_id,
      managed_domain_id: managedDomainId,
      target_host: cnameTarget,
      dns_status: 'live_ssl_active',
      routing_mode: 'router_kv',
      kv_http_status: kvRouted.http_status ?? 200,
    };
  }

  // Resolve jahid.host zone metadata via GET /zones?name=jahid.host if missing or unverified
  let effectiveZoneId = zoneId;
  let effectiveApiToken = apiToken;
  let resolvedNativeAccountId: string | null = null;
  if (isNativeCustom && (!effectiveZoneId || !effectiveApiToken)) {
    const nativeZone = await resolveNativeJahidHostZone(
      env,
      options.workerApiToken,
      cleanWorkerAccountId
    ).catch(() => null);
    if (nativeZone) {
      effectiveZoneId = effectiveZoneId || nativeZone.zoneId;
      effectiveApiToken = effectiveApiToken || nativeZone.apiToken;
      resolvedNativeAccountId = nativeZone.zoneAccountId;
    }
  }

  // Inspect zone ownership so we know whether Worker and Zone live in the same Cloudflare account
  const zoneLookupToken = effectiveApiToken || options.workerApiToken || '';
  let zoneDetails =
    effectiveZoneId && zoneLookupToken ? await fetchZoneDetails(zoneLookupToken, effectiveZoneId) : null;
  if (isNativeCustom && !zoneDetails) {
    const freshNativeZone = await resolveNativeJahidHostZone(
      env,
      options.workerApiToken,
      cleanWorkerAccountId
    ).catch(() => null);
    if (freshNativeZone?.zoneId) {
      effectiveZoneId = freshNativeZone.zoneId;
      effectiveApiToken = freshNativeZone.apiToken || effectiveApiToken;
      resolvedNativeAccountId = freshNativeZone.zoneAccountId;
      zoneDetails = {
        id: freshNativeZone.zoneId,
        name: freshNativeZone.rootDomain,
        status: 'active',
        account_id: freshNativeZone.zoneAccountId,
        account_name: null,
      };
    }
  }
  const zoneAccountId = zoneDetails?.account_id ?? resolvedNativeAccountId ?? null;
  const isSameCloudflareAccount = Boolean(
    zoneAccountId &&
      cleanWorkerAccountId &&
      zoneAccountId.toLowerCase() === cleanWorkerAccountId.toLowerCase()
  );

  // 2. Native Cloudflare Workers Custom Domain API (`*.jahid.host` or same-account Workers)
  const globalDomainCfg = isNativeCustom
    ? await resolveMasterDomainRuntimeConfig(env).catch(() => null)
    : null;
  const extraCfTokens = [
    globalDomainCfg?.api_token ?? null,
    env.CLOUDFLARE_DNS_API_TOKEN?.trim() || null,
  ];
  const customDomainAccountId = cleanWorkerAccountId || (isNativeCustom ? zoneAccountId : null);

  if (isNativeCustom && !effectiveZoneId) {
    return {
      configured: true,
      ok: false,
      fqdn,
      live_url: null,
      record_id: null,
      managed_domain_id: managedDomainId,
      dns_status: 'dns_error',
      error: `Missing Cloudflare zone_id for "${rootDomain}". Configure "${rootDomain}" with its Zone ID and API token (Zone:Read, Workers Routes:Edit, DNS:Edit) in Admin -> Managed Domains Pool.`,
    };
  }

  const canTryCustomDomain = Boolean(
    resolvedWorkerName &&
      effectiveZoneId &&
      (effectiveApiToken || options.workerApiToken || extraCfTokens.some(Boolean)) &&
      (customDomainAccountId || (isNativeCustom && zoneAccountId))
  );

  if (
    canTryCustomDomain &&
    (isSameCloudflareAccount || isNativeCustom)
  ) {
    const accountAttemptOrder: Array<{ acctId: string; workerTok: string | null | undefined }> = [];
    if (
      customDomainAccountId &&
      (isSameCloudflareAccount || !cleanWorkerAccountId || !zoneAccountId || isNativeCustom)
    ) {
      accountAttemptOrder.push({
        acctId: customDomainAccountId,
        workerTok: options.workerApiToken,
      });
    }
    if (
      isNativeCustom &&
      zoneAccountId &&
      (!customDomainAccountId || zoneAccountId.toLowerCase() !== customDomainAccountId.toLowerCase())
    ) {
      const zoneAcctWorkerTok = await resolveWorkerTokenForAccountId(env, zoneAccountId);
      accountAttemptOrder.push({
        acctId: zoneAccountId,
        workerTok: zoneAcctWorkerTok || effectiveApiToken || options.workerApiToken,
      });
    }

    let lastAttachResult: CloudflareDnsRecordResult | null = null;
    for (const attempt of accountAttemptOrder) {
      const attached = await attachWorkerCustomDomain({
        workerApiToken: attempt.workerTok,
        zoneApiToken: effectiveApiToken || attempt.workerTok,
        extraTokens: extraCfTokens,
        accountId: attempt.acctId,
        zoneId: effectiveZoneId,
        hostname: fqdn,
        service: resolvedWorkerName,
        environment: 'production',
        existingRecordId: options.existingRecordId,
        rootDomain,
      });
      lastAttachResult = attached;
      if (attached.ok && attached.record_id) {
        if (options.existingRecordId && parseRouterKvRouteRef(options.existingRecordId).isRouterKv) {
          await deleteCloudflareDnsRecord(
            effectiveApiToken || attempt.workerTok || '',
            effectiveZoneId,
            options.existingRecordId,
            attempt.workerTok,
            plan.router_api_token
          ).catch(() => {});
        }
        return {
          configured: true,
          ok: true,
          fqdn,
          live_url: `https://${fqdn}`,
          record_id: attached.record_id,
          managed_domain_id: managedDomainId,
          target_host: cnameTarget || `${resolvedWorkerName}.workers.dev`,
          dns_status: 'live_ssl_active',
          routing_mode: 'worker_custom_domain',
        };
      }
    }

    const isKnownCrossAccountMismatch = Boolean(
      zoneAccountId && cleanWorkerAccountId && !isSameCloudflareAccount
    );

    // Do not mask missing Workers Routes:Edit / DNS:Edit / zone_id errors when Worker & Zone are in the same account (or owner unknown)
    if (!isKnownCrossAccountMismatch || !effectiveApiToken || !cnameTarget) {
      return {
        configured: true,
        ok: false,
        fqdn,
        live_url: null,
        record_id: null,
        managed_domain_id: managedDomainId,
        dns_status: 'dns_error',
        error:
          lastAttachResult?.error ??
          `Failed to attach Cloudflare Workers Custom Domain (${fqdn} -> ${resolvedWorkerName}, zone_id=${effectiveZoneId}). Check Workers Routes:Edit and DNS:Edit permissions.`,
      };
    }

    // Cross-account last resort: never create a proxied:true CNAME to *.workers.dev (Error 1014). Fall back to DNS-only CNAME + explicit warning.
    const fallbackDnsOnly = await createProxiedCnameRecord(
      effectiveApiToken,
      effectiveZoneId,
      fqdn,
      cnameTarget,
      options.comment ?? 'ZxStudio automated subdomain (cross-account DNS-only fallback)',
      {
        proxied: false,
        existingRecordId: options.existingRecordId,
        workerApiToken: options.workerApiToken,
        rootDomain,
      }
    );

    if (fallbackDnsOnly.ok && fallbackDnsOnly.record_id) {
      return {
        configured: true,
        ok: true,
        fqdn,
        live_url: `https://${fqdn}`,
        record_id: fallbackDnsOnly.record_id,
        managed_domain_id: managedDomainId,
        target_host: cnameTarget,
        dns_status: 'propagating',
        routing_mode: 'dns_cname_only',
        warning: `Workers Custom Domain unavailable (${lastAttachResult?.error ?? 'Worker and jahid.host Zone live in different Cloudflare accounts'}); created DNS-only CNAME (proxied: false) -> ${cnameTarget}.`,
      };
    }

    return {
      configured: true,
      ok: false,
      fqdn,
      live_url: null,
      record_id: null,
      managed_domain_id: managedDomainId,
      dns_status: 'dns_error',
      error: lastAttachResult?.error ?? fallbackDnsOnly.error ?? 'Failed to bind Workers Custom Domain.',
    };
  }

  if (!cnameTarget) {
    return {
      configured: true,
      ok: false,
      fqdn,
      live_url: null,
      record_id: null,
      managed_domain_id: managedDomainId,
      dns_status: 'dns_error',
      error: 'Could not determine Cloudflare Worker service name or Zone ID for native Custom Domain attachment.',
    };
  }

  // 3. Cross-account without Router KV configured: clean remove-then-readd DNS-only CNAME (never proxied:true -> Error 1014)
  if (isWorkersDevTarget) {
    const dnsOnly = await createProxiedCnameRecord(
      effectiveApiToken,
      effectiveZoneId,
      fqdn,
      cnameTarget,
      options.comment ?? 'ZxStudio automated subdomain (cross-account DNS-only)',
      {
        proxied: false,
        existingRecordId: options.existingRecordId,
        workerApiToken: options.workerApiToken,
        rootDomain,
      }
    );

    if (!dnsOnly.ok || !dnsOnly.record_id) {
      return {
        configured: true,
        ok: false,
        fqdn,
        live_url: null,
        record_id: null,
        managed_domain_id: managedDomainId,
        dns_status: 'dns_error',
        error: dnsOnly.error ?? 'Failed to create DNS-only CNAME fallback record.',
      };
    }

    const crossAccountWarning =
      cleanWorkerAccountId && zoneAccountId
        ? `Cross-account Worker detected (Worker account ${cleanWorkerAccountId} != Zone account ${zoneAccountId}). Created DNS-only CNAME (proxied: false) -> ${cnameTarget} to avoid Error 1014; move this Worker to the ${rootDomain} Cloudflare account for native Custom Domain speed.`
        : `Target ${cnameTarget} points to *.workers.dev without matching account Workers Custom Domain permissions. Created DNS-only CNAME (proxied: false) to prevent Cloudflare Error 1014.`;

    return {
      configured: true,
      ok: true,
      fqdn,
      live_url: `https://${fqdn}`,
      record_id: dnsOnly.record_id,
      managed_domain_id: managedDomainId,
      target_host: cnameTarget,
      dns_status: 'propagating',
      routing_mode: 'dns_cname_only',
      warning: crossAccountWarning,
    };
  }

  // 4. Explicit non-*.workers.dev output hostname without Router KV: clean remove-then-readd proxied CNAME
  const created = await createProxiedCnameRecord(
    effectiveApiToken,
    effectiveZoneId,
    fqdn,
    cnameTarget,
    options.comment ?? 'ZxStudio automated subdomain',
    {
      proxied: true,
      existingRecordId: options.existingRecordId,
      workerApiToken: options.workerApiToken,
      rootDomain,
    }
  );

  if (!created.ok || !created.record_id) {
    return {
      configured: true,
      ok: false,
      fqdn,
      live_url: null,
      record_id: null,
      managed_domain_id: managedDomainId,
      dns_status: 'dns_error',
      error: created.error ?? 'Failed to create proxied Cloudflare CNAME record.',
    };
  }

  return {
    configured: true,
    ok: true,
    fqdn,
    live_url: `https://${fqdn}`,
    record_id: created.record_id,
    managed_domain_id: managedDomainId,
    target_host: cnameTarget,
    dns_status: created.proxied ? 'live_ssl_active' : 'propagating',
    routing_mode: created.routing_mode,
  };
}

/**
 * Resolves the verified live output hostname returned after a GitHub Actions deployment succeeds:
 * 1. Checks explicit output URL fields returned by the workflow (`workers_dev_url`, `worker_url`, `output_url`, `deployment_url`, `target_url`, `live_url`),
 *    stripping protocol & paths and rejecting circular self-references.
 * 2. Falls back to querying the Cloudflare Workers API directly for the deployed Worker's live `*.workers.dev` host.
 */
async function resolveVerifiedLiveOutputHostname(options: {
  callbackUrls: Array<string | null | undefined>;
  fallbackStoredUrls?: Array<string | null | undefined>;
  forbiddenHost?: string | null;
  cfAccountId?: string | null;
  workerApiToken?: string | null;
  workerName?: string | null;
  fallbackAccountSubdomain?: string | null;
  allowSubdomainFallbackOnSuccess?: boolean;
}): Promise<string | null> {
  const forbiddenClean = normalizeKvSubdomainKey(options.forbiddenHost);
  for (const candidate of options.callbackUrls) {
    const clean = extractCleanOutputHostname(candidate, forbiddenClean || options.forbiddenHost);
    if (clean) return clean;
  }

  const cleanToken = (options.workerApiToken ?? '').trim();
  const cleanAccountId = (options.cfAccountId ?? '').trim();
  const cleanWorkerName = (options.workerName ?? '').trim();
  if (cleanAccountId && cleanWorkerName && (cleanToken || options.allowSubdomainFallbackOnSuccess)) {
    const verifiedFromCf = await resolveWorkerOutputHostnameFromCloudflare(
      cleanToken,
      cleanAccountId,
      cleanWorkerName,
      {
        fallbackAccountSubdomain: options.fallbackAccountSubdomain,
        allowSubdomainFallbackOnSuccess: options.allowSubdomainFallbackOnSuccess,
      }
    );
    if (verifiedFromCf && verifiedFromCf !== forbiddenClean) {
      return verifiedFromCf;
    }
  }

  if (Array.isArray(options.fallbackStoredUrls)) {
    for (const stored of options.fallbackStoredUrls) {
      const clean = extractCleanOutputHostname(stored, forbiddenClean || options.forbiddenHost);
      if (clean && !clean.includes('.edge-pool.workers.dev')) {
        return clean;
      }
    }
  }

  return null;
}

async function resolveWorkerTokenForAccountId(
  env: HonoAppEnv['Bindings'],
  cfAccountId: string | null | undefined
): Promise<string | null> {
  const cleanId = (cfAccountId ?? '').trim();
  if (!cleanId || !env.MASTER_DB) return null;
  try {
    const row = await env.MASTER_DB.prepare(
      `SELECT api_token_enc FROM cf_accounts WHERE cf_account_id = ?1 LIMIT 1`
    )
      .bind(cleanId)
      .first<{ api_token_enc: string | null }>();
    if (!row?.api_token_enc) return null;
    const encSecret = await resolveEncryptionSecret(env);
    return (await decryptToken(row.api_token_enc, encSecret)).trim() || null;
  } catch {
    return null;
  }
}

export interface ForceSyncKvResult {
  ok: boolean;
  status: number;
  deployment_id: string;
  is_demo?: boolean;
  project_id?: string;
  branded_subdomain?: string | null;
  workers_dev_url?: string | null;
  live_url?: string | null;
  cf_dns_record_id?: string | null;
  managed_domain_id?: string | null;
  subdomain_dns_status?: SubdomainDnsStatus | null;
  subdomain_dns_error?: string | null;
  ssl_detail?: string | null;
  kv_synced?: boolean;
  kv_http_status?: number | null;
  routing_mode?: string | null;
  github_run_url?: string | null;
  source?: string | null;
  detail?: string;
  error?: string;
}

async function resolveCfAccountRuntimeForDeployment(
  env: HonoAppEnv['Bindings'],
  cfAccountRef: string | null | undefined
): Promise<{
  cfAccountIdRaw: string | null;
  rawWorkerTok: string | null;
  accountSubdomain: string | null;
}> {
  const cleanRef = (cfAccountRef ?? '').trim();
  if (!cleanRef || !env.MASTER_DB) {
    return { cfAccountIdRaw: null, rawWorkerTok: null, accountSubdomain: null };
  }

  const cfAcct = await env.MASTER_DB.prepare(
    `SELECT id, cf_account_id, api_token_enc, account_subdomain
     FROM cf_accounts WHERE id = ?1 OR cf_account_id = ?1 LIMIT 1`
  )
    .bind(cleanRef)
    .first<{
      id: string;
      cf_account_id: string;
      api_token_enc: string;
      account_subdomain: string | null;
    }>();

  if (!cfAcct) {
    return { cfAccountIdRaw: null, rawWorkerTok: null, accountSubdomain: null };
  }

  let rawWorkerTok: string | null = null;
  try {
    const encSecret = await resolveEncryptionSecret(env);
    rawWorkerTok = (await decryptToken(cfAcct.api_token_enc, encSecret)).trim() || null;
  } catch {
    rawWorkerTok = null;
  }

  let accountSubdomain = cfAcct.account_subdomain;
  if (!accountSubdomain && rawWorkerTok && cfAcct.cf_account_id) {
    const fetchedSub = await fetchAccountWorkersSubdomain(rawWorkerTok, cfAcct.cf_account_id).catch(
      () => null
    );
    if (fetchedSub) {
      accountSubdomain = fetchedSub;
      await env.MASTER_DB.prepare(
        `UPDATE cf_accounts SET account_subdomain = ?1, updated_at = ?2 WHERE id = ?3`
      )
        .bind(fetchedSub, nowIso(), cfAcct.id)
        .run()
        .catch(() => {});
    }
  }

  return {
    cfAccountIdRaw: cfAcct.cf_account_id,
    rawWorkerTok,
    accountSubdomain,
  };
}

async function resolveTargetSubdomainFromCandidates(
  env: HonoAppEnv['Bindings'],
  candidates: Array<string | null | undefined>
): Promise<string | null> {
  const protectedRoots = await getProtectedManagedRootNames(env);
  for (const candidate of candidates) {
    if (!candidate) continue;
    const normalized = normalizeKvSubdomainKey(candidate);
    if (!normalized) continue;
    const hostCheck = validateHostAgainstProtectedRoots(normalized, protectedRoots);
    if (hostCheck.valid && hostCheck.matchedManagedRoot) {
      return hostCheck.normalized;
    }
  }
  return null;
}

async function resolveDeploymentWorkersDevHost(options: {
  overrideUrl?: string | null;
  githubLogUrl?: string | null;
  storedWorkersDevUrl?: string | null;
  projectDemoUrl?: string | null;
  forbiddenHost?: string | null;
  cfAccountId?: string | null;
  workerApiToken?: string | null;
  workerNames: Array<string | null | undefined>;
  fallbackAccountSubdomain?: string | null;
  allowSubdomainFallbackOnSuccess?: boolean;
}): Promise<{ host: string | null; source: string | null }> {
  const forbiddenClean = normalizeKvSubdomainKey(options.forbiddenHost);

  const overrideClean = extractCleanOutputHostname(
    options.overrideUrl,
    forbiddenClean || options.forbiddenHost
  );
  if (overrideClean) {
    return { host: overrideClean, source: 'override_url' };
  }

  const ghClean = extractCleanOutputHostname(
    options.githubLogUrl,
    forbiddenClean || options.forbiddenHost
  );
  if (ghClean) {
    return { host: ghClean, source: 'github_logs' };
  }

  const storedClean = extractCleanOutputHostname(
    options.storedWorkersDevUrl,
    forbiddenClean || options.forbiddenHost
  );
  if (storedClean && !storedClean.includes('.edge-pool.workers.dev')) {
    return { host: storedClean, source: 'stored_workers_dev' };
  }

  const cleanToken = (options.workerApiToken ?? '').trim();
  const cleanAccountId = (options.cfAccountId ?? '').trim();
  const uniqueNames = Array.from(
    new Set(
      options.workerNames
        .map((n) => (n ?? '').trim().toLowerCase())
        .filter((n) => Boolean(n) && /^[a-z0-9-]+$/.test(n))
    )
  );

  if (cleanAccountId && (cleanToken || options.allowSubdomainFallbackOnSuccess)) {
    for (const candidateName of uniqueNames) {
      const fromCf = await resolveWorkerOutputHostnameFromCloudflare(
        cleanToken,
        cleanAccountId,
        candidateName,
        {
          fallbackAccountSubdomain: options.fallbackAccountSubdomain,
          allowSubdomainFallbackOnSuccess: options.allowSubdomainFallbackOnSuccess,
        }
      );
      if (fromCf && fromCf !== forbiddenClean) {
        return { host: fromCf, source: 'cloudflare_api' };
      }
    }
  }

  if (options.projectDemoUrl && /\.workers\.dev/i.test(options.projectDemoUrl)) {
    const projectDemoClean = extractCleanOutputHostname(
      options.projectDemoUrl,
      forbiddenClean || options.forbiddenHost
    );
    if (projectDemoClean && !projectDemoClean.includes('.edge-pool.workers.dev')) {
      return { host: projectDemoClean, source: 'project_demo_url' };
    }
  }

  return { host: null, source: null };
}

async function syncDemoDeploymentFromGithubOrFallback(
  env: HonoAppEnv['Bindings'],
  demoId: string,
  options?: {
    dispatchedAfterMs?: number;
    pollUntilComplete?: boolean;
    overrideWorkersDevUrl?: string | null;
  }
): Promise<ForceSyncKvResult> {
  await ensureSchema(env.MASTER_DB);
  await ensureManagedDomainsRouterColumns(env.MASTER_DB);

  const demoJob = await env.MASTER_DB.prepare(
    `SELECT d.id, d.project_id, d.status, d.cf_account_id, d.client_worker_name, d.workers_dev_url,
            d.branded_subdomain, d.cf_dns_record_id, d.managed_domain_id, d.custom_domain,
            d.subdomain_dns_status, d.subdomain_dns_error,
            p.slug AS project_slug, p.github_repo, p.github_workflow, p.github_ref, p.demo_url AS project_demo_url
     FROM demo_deployments d
     JOIN catalog_projects p ON p.id = d.project_id
     WHERE d.id = ?1 LIMIT 1`
  )
    .bind(demoId)
    .first<{
      id: string;
      project_id: string;
      status: string;
      cf_account_id: string | null;
      client_worker_name: string | null;
      workers_dev_url: string;
      branded_subdomain: string | null;
      cf_dns_record_id: string | null;
      managed_domain_id: string | null;
      custom_domain: string | null;
      subdomain_dns_status: SubdomainDnsStatus | null;
      subdomain_dns_error: string | null;
      project_slug: string | null;
      github_repo: string | null;
      github_workflow: string | null;
      github_ref: string | null;
      project_demo_url: string | null;
    }>();

  if (!demoJob) {
    return { ok: false, status: 404, deployment_id: demoId, is_demo: true, error: 'Demo deployment not found.' };
  }

  const settingsMap = await readSettingsMap(env.MASTER_DB);
  const githubToken = await resolveGithubDispatchToken(env, settingsMap);
  const workflowFile =
    (demoJob.github_workflow && demoJob.github_workflow.trim()) ||
    settingsMap.github_default_workflow ||
    'provision.yml';

  let ghLookup: WorkflowWorkersUrlLookupResult | null = null;
  if (githubToken && demoJob.github_repo) {
    ghLookup = options?.pollUntilComplete
      ? await pollWorkflowCompletionAndWorkersUrl({
          githubToken,
          repo: demoJob.github_repo,
          workflowFile,
          ref: demoJob.github_ref || 'main',
          dispatchedAfterMs: options.dispatchedAfterMs ?? Date.now(),
        })
      : !options?.overrideWorkersDevUrl
        ? await fetchWorkflowRunAndExtractWorkersUrl({
            githubToken,
            repo: demoJob.github_repo,
            workflowFile,
            ref: demoJob.github_ref || 'main',
            dispatchedAfterMs: options?.dispatchedAfterMs,
            extractLogsOnSuccess: true,
          })
        : null;
  }

  const ts = nowIso();
  if (
    options?.pollUntilComplete &&
    ghLookup?.found &&
    ghLookup.status === 'completed' &&
    ghLookup.conclusion &&
    ghLookup.conclusion !== 'success'
  ) {
    const failMsg = `GitHub Actions workflow ${workflowFile} finished with conclusion "${ghLookup.conclusion}". Skipped subdomain route sync.`;
    await env.MASTER_DB.prepare(
      `UPDATE demo_deployments
       SET status = 'failed',
           last_error = ?1,
           subdomain_dns_status = CASE WHEN branded_subdomain IS NOT NULL THEN 'dns_error' ELSE subdomain_dns_status END,
           subdomain_dns_error = CASE WHEN branded_subdomain IS NOT NULL THEN ?1 ELSE subdomain_dns_error END,
           job_token_hash = NULL,
           updated_at = ?2
       WHERE id = ?3`
    )
      .bind(failMsg.slice(0, 500), ts, demoJob.id)
      .run();

    return {
      ok: false,
      status: 400,
      deployment_id: demoJob.id,
      is_demo: true,
      project_id: demoJob.project_id,
      github_run_url: ghLookup.html_url,
      error: failMsg,
    };
  }

  const { cfAccountIdRaw, rawWorkerTok, accountSubdomain } =
    await resolveCfAccountRuntimeForDeployment(env, demoJob.cf_account_id);

  const targetDemoSubdomain = await resolveTargetSubdomainFromCandidates(env, [
    demoJob.branded_subdomain,
    demoJob.custom_domain,
    demoJob.project_demo_url,
  ]);

  const repoBasename = demoJob.github_repo?.split('/')[1]?.trim().toLowerCase() || '';
  const safeDemoSlug =
    (demoJob.project_slug ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || '';
  const ghSucceeded = Boolean(
    ghLookup?.found && ghLookup.status === 'completed' && ghLookup.conclusion === 'success'
  );

  const { host: capturedOutputHost, source } = await resolveDeploymentWorkersDevHost({
    overrideUrl: options?.overrideWorkersDevUrl,
    githubLogUrl: ghLookup?.workers_dev_url,
    storedWorkersDevUrl: demoJob.workers_dev_url,
    projectDemoUrl: demoJob.project_demo_url,
    forbiddenHost: targetDemoSubdomain || demoJob.custom_domain,
    cfAccountId: cfAccountIdRaw,
    workerApiToken: rawWorkerTok,
    workerNames: [
      ghLookup?.worker_name,
      demoJob.client_worker_name,
      safeDemoSlug ? `demo-${safeDemoSlug}` : null,
      repoBasename ? `${repoBasename}-edge-api` : null,
      repoBasename,
      demoJob.project_slug,
    ],
    fallbackAccountSubdomain: accountSubdomain,
    allowSubdomainFallbackOnSuccess: ghSucceeded || demoJob.status === 'live',
  });

  if (!targetDemoSubdomain) {
    return {
      ok: false,
      status: 400,
      deployment_id: demoJob.id,
      is_demo: true,
      project_id: demoJob.project_id,
      workers_dev_url: capturedOutputHost ? `https://${capturedOutputHost}` : null,
      github_run_url: ghLookup?.html_url ?? null,
      error: 'No managed demo subdomain (e.g. *.jahid.host) is attached to this demo deployment.',
    };
  }

  const isNativeDemoSubdomain = isNativeCustomDomainHost(targetDemoSubdomain);
  const derivedWorkerName =
    ghLookup?.worker_name ||
    demoJob.client_worker_name ||
    (capturedOutputHost && capturedOutputHost.endsWith('.workers.dev')
      ? capturedOutputHost.split('.')[0]
      : '') ||
    (safeDemoSlug ? `demo-${safeDemoSlug}` : '');

  const canAttachNativeWithoutWorkersDev = Boolean(
    isNativeDemoSubdomain &&
      derivedWorkerName &&
      (!options?.pollUntilComplete || ghSucceeded || demoJob.status === 'live')
  );

  if (!capturedOutputHost && !canAttachNativeWithoutWorkersDev) {
    const errMsg =
      ghLookup?.found && ghLookup.status !== 'completed'
        ? `GitHub Actions run is still ${ghLookup.status}; Worker output URL (*.workers.dev) is not ready yet.`
        : 'Could not extract a live https://*.workers.dev URL from GitHub Actions job logs or Cloudflare Workers API.';
    return {
      ok: false,
      status: ghLookup?.found && ghLookup.status !== 'completed' ? 409 : 400,
      deployment_id: demoJob.id,
      is_demo: true,
      project_id: demoJob.project_id,
      branded_subdomain: targetDemoSubdomain,
      github_run_url: ghLookup?.html_url ?? null,
      error: errMsg,
    };
  }

  const resolvedWorkerUrl = capturedOutputHost
    ? `https://${capturedOutputHost}`
    : (demoJob.workers_dev_url || '');

  const subRes = await provisionAutomatedBrandedSubdomain(env, {
    purpose: 'demo',
    exactFqdn: targetDemoSubdomain,
    managedDomainId: demoJob.managed_domain_id,
    targetUrlOrHost: capturedOutputHost,
    requireLiveOutputTarget: !isNativeDemoSubdomain,
    existingRecordId: demoJob.cf_dns_record_id,
    workerAccountId: cfAccountIdRaw,
    workerApiToken: rawWorkerTok,
    workerName: derivedWorkerName || null,
    comment: `ZxStudio auto custom domain sync demo (${demoJob.project_id})`,
    skipPurposeCheck: true,
  });

  const kvHttpStatus = subRes.kv_http_status ?? null;
  if (!subRes.ok || !subRes.record_id) {
    const errMsg = subRes.error ?? 'Failed to bind demo subdomain route in Cloudflare.';
    await env.MASTER_DB.prepare(
      `UPDATE demo_deployments
       SET workers_dev_url = COALESCE(NULLIF(?1, ''), workers_dev_url),
           subdomain_dns_status = 'dns_error',
           subdomain_dns_error = ?2,
           updated_at = ?3
       WHERE id = ?4`
    )
      .bind(resolvedWorkerUrl, errMsg.slice(0, 500), ts, demoJob.id)
      .run();

    return {
      ok: false,
      status: 400,
      deployment_id: demoJob.id,
      is_demo: true,
      project_id: demoJob.project_id,
      branded_subdomain: targetDemoSubdomain,
      workers_dev_url: resolvedWorkerUrl,
      subdomain_dns_status: 'dns_error',
      subdomain_dns_error: errMsg,
      kv_synced: false,
      kv_http_status: kvHttpStatus,
      github_run_url: ghLookup?.html_url ?? null,
      source,
      error: errMsg,
    };
  }

  const httpTag = kvHttpStatus ? ` [HTTP ${kvHttpStatus}]` : '';
  const syncMsg =
    subRes.routing_mode === 'router_kv'
      ? `Synced to ROUTES_KV${httpTag}: ${targetDemoSubdomain} -> ${resolvedWorkerUrl}`
      : subRes.routing_mode === 'worker_custom_domain'
        ? `Attached native Cloudflare Workers Custom Domain: ${targetDemoSubdomain} -> Worker ${derivedWorkerName || resolvedWorkerUrl}`
        : `Synced demo ${targetDemoSubdomain} -> ${resolvedWorkerUrl || derivedWorkerName} (${subRes.routing_mode ?? 'dns'})`;
  const finalDemoUrl = `https://${targetDemoSubdomain}`;

  await env.MASTER_DB.batch([
    env.MASTER_DB.prepare(
      `UPDATE demo_deployments
       SET status = 'live',
           client_worker_name = COALESCE(?1, client_worker_name),
           workers_dev_url = ?2,
           branded_subdomain = ?3,
           cf_dns_record_id = ?4,
           managed_domain_id = ?5,
           subdomain_dns_status = ?6,
           subdomain_dns_error = ?7,
           job_token_hash = NULL,
           last_error = NULL,
           updated_at = ?8
       WHERE id = ?9`
    ).bind(
      derivedWorkerName || null,
      resolvedWorkerUrl,
      targetDemoSubdomain,
      subRes.record_id,
      subRes.managed_domain_id,
      subRes.dns_status,
      subRes.warning ?? null,
      ts,
      demoJob.id
    ),
    env.MASTER_DB.prepare(
      `UPDATE catalog_projects SET demo_url = ?1, updated_at = ?2 WHERE id = ?3`
    ).bind(finalDemoUrl, ts, demoJob.project_id),
  ]);

  console.log(`[auto-kv-sync] ${demoJob.id}: ${syncMsg} (source=${source ?? 'unknown'})`);

  return {
    ok: true,
    status: 200,
    deployment_id: demoJob.id,
    is_demo: true,
    project_id: demoJob.project_id,
    branded_subdomain: targetDemoSubdomain,
    workers_dev_url: resolvedWorkerUrl,
    live_url: finalDemoUrl,
    cf_dns_record_id: subRes.record_id,
    managed_domain_id: subRes.managed_domain_id,
    subdomain_dns_status: subRes.dns_status,
    subdomain_dns_error: subRes.warning ?? null,
    ssl_detail: syncMsg,
    kv_synced: subRes.routing_mode === 'router_kv',
    kv_http_status: kvHttpStatus,
    routing_mode: subRes.routing_mode ?? null,
    github_run_url: ghLookup?.html_url ?? null,
    source,
    detail: syncMsg,
  };
}

async function syncDeploymentFromGithubOrFallback(
  env: HonoAppEnv['Bindings'],
  deploymentId: string,
  options?: {
    dispatchedAfterMs?: number;
    pollUntilComplete?: boolean;
    overrideWorkersDevUrl?: string | null;
  }
): Promise<ForceSyncKvResult> {
  if (deploymentId.startsWith('demo_')) {
    return syncDemoDeploymentFromGithubOrFallback(env, deploymentId, options);
  }

  await ensureSchema(env.MASTER_DB);
  await ensureManagedDomainsRouterColumns(env.MASTER_DB);

  const dep = await env.MASTER_DB.prepare(
    `SELECT d.id, d.project_id, d.status, d.cf_account_id, d.client_worker_name, d.workers_dev_url, d.live_url,
            d.domain_normalized, d.buyer_domain, d.branded_subdomain, d.cf_dns_record_id, d.managed_domain_id,
            d.subdomain_dns_status, d.subdomain_dns_error, d.ssl_detail, d.domain_mode, d.github_run_url,
            p.slug AS project_slug, p.github_repo, p.github_workflow, p.github_ref, p.demo_url AS project_demo_url
     FROM deployments d
     LEFT JOIN catalog_projects p ON p.id = d.project_id
     WHERE d.id = ?1 LIMIT 1`
  )
    .bind(deploymentId)
    .first<{
      id: string;
      project_id: string;
      status: string;
      cf_account_id: string | null;
      client_worker_name: string | null;
      workers_dev_url: string | null;
      live_url: string | null;
      domain_normalized: string;
      buyer_domain: string | null;
      branded_subdomain: string | null;
      cf_dns_record_id: string | null;
      managed_domain_id: string | null;
      subdomain_dns_status: SubdomainDnsStatus | null;
      subdomain_dns_error: string | null;
      ssl_detail: string | null;
      domain_mode: DomainMode | null;
      github_run_url: string | null;
      project_slug: string | null;
      github_repo: string | null;
      github_workflow: string | null;
      github_ref: string | null;
      project_demo_url: string | null;
    }>();

  if (!dep) {
    return { ok: false, status: 404, deployment_id: deploymentId, error: 'Deployment not found.' };
  }

  const settingsMap = await readSettingsMap(env.MASTER_DB);
  const githubToken = await resolveGithubDispatchToken(env, settingsMap);
  const workflowFile =
    (dep.github_workflow && dep.github_workflow.trim()) ||
    settingsMap.github_default_workflow ||
    'provision.yml';

  let ghLookup: WorkflowWorkersUrlLookupResult | null = null;
  if (githubToken && dep.github_repo) {
    ghLookup = options?.pollUntilComplete
      ? await pollWorkflowCompletionAndWorkersUrl({
          githubToken,
          repo: dep.github_repo,
          workflowFile,
          ref: dep.github_ref || 'main',
          dispatchedAfterMs: options.dispatchedAfterMs ?? Date.now(),
        })
      : !options?.overrideWorkersDevUrl
        ? await fetchWorkflowRunAndExtractWorkersUrl({
            githubToken,
            repo: dep.github_repo,
            workflowFile,
            ref: dep.github_ref || 'main',
            dispatchedAfterMs: options?.dispatchedAfterMs,
            extractLogsOnSuccess: true,
          })
        : null;
  }

  const ts = nowIso();
  if (
    options?.pollUntilComplete &&
    ghLookup?.found &&
    ghLookup.status === 'completed' &&
    ghLookup.conclusion &&
    ghLookup.conclusion !== 'success'
  ) {
    const failMsg = `GitHub Actions workflow ${workflowFile} finished with conclusion "${ghLookup.conclusion}". Skipped subdomain route sync.`;
    await env.MASTER_DB.prepare(
      `UPDATE deployments
       SET status = 'failed',
           last_error = ?1,
           subdomain_dns_status = CASE WHEN branded_subdomain IS NOT NULL THEN 'dns_error' ELSE subdomain_dns_status END,
           subdomain_dns_error = CASE WHEN branded_subdomain IS NOT NULL THEN ?1 ELSE subdomain_dns_error END,
           ssl_detail = CASE WHEN branded_subdomain IS NOT NULL THEN ?1 ELSE ssl_detail END,
           github_run_url = COALESCE(?2, github_run_url),
           job_token_hash = NULL,
           updated_at = ?3
       WHERE id = ?4`
    )
      .bind(failMsg.slice(0, 500), ghLookup.html_url, ts, dep.id)
      .run();

    await writeLog(env, dep.id, 'error', 'deploy', failMsg, {
      github_run_url: ghLookup.html_url,
      conclusion: ghLookup.conclusion,
    });
    return {
      ok: false,
      status: 400,
      deployment_id: dep.id,
      project_id: dep.project_id,
      github_run_url: ghLookup.html_url,
      error: failMsg,
    };
  }

  const { cfAccountIdRaw, rawWorkerTok, accountSubdomain } =
    await resolveCfAccountRuntimeForDeployment(env, dep.cf_account_id);

  const targetSubdomainFqdn = await resolveTargetSubdomainFromCandidates(env, [
    dep.branded_subdomain,
    dep.buyer_domain,
    dep.domain_normalized,
  ]);

  const repoBasename = dep.github_repo?.split('/')[1]?.trim().toLowerCase() || '';
  const defaultWorkerName = `site-${dep.id.replace(/[^a-z0-9]/gi, '').toLowerCase()}`;
  const ghSucceeded = Boolean(
    ghLookup?.found && ghLookup.status === 'completed' && ghLookup.conclusion === 'success'
  );

  const { host: capturedOutputHost, source } = await resolveDeploymentWorkersDevHost({
    overrideUrl: options?.overrideWorkersDevUrl,
    githubLogUrl: ghLookup?.workers_dev_url,
    storedWorkersDevUrl: dep.workers_dev_url,
    projectDemoUrl: dep.project_demo_url,
    forbiddenHost: targetSubdomainFqdn || dep.buyer_domain || dep.domain_normalized,
    cfAccountId: cfAccountIdRaw,
    workerApiToken: rawWorkerTok,
    workerNames: [
      ghLookup?.worker_name,
      dep.client_worker_name,
      defaultWorkerName,
      repoBasename ? `${repoBasename}-edge-api` : null,
      repoBasename,
      dep.project_slug,
    ],
    fallbackAccountSubdomain: accountSubdomain,
    allowSubdomainFallbackOnSuccess: ghSucceeded || dep.status === 'live',
  });

  if (!targetSubdomainFqdn) {
    if (ghSucceeded && capturedOutputHost) {
      const nextWorkersDevUrl = `https://${capturedOutputHost}`;
      const nextLiveUrl = dep.live_url || nextWorkersDevUrl;
      await env.MASTER_DB.prepare(
        `UPDATE deployments
         SET status = CASE WHEN status IN ('provisioning', 'updating') THEN 'live' ELSE status END,
             workers_dev_url = ?1,
             live_url = COALESCE(NULLIF(live_url, ''), ?2),
             github_run_url = COALESCE(?3, github_run_url),
             update_available = 0,
             last_error = NULL,
             updated_at = ?4
         WHERE id = ?5`
      )
        .bind(nextWorkersDevUrl, nextLiveUrl, ghLookup?.html_url ?? null, ts, dep.id)
        .run();
    }
    return {
      ok: false,
      status: 400,
      deployment_id: dep.id,
      project_id: dep.project_id,
      workers_dev_url: capturedOutputHost ? `https://${capturedOutputHost}` : dep.workers_dev_url,
      github_run_url: ghLookup?.html_url ?? dep.github_run_url,
      source,
      error: 'No managed subdomain (e.g. *.jahid.host) is attached to this deployment for custom domain routing.',
    };
  }

  const isNativeTargetSubdomain = isNativeCustomDomainHost(targetSubdomainFqdn);
  const derivedWorkerName =
    ghLookup?.worker_name ||
    dep.client_worker_name ||
    (capturedOutputHost && capturedOutputHost.endsWith('.workers.dev')
      ? capturedOutputHost.split('.')[0]
      : defaultWorkerName);
  const canAttachNativeWithoutWorkersDev = Boolean(
    isNativeTargetSubdomain &&
      derivedWorkerName &&
      (!options?.pollUntilComplete || ghSucceeded || dep.status === 'live')
  );

  if (!capturedOutputHost && !canAttachNativeWithoutWorkersDev) {
    const errMsg =
      ghLookup?.found && ghLookup.status !== 'completed'
        ? `GitHub Actions run is still ${ghLookup.status}; waiting for live https://*.workers.dev output URL.`
        : 'Could not resolve live https://*.workers.dev Worker URL from GitHub Actions job logs, deployment state, or Cloudflare Workers API.';
    return {
      ok: false,
      status: ghLookup?.found && ghLookup.status !== 'completed' ? 409 : 400,
      deployment_id: dep.id,
      project_id: dep.project_id,
      branded_subdomain: targetSubdomainFqdn,
      github_run_url: ghLookup?.html_url ?? dep.github_run_url,
      error: errMsg,
    };
  }

  const nextWorkersDevUrl = capturedOutputHost
    ? `https://${capturedOutputHost}`
    : (dep.workers_dev_url || '');

  const subRes = await provisionAutomatedBrandedSubdomain(env, {
    purpose: 'reseller',
    exactFqdn: targetSubdomainFqdn,
    managedDomainId: dep.managed_domain_id,
    targetUrlOrHost: capturedOutputHost,
    requireLiveOutputTarget: !isNativeTargetSubdomain,
    existingRecordId: dep.cf_dns_record_id,
    workerAccountId: cfAccountIdRaw,
    workerApiToken: rawWorkerTok,
    workerName: derivedWorkerName || null,
    comment: `ZxStudio auto custom domain sync (${dep.id})`,
    excludeDeploymentId: dep.id,
    skipPurposeCheck: true,
  });

  const kvHttpStatus = subRes.kv_http_status ?? null;
  if (!subRes.ok || !subRes.record_id) {
    const errMsg = subRes.error ?? 'Failed to sync subdomain route in Cloudflare.';
    await env.MASTER_DB.prepare(
      `UPDATE deployments
       SET workers_dev_url = ?1,
           subdomain_dns_status = 'dns_error',
           subdomain_dns_error = ?2,
           ssl_detail = ?2,
           github_run_url = COALESCE(?3, github_run_url),
           updated_at = ?4
       WHERE id = ?5`
    )
      .bind(nextWorkersDevUrl, errMsg.slice(0, 500), ghLookup?.html_url ?? null, ts, dep.id)
      .run();

    await writeLog(env, dep.id, 'error', 'dns', errMsg, {
      kv_http_status: kvHttpStatus,
      kv_key: targetSubdomainFqdn,
      kv_value: nextWorkersDevUrl,
      source: source ?? null,
    });

    return {
      ok: false,
      status: 400,
      deployment_id: dep.id,
      project_id: dep.project_id,
      branded_subdomain: targetSubdomainFqdn,
      workers_dev_url: nextWorkersDevUrl,
      subdomain_dns_status: 'dns_error',
      subdomain_dns_error: errMsg,
      ssl_detail: errMsg,
      kv_synced: false,
      kv_http_status: kvHttpStatus,
      github_run_url: ghLookup?.html_url ?? dep.github_run_url,
      source,
      error: errMsg,
    };
  }

  const httpTag = kvHttpStatus ? ` [HTTP ${kvHttpStatus}]` : '';
  const syncMsg =
    subRes.routing_mode === 'router_kv'
      ? `Synced to ROUTES_KV${httpTag}: ${targetSubdomainFqdn} -> ${nextWorkersDevUrl}`
      : subRes.routing_mode === 'worker_custom_domain'
        ? `Attached native Cloudflare Workers Custom Domain: ${targetSubdomainFqdn} -> Worker ${derivedWorkerName || nextWorkersDevUrl}`
        : `Synced ${targetSubdomainFqdn} -> ${nextWorkersDevUrl || derivedWorkerName} (${subRes.routing_mode ?? 'dns'})`;

  const safeLiveUrl = `https://${targetSubdomainFqdn}`;
  const nextStatus = ['provisioning', 'updating', 'awaiting_ns', 'failed'].includes(dep.status)
    ? 'live'
    : dep.status;

  await env.MASTER_DB.prepare(
    `UPDATE deployments
     SET status = ?1,
         client_worker_name = COALESCE(?2, client_worker_name),
         workers_dev_url = ?3,
         live_url = ?4,
         branded_subdomain = ?5,
         cf_dns_record_id = ?6,
         managed_domain_id = ?7,
         subdomain_dns_status = ?8,
         subdomain_dns_error = ?9,
         ssl_detail = ?10,
         github_run_url = COALESCE(?11, github_run_url),
         job_token_hash = NULL,
         update_available = 0,
         last_error = NULL,
         updated_at = ?12
     WHERE id = ?13`
  )
    .bind(
      nextStatus,
      derivedWorkerName || null,
      nextWorkersDevUrl,
      safeLiveUrl,
      targetSubdomainFqdn,
      subRes.record_id,
      subRes.managed_domain_id,
      subRes.dns_status,
      subRes.warning ?? null,
      syncMsg.slice(0, 500),
      ghLookup?.html_url ?? null,
      ts,
      dep.id
    )
    .run();

  await writeLog(env, dep.id, subRes.warning ? 'warn' : 'success', 'dns', syncMsg, {
    kv_http_status: kvHttpStatus,
    kv_key: targetSubdomainFqdn,
    kv_value: nextWorkersDevUrl,
    routing_mode: subRes.routing_mode ?? null,
    source: source ?? null,
  });

  if (dep.status === 'provisioning' || dep.status === 'updating') {
    await writeLog(
      env,
      dep.id,
      'success',
      'deploy',
      `GitHub Actions build verified (${source ?? 'auto'}). Site live at ${safeLiveUrl}.`
    );
  }

  console.log(`[auto-kv-sync] ${dep.id}: ${syncMsg} (source=${source ?? 'unknown'})`);

  return {
    ok: true,
    status: 200,
    deployment_id: dep.id,
    project_id: dep.project_id,
    branded_subdomain: targetSubdomainFqdn,
    workers_dev_url: nextWorkersDevUrl,
    live_url: safeLiveUrl,
    cf_dns_record_id: subRes.record_id,
    managed_domain_id: subRes.managed_domain_id,
    subdomain_dns_status: subRes.dns_status,
    subdomain_dns_error: subRes.warning ?? null,
    ssl_detail: syncMsg,
    kv_synced: subRes.routing_mode === 'router_kv',
    kv_http_status: kvHttpStatus,
    routing_mode: subRes.routing_mode ?? null,
    github_run_url: ghLookup?.html_url ?? dep.github_run_url,
    source,
    detail: syncMsg,
  };
}

/**
 * Deletes an orphaned Managed Domain CNAME record (`DELETE /zones/{zone_id}/dns_records/{record_id}`),
 * Workers Custom Domain (`DELETE /accounts/{account_id}/workers/domains/{id}`),
 * or Reverse Proxy Router KV route (`DELETE /accounts/{account_id}/storage/kv/namespaces/{namespace_id}/values/{fqdn}`)
 * using the matching domain/worker/router credentials from the pool.
 */
async function cleanupAutomatedSubdomainDnsRecord(
  env: HonoAppEnv['Bindings'],
  recordId: string | null | undefined,
  managedDomainId?: string | null,
  brandedSubdomainFqdn?: string | null
): Promise<{ ok: boolean; deleted: boolean; error?: string }> {
  const cleanRecordId = (recordId ?? '').trim();
  if (!cleanRecordId) return { ok: true, deleted: false };

  let zoneId = '';
  let apiToken = '';
  let routerToken = '';

  if (managedDomainId && managedDomainId.trim()) {
    const dom = await resolveManagedDomainById(env, managedDomainId);
    if (dom) {
      if (dom.zone_id && dom.api_token) {
        zoneId = dom.zone_id;
        apiToken = dom.api_token;
      }
      if (dom.router_api_token) {
        routerToken = dom.router_api_token;
      }
    }
  }

  // If managed_domain_id was not stored, attempt to match by subdomain suffix against pool entries
  if (((!zoneId || !apiToken) || !routerToken) && brandedSubdomainFqdn && env.MASTER_DB) {
    const lowerFqdn = brandedSubdomainFqdn.trim().toLowerCase();
    const allDomains = await env.MASTER_DB.prepare(`SELECT * FROM managed_domains`).all<ManagedDomainDbRow>();
    for (const row of allDomains.results) {
      if (lowerFqdn.endsWith(`.${row.domain_name.toLowerCase()}`)) {
        const hydrated = await hydrateManagedDomainRuntime(env, row);
        if (!zoneId && hydrated.zone_id) zoneId = hydrated.zone_id;
        if (!apiToken && hydrated.api_token) apiToken = hydrated.api_token;
        if (!routerToken && hydrated.router_api_token) routerToken = hydrated.router_api_token;
        break;
      }
    }
  }

  // Final fallback to global master domain / router config
  const cfg = await resolveMasterDomainRuntimeConfig(env);
  if (!zoneId) zoneId = cfg.cloudflare_zone_id;
  if (!apiToken) apiToken = cfg.api_token;
  if (!routerToken) routerToken = cfg.router_api_token;

  const parsedKvRoute = parseRouterKvRouteRef(cleanRecordId);
  if (parsedKvRoute.isRouterKv) {
    if (!routerToken && !apiToken) {
      return { ok: false, deleted: false, error: 'Router API Token is not configured to delete ROUTES_KV mapping.' };
    }
    const res = await deleteCloudflareDnsRecord(apiToken, zoneId, cleanRecordId, null, routerToken);
    return { ok: res.ok, deleted: res.deleted, error: res.error };
  }

  const parsedWdom = parseWorkerCustomDomainRef(cleanRecordId);
  const workerToken = parsedWdom.isWorkerDomain
    ? await resolveWorkerTokenForAccountId(env, parsedWdom.accountId)
    : null;

  if ((!zoneId || !apiToken) && !workerToken) {
    return { ok: false, deleted: false, error: 'Managed Domain Zone ID or DNS API token is not configured.' };
  }
  const res = await deleteCloudflareDnsRecord(apiToken, zoneId, cleanRecordId, workerToken, routerToken);
  return { ok: res.ok, deleted: res.deleted, error: res.error };
}

/**
 * Pure parameterized D1 TakaPulse settings helpers (ZERO runtime DDL).
 */
async function readTakaPulseSettingsMap(
  db: HonoAppEnv['Bindings']['MASTER_DB'] | undefined
): Promise<Record<string, string>> {
  if (!db) return {};
  try {
    const rows = await db
      .prepare(`SELECT key, value FROM settings WHERE key IN (?1, ?2, ?3, ?4)`)
      .bind('takapulse_enabled', 'takapulse_base_url', 'takapulse_brand_key', 'takapulse_gateway_url')
      .all<{ key: string; value: string | null }>();
    const map: Record<string, string> = {};
    for (const row of rows.results) {
      if (row.key) map[row.key] = row.value ?? '';
    }
    return map;
  } catch {
    return {};
  }
}

async function upsertTakaPulseSetting(
  db: HonoAppEnv['Bindings']['MASTER_DB'],
  key: 'takapulse_enabled' | 'takapulse_base_url' | 'takapulse_brand_key' | 'takapulse_gateway_url',
  value: string,
  isEncrypted = false
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO settings (key, value, is_encrypted, updated_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         is_encrypted = excluded.is_encrypted,
         updated_at = excluded.updated_at`
    )
    .bind(key, value, isEncrypted ? 1 : 0, nowIso())
    .run();
}

async function resolveEncryptionSecretNoDdl(env: HonoAppEnv['Bindings']): Promise<string | null> {
  const configured = env.MASTER_ENCRYPTION_KEY?.trim();
  if (configured) return configured;
  if (cachedInternalAesKey) return cachedInternalAesKey;
  if (!env.MASTER_DB) return null;
  try {
    const row = await env.MASTER_DB.prepare(`SELECT value FROM settings WHERE key = ?1 LIMIT 1`)
      .bind('internal_aes_key')
      .first<{ value: string | null }>();
    if (row?.value && row.value.trim().length >= 32) {
      cachedInternalAesKey = row.value.trim();
      return cachedInternalAesKey;
    }
  } catch {
    // Ignore read errors
  }
  return null;
}

async function resolveTakaPulseRuntimeConfig(env: HonoAppEnv['Bindings']): Promise<{
  enabled: boolean;
  baseUrl: string;
  brandKey: string;
  hasBrandKey: boolean;
  webhookSecret: string;
}> {
  const map = await readTakaPulseSettingsMap(env.MASTER_DB);
  const rawBaseUrl =
    (map.takapulse_base_url ?? '').trim() ||
    (map.takapulse_gateway_url ?? '').trim() ||
    (env.PAYMENT_GATEWAY_URL ?? '').trim();
  const baseUrl = rawBaseUrl.replace(/\/+$/, '');

  const rawStoredBrandKey = (map.takapulse_brand_key ?? '').trim();
  let brandKey = '';
  if (rawStoredBrandKey) {
    if (rawStoredBrandKey.startsWith('v1:')) {
      const secret = await resolveEncryptionSecretNoDdl(env);
      if (secret) {
        try {
          brandKey = (await decryptToken(rawStoredBrandKey, secret)).trim();
        } catch {
          brandKey = '';
        }
      }
    } else {
      brandKey = rawStoredBrandKey;
    }
  }
  if (!brandKey) {
    brandKey = (env.PAYMENT_GATEWAY_API_KEY ?? '').trim();
  }

  const hasBrandKey = Boolean(rawStoredBrandKey || (env.PAYMENT_GATEWAY_API_KEY ?? '').trim());
  const rawEnabled = (map.takapulse_enabled ?? '').trim().toLowerCase();
  const enabled =
    rawEnabled === '1' || rawEnabled === 'true'
      ? true
      : rawEnabled === '0' || rawEnabled === 'false'
        ? false
        : Boolean(baseUrl && brandKey);

  const webhookSecret = (env.PAYMENT_GATEWAY_WEBHOOK_SECRET ?? '').trim() || brandKey;

  return { enabled, baseUrl, brandKey, hasBrandKey, webhookSecret };
}

function normalizeOriginToHttps(rawInput: string | null | undefined): string | null {
  const trimmed = (rawInput ?? '').trim();
  if (!trimmed) return null;
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProto);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (parsed.protocol === 'http:' && !isLocal) {
      parsed.protocol = 'https:';
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Dynamically resolves the live site origin at runtime without hardcoding localhost or a fixed domain.
 * Priority:
 *   1. Valid optional `site_url` override stored in `settings` table
 *   2. `c.env.APP_URL` or `c.env.PUBLIC_APP_URL` if defined
 *   3. `x-forwarded-proto` / `new URL(c.req.url).origin` (auto-upgraded to https:// for non-localhost)
 *   4. Optional `c.env.MASTER_PANEL_URL` fallback if request URL is unparseable
 */
async function resolveRequestOrigin(
  c: AppContext,
  preloadedSettings?: Record<string, string>
): Promise<string> {
  const settingsMap = preloadedSettings ?? (await readSettingsMap(c.env.MASTER_DB));
  const overrideOrigin = normalizeOriginToHttps(settingsMap.site_url);
  if (overrideOrigin) {
    return overrideOrigin;
  }

  const envAppOrigin = normalizeOriginToHttps(c.env.APP_URL ?? c.env.PUBLIC_APP_URL);
  if (envAppOrigin) {
    return envAppOrigin;
  }

  try {
    const reqUrl = new URL(c.req.url);
    const forwardedProto = (c.req.header('x-forwarded-proto') ?? '').split(',')[0]?.trim().toLowerCase();
    const forwardedHost = (c.req.header('x-forwarded-host') ?? '').split(',')[0]?.trim();
    const host = forwardedHost || reqUrl.host;
    const proto = forwardedProto === 'https' || forwardedProto === 'http'
      ? `${forwardedProto}:`
      : reqUrl.protocol;
    const resolved = normalizeOriginToHttps(`${proto}//${host}`);
    if (resolved) return resolved;
    return normalizeOriginToHttps(reqUrl.origin) ?? reqUrl.origin;
  } catch {
    return normalizeOriginToHttps(c.env.MASTER_PANEL_URL) ?? '';
  }
}

async function signHmacToken(payloadB64: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const macBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadB64));
  const sigHex = Array.from(new Uint8Array(macBuf), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${payloadB64}.${sigHex}`;
}

async function verifySessionTokenString(
  token: string,
  secret: string
): Promise<{ id: string; email: string; role: 'buyer' | 'admin' } | null> {
  if (!token || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [payloadB64, sigHex] = parts;
  const expectedToken = await signHmacToken(payloadB64, secret);
  const expectedHex = expectedToken.split('.')[1] ?? '';

  if (!timingSafeEqual(sigHex, expectedHex)) return null;

  try {
    const payload = JSON.parse(atob(payloadB64)) as {
      sub: string;
      email: string;
      role: 'buyer' | 'admin';
      exp: number;
    };
    if (!payload.sub || !payload.exp || Date.now() > payload.exp) return null;
    return { id: payload.sub, email: payload.email, role: payload.role };
  } catch {
    return null;
  }
}

async function createBuyerSessionToken(
  user: { id: string; email: string; role: 'buyer' | 'admin' },
  secret: string,
  ttlSeconds = 60 * 60 * 24 * 7
): Promise<string> {
  const payloadB64 = btoa(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      role: user.role,
      exp: Date.now() + ttlSeconds * 1000,
    })
  );
  return signHmacToken(payloadB64, secret);
}

const ALLOWED_BRAND_MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
  'image/svg+xml': 'svg',
};

function validateBrandUploadDataUrl(
  dataUrl: string,
  maxBytes = 512 * 1024
): {
  ok: true;
  mime: string;
  ext: string;
  bytes: Uint8Array;
} | { ok: false; error: string } {
  const trimmed = (dataUrl ?? '').trim();
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(trimmed);
  if (!match) {
    return { ok: false, error: 'Upload a valid PNG, JPG, WebP, ICO, or SVG image.' };
  }
  const mime = match[1].toLowerCase();
  const ext = ALLOWED_BRAND_MIME_EXT[mime];
  if (!ext) {
    return { ok: false, error: 'Unsupported image type. Allowed: PNG, JPG, WebP, ICO, SVG.' };
  }

  let binary = '';
  try {
    binary = atob(match[2]);
  } catch {
    return { ok: false, error: 'Corrupted image encoding.' };
  }

  if (binary.length === 0 || binary.length > maxBytes) {
    const limitLabel = maxBytes >= 1024 * 1024 ? `${(maxBytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.round(maxBytes / 1024)} KB`;
    return { ok: false, error: `Image must be smaller than ${limitLabel}.` };
  }

  if (mime === 'image/svg+xml') {
    const lowerSvg = binary.toLowerCase();
    if (
      lowerSvg.includes('<script') ||
      lowerSvg.includes('javascript:') ||
      lowerSvg.includes('<foreignobject') ||
      lowerSvg.includes('<iframe') ||
      lowerSvg.includes('<object') ||
      lowerSvg.includes('<embed') ||
      /\son[a-z]+\s*=/.test(lowerSvg)
    ) {
      return { ok: false, error: 'SVG contains disallowed script or event handler tags.' };
    }
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { ok: true, mime, ext, bytes };
}

let cachedInternalAesKey: string | null = null;

/**
 * Resolves the AES-256-GCM encryption key for secrets stored in D1 `settings`.
 * Priority: `env.MASTER_ENCRYPTION_KEY`, then a persisted 32-byte base64 key in D1 `settings`.
 */
async function resolveEncryptionSecret(env: HonoAppEnv['Bindings']): Promise<string> {
  const configured = env.MASTER_ENCRYPTION_KEY?.trim();
  if (configured) return configured;
  if (cachedInternalAesKey) return cachedInternalAesKey;

  if (env.MASTER_DB) {
    try {
      await ensureSettingsTable(env.MASTER_DB);
      const existing = await env.MASTER_DB.prepare(
        `SELECT value FROM settings WHERE key = 'internal_aes_key' LIMIT 1`
      ).first<{ value: string | null }>();
      if (existing?.value && existing.value.trim().length >= 32) {
        cachedInternalAesKey = existing.value.trim();
        return cachedInternalAesKey;
      }

      const rawBytes = crypto.getRandomValues(new Uint8Array(32));
      let bin = '';
      for (const b of rawBytes) bin += String.fromCharCode(b);
      const generatedB64 = btoa(bin);

      await env.MASTER_DB.prepare(
        `INSERT OR IGNORE INTO settings (key, value, is_encrypted, updated_at)
         VALUES ('internal_aes_key', ?1, 1, ?2)`
      )
        .bind(generatedB64, nowIso())
        .run();

      const persisted = await env.MASTER_DB.prepare(
        `SELECT value FROM settings WHERE key = 'internal_aes_key' LIMIT 1`
      ).first<{ value: string | null }>();
      cachedInternalAesKey = persisted?.value?.trim() || generatedB64;
      return cachedInternalAesKey;
    } catch {
      // Fallback below
    }
  }

  const fallbackBytes = crypto.getRandomValues(new Uint8Array(32));
  let bin = '';
  for (const b of fallbackBytes) bin += String.fromCharCode(b);
  cachedInternalAesKey = btoa(bin);
  return cachedInternalAesKey;
}

/**
 * Reads the GitHub Actions dispatch token from encrypted D1 `settings` first,
 * falling back to `env.GITHUB_DISPATCH_TOKEN`.
 */
async function resolveGithubDispatchToken(
  env: HonoAppEnv['Bindings'],
  preloadedSettings?: Record<string, string>
): Promise<string> {
  const settingsMap = preloadedSettings ?? (await readSettingsMap(env.MASTER_DB));
  const enc = (settingsMap.github_dispatch_token_enc ?? '').trim();
  if (enc) {
    try {
      const secretKey = await resolveEncryptionSecret(env);
      const decrypted = await decryptToken(enc, secretKey);
      if (decrypted.trim()) return decrypted.trim();
    } catch {
      // Fall back to env secret if key rotated or ciphertext unreadable
    }
  }
  return (env.GITHUB_DISPATCH_TOKEN ?? '').trim();
}

async function ensureCatalogThumbnailColumn(
  db: HonoAppEnv['Bindings']['MASTER_DB'] | undefined
): Promise<void> {
  if (!db) return;
  await ensureSchema(db);
}

async function ensureReleasesTable(
  db: HonoAppEnv['Bindings']['MASTER_DB'] | undefined
): Promise<void> {
  await ensureSchema(db);
}

interface ReleaseDbRow {
  id: string;
  project_id: string;
  project_slug?: string | null;
  project_name?: string | null;
  version: string;
  title: string;
  release_notes: string;
  highlights_json: string;
  d1_migration_required: number;
  breaking: number;
  released_at: string;
  updated_at: string;
}

function mapReleaseDbRow(row: ReleaseDbRow) {
  const highlights = parseJsonStringArray(row.highlights_json);
  const notesText =
    row.release_notes && row.release_notes.trim().length > 0
      ? row.release_notes
      : highlights.join('\n');
  return {
    id: row.id,
    project_id: row.project_id,
    project_slug: row.project_slug ?? undefined,
    project_name: row.project_name ?? undefined,
    version: row.version,
    title: row.title || `Release v${row.version}`,
    release_notes: notesText,
    highlights: highlights.length > 0 ? highlights : notesText ? notesText.split('\n').map((s) => s.trim()).filter(Boolean) : [],
    d1_migration_required: row.d1_migration_required === 1,
    breaking: row.breaking === 1,
    released_at: row.released_at,
    updated_at: row.updated_at,
  };
}

function parseLegacyReleaseNotesJson(raw: unknown, projectId: string): Array<ReturnType<typeof mapReleaseDbRow>> {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null && typeof x.version === 'string')
      .map((item, idx) => {
        const highlights = Array.isArray(item.highlights)
          ? item.highlights.filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
          : [];
        const notes =
          typeof item.release_notes === 'string' && item.release_notes.trim().length > 0
            ? item.release_notes
            : highlights.join('\n');
        const releasedAt =
          typeof item.released_at === 'string' && item.released_at
            ? item.released_at
            : nowIso();
        return {
          id: typeof item.id === 'string' && item.id ? item.id : `rel_${projectId}_${idx}_${String(item.version).replace(/[^a-z0-9]/gi, '')}`,
          project_id: projectId,
          project_slug: undefined,
          project_name: undefined,
          version: String(item.version).replace(/^v/i, ''),
          title: typeof item.title === 'string' && item.title ? item.title : `Release v${item.version}`,
          release_notes: notes,
          highlights,
          d1_migration_required: Boolean(item.d1_migration_required),
          breaking: Boolean(item.breaking),
          released_at: releasedAt,
          updated_at: releasedAt,
        };
      });
  } catch {
    return [];
  }
}

function isValidAccountPurpose(val: unknown): val is CfAccountPurpose {
  return val === 'production' || val === 'demo';
}

async function ensureCfAccountPurposeColumn(db: HonoAppEnv['Bindings']['MASTER_DB']): Promise<void> {
  await ensureSchema(db);
}

async function ensureDemoDeploymentsTable(db: HonoAppEnv['Bindings']['MASTER_DB']): Promise<void> {
  await ensureSchema(db);
}

async function syncProjectReleasesCache(
  db: HonoAppEnv['Bindings']['MASTER_DB'],
  projectId: string
): Promise<void> {
  await ensureReleasesTable(db);
  const rows = await db
    .prepare(
      `SELECT id, project_id, version, title, release_notes, highlights_json,
              d1_migration_required, breaking, released_at, updated_at
       FROM releases
       WHERE project_id = ?1
       ORDER BY released_at DESC`
    )
    .bind(projectId)
    .all<ReleaseDbRow>();

  const mapped = rows.results.map(mapReleaseDbRow);
  const latestVersion = mapped[0]?.version ?? null;
  const ts = nowIso();

  if (latestVersion) {
    await db
      .prepare(
        `UPDATE catalog_projects
         SET bundle_version = ?1,
             release_notes_json = ?2,
             updated_at = ?3
         WHERE id = ?4`
      )
      .bind(latestVersion, JSON.stringify(mapped), ts, projectId)
      .run();
  } else {
    await db
      .prepare(
        `UPDATE catalog_projects
         SET release_notes_json = '[]',
             updated_at = ?1
         WHERE id = ?2`
      )
      .bind(ts, projectId)
      .run();
  }
}

async function loadReleasesByProjectMap(
  db: HonoAppEnv['Bindings']['MASTER_DB']
): Promise<Map<string, Array<ReturnType<typeof mapReleaseDbRow>>>> {
  const map = new Map<string, Array<ReturnType<typeof mapReleaseDbRow>>>();
  try {
    await ensureReleasesTable(db);
    const rows = await db
      .prepare(
        `SELECT r.id, r.project_id, p.slug AS project_slug, p.name AS project_name,
                r.version, r.title, r.release_notes, r.highlights_json,
                r.d1_migration_required, r.breaking, r.released_at, r.updated_at
         FROM releases r
         LEFT JOIN catalog_projects p ON p.id = r.project_id
         ORDER BY r.released_at DESC`
      )
      .all<ReleaseDbRow>();

    for (const row of rows.results) {
      const entry = mapReleaseDbRow(row);
      const list = map.get(row.project_id) ?? [];
      list.push(entry);
      map.set(row.project_id, list);
    }
  } catch {
    // Fallback to empty map
  }
  return map;
}

const RELEASE_TAG_REGEX = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,100}$/;

function sanitizeReleaseTag(raw: unknown): string {
  const cleaned = typeof raw === 'string' ? raw.trim() : '';
  if (!cleaned || !RELEASE_TAG_REGEX.test(cleaned)) return '';
  return cleaned;
}

interface ProductReleaseDbRow {
  id: string;
  product_id: string;
  version_label: string;
  release_tag: string;
  price_bdt: number;
  changelog_short: string;
  is_latest: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

interface ProductReleaseInput {
  id?: string;
  version_label?: string;
  release_tag?: string;
  price_bdt?: number;
  changelog_short?: string;
  is_latest?: boolean | number;
  is_active?: boolean | number;
}

function mapProductReleaseDbRow(row: ProductReleaseDbRow) {
  return {
    id: row.id,
    product_id: row.product_id,
    version_label: row.version_label,
    release_tag: row.release_tag,
    price_bdt: Math.max(0, Math.round(Number(row.price_bdt) || 0)),
    changelog_short: row.changelog_short ?? '',
    is_latest: row.is_latest === 1,
    is_active: row.is_active === 1,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

async function loadProductReleasesByProjectMap(
  db: HonoAppEnv['Bindings']['MASTER_DB'],
  activeOnly = false
): Promise<Map<string, Array<ReturnType<typeof mapProductReleaseDbRow>>>> {
  const map = new Map<string, Array<ReturnType<typeof mapProductReleaseDbRow>>>();
  try {
    await ensureSchema(db);
    const sql = activeOnly
      ? `SELECT id, product_id, version_label, release_tag, price_bdt, changelog_short,
                is_latest, is_active, created_at, updated_at
         FROM product_releases
         WHERE is_active = 1
         ORDER BY is_latest DESC, created_at DESC`
      : `SELECT id, product_id, version_label, release_tag, price_bdt, changelog_short,
                is_latest, is_active, created_at, updated_at
         FROM product_releases
         ORDER BY is_latest DESC, created_at DESC`;
    const rows = await db.prepare(sql).all<ProductReleaseDbRow>();
    for (const row of rows.results ?? []) {
      const list = map.get(row.product_id) ?? [];
      list.push(mapProductReleaseDbRow(row));
      map.set(row.product_id, list);
    }
  } catch {
    // Fallback to empty map
  }
  return map;
}

async function syncProjectProductReleases(
  db: HonoAppEnv['Bindings']['MASTER_DB'],
  productId: string,
  incoming: ProductReleaseInput[]
): Promise<{
  ok: boolean;
  error?: string;
  releases: Array<ReturnType<typeof mapProductReleaseDbRow>>;
}> {
  await ensureSchema(db);
  const normalized: Array<{
    id: string;
    version_label: string;
    release_tag: string;
    price_bdt: number;
    changelog_short: string;
    is_latest: number;
    is_active: number;
  }> = [];

  for (const item of incoming) {
    const versionLabel = (item.version_label ?? '').trim().slice(0, 100);
    const releaseTag = sanitizeReleaseTag(item.release_tag);
    if (!versionLabel) {
      return { ok: false, error: 'Each release version must have a Version Label.', releases: [] };
    }
    if (!releaseTag) {
      return {
        ok: false,
        error: `Invalid Git Release Tag "${String(item.release_tag ?? '')}". Use letters, numbers, dots, dashes, underscores, or slashes.`,
        releases: [],
      };
    }
    const priceBdt = Math.max(0, Math.round(Number(item.price_bdt) || 0));
    const changelogShort = (item.changelog_short ?? '').trim().slice(0, 240);
    const isLatest = item.is_latest === true || item.is_latest === 1 ? 1 : 0;
    const isActive = item.is_active === false || item.is_active === 0 ? 0 : 1;
    const cleanId =
      typeof item.id === 'string' && item.id.trim() && !item.id.startsWith('tmp_')
        ? item.id.trim().slice(0, 80)
        : newId('prel');
    normalized.push({
      id: cleanId,
      version_label: versionLabel,
      release_tag: releaseTag,
      price_bdt: priceBdt,
      changelog_short: changelogShort,
      is_latest: isLatest,
      is_active: isActive,
    });
  }

  // Ensure exactly one active release is marked is_latest when releases exist
  if (normalized.length > 0) {
    const latestIdx = normalized.findIndex((r) => r.is_latest === 1 && r.is_active === 1);
    const fallbackIdx = latestIdx >= 0 ? latestIdx : normalized.findIndex((r) => r.is_latest === 1);
    const chosenIdx = fallbackIdx >= 0 ? fallbackIdx : 0;
    for (let i = 0; i < normalized.length; i++) {
      normalized[i]!.is_latest = i === chosenIdx ? 1 : 0;
    }
  }

  const existingRows = await db
    .prepare(`SELECT id FROM product_releases WHERE product_id = ?1`)
    .bind(productId)
    .all<{ id: string }>();
  const existingIds = new Set((existingRows.results ?? []).map((r) => r.id));
  const keptIds = new Set(normalized.map((r) => r.id));
  const ts = nowIso();

  for (const existingId of existingIds) {
    if (!keptIds.has(existingId)) {
      await db
        .prepare(`DELETE FROM product_releases WHERE id = ?1 AND product_id = ?2`)
        .bind(existingId, productId)
        .run();
    }
  }

  for (const rel of normalized) {
    if (existingIds.has(rel.id)) {
      await db
        .prepare(
          `UPDATE product_releases
           SET version_label = ?1,
               release_tag = ?2,
               price_bdt = ?3,
               changelog_short = ?4,
               is_latest = ?5,
               is_active = ?6,
               updated_at = ?7
           WHERE id = ?8 AND product_id = ?9`
        )
        .bind(
          rel.version_label,
          rel.release_tag,
          rel.price_bdt,
          rel.changelog_short,
          rel.is_latest,
          rel.is_active,
          ts,
          rel.id,
          productId
        )
        .run();
    } else {
      await db
        .prepare(
          `INSERT INTO product_releases (
             id, product_id, version_label, release_tag, price_bdt, changelog_short,
             is_latest, is_active, created_at, updated_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)`
        )
        .bind(
          rel.id,
          productId,
          rel.version_label,
          rel.release_tag,
          rel.price_bdt,
          rel.changelog_short,
          rel.is_latest,
          rel.is_active,
          ts
        )
        .run();
    }
  }

  const saved = await db
    .prepare(
      `SELECT id, product_id, version_label, release_tag, price_bdt, changelog_short,
              is_latest, is_active, created_at, updated_at
       FROM product_releases
       WHERE product_id = ?1
       ORDER BY is_latest DESC, created_at DESC`
    )
    .bind(productId)
    .all<ProductReleaseDbRow>();

  return {
    ok: true,
    releases: (saved.results ?? []).map(mapProductReleaseDbRow),
  };
}

// ---------------------------------------------------------------------------
// Global Security Headers & Strict Allowlist CORS
// ---------------------------------------------------------------------------

app.use('*', async (c: AppContext, next: Next) => {
  const requestId = newId('req');
  c.set('requestId', requestId);

  const origin = c.req.header('Origin') ?? '';
  const allowlist = (c.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s: string) => s.trim())
    .filter(Boolean);

  if (origin && allowlist.includes(origin)) {
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Vary', 'Origin');
    c.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    c.header('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Bridge-Secret, X-Job-Token, X-Requested-With');
    c.header('Access-Control-Allow-Credentials', 'true');
  }

  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('X-Request-Id', requestId);

  if (c.req.method === 'OPTIONS') {
    return c.body(null, 204);
  }

  // Safely ensure all required D1 tables/columns exist once per isolate before API routes execute
  if (c.req.path.startsWith('/api/') && c.env.MASTER_DB) {
    try {
      await ensureSchema(c.env.MASTER_DB);
    } catch (err) {
      return c.json(
        {
          ok: false,
          error: `Database schema initialization failed: ${
            err instanceof Error ? err.message : 'Unable to initialize D1 schema.'
          }`,
        },
        500
      );
    }
  }

  await next();
});

// ---------------------------------------------------------------------------
// Auth Middlewares & Admin Password Hashing (Fail-Closed)
// ---------------------------------------------------------------------------

let cachedSessionSigningKey: string | null = null;

/**
 * Resolves the HMAC-SHA256 session signing secret consistently across all Worker isolates.
 * Priority:
 *   1. `env.SESSION_SECRET` Worker Secret (recommended in production)
 *   2. Persisted random 256-bit `session_signing_key` stored atomically in D1 `settings`
 *      so cookies never invalidate across isolates or cold starts if `SESSION_SECRET` is unset.
 *   3. Per-isolate cryptographically random fallback only if D1 is unreachable.
 */
async function resolveSessionSigningSecret(env: HonoAppEnv['Bindings']): Promise<string> {
  const configured = env.SESSION_SECRET?.trim();
  if (configured) return configured;
  if (cachedSessionSigningKey) return cachedSessionSigningKey;

  if (env.MASTER_DB) {
    try {
      await ensureSettingsTable(env.MASTER_DB);
      const existing = await env.MASTER_DB.prepare(
        `SELECT value FROM settings WHERE key = 'session_signing_key' LIMIT 1`
      ).first<{ value: string | null }>();
      if (existing?.value && existing.value.trim().length >= 32) {
        cachedSessionSigningKey = existing.value.trim();
        return cachedSessionSigningKey;
      }

      const generated = generateJobToken(32);
      await env.MASTER_DB.prepare(
        `INSERT OR IGNORE INTO settings (key, value, is_encrypted, updated_at)
         VALUES ('session_signing_key', ?1, 1, ?2)`
      )
        .bind(generated, nowIso())
        .run();

      const persisted = await env.MASTER_DB.prepare(
        `SELECT value FROM settings WHERE key = 'session_signing_key' LIMIT 1`
      ).first<{ value: string | null }>();
      cachedSessionSigningKey = persisted?.value?.trim() || generated;
      return cachedSessionSigningKey;
    } catch {
      // Fall through to isolate-local random key
    }
  }

  cachedSessionSigningKey = generateJobToken(32);
  return cachedSessionSigningKey;
}

function buildAdminSessionCookie(c: AppContext, tokenValue: string, maxAgeSeconds: number): string {
  let isHttps = true;
  try {
    isHttps = new URL(c.req.url).protocol === 'https:';
  } catch {
    isHttps = true;
  }
  const secureFlag = isHttps ? '; Secure' : '';
  return `awd_admin_session=${encodeURIComponent(tokenValue)}; HttpOnly; Path=/; SameSite=Lax${secureFlag}; Max-Age=${maxAgeSeconds}`;
}

function buildBuyerSessionCookie(c: AppContext, tokenValue: string, maxAgeSeconds: number): string {
  let isHttps = true;
  try {
    isHttps = new URL(c.req.url).protocol === 'https:';
  } catch {
    isHttps = true;
  }
  const secureFlag = isHttps ? '; Secure' : '';
  return `awd_session=${encodeURIComponent(tokenValue)}; HttpOnly; Path=/; SameSite=Lax${secureFlag}; Max-Age=${maxAgeSeconds}`;
}

async function ensureBuyersTable(
  db: HonoAppEnv['Bindings']['MASTER_DB'] | undefined
): Promise<void> {
  await ensureSchema(db);
}

async function hashPasswordSafe(password: string): Promise<string> {
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const saltHex = Array.from(saltBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    const keyMat = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(password),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    const derived = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: saltBytes, iterations: 100000, hash: 'SHA-256' },
      keyMat,
      256
    );
    const hashHex = Array.from(new Uint8Array(derived), (b) => b.toString(16).padStart(2, '0')).join('');
    return `pbkdf2_sha256$${saltHex}$${hashHex}`;
  } catch {
    // Deterministic Web Crypto SHA-256 salted fallback if PBKDF2 is unavailable
    const hashHex = await sha256Hex(`${saltHex}:${password}`);
    return `sha256_salted$${saltHex}$${hashHex}`;
  }
}

async function verifyPasswordSafe(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 3) return false;
  const [scheme, saltHex, expectedHex] = parts;
  if (!/^[0-9a-f]{32}$/i.test(saltHex) || !/^[0-9a-f]{64}$/i.test(expectedHex)) return false;

  if (scheme === 'sha256_salted') {
    const computed = await sha256Hex(`${saltHex}:${password}`);
    return timingSafeEqual(computed, expectedHex);
  }

  if (scheme !== 'pbkdf2_sha256') return false;

  const saltBytes = new Uint8Array(saltHex.length / 2);
  for (let i = 0; i < saltBytes.length; i++) {
    saltBytes[i] = parseInt(saltHex.slice(i * 2, i * 2 + 2), 16);
  }
  const keyMat = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: 100000, hash: 'SHA-256' },
    keyMat,
    256
  );
  const hashHex = Array.from(new Uint8Array(derived), (b) => b.toString(16).padStart(2, '0')).join('');
  return timingSafeEqual(hashHex, expectedHex);
}

async function hasValidAdminSession(c: AppContext): Promise<{ ok: boolean; viaCookie: boolean }> {
  const authHeader = c.req.header('Authorization') ?? '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const expectedSecret = c.env.ADMIN_API_SECRET?.trim() ?? '';

  if (bearerToken && expectedSecret) {
    const [providedHash, expectedHash] = await Promise.all([
      sha256Hex(bearerToken),
      sha256Hex(expectedSecret),
    ]);
    if (timingSafeEqual(providedHash, expectedHash)) {
      return { ok: true, viaCookie: false };
    }
  }

  const cookies = parseCookies(c.req.header('Cookie'));
  const sessionCookie = cookies.awd_admin_session ?? '';
  if (sessionCookie) {
    const signingSecret = await resolveSessionSigningSecret(c.env);
    const verified = await verifySessionTokenString(sessionCookie, signingSecret);
    if (verified && verified.role === 'admin') {
      return { ok: true, viaCookie: true };
    }
  }

  return { ok: false, viaCookie: false };
}

async function verifyAdminAuth(c: AppContext, next: Next) {
  const session = await hasValidAdminSession(c);
  if (!session.ok) {
    return c.json({ error: 'Unauthorized: admin sign-in required.' }, 401);
  }

  // CSRF guard for cookie-authenticated mutations
  if (session.viaCookie && !['GET', 'HEAD', 'OPTIONS'].includes(c.req.method.toUpperCase())) {
    const originHeader = c.req.header('Origin') ?? '';
    const requestedWith = c.req.header('X-Requested-With') ?? '';
    const expectedOrigin = await resolveRequestOrigin(c);
    const originMatches = Boolean(originHeader && expectedOrigin && originHeader === expectedOrigin);
    if (!originMatches && !requestedWith) {
      return c.json({ error: 'Forbidden: cross-site request blocked.' }, 403);
    }
  }

  c.set('user', { id: 'admin_master', email: 'admin@master.local', role: 'admin' });
  await next();
}

/**
 * Verifies a signed HMAC-SHA256 buyer session token (`payloadB64.sigHex`)
 * from either `Authorization: Bearer` header or `awd_session` HttpOnly cookie.
 * Strictly returns 401 Unauthorized when no valid signed session is present.
 * Buyers only ever see their own rows scoped by `buyer_id`.
 */
async function verifyBuyerAuth(c: AppContext, next: Next) {
  const authHeader = c.req.header('Authorization') ?? '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const cookies = parseCookies(c.req.header('Cookie'));
  const cookieToken = cookies.awd_session ?? '';
  const token = bearerToken || cookieToken;
  const viaCookie = !bearerToken && Boolean(cookieToken);

  if (!token) {
    return c.json({ error: 'Unauthorized: please sign in to access your orders.' }, 401);
  }

  const signingSecret = await resolveSessionSigningSecret(c.env);
  const verified = await verifySessionTokenString(token, signingSecret);
  if (!verified || !verified.id) {
    return c.json({ error: 'Unauthorized: invalid or expired session.' }, 401);
  }

  // CSRF guard for cookie-authenticated buyer mutations
  if (viaCookie && !['GET', 'HEAD', 'OPTIONS'].includes(c.req.method.toUpperCase())) {
    const originHeader = c.req.header('Origin') ?? '';
    const requestedWith = c.req.header('X-Requested-With') ?? '';
    const expectedOrigin = await resolveRequestOrigin(c);
    const originMatches = Boolean(originHeader && expectedOrigin && originHeader === expectedOrigin);
    if (!originMatches && !requestedWith) {
      return c.json({ error: 'Forbidden: cross-site request blocked.' }, 403);
    }
  }

  // Confirm active buyer record exists in D1 and attach live account permission flags
  if (c.env.MASTER_DB) {
    try {
      await ensureBuyersTable(c.env.MASTER_DB);
      const buyer = await c.env.MASTER_DB.prepare(
        `SELECT id, email, role, is_active, account_mode, allow_production_build, allow_custom_domain, allow_live_api
         FROM buyers WHERE id = ?1 LIMIT 1`
      )
        .bind(verified.id)
        .first<{
          id: string;
          email: string;
          role: 'buyer' | 'admin';
          is_active: number;
          account_mode: string | null;
          allow_production_build: number | null;
          allow_custom_domain: number | null;
          allow_live_api: number | null;
        }>();
      if (!buyer || buyer.is_active !== 1) {
        return c.json({ error: 'Unauthorized: account not found or suspended.' }, 401);
      }
      const mode = normalizeAccountMode(buyer.account_mode);
      c.set('user', {
        id: buyer.id,
        email: buyer.email,
        role: buyer.role,
        account_mode: mode,
        allow_production_build: mode === 'production' || normalizeFlag(buyer.allow_production_build),
        allow_custom_domain: mode === 'production' || normalizeFlag(buyer.allow_custom_domain),
        allow_live_api: mode === 'production' || normalizeFlag(buyer.allow_live_api),
      });
      await next();
      return;
    } catch {
      return c.json({ error: 'Unauthorized: unable to verify session.' }, 401);
    }
  }

  c.set('user', verified);
  await next();
}

// ===========================================================================
// ADMIN AUTHENTICATION APIs (HttpOnly Signed Cookie Session)
// ===========================================================================

async function issueAdminSessionResponse(c: AppContext) {
  const signingSecret = await resolveSessionSigningSecret(c.env);
  const adminToken = await createBuyerSessionToken(
    { id: 'admin_master', email: 'admin@master.local', role: 'admin' },
    signingSecret,
    60 * 60 * 24 // 24 hours
  );

  c.header('Set-Cookie', buildAdminSessionCookie(c, adminToken, 86400));
  c.header('Cache-Control', 'no-store');
  return c.json({ ok: true, authenticated: true, setup_required: false });
}

async function handleAdminClaim(c: AppContext) {
  c.header('Cache-Control', 'no-store');
  try {
    const body = (await c.req.json().catch(() => ({}))) as { password?: string };
    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length < 8) {
      return c.json({ error: 'Choose an admin password with at least 8 characters.' }, 400);
    }

    const envSecret = c.env.ADMIN_API_SECRET?.trim() ?? '';
    if (envSecret) {
      return c.json(
        {
          error: 'Admin password is already configured via ADMIN_API_SECRET. Please sign in.',
          already_claimed: true,
        },
        409
      );
    }

    await ensureSettingsTable(c.env.MASTER_DB);
    const settingsMap = await readSettingsMap(c.env.MASTER_DB);
    if (settingsMap.admin_password_hash?.trim() || settingsMap.admin_password_enc?.trim()) {
      return c.json(
        {
          error: 'Admin password was already claimed. Please sign in with your password.',
          already_claimed: true,
        },
        409
      );
    }

    const hashed = await hashPasswordSafe(password);
    const ts = nowIso();

    // Atomic first-run claim: only succeeds if admin_password_hash does not exist or is blank
    const updateRes = await c.env.MASTER_DB.prepare(
      `UPDATE settings SET value = ?1, is_encrypted = 1, updated_at = ?2
       WHERE key = 'admin_password_hash' AND (value IS NULL OR value = '')`
    )
      .bind(hashed, ts)
      .run();

    let claimed = Boolean(updateRes.meta?.changes);
    if (!claimed) {
      const insertRes = await c.env.MASTER_DB.prepare(
        `INSERT OR IGNORE INTO settings (key, value, is_encrypted, updated_at)
         VALUES ('admin_password_hash', ?1, 1, ?2)`
      )
        .bind(hashed, ts)
        .run();
      claimed = Boolean(insertRes.meta?.changes);
    }

    if (!claimed) {
      return c.json(
        {
          error: 'Admin password was already set. Please sign in.',
          already_claimed: true,
        },
        409
      );
    }

    // Optional encrypted copy if MASTER_ENCRYPTION_KEY is configured (never fatal if absent/malformed)
    if (c.env.MASTER_ENCRYPTION_KEY?.trim()) {
      try {
        const enc = await encryptToken(password, c.env.MASTER_ENCRYPTION_KEY);
        await upsertSetting(c.env.MASTER_DB, 'admin_password_enc', enc, true);
      } catch {
        // Password hash is already safely persisted in settings.admin_password_hash
      }
    }

    return await issueAdminSessionResponse(c);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected database or crypto error.';
    return c.json({ error: `Admin setup failed: ${message}` }, 500);
  }
}

// GET /api/admin/session — Check whether the current browser holds a valid Admin session
app.get('/api/admin/session', async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  try {
    if (c.env.MASTER_DB) {
      await ensureSettingsTable(c.env.MASTER_DB);
    }
    const session = await hasValidAdminSession(c);
    const envSecret = c.env.ADMIN_API_SECRET?.trim() ?? '';
    const settingsMap = await readSettingsMap(c.env.MASTER_DB);
    const hasStoredPassword = Boolean(
      settingsMap.admin_password_enc?.trim() || settingsMap.admin_password_hash?.trim()
    );
    const setupRequired = !envSecret && !hasStoredPassword;

    return c.json({
      authenticated: session.ok,
      setup_required: setupRequired,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Session check error.';
    return c.json(
      {
        authenticated: false,
        setup_required: false,
        error: `Database error: ${message}`,
      },
      500
    );
  }
});

// POST /api/admin/claim & POST /api/admin/setup — One-time first-run Admin password bootstrap
app.post('/api/admin/claim', handleAdminClaim);
app.post('/api/admin/setup', handleAdminClaim);

// POST /api/admin/login — Verify password against env.ADMIN_API_SECRET or stored settings password
app.post('/api/admin/login', async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  try {
    const body = (await c.req.json().catch(() => ({}))) as {
      password?: string;
      setup?: boolean;
    };
    const password = typeof body.password === 'string' ? body.password : '';
    if (!password || password.length < 4) {
      return c.json({ error: 'Enter your admin password.' }, 400);
    }

    const envSecret = c.env.ADMIN_API_SECRET?.trim() ?? '';
    if (c.env.MASTER_DB) {
      await ensureSettingsTable(c.env.MASTER_DB);
    }
    const settingsMap = await readSettingsMap(c.env.MASTER_DB);
    const storedEnc = (settingsMap.admin_password_enc ?? '').trim();
    const storedHash = (settingsMap.admin_password_hash ?? '').trim();

    let verified = false;

    if (envSecret) {
      // Configured env.ADMIN_API_SECRET always takes precedence
      const [providedDigest, expectedDigest] = await Promise.all([
        sha256Hex(password),
        sha256Hex(envSecret),
      ]);
      verified = timingSafeEqual(providedDigest, expectedDigest);
    } else if (storedEnc || storedHash) {
      if (storedEnc && c.env.MASTER_ENCRYPTION_KEY?.trim()) {
        try {
          const decrypted = await decryptToken(storedEnc, c.env.MASTER_ENCRYPTION_KEY);
          const [providedDigest, expectedDigest] = await Promise.all([
            sha256Hex(password),
            sha256Hex(decrypted),
          ]);
          verified = timingSafeEqual(providedDigest, expectedDigest);
        } catch {
          verified = false;
        }
      }
      if (!verified && storedHash) {
        verified = await verifyPasswordSafe(password, storedHash);
      }
    } else {
      // Neither env secret nor stored password exists yet
      if (!body.setup) {
        return c.json(
          { error: 'Admin password has not been claimed yet.', setup_required: true },
          409
        );
      }
      if (password.length < 8) {
        return c.json({ error: 'Choose an admin password with at least 8 characters.' }, 400);
      }
      const hashed = await hashPasswordSafe(password);
      const ts = nowIso();
      const claimRes = await c.env.MASTER_DB.prepare(
        `UPDATE settings SET value = ?1, is_encrypted = 1, updated_at = ?2
         WHERE key = 'admin_password_hash' AND (value IS NULL OR value = '')`
      )
        .bind(hashed, ts)
        .run();
      let claimed = Boolean(claimRes.meta?.changes);
      if (!claimed) {
        const insertRes = await c.env.MASTER_DB.prepare(
          `INSERT OR IGNORE INTO settings (key, value, is_encrypted, updated_at)
           VALUES ('admin_password_hash', ?1, 1, ?2)`
        )
          .bind(hashed, ts)
          .run();
        claimed = Boolean(insertRes.meta?.changes);
      }
      if (!claimed) {
        return c.json(
          { error: 'Admin password was already set. Please sign in.', already_claimed: true },
          409
        );
      }
      if (c.env.MASTER_ENCRYPTION_KEY?.trim()) {
        try {
          const enc = await encryptToken(password, c.env.MASTER_ENCRYPTION_KEY);
          await upsertSetting(c.env.MASTER_DB, 'admin_password_enc', enc, true);
        } catch {
          // Non-fatal: admin_password_hash is already stored
        }
      }
      verified = true;
    }

    if (!verified) {
      return c.json({ error: 'Invalid admin password.' }, 401);
    }

    return await issueAdminSessionResponse(c);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected authentication error.';
    return c.json({ error: `Admin sign-in failed: ${message}` }, 500);
  }
});

// POST /api/admin/logout — Clears signed Admin session cookie
app.post('/api/admin/logout', async (c: AppContext) => {
  const originHeader = c.req.header('Origin') ?? '';
  const expectedOrigin = await resolveRequestOrigin(c);
  if (originHeader && expectedOrigin && originHeader !== expectedOrigin) {
    return c.json({ error: 'Invalid request origin.' }, 403);
  }

  c.header('Set-Cookie', buildAdminSessionCookie(c, '', 0));
  c.header('Cache-Control', 'no-store');
  return c.json({ ok: true });
});

// ===========================================================================
// PUBLIC BRANDING, MEDIA & GOOGLE OAUTH 2.0 AUTH APIs
// ===========================================================================

// GET /api/public/branding & /api/settings — Public white-label site branding, support links & runtime origin (edge-cached)
async function handlePublicBrandingSettings(c: AppContext) {
  const [settingsMap, botIntro, tp] = await Promise.all([
    readSettingsMap(c.env.MASTER_DB),
    getCachedBotIntro(c.env.MASTER_DB, c.env, 'default'),
    resolveTakaPulseRuntimeConfig(c.env),
  ]);
  const origin = await resolveRequestOrigin(c, settingsMap);
  const logoUrl = isSafeBrandAssetUrl(settingsMap.logo_url) ? settingsMap.logo_url : null;
  const faviconUrl = isSafeBrandAssetUrl(settingsMap.favicon_url) ? settingsMap.favicon_url : null;

  c.header('Cache-Control', PUBLIC_EDGE_CACHE_CONTROL);
  return c.json({
    site_name: settingsMap.site_name || 'Auto Web Delivery',
    site_tagline: settingsMap.site_tagline || 'Managed Web Apps & Instant Custom Domains',
    bot_id: botIntro.bot_id,
    bot_name: botIntro.bot_name,
    bot_tagline: botIntro.bot_tagline,
    logo_url: logoUrl,
    favicon_url: faviconUrl,
    google_login_enabled: settingsMap.google_login_enabled !== 'false',
    takapulse_enabled: tp.enabled,
    support_telegram: settingsMap.support_telegram || '',
    support_whatsapp: settingsMap.support_whatsapp || '',
    support_email: settingsMap.support_email || '',
    origin,
  });
}

app.get('/api/public/branding', handlePublicBrandingSettings);
app.get('/api/settings', handlePublicBrandingSettings);

// GET /api/public/media/:filename — Serves uploaded branding images stored in Master R2
app.get('/api/public/media/:filename', async (c: AppContext) => {
  const filename = (c.req.param('filename') ?? '').trim();
  if (!/^[a-z0-9._-]{4,120}$/i.test(filename) || filename.includes('..')) {
    return c.json({ error: 'Invalid media filename.' }, 400);
  }
  if (!c.env.MASTER_R2?.get) {
    return c.json({ error: 'Cloud media storage is not configured.' }, 404);
  }

  const rawPrefix = (c.env.R2_MEDIA_PREFIX ?? 'branding/').replace(/^\/+/, '');
  const prefix = rawPrefix.endsWith('/') ? rawPrefix : `${rawPrefix}/`;
  const obj = await c.env.MASTER_R2.get(`${prefix}${filename}`);
  if (!obj) {
    return c.json({ error: 'Asset not found.' }, 404);
  }

  const ext = filename.split('.').pop()?.toLowerCase() ?? 'png';
  const fallbackContentType =
    ext === 'svg'
      ? 'image/svg+xml'
      : ext === 'ico'
        ? 'image/x-icon'
        : ext === 'webp'
          ? 'image/webp'
          : ext === 'jpg' || ext === 'jpeg'
            ? 'image/jpeg'
            : 'image/png';
  const contentType = obj.httpMetadata?.contentType ?? fallbackContentType;
  const buffer = await obj.arrayBuffer();

  const headers = new Headers({
    'Content-Type': contentType,
    'Cache-Control': 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  });
  if (contentType === 'image/svg+xml') {
    headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
  }

  return new Response(buffer, { status: 200, headers });
});

// GET /api/auth/google — Start Google OAuth 2.0 flow with browser-bound CSRF state cookie
app.get('/api/auth/google', async (c: AppContext) => {
  const settingsMap = await readSettingsMap(c.env.MASTER_DB);
  if (settingsMap.google_login_enabled === 'false') {
    return c.json({ error: 'Google sign-in is currently disabled.' }, 403);
  }

  const clientId = (settingsMap.google_client_id || c.env.GOOGLE_CLIENT_ID || '').trim();
  if (!clientId) {
    return c.json({ error: 'Google sign-in is not configured yet.' }, 503);
  }
  const signingSecret = await resolveSessionSigningSecret(c.env);
  const origin = await resolveRequestOrigin(c, settingsMap);
  const redirectUri = `${origin}/api/auth/google/callback`;
  const stateNonce = generateJobToken(24);
  const statePayloadB64 = btoa(JSON.stringify({ s: stateNonce, exp: Date.now() + 10 * 60 * 1000 }));
  const signedState = await signHmacToken(statePayloadB64, signingSecret);

  const authParams = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    access_type: 'online',
    prompt: 'select_account',
    state: stateNonce,
  });
  const googleAuthUrl = `https://accounts.google.com/o/oauth2/v2/auth?${authParams.toString()}`;

  c.header(
    'Set-Cookie',
    `awd_oauth_state=${encodeURIComponent(signedState)}; HttpOnly; Secure; SameSite=Lax; Path=/api/auth/google/callback; Max-Age=600`
  );
  c.header('Cache-Control', 'no-store');

  if (c.req.query('mode') === 'json') {
    return c.json({ url: googleAuthUrl, redirect_uri: redirectUri });
  }
  return c.redirect(googleAuthUrl, 302);
});

async function handleGoogleOAuthCallback(c: AppContext) {
  const clearStateCookie =
    'awd_oauth_state=; HttpOnly; Secure; SameSite=Lax; Path=/api/auth/google/callback; Max-Age=0';
  const code = (c.req.query('code') ?? '').trim();
  const stateParam = (c.req.query('state') ?? '').trim();
  const oauthErr = (c.req.query('error') ?? '').trim();

  if (oauthErr) {
    c.header('Set-Cookie', clearStateCookie);
    return c.html(
      `<!doctype html><html><body><p>Sign-in cancelled. You may close this window.</p><script>if(window.opener){window.opener.postMessage({type:'OAUTH_AUTH_ERROR'},window.location.origin);window.close();}else{window.location.replace('/login');}</script></body></html>`,
      400
    );
  }

  if (!code || !stateParam) {
    c.header('Set-Cookie', clearStateCookie);
    return c.json({ error: 'Missing OAuth authorization code or state.' }, 400);
  }

  const signingSecret = await resolveSessionSigningSecret(c.env);

  // Verify browser-bound CSRF state cookie in constant time
  const cookies = parseCookies(c.req.header('Cookie'));
  const rawStateCookie = cookies.awd_oauth_state ?? '';
  const stateParts = rawStateCookie.split('.');
  let stateValid = false;
  if (stateParts.length === 2) {
    const [b64, sigHex] = stateParts;
    const expectedSig = (await signHmacToken(b64, signingSecret)).split('.')[1] ?? '';
    if (timingSafeEqual(sigHex, expectedSig)) {
      try {
        const parsed = JSON.parse(atob(b64)) as { s: string; exp: number };
        if (parsed.s && parsed.exp > Date.now() && timingSafeEqual(parsed.s, stateParam)) {
          stateValid = true;
        }
      } catch {
        stateValid = false;
      }
    }
  }

  if (!stateValid) {
    c.header('Set-Cookie', clearStateCookie);
    return c.json({ error: 'Invalid or expired OAuth state parameter.' }, 403);
  }

  const settingsMap = await readSettingsMap(c.env.MASTER_DB);
  const clientId = (settingsMap.google_client_id || c.env.GOOGLE_CLIENT_ID || '').trim();
  let clientSecret = (c.env.GOOGLE_CLIENT_SECRET || '').trim();
  if (settingsMap.google_client_secret_enc) {
    try {
      const aesSecret = await resolveEncryptionSecret(c.env);
      clientSecret = await decryptToken(settingsMap.google_client_secret_enc, aesSecret);
    } catch {
      return c.json({ error: 'Unable to decrypt Google OAuth credentials.' }, 500);
    }
  }

  if (!clientId || !clientSecret) {
    return c.json({ error: 'Google OAuth credentials are incomplete.' }, 503);
  }

  const origin = await resolveRequestOrigin(c, settingsMap);
  const redirectUri = `${origin}/api/auth/google/callback`;

  // Exchange authorization code with Google token endpoint
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });

  if (!tokenRes.ok) {
    c.header('Set-Cookie', clearStateCookie);
    return c.json({ error: 'Failed to verify authorization code with Google.' }, 502);
  }

  const tokenData = (await tokenRes.json().catch(() => ({}))) as { access_token?: string };
  if (!tokenData.access_token) {
    c.header('Set-Cookie', clearStateCookie);
    return c.json({ error: 'Google did not return an access token.' }, 502);
  }

  // Fetch verified Google user profile
  const profileRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  if (!profileRes.ok) {
    c.header('Set-Cookie', clearStateCookie);
    return c.json({ error: 'Failed to retrieve Google account profile.' }, 502);
  }

  const profile = (await profileRes.json().catch(() => ({}))) as {
    email?: string;
    name?: string;
    picture?: string;
    verified_email?: boolean;
  };
  const email = (profile.email ?? '').trim().toLowerCase();
  if (!email || !email.includes('@')) {
    c.header('Set-Cookie', clearStateCookie);
    return c.json({ error: 'Google account did not provide a valid email address.' }, 400);
  }

  const fullName = (profile.name ?? email.split('@')[0] ?? 'Customer').trim().slice(0, 120);
  const avatarUrl = profile.picture ? safeHttpsUrl(profile.picture) : null;

  await ensureBuyersTable(c.env.MASTER_DB);

  // Find or create buyer record in D1
  const existing = await c.env.MASTER_DB.prepare(
    `SELECT id, email, full_name, role, is_active FROM buyers WHERE email = ?1 LIMIT 1`
  )
    .bind(email)
    .first<{ id: string; email: string; full_name: string; role: 'buyer' | 'admin'; is_active: number }>();

  let userId = '';
  let userRole: 'buyer' | 'admin' = 'buyer';

  if (existing) {
    if (existing.is_active !== 1) {
      c.header('Set-Cookie', clearStateCookie);
      return c.json({ error: 'This account has been suspended. Contact support.' }, 403);
    }
    userId = existing.id;
    userRole = existing.role === 'admin' ? 'admin' : 'buyer';
    await c.env.MASTER_DB.prepare(
      `UPDATE buyers SET avatar_url = COALESCE(?1, avatar_url), auth_provider = 'google' WHERE id = ?2`
    )
      .bind(avatarUrl, existing.id)
      .run();
  } else {
    userId = newId('buyer');
    await c.env.MASTER_DB.prepare(
      `INSERT INTO buyers (id, email, full_name, phone, avatar_url, auth_provider, password_hash, role, is_active, created_at)
       VALUES (?1, ?2, ?3, NULL, ?4, 'google', '', 'buyer', 1, ?5)`
    )
      .bind(userId, email, fullName, avatarUrl, nowIso())
      .run();
  }

  const sessionToken = await createBuyerSessionToken(
    { id: userId, email, role: userRole },
    signingSecret
  );

  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  headers.append('Set-Cookie', clearStateCookie);
  headers.append('Set-Cookie', buildBuyerSessionCookie(c, sessionToken, 604800));

  const html = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Signing in…</title></head>
  <body style="background:#040508;color:#e2e8f0;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;">
    <p>Authentication successful. Redirecting…</p>
    <script>
      if (window.opener) {
        window.opener.postMessage({ type: 'OAUTH_AUTH_SUCCESS' }, window.location.origin);
        window.close();
      } else {
        window.location.replace('/orders');
      }
    </script>
  </body>
</html>`;

  return new Response(html, { status: 200, headers });
}

app.get('/api/auth/google/callback', handleGoogleOAuthCallback);
app.get('/api/auth/google/callback/', handleGoogleOAuthCallback);

// POST /api/auth/signup — Register a real buyer account in D1 and issue signed HttpOnly session cookie
app.post('/api/auth/signup', async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  try {
    const body = (await c.req.json().catch(() => ({}))) as {
      full_name?: string;
      email?: string;
      password?: string;
      phone?: string;
    };
    const fullName = (body.full_name ?? '').trim().slice(0, 80);
    const email = (body.email ?? '').trim().toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    const phone = (body.phone ?? '').trim().slice(0, 32) || null;

    if (fullName.length < 2) {
      return c.json({ error: 'Enter your full name.' }, 400);
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return c.json({ error: 'Enter a valid email address.' }, 400);
    }
    if (password.length < 6) {
      return c.json({ error: 'Choose a password with at least 6 characters.' }, 400);
    }

    await ensureBuyersTable(c.env.MASTER_DB);
    const existing = await c.env.MASTER_DB.prepare(
      `SELECT id FROM buyers WHERE email = ?1 LIMIT 1`
    )
      .bind(email)
      .first<{ id: string }>();
    if (existing) {
      return c.json({ error: 'An account with this email already exists. Please sign in.' }, 409);
    }

    const passwordHash = await hashPasswordSafe(password);
    const buyerId = newId('buyer');
    const ts = nowIso();

    await c.env.MASTER_DB.prepare(
      `INSERT INTO buyers (id, email, full_name, phone, avatar_url, auth_provider, password_hash, role, is_active, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, NULL, 'password', ?5, 'buyer', 1, ?6, ?6)`
    )
      .bind(buyerId, email, fullName, phone, passwordHash, ts)
      .run();

    const signingSecret = await resolveSessionSigningSecret(c.env);
    const sessionToken = await createBuyerSessionToken(
      { id: buyerId, email, role: 'buyer' },
      signingSecret
    );
    c.header('Set-Cookie', buildBuyerSessionCookie(c, sessionToken, 604800));

    return c.json(
      {
        ok: true,
        user: {
          id: buyerId,
          email,
          full_name: fullName,
          phone,
          avatar_url: null,
          auth_provider: 'password',
          role: 'buyer',
          is_active: true,
          account_mode: 'production',
          allow_production_build: true,
          allow_custom_domain: true,
          allow_live_api: true,
          created_at: ts,
        },
      },
      201
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to create account.';
    return c.json({ error: `Sign up failed: ${message}` }, 500);
  }
});

// POST /api/auth/login — Verify buyer email/password against D1 and issue signed HttpOnly session cookie
app.post('/api/auth/login', async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  try {
    const body = (await c.req.json().catch(() => ({}))) as {
      email?: string;
      password?: string;
    };
    const email = (body.email ?? '').trim().toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';

    if (!email || !email.includes('@')) {
      return c.json({ error: 'Enter a valid email address.' }, 400);
    }
    if (password.length < 6) {
      return c.json({ error: 'Enter your password.' }, 400);
    }

    await ensureBuyersTable(c.env.MASTER_DB);
    const buyer = await c.env.MASTER_DB.prepare(
      `SELECT id, email, full_name, phone, avatar_url, auth_provider, password_hash, role, is_active,
              account_mode, allow_production_build, allow_custom_domain, allow_live_api, created_at, updated_at
       FROM buyers WHERE email = ?1 LIMIT 1`
    )
      .bind(email)
      .first<Record<string, unknown>>();

    if (!buyer) {
      return c.json({ error: 'Invalid email or password.' }, 401);
    }
    if (buyer.is_active !== 1) {
      return c.json({ error: 'This account is currently suspended. Contact support.' }, 403);
    }
    const passwordHash = typeof buyer.password_hash === 'string' ? buyer.password_hash : '';
    if (!passwordHash) {
      return c.json({ error: 'This account uses Google Sign-In. Please continue with Google.' }, 401);
    }

    const ok = await verifyPasswordSafe(password, passwordHash);
    if (!ok) {
      return c.json({ error: 'Invalid email or password.' }, 401);
    }

    const publicBuyer = normalizeBuyerPublicRow(buyer);
    const signingSecret = await resolveSessionSigningSecret(c.env);
    const sessionToken = await createBuyerSessionToken(
      { id: publicBuyer.id, email: publicBuyer.email, role: publicBuyer.role },
      signingSecret
    );
    c.header('Set-Cookie', buildBuyerSessionCookie(c, sessionToken, 604800));

    return c.json({
      ok: true,
      user: publicBuyer,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to sign in.';
    return c.json({ error: `Sign in failed: ${message}` }, 500);
  }
});

// GET /api/auth/me — Returns currently signed-in user from HttpOnly session cookie or Bearer token
app.get('/api/auth/me', async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  const authHeader = c.req.header('Authorization') ?? '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const cookies = parseCookies(c.req.header('Cookie'));
  const token = bearerToken || cookies.awd_session || '';

  if (!token) {
    return c.json({ user: null });
  }

  try {
    const signingSecret = await resolveSessionSigningSecret(c.env);
    const verified = await verifySessionTokenString(token, signingSecret);
    if (!verified) {
      return c.json({ user: null });
    }

    await ensureBuyersTable(c.env.MASTER_DB);
    const buyer = await c.env.MASTER_DB.prepare(
      `SELECT id, email, full_name, phone, avatar_url, auth_provider, role, is_active,
              account_mode, allow_production_build, allow_custom_domain, allow_live_api, created_at, updated_at
       FROM buyers WHERE id = ?1 LIMIT 1`
    )
      .bind(verified.id)
      .first<Record<string, unknown>>();

    if (!buyer || buyer.is_active !== 1) {
      return c.json({ user: null });
    }

    return c.json({
      user: normalizeBuyerPublicRow(buyer),
    });
  } catch {
    return c.json({ user: null });
  }
});

// POST /api/auth/logout — Validates Origin header (CSRF protection) and clears session cookie
app.post('/api/auth/logout', async (c: AppContext) => {
  const originHeader = c.req.header('Origin') ?? '';
  const expectedOrigin = await resolveRequestOrigin(c);
  if (originHeader && expectedOrigin && originHeader !== expectedOrigin) {
    return c.json({ error: 'Invalid request origin.' }, 403);
  }

  c.header('Set-Cookie', buildBuyerSessionCookie(c, '', 0));
  c.header('Cache-Control', 'no-store');
  return c.json({ ok: true });
});

// ===========================================================================
// PUBLIC & BUYER APIs
// ===========================================================================

// GET /api/catalog & /api/products — Fast edge-cached active catalog list (explicit columns, zero waterfalls, zero heavy unused blobs)
async function handlePublicCatalogList(c: AppContext) {
  try {
    await ensureCatalogThumbnailColumn(c.env.MASTER_DB);
    const [rows, releasesMap, productReleasesMap, activeResellerDomain] = await Promise.all([
      c.env.MASTER_DB.prepare(
        `SELECT id, slug, name, tagline, description, tier_name,
                price_bdt, renewal_bdt, billing_days, demo_url, release_feed_url, thumbnail_url, bundle_version,
                domain_mode, features_json, is_active, created_at, updated_at
         FROM catalog_projects
         WHERE is_active = 1
         ORDER BY capacity_weight DESC, price_bdt DESC, created_at DESC`
      ).all<Record<string, unknown>>(),
      loadReleasesByProjectMap(c.env.MASTER_DB),
      loadProductReleasesByProjectMap(c.env.MASTER_DB, true),
      pickActiveManagedDomainForPurpose(c.env, 'reseller').catch(() => null),
    ]);

    const activeRoot = activeResellerDomain?.domain_name || DEFAULT_MANAGED_ROOT_DOMAIN;

    const projects = rows.results.map((r: Record<string, unknown>) => {
      const pid = String(r.id ?? '');
      const rels = releasesMap.get(pid) ?? [];
      const prodRels = productReleasesMap.get(pid) ?? [];
      const rawFeatures = parseJsonStringArray(r.features_json);
      const resolved = resolveProductDetails(
        {
          name: String(r.name ?? ''),
          slug: String(r.slug ?? ''),
          github_repo: '',
          tagline: String(r.tagline ?? ''),
          description: String(r.description ?? ''),
          features: rawFeatures,
          domain_mode: r.domain_mode === 'free_subdomain' ? 'free_subdomain' : 'custom_domain',
        },
        activeRoot
      );
      return {
        id: pid,
        slug: String(r.slug ?? ''),
        name: String(r.name ?? ''),
        tagline: resolved.tagline,
        description: resolved.description,
        tier_name: r.tier_name,
        price_bdt: r.price_bdt,
        renewal_bdt: r.renewal_bdt,
        billing_days: r.billing_days,
        demo_url: r.demo_url ?? null,
        release_feed_url:
          typeof r.release_feed_url === 'string' ? safeHttpsUrl(r.release_feed_url) : null,
        thumbnail_url:
          typeof r.thumbnail_url === 'string' && isSafeBrandAssetUrl(r.thumbnail_url)
            ? r.thumbnail_url
            : null,
        bundle_version: String(r.bundle_version ?? '1.0.0'),
        domain_mode: r.domain_mode === 'free_subdomain' ? 'free_subdomain' : 'custom_domain',
        is_active: r.is_active === 1,
        created_at: r.created_at,
        updated_at: r.updated_at,
        features: resolved.features,
        releases: rels,
        product_releases: prodRels,
      };
    });

    c.header('Cache-Control', PUBLIC_EDGE_CACHE_CONTROL);
    return c.json({ projects });
  } catch {
    return c.json({ projects: [] });
  }
}

app.get('/api/catalog', handlePublicCatalogList);
app.get('/api/products', handlePublicCatalogList);

// GET /api/categories — Fast edge-cached active product plan categories & counts
app.get('/api/categories', async (c: AppContext) => {
  try {
    await ensureCatalogThumbnailColumn(c.env.MASTER_DB);
    const rows = await c.env.MASTER_DB.prepare(
      `SELECT tier_name, COUNT(*) AS product_count
       FROM catalog_projects
       WHERE is_active = 1
       GROUP BY tier_name`
    ).all<{ tier_name: string; product_count: number }>();

    const labels: Record<string, string> = {
      dedicated: 'Dedicated Plan',
      shared_medium: 'Standard Plan',
      shared_light: 'Starter Plan',
    };

    const categories = (rows.results ?? []).map((row) => ({
      id: row.tier_name,
      name: labels[row.tier_name] ?? row.tier_name,
      count: Number(row.product_count) || 0,
    }));

    c.header('Cache-Control', PUBLIC_EDGE_CACHE_CONTROL);
    return c.json({ categories });
  } catch {
    return c.json({ categories: [] });
  }
});

function isPublicReleaseFeedUrl(rawUrl: string | null | undefined): string | null {
  const verified = safeHttpsUrl(rawUrl);
  if (!verified) return null;
  try {
    const parsed = new URL(verified);
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function normalizeExternalReleaseFeed(
  raw: unknown,
  feedUrl: string
): {
  latest_version: string | null;
  updated_at: string | null;
  releases: ExternalReleaseFeedItem[];
} {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawList = Array.isArray(raw)
    ? raw
    : Array.isArray(obj.releases)
      ? obj.releases
      : Array.isArray(obj.items)
        ? obj.items
        : [];

  const releases: ExternalReleaseFeedItem[] = [];
  for (const entry of rawList.slice(0, 50)) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const version = String(e.version ?? e.tag ?? e.release ?? '').trim().replace(/^v/i, '');
    const title = String(e.title ?? e.name ?? (version ? `Release v${version}` : 'Update')).trim();
    if (!version && !title) continue;

    const rawChanges = Array.isArray(e.changes)
      ? e.changes
      : Array.isArray(e.highlights)
        ? e.highlights
        : Array.isArray(e.notes)
          ? e.notes
          : typeof e.release_notes === 'string'
            ? e.release_notes.split('\n')
            : [];

    const changes = rawChanges
      .map((line) => String(line ?? '').trim())
      .filter(Boolean)
      .slice(0, 30);

    releases.push({
      version: version || '0.0.0',
      date:
        typeof e.date === 'string'
          ? e.date.trim()
          : typeof e.released_at === 'string'
            ? e.released_at.trim()
            : null,
      title,
      summary:
        typeof e.summary === 'string'
          ? e.summary.trim()
          : typeof e.description === 'string'
            ? e.description.trim()
            : null,
      badge: typeof e.badge === 'string' ? e.badge.trim() : null,
      theme_version: typeof e.theme_version === 'string' ? e.theme_version.trim() : null,
      changes,
      breaking: Boolean(e.breaking),
      d1_migration_required: Boolean(e.d1_migration_required),
    });
  }

  const latestRaw =
    typeof obj.latest_version === 'string'
      ? obj.latest_version.trim()
      : releases[0]?.version ?? null;
  const updatedRaw =
    typeof obj.updated_at === 'string'
      ? obj.updated_at.trim()
      : releases[0]?.date ?? null;

  void feedUrl;
  return {
    latest_version: latestRaw ? latestRaw.replace(/^v/i, '') : null,
    updated_at: updatedRaw,
    releases,
  };
}

// GET /api/public/release-feed/:projectId — Server-side 5-minute cached live release feed reader
app.get('/api/public/release-feed/:projectId', async (c: AppContext) => {
  const projectKey = (c.req.param('projectId') ?? '').trim();
  const bypassCache = c.req.query('refresh') === '1';
  if (!projectKey) {
    return c.json({ configured: false, ok: false, error: 'Project ID is required.' }, 400);
  }

  await ensureCatalogThumbnailColumn(c.env.MASTER_DB);
  const row = await c.env.MASTER_DB.prepare(
    `SELECT id, slug, release_feed_url
     FROM catalog_projects
     WHERE id = ?1 OR slug = ?1
     LIMIT 1`
  )
    .bind(projectKey)
    .first<{ id: string; slug: string; release_feed_url: string | null }>();

  if (!row) {
    return c.json({ configured: false, ok: false, error: 'Product not found.' }, 404);
  }

  const feedUrl = isPublicReleaseFeedUrl(row.release_feed_url);
  if (!feedUrl) {
    c.header('Cache-Control', 'public, max-age=60');
    return c.json({
      configured: false,
      ok: true,
      feed_url: null,
      latest_version: null,
      updated_at: null,
      releases: [],
      fetched_at: nowIso(),
    });
  }

  try {
    const upstreamRes = await fetch(feedUrl, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'ZxStudio-ReleaseFeedReader/1.0',
      },
      signal: AbortSignal.timeout(6000),
      ...(bypassCache
        ? {}
        : ({ cf: { cacheTtl: 300, cacheEverything: true } } as Record<string, unknown>)),
    });

    if (!upstreamRes.ok) {
      return c.json(
        {
          configured: true,
          ok: false,
          feed_url: feedUrl,
          latest_version: null,
          updated_at: null,
          releases: [],
          fetched_at: nowIso(),
          error: `Upstream release feed responded with HTTP ${upstreamRes.status}.`,
        },
        502
      );
    }

    const rawJson = (await upstreamRes.json()) as unknown;
    const normalized = normalizeExternalReleaseFeed(rawJson, feedUrl);

    c.header(
      'Cache-Control',
      bypassCache ? 'no-cache' : 'public, max-age=300, stale-while-revalidate=60'
    );
    return c.json({
      configured: true,
      ok: true,
      feed_url: feedUrl,
      latest_version: normalized.latest_version,
      updated_at: normalized.updated_at,
      releases: normalized.releases,
      fetched_at: nowIso(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Feed request timed out or failed.';
    return c.json(
      {
        configured: true,
        ok: false,
        feed_url: feedUrl,
        latest_version: null,
        updated_at: null,
        releases: [],
        fetched_at: nowIso(),
        error: `Release feed is temporarily unreachable (${msg.slice(0, 120)}).`,
      },
      502
    );
  }
});

/**
 * GET /api/public/version?slug={pkg_slug}&current={ver}
 *
 * Public WordPress-style version check endpoint polled by deployed client admin panels.
 * Leaks zero secrets, repo URLs, or internal pool details.
 */
app.get('/api/public/version', async (c: AppContext) => {
  const slug = (c.req.query('slug') ?? '').trim().toLowerCase();
  const currentVersionRaw = (c.req.query('current') ?? '').trim().replace(/^v/i, '');
  const currentVersion = currentVersionRaw || null;

  c.header('Access-Control-Allow-Origin', '*');
  c.header('Cache-Control', 'public, max-age=60');

  if (!slug || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(slug)) {
    return c.json({ error: 'Valid package slug query parameter is required.' }, 400);
  }

  const project = await c.env.MASTER_DB.prepare(
    `SELECT slug, bundle_version, release_notes_json, updated_at
     FROM catalog_projects
     WHERE slug = ?1 AND is_active = 1
     LIMIT 1`
  )
    .bind(slug)
    .first<{
      slug: string;
      bundle_version: string;
      release_notes_json: string | null;
      updated_at: string;
    }>();

  if (!project) {
    return c.json({ error: 'Package not found.' }, 404);
  }

  let latestRelease: Record<string, unknown> | null = null;
  if (project.release_notes_json) {
    try {
      const parsed = JSON.parse(project.release_notes_json);
      if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0] === 'object' && parsed[0] !== null) {
        latestRelease = parsed[0] as Record<string, unknown>;
      }
    } catch {
      latestRelease = null;
    }
  }

  const releasedAt =
    latestRelease && typeof latestRelease.released_at === 'string'
      ? latestRelease.released_at
      : project.updated_at;

  return c.json({
    slug: project.slug,
    latest_version: project.bundle_version,
    current_version: currentVersion,
    update_available: currentVersion ? isUpgradeAvailable(currentVersion, project.bundle_version) : false,
    release_notes: latestRelease,
    released_at: releasedAt,
  });
});

/**
 * POST /api/client/request-update
 *
 * Allows a deployed client site's own Admin panel to trigger a safe 1-click update.
 * Authenticated strictly with per-deployment `update_token` (SHA-256 hashed in D1) + `deployment_id`.
 * Re-uses the exact same zero-leak `provision.yml` dispatch and passes existing `d1_database_id`
 * so no client data is ever lost.
 */
app.post('/api/client/request-update', async (c: AppContext) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    deployment_id?: string;
    update_token?: string;
  };

  const authHeader = c.req.header('Authorization') ?? '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const rawUpdateToken = (
    body.update_token ??
    c.req.header('X-Update-Token') ??
    bearerToken
  ).trim();
  const deploymentId = (body.deployment_id ?? '').trim();

  if (!deploymentId || !rawUpdateToken) {
    return c.json({ error: 'deployment_id and update_token are required.' }, 400);
  }

  const dep = await c.env.MASTER_DB.prepare(
    `SELECT d.id, d.buyer_id, d.domain_normalized, d.status, d.cf_account_id, d.client_d1_id,
            d.deployed_version, d.expires_at, d.update_token_hash,
            p.slug AS project_slug, p.bundle_version,
            b.role AS owner_role, b.account_mode AS owner_account_mode,
            b.allow_production_build AS owner_allow_production_build
     FROM deployments d
     JOIN catalog_projects p ON p.id = d.project_id
     LEFT JOIN buyers b ON b.id = d.buyer_id
     WHERE d.id = ?1
     LIMIT 1`
  )
    .bind(deploymentId)
    .first<{
      id: string;
      buyer_id: string;
      domain_normalized: string;
      status: string;
      cf_account_id: string | null;
      client_d1_id: string | null;
      deployed_version: string | null;
      expires_at: string | null;
      update_token_hash: string | null;
      project_slug: string;
      bundle_version: string;
      owner_role: 'buyer' | 'admin' | null;
      owner_account_mode: string | null;
      owner_allow_production_build: number | null;
    }>();

  if (!dep || !dep.update_token_hash) {
    return c.json({ error: 'Invalid deployment update credentials.' }, 401);
  }

  const providedHash = await sha256Hex(rawUpdateToken);
  if (!timingSafeEqual(providedHash, dep.update_token_hash)) {
    return c.json({ error: 'Update token verification failed.' }, 403);
  }

  if (
    !canRunProductionBuild({
      role: dep.owner_role ?? 'buyer',
      account_mode: dep.owner_account_mode,
      allow_production_build: dep.owner_allow_production_build,
    })
  ) {
    return c.json(
      {
        error:
          'Demo account is sandboxed. An administrator must enable Production Build Access to trigger production updates.',
      },
      403
    );
  }

  if (!dep.cf_account_id) {
    return c.json({ error: 'Deployment is not provisioned yet.' }, 409);
  }

  if (dep.status === 'updating' || dep.status === 'provisioning') {
    return c.json({ ok: true, status: dep.status, message: 'Update is already in progress.' }, 202);
  }

  if (dep.status !== 'live') {
    return c.json({ error: `Updates require an active deployment (current status: ${dep.status}).` }, 403);
  }

  if (dep.expires_at && Date.now() > Date.parse(dep.expires_at)) {
    return c.json({ error: 'Subscription expired. Renew before applying updates.' }, 403);
  }

  if (!isUpgradeAvailable(dep.deployed_version, dep.bundle_version)) {
    return c.json({
      ok: true,
      deployment_id: dep.id,
      status: 'live',
      already_up_to_date: true,
      current_version: dep.deployed_version,
      latest_version: dep.bundle_version,
    });
  }

  try {
    const dispatched = await dispatchDeploymentJob(
      c,
      dep.id,
      `Client-initiated update (${dep.deployed_version ?? 'unknown'} -> v${dep.bundle_version})`,
      {
        targetStatus: 'updating',
        d1DatabaseId: dep.client_d1_id,
      }
    );

    return c.json({
      ok: true,
      deployment_id: dep.id,
      status: dispatched.status,
      target_version: dep.bundle_version,
      d1_database_id: dep.client_d1_id,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Provisioning dispatch aborted.';
    return c.json({ ok: false, error: message }, 400);
  }
});

// POST /api/orders — Create payment-gated order (or instant production-level demo build when granted) & initiate TakaPulse checkout
app.post('/api/orders', verifyBuyerAuth, async (c: AppContext) => {
  const user = c.get('user')!;
  const body = (await c.req.json().catch(() => ({}))) as {
    project_id?: string;
    product_release_id?: string | null;
    release_id?: string | null;
    domain?: string;
    use_preview_subdomain?: boolean;
    preview_slug?: string;
    payment_mode?: 'takapulse' | 'manual';
  };

  if (!canRunProductionBuild(user)) {
    return c.json(
      {
        error:
          'This demo account is sandboxed and cannot trigger production builds. Ask an administrator to enable Production Build Access or switch the account to Production.',
      },
      403
    );
  }

  if (!body.project_id || typeof body.project_id !== 'string') {
    return c.json({ error: 'project_id is required.' }, 400);
  }

  const project = await c.env.MASTER_DB.prepare(
    `SELECT id, name, capacity_weight, price_bdt, billing_days, domain_mode, bundle_version, is_active
     FROM catalog_projects WHERE id = ?1 AND is_active = 1 LIMIT 1`
  )
    .bind(body.project_id)
    .first<{
      id: string;
      name: string;
      capacity_weight: CapacityWeight;
      price_bdt: number;
      billing_days: number | null;
      domain_mode: DomainMode | null;
      bundle_version: string;
      is_active: number;
    }>();

  if (!project) {
    return c.json({ error: 'Selected catalog project is unavailable.' }, 404);
  }

  // Authoritative server-side version/price resolution from product_releases
  const requestedReleaseId = (body.product_release_id ?? body.release_id ?? '').trim() || null;
  let selectedReleaseId: string | null = null;
  let selectedReleaseTag: string | null = null;
  let selectedVersionLabel: string | null = null;
  let effectiveAmountBdt = project.price_bdt;

  if (requestedReleaseId) {
    const rel = await c.env.MASTER_DB.prepare(
      `SELECT id, version_label, release_tag, price_bdt, is_active
       FROM product_releases
       WHERE id = ?1 AND product_id = ?2
       LIMIT 1`
    )
      .bind(requestedReleaseId, project.id)
      .first<{
        id: string;
        version_label: string;
        release_tag: string;
        price_bdt: number;
        is_active: number;
      }>();

    if (!rel || rel.is_active !== 1) {
      return c.json({ error: 'Selected release version is unavailable.' }, 400);
    }
    selectedReleaseId = rel.id;
    selectedReleaseTag = rel.release_tag;
    selectedVersionLabel = rel.version_label;
    effectiveAmountBdt = Math.max(0, Math.round(Number(rel.price_bdt) || 0));
  } else {
    const defaultRel = await c.env.MASTER_DB.prepare(
      `SELECT id, version_label, release_tag, price_bdt
       FROM product_releases
       WHERE product_id = ?1 AND is_active = 1
       ORDER BY is_latest DESC, created_at DESC
       LIMIT 1`
    )
      .bind(project.id)
      .first<{
        id: string;
        version_label: string;
        release_tag: string;
        price_bdt: number;
      }>()
      .catch(() => null);

    if (defaultRel) {
      selectedReleaseId = defaultRel.id;
      selectedReleaseTag = defaultRel.release_tag;
      selectedVersionLabel = defaultRel.version_label;
      effectiveAmountBdt = Math.max(0, Math.round(Number(defaultRel.price_bdt) || 0));
    }
  }

  const projectDomainMode: DomainMode =
    project.domain_mode === 'free_subdomain' ? 'free_subdomain' : 'custom_domain';
  const deploymentId = newId('dep');
  const usePreview = projectDomainMode === 'custom_domain' && Boolean(body.use_preview_subdomain);

  // Enforce custom domain / subdomain deployment permission on demo accounts
  if (!usePreview && projectDomainMode === 'custom_domain' && !canDeployCustomDomain(user)) {
    return c.json(
      {
        error:
          'Custom domain deployment is disabled for this demo account. Ask an administrator to enable Custom Domain / Subdomain Deployment.',
      },
      403
    );
  }

  let targetDomain = '';

  if (projectDomainMode === 'free_subdomain') {
    targetDomain = `pending-${deploymentId.slice(4)}`;
  } else if (usePreview) {
    const activeResellerDomain = await pickActiveManagedDomainForPurpose(c.env, 'reseller').catch(() => null);
    const activeRoot = activeResellerDomain?.domain_name || DEFAULT_MANAGED_ROOT_DOMAIN;
    const slugCheck = normalizePreviewSlug(body.preview_slug ?? body.domain ?? '', activeRoot);
    if (!slugCheck.valid) {
      return c.json({ error: slugCheck.error }, 400);
    }
    targetDomain = slugCheck.fullDomain;
  } else {
    const protectedRoots = await getProtectedManagedRootNames(c.env);
    const domainCheck = validateHostAgainstProtectedRoots(body.domain ?? '', protectedRoots);
    if (!domainCheck.valid) {
      return c.json({ error: domainCheck.error ?? ROOT_DOMAIN_BLOCKED_ERROR }, 400);
    }
    targetDomain = domainCheck.normalized;
  }

  if (projectDomainMode !== 'free_subdomain') {
    const existingDomain = await c.env.MASTER_DB.prepare(
      `SELECT id, status FROM deployments
       WHERE domain_normalized = ?1 AND status NOT IN ('cancelled_ns_expired') LIMIT 1`
    )
      .bind(targetDomain)
      .first<{ id: string; status: string }>();

    if (existingDomain) {
      return c.json({ error: 'This domain already has an active or pending order.' }, 409);
    }
  }

  // Production-Level Demo Grant: demo accounts with allow_production_build can run real
  // production builds & D1/subdomain provisioning immediately without requiring a paid plan switch.
  const isProdEnabledDemoGrant = isDemoAccount(user) && normalizeFlag(user.allow_production_build);
  const billedAmountBdt = isProdEnabledDemoGrant ? 0 : effectiveAmountBdt;

  const r2Prefix = makeR2Prefix(deploymentId);
  const ts = nowIso();
  const provider: 'takapulse' | 'manual' =
    isProdEnabledDemoGrant || body.payment_mode === 'manual' ? 'manual' : 'takapulse';

  let gatewayInvoiceId: string | null = null;
  let gatewayCheckoutUrl: string | null = null;

  const tpConfig =
    !isProdEnabledDemoGrant && provider === 'takapulse'
      ? await resolveTakaPulseRuntimeConfig(c.env)
      : null;
  if (
    !isProdEnabledDemoGrant &&
    provider === 'takapulse' &&
    tpConfig?.enabled &&
    tpConfig.baseUrl &&
    tpConfig.brandKey
  ) {
    const panelOrigin = await resolveRequestOrigin(c);
    const checkout = await createTakaPulseCheckout({
      gatewayUrl: tpConfig.baseUrl,
      apiKey: tpConfig.brandKey,
      orderId: deploymentId,
      amountBdt: billedAmountBdt,
      domain: targetDomain,
      packageName: selectedVersionLabel ? `${project.name} (${selectedVersionLabel})` : project.name,
      customerName: user.email.split('@')[0] ?? 'Customer',
      customerEmail: user.email,
      successUrl: `${panelOrigin}/orders?paid=${encodeURIComponent(deploymentId)}`,
      cancelUrl: `${panelOrigin}/orders?cancelled=${encodeURIComponent(deploymentId)}`,
      webhookUrl: `${panelOrigin}/api/webhooks/takapulse`,
    });

    if (checkout.ok && checkout.checkout_url) {
      gatewayInvoiceId = checkout.invoice_id ?? null;
      gatewayCheckoutUrl = checkout.checkout_url;
    }
  }

  // NOTE: cf_account_id and cf_zone_id remain NULL until payment is verified (or demo production grant allocates below)
  await c.env.MASTER_DB.prepare(
    `INSERT INTO deployments (
       id, buyer_id, project_id, cf_account_id, domain, domain_normalized, domain_mode,
       buyer_domain, workers_dev, is_preview_subdomain,
       capacity_weight, r2_prefix, amount_bdt, product_release_id, release_tag, version_label,
       payment_provider, gateway_invoice_id, gateway_checkout_url, status, created_at, updated_at
     ) VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7, 1, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, 'awaiting_payment', ?18, ?18)`
  )
    .bind(
      deploymentId,
      user.id,
      project.id,
      targetDomain,
      targetDomain,
      projectDomainMode,
      projectDomainMode === 'custom_domain' && !usePreview ? targetDomain : null,
      usePreview ? 1 : 0,
      project.capacity_weight,
      r2Prefix,
      billedAmountBdt,
      selectedReleaseId,
      selectedReleaseTag,
      selectedVersionLabel,
      provider,
      gatewayInvoiceId,
      gatewayCheckoutUrl,
      ts
    )
    .run();

  await writeLog(
    c,
    deploymentId,
    isProdEnabledDemoGrant ? 'success' : 'info',
    'order',
    isProdEnabledDemoGrant
      ? `Production-enabled demo order created (${projectDomainMode}) for ${targetDomain}${selectedVersionLabel ? ` [${selectedVersionLabel}]` : ''}. Auto-provisioning unlocked without paid plan switch.`
      : gatewayCheckoutUrl
        ? `Order created (${projectDomainMode}) for ${targetDomain}${selectedVersionLabel ? ` [${selectedVersionLabel}]` : ''}${usePreview ? ' (preview subdomain)' : ''}. TakaPulse invoice ${gatewayInvoiceId} generated.`
        : `Order created (${projectDomainMode}) for ${targetDomain}${selectedVersionLabel ? ` [${selectedVersionLabel}]` : ''}${usePreview ? ' (preview subdomain)' : ''}. Payment required before allocation.`,
    {
      project_id: project.id,
      product_release_id: selectedReleaseId,
      release_tag: selectedReleaseTag,
      domain_mode: projectDomainMode,
      payment_provider: provider,
      gateway_invoice_id: gatewayInvoiceId,
      demo_prod_grant: isProdEnabledDemoGrant,
    }
  );

  dispatchOutgoingAdminAlert(c, {
    event: 'order.created',
    title: 'New Order Placed',
    message: `Order ${deploymentId} created for ${project.name} (${targetDomain}) — ${billedAmountBdt} BDT by ${user.email}.`,
    details: {
      order_id: deploymentId,
      user_email: user.email,
      product: project.name,
      domain: targetDomain,
      amount_bdt: billedAmountBdt,
    },
  });

  let finalStatus: string = 'awaiting_payment';
  let liveUrl: string | null = null;
  let workersDevUrl: string | null = null;
  let demoGrantAllocationError: string | null = null;

  if (isProdEnabledDemoGrant) {
    const grantTrxId = `DEMO_PROD_${deploymentId.slice(-8).toUpperCase()}`;
    const allocated = await allocateBestFitAndCreateZone(
      c,
      {
        id: deploymentId,
        domain_normalized: targetDomain,
        domain_mode: projectDomainMode,
        capacity_weight: project.capacity_weight,
        payment_trx_id: grantTrxId,
        billing_days: Math.max(7, Number(project.billing_days) || 30),
        bundle_version: project.bundle_version,
      },
      `demo_prod_grant:${user.id}`,
      'Production-Level Demo Grant',
      {
        allowDemoPool: true,
        preferDemoPool: true,
        bypassQuota: true,
        skipManagedDomainPurposeCheck: true,
      }
    );
    if (allocated.ok) {
      finalStatus = allocated.status;
      liveUrl = allocated.live_url;
      workersDevUrl = allocated.workers_dev_url;
    } else {
      demoGrantAllocationError = allocated.error;
    }
  }

  return c.json(
    {
      deployment: {
        id: deploymentId,
        domain: targetDomain,
        domain_mode: projectDomainMode,
        workers_dev: true,
        workers_dev_url: workersDevUrl,
        live_url: liveUrl,
        is_preview_subdomain: usePreview,
        project_id: project.id,
        project_name: project.name,
        amount_bdt: billedAmountBdt,
        product_release_id: selectedReleaseId,
        release_tag: selectedReleaseTag,
        version_label: selectedVersionLabel,
        payment_provider: provider,
        gateway_invoice_id: gatewayInvoiceId,
        gateway_checkout_url: gatewayCheckoutUrl,
        status: finalStatus,
      },
      demo_prod_grant: isProdEnabledDemoGrant,
      allocation_warning: demoGrantAllocationError,
      checkout_url: gatewayCheckoutUrl,
      invoice_id: gatewayInvoiceId,
    },
    201
  );
});

// POST /api/orders/:id/checkout — Generate or return TakaPulse hosted checkout link
app.post('/api/orders/:id/checkout', verifyBuyerAuth, async (c: AppContext) => {
  const user = c.get('user')!;
  const deploymentId = c.req.param('id') ?? '';
  if (!deploymentId) return c.json({ error: 'Deployment ID is required.' }, 400);

  const tpConfig = await resolveTakaPulseRuntimeConfig(c.env);
  if (!tpConfig.enabled) {
    return c.json({ error: 'TakaPulse payment gateway is currently disabled in Admin Settings.' }, 400);
  }
  if (!tpConfig.baseUrl || !tpConfig.brandKey) {
    return c.json({ error: 'TakaPulse App Base URL or Brand Key is not configured in Admin Settings.' }, 503);
  }

  const order = await c.env.MASTER_DB.prepare(
    `SELECT d.id, d.domain_normalized, d.amount_bdt, d.status, d.gateway_invoice_id,
            d.gateway_checkout_url, p.name AS project_name
     FROM deployments d
     JOIN catalog_projects p ON p.id = d.project_id
     WHERE d.id = ?1 AND d.buyer_id = ?2 LIMIT 1`
  )
    .bind(deploymentId, user.id)
    .first<{
      id: string;
      domain_normalized: string;
      amount_bdt: number;
      status: string;
      gateway_invoice_id: string | null;
      gateway_checkout_url: string | null;
      project_name: string;
    }>();

  if (!order) return c.json({ error: 'Order not found.' }, 404);
  if (order.status !== 'awaiting_payment') {
    return c.json({ error: `Order is already in status "${order.status}".` }, 409);
  }

  if (order.gateway_checkout_url) {
    return c.json({
      ok: true,
      invoice_id: order.gateway_invoice_id,
      checkout_url: order.gateway_checkout_url,
    });
  }

  const panelOrigin = await resolveRequestOrigin(c);
  const checkout = await createTakaPulseCheckout({
    gatewayUrl: tpConfig.baseUrl,
    apiKey: tpConfig.brandKey,
    orderId: order.id,
    amountBdt: order.amount_bdt,
    domain: order.domain_normalized,
    packageName: order.project_name,
    customerName: user.email.split('@')[0] ?? 'Customer',
    customerEmail: user.email,
    successUrl: `${panelOrigin}/dashboard?paid=${encodeURIComponent(order.id)}`,
    cancelUrl: `${panelOrigin}/dashboard?cancelled=${encodeURIComponent(order.id)}`,
    webhookUrl: `${panelOrigin}/api/webhooks/takapulse`,
  });

  if (!checkout.ok || !checkout.checkout_url) {
    return c.json({ error: checkout.error ?? 'Failed to initialize TakaPulse checkout.' }, 502);
  }

  await c.env.MASTER_DB.prepare(
    `UPDATE deployments
     SET payment_provider = 'takapulse', gateway_invoice_id = ?1, gateway_checkout_url = ?2, updated_at = ?3
     WHERE id = ?4 AND buyer_id = ?5`
  )
    .bind(checkout.invoice_id ?? null, checkout.checkout_url, nowIso(), order.id, user.id)
    .run();

  return c.json({
    ok: true,
    invoice_id: checkout.invoice_id,
    checkout_url: checkout.checkout_url,
  });
});

// POST /api/orders/:id/trxid — Buyer submits bKash / Nagad / Rocket TrxID
app.post('/api/orders/:id/trxid', verifyBuyerAuth, async (c: AppContext) => {
  const user = c.get('user')!;
  const deploymentId = c.req.param('id') ?? '';
  if (!deploymentId) return c.json({ error: 'Deployment ID is required.' }, 400);
  const body = (await c.req.json().catch(() => ({}))) as {
    payment_method?: string;
    payment_trx_id?: string;
    payment_sender?: string;
  };

  if (!isValidPaymentMethod(body.payment_method)) {
    return c.json({ error: 'Choose bkash, nagad, or rocket.' }, 400);
  }

  const trxCheck = validateTrxId(body.payment_trx_id ?? '');
  if (!trxCheck.valid) {
    return c.json({ error: trxCheck.error }, 400);
  }

  const sender = (body.payment_sender ?? '').trim().replace(/[^0-9+]/g, '').slice(0, 18);
  if (sender.length < 10) {
    return c.json({ error: 'Enter the mobile number used for payment.' }, 400);
  }

  const order = await c.env.MASTER_DB.prepare(
    `SELECT id, status FROM deployments WHERE id = ?1 AND buyer_id = ?2 LIMIT 1`
  )
    .bind(deploymentId, user.id)
    .first<{ id: string; status: string }>();

  if (!order) {
    return c.json({ error: 'Order not found.' }, 404);
  }

  if (order.status !== 'awaiting_payment' && order.status !== 'payment_submitted') {
    return c.json({ error: `Cannot submit payment while order is in status "${order.status}".` }, 409);
  }

  const duplicateTrx = await c.env.MASTER_DB.prepare(
    `SELECT id FROM deployments WHERE payment_trx_id = ?1 AND id != ?2 LIMIT 1`
  )
    .bind(trxCheck.normalized, deploymentId)
    .first<{ id: string }>();

  if (duplicateTrx) {
    return c.json({ error: 'This TrxID has already been submitted on another order.' }, 409);
  }

  await c.env.MASTER_DB.prepare(
    `UPDATE deployments
     SET payment_method = ?1, payment_trx_id = ?2, payment_sender = ?3,
         status = 'payment_submitted', updated_at = ?4
     WHERE id = ?5 AND buyer_id = ?6`
  )
    .bind(body.payment_method, trxCheck.normalized, sender, nowIso(), deploymentId, user.id)
    .run();

  await writeLog(c, deploymentId, 'info', 'payment', `Payment submitted via ${body.payment_method.toUpperCase()} (${trxCheck.normalized}). Awaiting admin verification.`);

  return c.json({ ok: true, status: 'payment_submitted', payment_trx_id: trxCheck.normalized });
});

async function handleListBuyerOrders(c: AppContext) {
  c.header('Cache-Control', 'no-store');
  const user = c.get('user')!;
  try {
    const rows = await c.env.MASTER_DB.prepare(
      `SELECT d.id, d.buyer_id, d.project_id, p.name AS project_name, p.renewal_bdt, p.billing_days,
              d.domain, d.domain_normalized, d.domain_mode, d.buyer_domain, d.workers_dev, d.workers_dev_url,
              d.is_preview_subdomain,
              d.amount_bdt, d.product_release_id, d.release_tag, d.version_label,
              d.payment_provider, d.gateway_invoice_id, d.gateway_checkout_url,
              d.payment_method, d.payment_sender, d.payment_trx_id, d.payment_verified_at, d.status,
              d.cf_nameservers_json, d.ns_verified_at, d.ns_deadline_at,
              d.ssl_status, d.ssl_last_checked_at, d.ssl_detail,
              d.branded_subdomain, d.cf_dns_record_id, d.managed_domain_id, d.subdomain_dns_status, d.subdomain_dns_error,
              d.deployed_version, d.live_url, d.admin_setup_url, d.admin_setup_used_at,
              d.expires_at, d.created_at, d.updated_at
       FROM deployments d
       JOIN catalog_projects p ON p.id = d.project_id
       WHERE d.buyer_id = ?1
       ORDER BY d.created_at DESC`
    )
      .bind(user.id)
      .all<Record<string, unknown>>();

    const deployments = rows.results.map((r: Record<string, unknown>) => ({
      ...r,
      workers_dev: r.workers_dev === 1,
      is_preview_subdomain: r.is_preview_subdomain === 1,
      cf_nameservers: parseJsonStringArray(r.cf_nameservers_json),
      // Never expose capacity_weight, Cloudflare account ID, R2 prefix, or job_token_hash to buyers.
    }));

    return c.json({ orders: deployments, deployments });
  } catch {
    return c.json({ orders: [], deployments: [] });
  }
}

// Strict authenticated buyer order/deployment listing routes (returns 401 if unauthenticated; scoped strictly to user.id)
app.get('/api/orders', verifyBuyerAuth, handleListBuyerOrders);
app.get('/api/deployments', verifyBuyerAuth, handleListBuyerOrders);
app.get('/api/buyer/deployments', verifyBuyerAuth, handleListBuyerOrders);

async function attachCustomDomainToDeployment(
  c: AppContext,
  deploymentId: string,
  rawDomain: string,
  actor: 'buyer' | 'admin',
  buyerId?: string
): Promise<Response> {
  const protectedRoots = await getProtectedManagedRootNames(c.env);
  const domainCheck = validateHostAgainstProtectedRoots(rawDomain, protectedRoots);
  if (!domainCheck.valid) {
    return c.json({ error: domainCheck.error ?? ROOT_DOMAIN_BLOCKED_ERROR }, 400);
  }

  const orderQuery = buyerId
    ? c.env.MASTER_DB.prepare(
        `SELECT id, domain_normalized, status, cf_account_id, payment_verified_at, workers_dev_url, client_worker_name, cf_dns_record_id, managed_domain_id, branded_subdomain
         FROM deployments WHERE id = ?1 AND buyer_id = ?2 LIMIT 1`
      ).bind(deploymentId, buyerId)
    : c.env.MASTER_DB.prepare(
        `SELECT id, domain_normalized, status, cf_account_id, payment_verified_at, workers_dev_url, client_worker_name, cf_dns_record_id, managed_domain_id, branded_subdomain
         FROM deployments WHERE id = ?1 LIMIT 1`
      ).bind(deploymentId);

  const order = await orderQuery.first<{
    id: string;
    domain_normalized: string;
    status: string;
    cf_account_id: string | null;
    payment_verified_at: string | null;
    workers_dev_url: string | null;
    client_worker_name: string | null;
    cf_dns_record_id: string | null;
    managed_domain_id: string | null;
    branded_subdomain: string | null;
  }>();

  if (!order) return c.json({ error: 'Order not found.' }, 404);

  const dup = await c.env.MASTER_DB.prepare(
    `SELECT id FROM deployments WHERE (domain_normalized = ?1 OR branded_subdomain = ?1) AND id != ?2 AND status != 'cancelled_ns_expired' LIMIT 1`
  )
    .bind(domainCheck.normalized, deploymentId)
    .first<{ id: string }>();
  if (dup) return c.json({ error: 'This domain is already connected to another order.' }, 409);

  // If the user attached a subdomain of a Managed Domains Pool root (e.g. myshop.jahid.host),
  // ONLY provision DNS immediately if this deployment ALREADY has a verified live build output URL.
  // Otherwise, reserve the target subdomain in D1 and let /api/internal/deploy-complete run remove-then-readd after build succeeds.
  if (domainCheck.matchedManagedRoot) {
    let orderCfAccountId: string | null = null;
    let orderCfToken: string | null = null;
    let orderAccountSubdomain: string | null = null;
    if (order.cf_account_id) {
      const cfAcctRow = await c.env.MASTER_DB.prepare(
        `SELECT cf_account_id, api_token_enc, account_subdomain FROM cf_accounts WHERE id = ?1 OR cf_account_id = ?1 LIMIT 1`
      )
        .bind(order.cf_account_id)
        .first<{ cf_account_id: string; api_token_enc: string; account_subdomain: string | null }>();
      if (cfAcctRow) {
        orderCfAccountId = cfAcctRow.cf_account_id;
        orderAccountSubdomain = cfAcctRow.account_subdomain;
        try {
          const encSecret = await resolveEncryptionSecret(c.env);
          orderCfToken = (await decryptToken(cfAcctRow.api_token_enc, encSecret)).trim() || null;
        } catch {
          orderCfToken = null;
        }
      }
    }

    const verifiedLiveOutputHost =
      order.status === 'live'
        ? await resolveVerifiedLiveOutputHostname({
            callbackUrls: [order.workers_dev_url],
            forbiddenHost: domainCheck.normalized,
            cfAccountId: orderCfAccountId,
            workerApiToken: orderCfToken,
            workerName: order.client_worker_name,
            fallbackAccountSubdomain: orderAccountSubdomain,
            allowSubdomainFallbackOnSuccess: true,
          })
        : null;

    if (verifiedLiveOutputHost) {
      const subRes = await provisionAutomatedBrandedSubdomain(c.env, {
        purpose: 'reseller',
        exactFqdn: domainCheck.normalized,
        targetUrlOrHost: verifiedLiveOutputHost,
        requireLiveOutputTarget: true,
        existingRecordId: order.cf_dns_record_id,
        workerAccountId: orderCfAccountId,
        workerApiToken: orderCfToken,
        workerName: order.client_worker_name || null,
        comment: `ZxStudio reseller subdomain (${deploymentId})`,
        excludeDeploymentId: deploymentId,
        skipPurposeCheck: true,
      });
      if (!subRes.ok || !subRes.fqdn) {
        return c.json(
          { error: subRes.error ?? 'Failed to provision subdomain under managed domain pool.' },
          400
        );
      }

      if (
        order.cf_dns_record_id &&
        order.branded_subdomain &&
        order.branded_subdomain !== subRes.fqdn
      ) {
        await cleanupAutomatedSubdomainDnsRecord(
          c.env,
          order.cf_dns_record_id,
          order.managed_domain_id,
          order.branded_subdomain
        );
      }

      const routeStatusNote =
        subRes.routing_mode === 'router_kv'
          ? `Synced to ROUTES_KV (${subRes.fqdn} -> https://${verifiedLiveOutputHost})`
          : subRes.warning
            ? `Subdomain ${subRes.fqdn} -> ${verifiedLiveOutputHost}. Warning: ${subRes.warning}`
            : `Subdomain ${subRes.fqdn} -> ${verifiedLiveOutputHost}`;

      const ts = nowIso();
      await c.env.MASTER_DB.prepare(
        `UPDATE deployments
         SET domain = ?1,
             domain_normalized = ?1,
             buyer_domain = ?1,
             branded_subdomain = ?1,
             cf_dns_record_id = ?2,
             managed_domain_id = ?3,
             subdomain_dns_status = ?4,
             subdomain_dns_error = ?5,
             ssl_detail = ?6,
             live_url = ?7,
             is_preview_subdomain = 0,
             updated_at = ?8
         WHERE id = ?9`
      )
        .bind(
          subRes.fqdn,
          subRes.record_id,
          subRes.managed_domain_id,
          subRes.dns_status,
          subRes.warning ?? null,
          routeStatusNote,
          `https://${subRes.fqdn}`,
          ts,
          deploymentId
        )
        .run();

      await writeLog(
        c,
        deploymentId,
        subRes.warning ? 'warn' : 'success',
        'dns',
        subRes.routing_mode === 'router_kv'
          ? `Synced to ROUTES_KV: ${subRes.fqdn} -> https://${verifiedLiveOutputHost} (${subRes.record_id}).`
          : subRes.warning
            ? `${actor === 'admin' ? 'Admin' : 'Reseller'} attached managed subdomain ${subRes.fqdn} -> ${verifiedLiveOutputHost} (record ${subRes.record_id}). Warning: ${subRes.warning}`
            : `${actor === 'admin' ? 'Admin' : 'Reseller'} attached managed subdomain ${subRes.fqdn} -> ${verifiedLiveOutputHost} (record ${subRes.record_id}, mode=${subRes.routing_mode ?? 'dns'}) with automatic Cloudflare SSL.`
      );

      return c.json({
        ok: true,
        domain: subRes.fqdn,
        branded_subdomain: subRes.fqdn,
        cf_dns_record_id: subRes.record_id,
        managed_domain_id: subRes.managed_domain_id,
        subdomain_dns_status: subRes.dns_status,
        routing_mode: subRes.routing_mode,
        route_status_message: routeStatusNote,
        warning: subRes.warning ?? undefined,
        status: order.status,
        nameservers: [],
        zone_id: null,
      });
    }

    // Build hasn't completed or no verified live output URL exists yet: reserve target subdomain only (defer DNS write)
    const reserved = await reserveBrandedSubdomainPlan(c.env, {
      purpose: 'reseller',
      exactFqdn: domainCheck.normalized,
      excludeDeploymentId: deploymentId,
    });
    if (!reserved.ok || !reserved.fqdn) {
      return c.json(
        { error: reserved.error ?? 'Failed to reserve subdomain under managed domain pool.' },
        400
      );
    }

    if (order.cf_dns_record_id && order.branded_subdomain && order.branded_subdomain !== reserved.fqdn) {
      await cleanupAutomatedSubdomainDnsRecord(
        c.env,
        order.cf_dns_record_id,
        order.managed_domain_id,
        order.branded_subdomain
      );
    }

    const ts = nowIso();
    await c.env.MASTER_DB.prepare(
      `UPDATE deployments
       SET domain = ?1,
           domain_normalized = ?1,
           buyer_domain = ?1,
           branded_subdomain = ?1,
           cf_dns_record_id = CASE WHEN branded_subdomain = ?1 THEN cf_dns_record_id ELSE NULL END,
           managed_domain_id = ?2,
           subdomain_dns_status = 'propagating',
           subdomain_dns_error = NULL,
           live_url = ?3,
           is_preview_subdomain = 0,
           updated_at = ?4
       WHERE id = ?5`
    )
      .bind(reserved.fqdn, reserved.managed_domain_id, `https://${reserved.fqdn}`, ts, deploymentId)
      .run();

    await writeLog(
      c,
      deploymentId,
      'info',
      'dns',
      `${actor === 'admin' ? 'Admin' : 'Reseller'} reserved managed subdomain ${reserved.fqdn}. Cloudflare DNS CNAME will be provisioned once the build succeeds and returns its live output URL.`
    );

    return c.json({
      ok: true,
      domain: reserved.fqdn,
      branded_subdomain: reserved.fqdn,
      cf_dns_record_id: order.branded_subdomain === reserved.fqdn ? order.cf_dns_record_id : null,
      managed_domain_id: reserved.managed_domain_id,
      subdomain_dns_status: 'propagating',
      status: order.status,
      nameservers: [],
      zone_id: null,
    });
  }

  let nameservers: string[] = [];
  let zoneId: string | null = null;
  let nextStatus = order.status;
  const deadlineHours = Math.min(72, Math.max(48, Number(c.env.NS_DEADLINE_HOURS ?? 72)));
  const deadlineAt = order.payment_verified_at ? addHoursIso(deadlineHours) : null;

  if (order.cf_account_id && order.payment_verified_at) {
    const account = await c.env.MASTER_DB.prepare(`SELECT * FROM cf_accounts WHERE id = ?1 LIMIT 1`)
      .bind(order.cf_account_id)
      .first<CfAccountRecord>();
    if (account) {
      try {
        const encKey = await resolveEncryptionSecret(c.env);
        const rawToken = await decryptToken(account.api_token_enc, encKey);
        const zone = await addCloudflareZone(rawToken, account.cf_account_id, domainCheck.normalized);
        zoneId = zone.zoneId;
        nameservers = zone.nameservers;
        nextStatus = 'awaiting_ns';
      } catch (err) {
        return c.json({ error: err instanceof Error ? err.message : 'Unable to prepare custom domain.' }, 502);
      }
    }
  }

  await c.env.MASTER_DB.prepare(
    `UPDATE deployments
     SET domain = ?1,
         domain_normalized = ?1,
         buyer_domain = ?1,
         is_preview_subdomain = 0,
         cf_zone_id = COALESCE(?2, cf_zone_id),
         cf_nameservers_json = CASE WHEN ?3 != '[]' THEN ?3 ELSE cf_nameservers_json END,
         ns_verified_at = NULL,
         ns_deadline_at = COALESCE(?4, ns_deadline_at),
         status = ?5,
         updated_at = ?6
     WHERE id = ?7`
  )
    .bind(
      domainCheck.normalized,
      zoneId,
      JSON.stringify(nameservers),
      deadlineAt,
      nextStatus,
      nowIso(),
      deploymentId
    )
    .run();

  await writeLog(
    c,
    deploymentId,
    'info',
    'dns',
    `${actor === 'admin' ? 'Admin' : 'Buyer'} added custom domain ${domainCheck.normalized}${zoneId ? ` (zone ${zoneId})` : ''}. Database & R2 media preserved.`
  );

  return c.json({
    ok: true,
    domain: domainCheck.normalized,
    buyer_domain: domainCheck.normalized,
    cf_zone_id: zoneId,
    status: nextStatus,
    nameservers,
    ns_deadline_at: deadlineAt,
  });
}

async function detachCustomDomainFromDeployment(
  c: AppContext,
  deploymentId: string,
  actor: 'buyer' | 'admin',
  buyerId?: string
): Promise<Response> {
  const orderQuery = buyerId
    ? c.env.MASTER_DB.prepare(
        `SELECT d.id, d.domain_normalized, d.buyer_domain, d.cf_zone_id, d.cf_account_id,
                d.workers_dev_url, d.branded_subdomain, d.status, a.api_token_enc
         FROM deployments d
         LEFT JOIN cf_accounts a ON a.id = d.cf_account_id
         WHERE d.id = ?1 AND d.buyer_id = ?2 LIMIT 1`
      ).bind(deploymentId, buyerId)
    : c.env.MASTER_DB.prepare(
        `SELECT d.id, d.domain_normalized, d.buyer_domain, d.cf_zone_id, d.cf_account_id,
                d.workers_dev_url, d.branded_subdomain, d.status, a.api_token_enc
         FROM deployments d
         LEFT JOIN cf_accounts a ON a.id = d.cf_account_id
         WHERE d.id = ?1 LIMIT 1`
      ).bind(deploymentId);

  const order = await orderQuery.first<{
    id: string;
    domain_normalized: string;
    buyer_domain: string | null;
    cf_zone_id: string | null;
    cf_account_id: string | null;
    workers_dev_url: string | null;
    branded_subdomain: string | null;
    status: string;
    api_token_enc: string | null;
  }>();

  if (!order) return c.json({ error: 'Order not found.' }, 404);
  if (!order.buyer_domain && !order.cf_zone_id) {
    return c.json({ error: 'No custom domain is currently attached to this deployment.' }, 400);
  }

  const removedDomain = order.buyer_domain ?? order.domain_normalized;
  const removedZoneId = order.cf_zone_id;

  if (removedZoneId && order.api_token_enc) {
    try {
      const encKey = await resolveEncryptionSecret(c.env);
      const rawToken = await decryptToken(order.api_token_enc, encKey);
      await deleteCloudflareZone(rawToken, removedZoneId);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Failed to delete Cloudflare DNS zone.' },
        502
      );
    }
  }

  const fallbackHost = order.branded_subdomain
    ? order.branded_subdomain
    : order.workers_dev_url
      ? getPublicSiteHost(order.workers_dev_url)
      : `detached-${order.id.slice(4)}`;
  const preserveSuspended = order.status === 'suspended' || order.status === 'suspended_expired';
  const nextStatus = preserveSuspended ? order.status : 'live';
  const nextLiveUrl = order.branded_subdomain
    ? `https://${order.branded_subdomain}`
    : (order.workers_dev_url ?? null);

  await c.env.MASTER_DB.prepare(
    `UPDATE deployments
     SET domain = ?1,
         domain_normalized = ?1,
         buyer_domain = NULL,
         cf_zone_id = NULL,
         cf_nameservers_json = '[]',
         ns_verified_at = NULL,
         ns_deadline_at = NULL,
         workers_dev = ?2,
         live_url = ?3,
         status = ?4,
         updated_at = ?5
     WHERE id = ?6`
  )
    .bind(
      fallbackHost,
      order.workers_dev_url ? 1 : 0,
      nextLiveUrl,
      nextStatus,
      nowIso(),
      deploymentId
    )
    .run();

  await writeLog(
    c,
    deploymentId,
    'warn',
    'dns',
    `${actor === 'admin' ? 'Admin' : 'Buyer'} removed custom domain ${removedDomain}${removedZoneId ? ` (DELETE /zones/${removedZoneId})` : ''}. Switched back to ${order.workers_dev_url ?? 'detached state'} without deleting database or R2 files.`
  );

  return c.json({
    ok: true,
    removed_domain: removedDomain,
    domain: fallbackHost,
    live_url: nextLiveUrl,
    status: nextStatus,
  });
}

// POST /api/buyer/deployments/:id/attach-domain & /api/orders/:id/attach-domain — Add or connect buyer's custom domain
async function handleBuyerAttachDomain(c: AppContext) {
  const user = c.get('user')!;
  if (!canDeployCustomDomain(user)) {
    return c.json(
      {
        error:
          'Custom domain deployment is restricted for sandboxed demo accounts. Ask an administrator to enable Custom Domain / Subdomain Deployment.',
      },
      403
    );
  }
  const deploymentId = c.req.param('id') ?? '';
  if (!deploymentId) return c.json({ error: 'Order ID is required.' }, 400);
  const body = (await c.req.json().catch(() => ({}))) as { domain?: string };
  return attachCustomDomainToDeployment(c, deploymentId, body.domain ?? '', 'buyer', user.id);
}
app.post('/api/buyer/deployments/:id/attach-domain', verifyBuyerAuth, handleBuyerAttachDomain);
app.post('/api/orders/:id/attach-domain', verifyBuyerAuth, handleBuyerAttachDomain);

// POST /api/buyer/deployments/:id/remove-domain & /api/orders/:id/remove-domain — Disconnect custom domain
async function handleBuyerRemoveDomain(c: AppContext) {
  const user = c.get('user')!;
  const deploymentId = c.req.param('id') ?? '';
  if (!deploymentId) return c.json({ error: 'Order ID is required.' }, 400);
  return detachCustomDomainFromDeployment(c, deploymentId, 'buyer', user.id);
}
app.post('/api/buyer/deployments/:id/remove-domain', verifyBuyerAuth, handleBuyerRemoveDomain);
app.post('/api/orders/:id/remove-domain', verifyBuyerAuth, handleBuyerRemoveDomain);

// ===========================================================================
// AUTOMATED CUSTOM DOMAIN & SSL CHECKER + LIVE RESOURCE METERING HELPERS
// ===========================================================================

function getDefaultQuotasForWeight(
  capacityWeight: number,
  periodType: 'daily' | 'monthly'
): { quota_requests: number; quota_bandwidth_mb: number; quota_topups: number } {
  const isDedicated = capacityWeight >= 100;
  const isMedium = capacityWeight >= 50 && capacityWeight < 100;
  if (periodType === 'daily') {
    if (isDedicated) return { quota_requests: 25000, quota_bandwidth_mb: 1024, quota_topups: 500 };
    if (isMedium) return { quota_requests: 10000, quota_bandwidth_mb: 512, quota_topups: 200 };
    return { quota_requests: 5000, quota_bandwidth_mb: 256, quota_topups: 100 };
  }
  if (isDedicated) return { quota_requests: 500000, quota_bandwidth_mb: 25600, quota_topups: 10000 };
  if (isMedium) return { quota_requests: 200000, quota_bandwidth_mb: 10240, quota_topups: 4000 };
  return { quota_requests: 100000, quota_bandwidth_mb: 5120, quota_topups: 2000 };
}

function getCurrentPeriodKeys(now = new Date()): { daily: string; monthly: string } {
  const iso = now.toISOString();
  return {
    daily: iso.slice(0, 10),
    monthly: iso.slice(0, 7),
  };
}

function computeAlertLevel(pct: number): 'normal' | 'warning' | 'critical' | 'limit_reached' {
  if (pct >= 100) return 'limit_reached';
  if (pct >= 90) return 'critical';
  if (pct >= 75) return 'warning';
  return 'normal';
}

function buildUsageBucket(
  periodKey: string,
  periodType: 'daily' | 'monthly',
  capacityWeight: number,
  row?: {
    api_requests: number;
    bandwidth_mb: number;
    topup_count: number;
    quota_requests: number;
    quota_bandwidth_mb: number;
    quota_topups: number;
    updated_at: string;
  } | null
) {
  const defaults = getDefaultQuotasForWeight(capacityWeight, periodType);
  const apiRequests = Math.max(0, Number(row?.api_requests ?? 0));
  const bandwidthMb = Math.max(0, Math.round(Number(row?.bandwidth_mb ?? 0) * 100) / 100);
  const topupCount = Math.max(0, Number(row?.topup_count ?? 0));
  const quotaRequests = Math.max(1, Number(row?.quota_requests ?? defaults.quota_requests));
  const quotaBandwidthMb = Math.max(1, Number(row?.quota_bandwidth_mb ?? defaults.quota_bandwidth_mb));
  const quotaTopups = Math.max(1, Number(row?.quota_topups ?? defaults.quota_topups));

  const apiRequestsPct = Math.min(100, Math.round((apiRequests / quotaRequests) * 100));
  const bandwidthPct = Math.min(100, Math.round((bandwidthMb / quotaBandwidthMb) * 100));
  const topupsPct = Math.min(100, Math.round((topupCount / quotaTopups) * 100));
  const overallPct = Math.max(apiRequestsPct, bandwidthPct, topupsPct);

  return {
    period_key: periodKey,
    period_type: periodType,
    api_requests: apiRequests,
    quota_requests: quotaRequests,
    api_requests_pct: apiRequestsPct,
    bandwidth_mb: bandwidthMb,
    quota_bandwidth_mb: quotaBandwidthMb,
    bandwidth_pct: bandwidthPct,
    topup_count: topupCount,
    quota_topups: quotaTopups,
    topups_pct: topupsPct,
    overall_pct: overallPct,
    alert_level: computeAlertLevel(overallPct),
    updated_at: row?.updated_at ?? nowIso(),
  };
}

async function incrementResellerUsage(
  db: D1DatabaseLike,
  deploymentId: string,
  capacityWeight: number,
  delta: { api_requests?: number; bandwidth_mb?: number; topup_count?: number }
) {
  const reqInc = Math.max(0, Math.floor(Number(delta.api_requests ?? 0)));
  const bwInc = Math.max(0, Number(delta.bandwidth_mb ?? 0));
  const topupInc = Math.max(0, Math.floor(Number(delta.topup_count ?? 0)));
  if (reqInc === 0 && bwInc === 0 && topupInc === 0) return;

  const periods = getCurrentPeriodKeys();
  const ts = nowIso();
  const dailyDefaults = getDefaultQuotasForWeight(capacityWeight, 'daily');
  const monthlyDefaults = getDefaultQuotasForWeight(capacityWeight, 'monthly');

  for (const [periodType, periodKey, defaults] of [
    ['daily', periods.daily, dailyDefaults] as const,
    ['monthly', periods.monthly, monthlyDefaults] as const,
  ]) {
    await db
      .prepare(
        `INSERT INTO reseller_usage_metrics (
           id, deployment_id, period_key, period_type,
           api_requests, bandwidth_mb, topup_count,
           quota_requests, quota_bandwidth_mb, quota_topups, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
         ON CONFLICT(deployment_id, period_key, period_type) DO UPDATE SET
           api_requests = reseller_usage_metrics.api_requests + excluded.api_requests,
           bandwidth_mb = ROUND(reseller_usage_metrics.bandwidth_mb + excluded.bandwidth_mb, 3),
           topup_count = reseller_usage_metrics.topup_count + excluded.topup_count,
           updated_at = excluded.updated_at`
      )
      .bind(
        newId('usg'),
        deploymentId,
        periodKey,
        periodType,
        reqInc,
        bwInc,
        topupInc,
        defaults.quota_requests,
        defaults.quota_bandwidth_mb,
        defaults.quota_topups,
        ts
      )
      .run();
  }
}

async function verifyDeploymentDomainAndSsl(
  c: AppContext,
  deploymentId: string,
  actor: 'buyer' | 'admin',
  buyerId?: string
) {
  await ensureSchema(c.env.MASTER_DB);

  const row = await c.env.MASTER_DB.prepare(
    `SELECT d.id, d.buyer_id, d.domain, d.domain_normalized, d.buyer_domain, d.domain_mode,
            d.workers_dev, d.workers_dev_url, d.is_preview_subdomain, d.status,
            d.cf_zone_id, d.cf_nameservers_json, d.ns_deadline_at, d.ns_verified_at,
            a.id AS pool_account_row_id, a.cf_account_id AS cloudflare_account_id, a.api_token_enc
     FROM deployments d
     LEFT JOIN cf_accounts a ON (a.id = d.cf_account_id OR a.cf_account_id = d.cf_account_id)
     WHERE d.id = ?1 LIMIT 1`
  )
    .bind(deploymentId)
    .first<{
      id: string;
      buyer_id: string;
      domain: string;
      domain_normalized: string;
      buyer_domain: string | null;
      domain_mode: string | null;
      workers_dev: number;
      workers_dev_url: string | null;
      is_preview_subdomain: number;
      status: string;
      cf_zone_id: string | null;
      cf_nameservers_json: string | null;
      ns_deadline_at: string | null;
      ns_verified_at: string | null;
      pool_account_row_id: string | null;
      cloudflare_account_id: string | null;
      api_token_enc: string | null;
    }>();

  if (!row) return c.json({ ok: false, error: 'Deployment not found.' }, 404);
  if (actor === 'buyer' && buyerId && row.buyer_id !== buyerId) {
    return c.json({ ok: false, error: 'Forbidden.' }, 403);
  }

  const ts = nowIso();
  const targetDomain = (row.buyer_domain || row.domain_normalized || row.domain || '').trim();
  const savedNs = (() => {
    try {
      const parsed = JSON.parse(row.cf_nameservers_json || '[]');
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  })();

  // Managed free *.workers.dev / preview address with no custom zone uses Cloudflare edge SSL automatically
  if (!row.cf_zone_id && (row.workers_dev === 1 || row.is_preview_subdomain === 1 || row.domain_mode === 'free_subdomain')) {
    const isLive = row.status === 'live' || row.status === 'updating';
    const badge = isLive ? 'Active & SSL Ready' : 'Checking...';
    const sslDbState = isLive ? 'active_ssl_ready' : 'checking';
    const detail = isLive
      ? `Managed Cloudflare address (${targetDomain}) is active with automatic edge HTTPS & SSL.`
      : `Managed Cloudflare address (${targetDomain}) is provisioning edge TLS certificate.`;

    await c.env.MASTER_DB.prepare(
      `UPDATE deployments
       SET ssl_status = ?1, ssl_last_checked_at = ?2, ssl_detail = ?3, updated_at = ?2
       WHERE id = ?4`
    )
      .bind(sslDbState, ts, detail, deploymentId)
      .run();

    return c.json({
      ok: true,
      deployment_id: deploymentId,
      domain: targetDomain,
      badge,
      state: isLive ? 'connected' : 'waiting',
      label: badge,
      zone_status: isLive ? 'active' : 'pending',
      ssl_status: isLive ? 'active' : 'initializing',
      nameservers: savedNs,
      detail,
      checked_at: ts,
    });
  }

  if (!row.cf_zone_id || !row.api_token_enc) {
    const detail =
      row.status === 'awaiting_payment' || row.status === 'payment_submitted'
        ? 'Complete payment verification first to generate Cloudflare Nameservers and SSL.'
        : 'Custom domain zone is not attached to a Cloudflare pool account yet. Connect or re-attach your domain.';
    const badge =
      row.status === 'awaiting_payment' || row.status === 'payment_submitted'
        ? 'Checking...'
        : 'CNAME/NS Error';

    return c.json({
      ok: true,
      deployment_id: deploymentId,
      domain: targetDomain,
      badge,
      state: badge === 'Checking...' ? 'waiting' : 'action_needed',
      label: badge,
      zone_status: 'unassigned',
      ssl_status: 'pending',
      nameservers: savedNs,
      detail,
      checked_at: ts,
    });
  }

  let rawToken: string;
  try {
    const encSecret = await resolveEncryptionSecret(c.env);
    rawToken = (await decryptToken(row.api_token_enc, encSecret)).trim();
  } catch (err) {
    return c.json(
      {
        ok: false,
        error: `Could not decrypt assigned Cloudflare account token: ${
          err instanceof Error ? err.message : 'decryption failed'
        }`,
      },
      500
    );
  }

  try {
    const check = await checkZoneDnsAndSslStatus(rawToken, row.cf_zone_id, targetDomain);
    const sslDbState =
      check.badge === 'Active & SSL Ready'
        ? 'active_ssl_ready'
        : check.badge === 'Checking...'
          ? 'checking'
          : 'cname_ns_error';
    const healthState =
      check.badge === 'Active & SSL Ready'
        ? 'connected'
        : check.badge === 'Checking...'
          ? 'waiting'
          : 'action_needed';

    await c.env.MASTER_DB.prepare(
      `UPDATE deployments
       SET ssl_status = ?1,
           ssl_last_checked_at = ?2,
           ssl_detail = ?3,
           cf_nameservers_json = CASE WHEN ?4 != '[]' THEN ?4 ELSE cf_nameservers_json END,
           ns_verified_at = CASE WHEN ?5 = 1 THEN COALESCE(ns_verified_at, ?2) ELSE ns_verified_at END,
           updated_at = ?2
       WHERE id = ?6`
    )
      .bind(
        sslDbState,
        ts,
        check.detail.slice(0, 500),
        JSON.stringify(check.nameservers.length > 0 ? check.nameservers : savedNs),
        check.zoneActive ? 1 : 0,
        deploymentId
      )
      .run();

    return c.json({
      ok: true,
      deployment_id: deploymentId,
      domain: targetDomain,
      badge: check.badge,
      state: healthState,
      label: check.badge,
      zone_status: check.zoneStatus,
      ssl_status: check.sslStatus,
      nameservers: check.nameservers.length > 0 ? check.nameservers : savedNs,
      resolved_ns: check.resolvedNs,
      detail: check.detail,
      checked_at: ts,
    });
  } catch (err) {
    const detail = `Cloudflare DNS/SSL check failed: ${
      err instanceof Error ? err.message : 'Unable to reach Cloudflare API'
    }`;
    await c.env.MASTER_DB.prepare(
      `UPDATE deployments SET ssl_status = 'cname_ns_error', ssl_last_checked_at = ?1, ssl_detail = ?2, updated_at = ?1 WHERE id = ?3`
    )
      .bind(ts, detail.slice(0, 500), deploymentId)
      .run();

    return c.json({
      ok: true,
      deployment_id: deploymentId,
      domain: targetDomain,
      badge: 'CNAME/NS Error',
      state: 'action_needed',
      label: 'CNAME/NS Error',
      zone_status: 'error',
      ssl_status: 'error',
      nameservers: savedNs,
      detail,
      checked_at: ts,
    });
  }
}

// POST /api/buyer/deployments/:id/check-domain-ssl & /api/orders/:id/check-domain-ssl
async function handleBuyerCheckDomainSsl(c: AppContext) {
  const user = c.get('user')!;
  if (!canAccessLiveApi(user)) {
    return c.json(
      {
        ok: false,
        error:
          'Live Cloudflare DNS/SSL checks are restricted for sandboxed demo accounts. Enable Live API Access in Admin Panel.',
      },
      403
    );
  }
  const deploymentId = (c.req.param('id') ?? '').trim();
  if (!deploymentId) return c.json({ ok: false, error: 'Order ID is required.' }, 400);
  return verifyDeploymentDomainAndSsl(c, deploymentId, 'buyer', user.id);
}
app.post('/api/buyer/deployments/:id/check-domain-ssl', verifyBuyerAuth, handleBuyerCheckDomainSsl);
app.post('/api/orders/:id/check-domain-ssl', verifyBuyerAuth, handleBuyerCheckDomainSsl);

// GET /api/buyer/usage & /api/reseller/usage — Live Daily & Monthly Resource Metering per Reseller Host
async function handleBuyerUsage(c: AppContext) {
  await ensureSchema(c.env.MASTER_DB);
  const user = c.get('user')!;
  const periods = getCurrentPeriodKeys();

  const deps = await c.env.MASTER_DB.prepare(
    `SELECT id, domain, capacity_weight FROM deployments WHERE buyer_id = ?1 ORDER BY created_at DESC`
  )
    .bind(user.id)
    .all<{ id: string; domain: string; capacity_weight: number }>();

  const metricsRows = await c.env.MASTER_DB.prepare(
    `SELECT m.deployment_id, m.period_key, m.period_type, m.api_requests, m.bandwidth_mb,
            m.topup_count, m.quota_requests, m.quota_bandwidth_mb, m.quota_topups, m.updated_at
     FROM reseller_usage_metrics m
     JOIN deployments d ON d.id = m.deployment_id
     WHERE d.buyer_id = ?1
       AND ((m.period_type = 'daily' AND m.period_key = ?2)
         OR (m.period_type = 'monthly' AND m.period_key = ?3))`
  )
    .bind(user.id, periods.daily, periods.monthly)
    .all<{
      deployment_id: string;
      period_key: string;
      period_type: 'daily' | 'monthly';
      api_requests: number;
      bandwidth_mb: number;
      topup_count: number;
      quota_requests: number;
      quota_bandwidth_mb: number;
      quota_topups: number;
      updated_at: string;
    }>();

  const dailyMap = new Map<string, (typeof metricsRows.results)[number]>();
  const monthlyMap = new Map<string, (typeof metricsRows.results)[number]>();
  for (const r of metricsRows.results) {
    if (r.period_type === 'daily') dailyMap.set(r.deployment_id, r);
    if (r.period_type === 'monthly') monthlyMap.set(r.deployment_id, r);
  }

  const usage = deps.results.map((dep) => ({
    deployment_id: dep.id,
    domain: dep.domain,
    daily: buildUsageBucket(periods.daily, 'daily', dep.capacity_weight || 20, dailyMap.get(dep.id)),
    monthly: buildUsageBucket(periods.monthly, 'monthly', dep.capacity_weight || 20, monthlyMap.get(dep.id)),
  }));

  return c.json({ ok: true, periods, usage });
}
app.get('/api/buyer/usage', verifyBuyerAuth, handleBuyerUsage);
app.get('/api/reseller/usage', verifyBuyerAuth, handleBuyerUsage);

// POST /api/internal/usage/record — Child reseller host reports API requests, bandwidth MB, or top-up counts
app.post('/api/internal/usage/record', async (c: AppContext) => {
  await ensureSchema(c.env.MASTER_DB);
  const body = (await c.req.json().catch(() => ({}))) as {
    deployment_id?: string;
    update_token?: string;
    api_requests?: number;
    bandwidth_mb?: number;
    topup_count?: number;
  };

  const deploymentId = (body.deployment_id ?? '').trim();
  if (!deploymentId) return c.json({ ok: false, error: 'deployment_id is required.' }, 400);

  const dep = await c.env.MASTER_DB.prepare(
    `SELECT id, capacity_weight, update_token_hash FROM deployments WHERE id = ?1 LIMIT 1`
  )
    .bind(deploymentId)
    .first<{ id: string; capacity_weight: number; update_token_hash: string | null }>();

  if (!dep) return c.json({ ok: false, error: 'Deployment not found.' }, 404);

  // Authenticate via either deployment update_token OR admin secret header
  const adminSecretHeader = (c.req.header('X-Admin-Secret') ?? '').trim();
  const isAdminSecretValid = Boolean(
    c.env.ADMIN_API_SECRET &&
      adminSecretHeader &&
      timingSafeEqual(adminSecretHeader, c.env.ADMIN_API_SECRET)
  );
  let tokenAuthorized = isAdminSecretValid;
  if (!tokenAuthorized && body.update_token && dep.update_token_hash) {
    const providedHash = await sha256Hex(body.update_token.trim());
    tokenAuthorized = timingSafeEqual(providedHash, dep.update_token_hash);
  }
  if (!tokenAuthorized) {
    return c.json({ ok: false, error: 'Unauthorized usage meter ingestion.' }, 401);
  }

  await incrementResellerUsage(c.env.MASTER_DB, dep.id, dep.capacity_weight || 20, {
    api_requests: body.api_requests ?? 0,
    bandwidth_mb: body.bandwidth_mb ?? 0,
    topup_count: body.topup_count ?? 0,
  });

  const periods = getCurrentPeriodKeys();
  const monthlyRow = await c.env.MASTER_DB.prepare(
    `SELECT api_requests, bandwidth_mb, topup_count, quota_requests, quota_bandwidth_mb, quota_topups, updated_at
     FROM reseller_usage_metrics
     WHERE deployment_id = ?1 AND period_type = 'monthly' AND period_key = ?2 LIMIT 1`
  )
    .bind(dep.id, periods.monthly)
    .first<{
      api_requests: number;
      bandwidth_mb: number;
      topup_count: number;
      quota_requests: number;
      quota_bandwidth_mb: number;
      quota_topups: number;
      updated_at: string;
    }>();

  return c.json({
    ok: true,
    deployment_id: dep.id,
    monthly: buildUsageBucket(periods.monthly, 'monthly', dep.capacity_weight || 20, monthlyRow),
  });
});

// POST /api/buyer/deployments/:id/request-update & /api/orders/:id/request-update — Authenticated buyer update trigger
async function handleBuyerRequestUpdate(c: AppContext) {
  const user = c.get('user')!;
  if (!canRunProductionBuild(user)) {
    return c.json(
      {
        ok: false,
        error:
          'This demo account is sandboxed and cannot trigger production builds or updates. Enable Production Build Access in Admin Panel.',
      },
      403
    );
  }
  const deploymentId = (c.req.param('id') ?? '').trim();
  if (!deploymentId) return c.json({ error: 'Order ID is required.' }, 400);

  const dep = await c.env.MASTER_DB.prepare(
    `SELECT d.id, d.status, d.cf_account_id, d.client_d1_id, d.deployed_version, d.expires_at,
            p.bundle_version
     FROM deployments d
     JOIN catalog_projects p ON p.id = d.project_id
     WHERE d.id = ?1 AND d.buyer_id = ?2
     LIMIT 1`
  )
    .bind(deploymentId, user.id)
    .first<{
      id: string;
      status: string;
      cf_account_id: string | null;
      client_d1_id: string | null;
      deployed_version: string | null;
      expires_at: string | null;
      bundle_version: string;
    }>();

  if (!dep) return c.json({ error: 'Order not found.' }, 404);
  if (!dep.cf_account_id) return c.json({ error: 'Deployment is not provisioned yet.' }, 409);
  if (dep.status === 'updating' || dep.status === 'provisioning') {
    return c.json({ ok: true, status: dep.status, message: 'Update is already in progress.' }, 202);
  }
  if (dep.status !== 'live') {
    return c.json({ error: `Updates require an active deployment (current status: ${dep.status}).` }, 403);
  }
  if (dep.expires_at && Date.now() > Date.parse(dep.expires_at)) {
    return c.json({ error: 'Subscription expired. Renew before applying updates.' }, 403);
  }
  if (!isUpgradeAvailable(dep.deployed_version, dep.bundle_version)) {
    return c.json({
      ok: true,
      deployment_id: dep.id,
      status: 'live',
      already_up_to_date: true,
      current_version: dep.deployed_version,
      latest_version: dep.bundle_version,
    });
  }

  try {
    const dispatched = await dispatchDeploymentJob(
      c,
      dep.id,
      `Buyer-initiated update (${dep.deployed_version ?? 'unknown'} -> v${dep.bundle_version})`,
      {
        targetStatus: 'updating',
        d1DatabaseId: dep.client_d1_id,
      }
    );

    return c.json({
      ok: true,
      deployment_id: dep.id,
      status: dispatched.status,
      target_version: dep.bundle_version,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Provisioning dispatch aborted.';
    return c.json({ ok: false, error: message }, 400);
  }
}
app.post('/api/buyer/deployments/:id/request-update', verifyBuyerAuth, handleBuyerRequestUpdate);
app.post('/api/orders/:id/request-update', verifyBuyerAuth, handleBuyerRequestUpdate);

// POST /api/buyer/deployments/:id/renew — Initiate 1-click TakaPulse renewal checkout
app.post('/api/buyer/deployments/:id/renew', verifyBuyerAuth, async (c: AppContext) => {
  const user = c.get('user')!;
  const deploymentId = c.req.param('id') ?? '';
  if (!deploymentId) return c.json({ error: 'Order ID is required.' }, 400);

  const tpConfig = await resolveTakaPulseRuntimeConfig(c.env);
  if (!tpConfig.enabled) {
    return c.json({ error: 'TakaPulse payment gateway is currently disabled in Admin Settings.' }, 400);
  }
  if (!tpConfig.baseUrl || !tpConfig.brandKey) {
    return c.json({ error: 'TakaPulse App Base URL or Brand Key is not configured in Admin Settings.' }, 503);
  }

  const order = await c.env.MASTER_DB.prepare(
    `SELECT d.id, d.domain_normalized, p.name AS project_name, p.renewal_bdt
     FROM deployments d
     JOIN catalog_projects p ON p.id = d.project_id
     WHERE d.id = ?1 AND d.buyer_id = ?2 LIMIT 1`
  )
    .bind(deploymentId, user.id)
    .first<{ id: string; domain_normalized: string; project_name: string; renewal_bdt: number }>();

  if (!order) return c.json({ error: 'Order not found.' }, 404);

  const panelOrigin = await resolveRequestOrigin(c);
  const checkout = await createTakaPulseCheckout({
    gatewayUrl: tpConfig.baseUrl,
    apiKey: tpConfig.brandKey,
    orderId: `${order.id}:renewal`,
    amountBdt: order.renewal_bdt,
    domain: order.domain_normalized,
    packageName: `${order.project_name} Renewal`,
    customerName: user.email.split('@')[0] ?? 'Customer',
    customerEmail: user.email,
    successUrl: `${panelOrigin}/orders?renewed=${encodeURIComponent(order.id)}`,
    cancelUrl: `${panelOrigin}/orders`,
    webhookUrl: `${panelOrigin}/api/webhooks/takapulse`,
  });

  if (!checkout.ok || !checkout.checkout_url) {
    return c.json({ error: checkout.error ?? 'Failed to start renewal checkout.' }, 502);
  }

  return c.json({
    ok: true,
    invoice_id: checkout.invoice_id,
    checkout_url: checkout.checkout_url,
    renewal_bdt: order.renewal_bdt,
  });
});

// POST /api/buyer/deployments/:id/force-sync-kv & /api/orders/:id/force-sync-kv — 1-click buyer KV route sync
async function handleBuyerForceSyncKv(c: AppContext) {
  const user = c.get('user')!;
  if (!canAccessLiveApi(user)) {
    return c.json(
      {
        ok: false,
        error:
          'Live route sync and Cloudflare API calls are restricted for sandboxed demo accounts. Enable Live API Access in Admin Panel.',
      },
      403
    );
  }
  const deploymentId = (c.req.param('id') ?? '').trim();
  if (!deploymentId) return c.json({ error: 'Order ID is required.' }, 400);

  const owned = await c.env.MASTER_DB.prepare(
    `SELECT id FROM deployments WHERE id = ?1 AND buyer_id = ?2 LIMIT 1`
  )
    .bind(deploymentId, user.id)
    .first<{ id: string }>();

  if (!owned) return c.json({ error: 'Order not found.' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as { workers_dev_url?: string };
  const result = await syncDeploymentFromGithubOrFallback(c.env, deploymentId, {
    pollUntilComplete: false,
    overrideWorkersDevUrl: body.workers_dev_url ?? null,
  });

  if (!result.ok) {
    return c.json(result, result.status as 400 | 404 | 409 | 500);
  }
  return c.json(result);
}

app.post('/api/buyer/deployments/:id/force-sync-kv', verifyBuyerAuth, handleBuyerForceSyncKv);
app.post('/api/orders/:id/force-sync-kv', verifyBuyerAuth, handleBuyerForceSyncKv);

// GET /api/buyer/deployments/:id/dns-health — Human-friendly domain connection status (zero infra jargon)
app.get('/api/buyer/deployments/:id/dns-health', verifyBuyerAuth, async (c: AppContext) => {
  const user = c.get('user')!;
  const deploymentId = c.req.param('id') ?? '';
  const order = await c.env.MASTER_DB.prepare(
    `SELECT id, domain_normalized, status, is_preview_subdomain, ns_deadline_at
     FROM deployments WHERE id = ?1 AND buyer_id = ?2 LIMIT 1`
  )
    .bind(deploymentId, user.id)
    .first<{
      id: string;
      domain_normalized: string;
      status: string;
      is_preview_subdomain: number;
      ns_deadline_at: string | null;
    }>();

  if (!order) return c.json({ error: 'Order not found.' }, 404);

  const checkedAt = nowIso();
  if (order.status === 'live') {
    return c.json({
      state: 'connected',
      label: 'Connected & Live',
      detail: `${order.domain_normalized} is reachable with active HTTPS & SSL protection.`,
      checkedAt,
    });
  }
  if (
    order.status === 'suspended_expired' ||
    order.status === 'suspended' ||
    order.status === 'cancelled_ns_expired' ||
    order.status === 'failed' ||
    (order.status === 'awaiting_ns' && order.ns_deadline_at && Date.parse(order.ns_deadline_at) <= Date.now())
  ) {
    return c.json({
      state: 'action_needed',
      label: 'Action Needed',
      detail: 'Your site needs attention (renewal or domain setup) before live traffic resumes.',
      checkedAt,
    });
  }

  return c.json({
    state: 'waiting',
    label: 'Waiting for Domain Connection',
    detail: 'Update your two assigned Nameservers at your registrar. Propagation usually finishes in 15–60 minutes.',
    checkedAt,
  });
});

// GET & POST /api/buyer/tickets — Lightweight order-linked buyer support requests
app.get('/api/buyer/tickets', verifyBuyerAuth, async (c: AppContext) => {
  const user = c.get('user')!;
  const rows = await c.env.MASTER_DB.prepare(
    `SELECT t.id, t.deployment_id, d.domain, t.buyer_id, t.subject, t.message, t.status, t.created_at
     FROM support_tickets t
     JOIN deployments d ON d.id = t.deployment_id
     WHERE t.buyer_id = ?1
     ORDER BY t.created_at DESC
     LIMIT 50`
  )
    .bind(user.id)
    .all<Record<string, unknown>>();

  return c.json({ tickets: rows.results });
});

app.post('/api/buyer/tickets', verifyBuyerAuth, async (c: AppContext) => {
  const user = c.get('user')!;
  const body = (await c.req.json().catch(() => ({}))) as {
    deployment_id?: string;
    subject?: string;
    message?: string;
  };
  const deploymentId = (body.deployment_id ?? '').trim();
  const subject = (body.subject ?? '').trim();
  const message = (body.message ?? '').trim();

  if (!deploymentId) return c.json({ error: 'Order ID is required.' }, 400);
  if (subject.length < 3 || subject.length > 120) {
    return c.json({ error: 'Subject must be 3 to 120 characters.' }, 400);
  }
  if (message.length < 10 || message.length > 1000) {
    return c.json({ error: 'Message must be 10 to 1,000 characters.' }, 400);
  }

  const owned = await c.env.MASTER_DB.prepare(
    `SELECT id, domain FROM deployments WHERE id = ?1 AND buyer_id = ?2 LIMIT 1`
  )
    .bind(deploymentId, user.id)
    .first<{ id: string; domain: string }>();

  if (!owned) return c.json({ error: 'Order not found.' }, 404);

  const ticketId = newId('tkt');
  const ts = nowIso();
  await c.env.MASTER_DB.prepare(
    `INSERT INTO support_tickets (id, deployment_id, buyer_id, subject, message, status, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, 'open', ?6)`
  )
    .bind(ticketId, owned.id, user.id, subject, message, ts)
    .run();

  return c.json(
    {
      ticket: {
        id: ticketId,
        deployment_id: owned.id,
        domain: owned.domain,
        buyer_id: user.id,
        subject,
        message,
        status: 'open',
        created_at: ts,
      },
    },
    201
  );
});

// ===========================================================================
// ADMIN APIs (Protected by verifyAdminAuth)
// ===========================================================================

// GET /api/admin/projects
app.get('/api/admin/projects', verifyAdminAuth, async (c: AppContext) => {
  await ensureCatalogThumbnailColumn(c.env.MASTER_DB);
  const [rows, releasesMap, productReleasesMap, demoRows] = await Promise.all([
    c.env.MASTER_DB.prepare(
      `SELECT * FROM catalog_projects ORDER BY capacity_weight DESC, created_at DESC`
    ).all<Record<string, unknown>>(),
    loadReleasesByProjectMap(c.env.MASTER_DB),
    loadProductReleasesByProjectMap(c.env.MASTER_DB, false),
    c.env.MASTER_DB.prepare(
      `SELECT project_id, branded_subdomain, managed_domain_id, subdomain_dns_status, subdomain_dns_error, updated_at
       FROM demo_deployments ORDER BY updated_at DESC`
    )
      .all<{
        project_id: string;
        branded_subdomain: string | null;
        managed_domain_id: string | null;
        subdomain_dns_status: SubdomainDnsStatus | null;
        subdomain_dns_error: string | null;
      }>()
      .catch(() => ({ results: [] })),
  ]);

  const latestDemoByProject = new Map<
    string,
    {
      branded_subdomain: string | null;
      managed_domain_id: string | null;
      subdomain_dns_status: SubdomainDnsStatus | null;
      subdomain_dns_error: string | null;
    }
  >();
  for (const d of demoRows.results) {
    if (d.project_id && !latestDemoByProject.has(d.project_id)) {
      latestDemoByProject.set(d.project_id, d);
    }
  }

  return c.json({
    projects: rows.results.map((r: Record<string, unknown>) => {
      const pid = String(r.id ?? '');
      const rels = releasesMap.get(pid) ?? [];
      const prodRels = productReleasesMap.get(pid) ?? [];
      const demoMeta = latestDemoByProject.get(pid);
      return {
        ...r,
        demo_branded_subdomain: demoMeta?.branded_subdomain ?? null,
        demo_managed_domain_id: demoMeta?.managed_domain_id ?? null,
        demo_dns_status: demoMeta?.subdomain_dns_status ?? null,
        demo_dns_error: demoMeta?.subdomain_dns_error ?? null,
        release_feed_url:
          typeof r.release_feed_url === 'string' ? safeHttpsUrl(r.release_feed_url) : null,
        thumbnail_url:
          typeof r.thumbnail_url === 'string' && isSafeBrandAssetUrl(r.thumbnail_url)
            ? r.thumbnail_url
            : null,
        is_active: r.is_active === 1,
        features: parseJsonStringArray(r.features_json),
        releases: rels,
        product_releases: prodRels,
      };
    }),
  });
});

// POST /api/admin/projects — Create catalog project template
app.post('/api/admin/projects', verifyAdminAuth, async (c: AppContext) => {
  await ensureCatalogThumbnailColumn(c.env.MASTER_DB);
  const body = (await c.req.json().catch(() => ({}))) as {
    slug?: string;
    name?: string;
    tagline?: string;
    description?: string;
    tier_name?: TierName;
    capacity_weight?: number;
    price_bdt?: number;
    renewal_bdt?: number;
    billing_days?: number;
    demo_url?: string | null;
    release_feed_url?: string | null;
    thumbnail_url?: string | null;
    github_repo?: string;
    github_workflow?: string;
    bundle_version?: string;
    domain_mode?: DomainMode;
    features?: string[];
    product_releases?: ProductReleaseInput[];
    is_active?: boolean;
  };

  if (!body.name || !body.slug || !body.github_repo) {
    return c.json({ error: 'name, slug, and github_repo are required.' }, 400);
  }
  if (!isValidWeight(body.capacity_weight)) {
    return c.json({ error: 'capacity_weight must be 20, 50, or 100.' }, 400);
  }
  if (body.domain_mode !== undefined && !isValidDomainMode(body.domain_mode)) {
    return c.json({ error: 'domain_mode must be custom_domain or free_subdomain.' }, 400);
  }

  const verifiedDemoUrl = body.demo_url ? safeHttpsUrl(body.demo_url) : null;
  if (body.demo_url && !verifiedDemoUrl) {
    return c.json({ error: 'demo_url must be a valid http(s) URL.' }, 400);
  }

  const verifiedFeedUrl =
    body.release_feed_url && body.release_feed_url.trim()
      ? isPublicReleaseFeedUrl(body.release_feed_url)
      : null;
  if (body.release_feed_url && body.release_feed_url.trim() && !verifiedFeedUrl) {
    return c.json({ error: 'release_feed_url must be a valid public http(s) URL.' }, 400);
  }

  let verifiedThumb: string | null = null;
  if (body.thumbnail_url && body.thumbnail_url.trim() !== '') {
    if (!isSafeBrandAssetUrl(body.thumbnail_url)) {
      return c.json({ error: 'Invalid thumbnail image URL.' }, 400);
    }
    verifiedThumb = body.thumbnail_url.trim();
  }

  const tierName: TierName =
    body.capacity_weight === 100 ? 'dedicated' : body.capacity_weight === 50 ? 'shared_medium' : 'shared_light';
  const domainMode: DomainMode = body.domain_mode ?? 'custom_domain';
  const cleanSlug = body.slug.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
  const activeResellerDomain = await pickActiveManagedDomainForPurpose(c.env, 'reseller').catch(() => null);
  const activeRoot = activeResellerDomain?.domain_name || DEFAULT_MANAGED_ROOT_DOMAIN;
  const autoDetails = buildAutoProductDetails({
    name: body.name,
    slug: cleanSlug,
    github_repo: body.github_repo,
    domain_mode: domainMode,
    root_domain: activeRoot,
  });
  const rawTagline = (body.tagline ?? '').trim();
  const finalTagline =
    rawTagline && rawTagline !== 'Managed edge web deployment' ? rawTagline : autoDetails.tagline;
  const rawDescription = (body.description ?? '').trim();
  const finalDescription =
    rawDescription && rawDescription !== LEGACY_GENERIC_PRODUCT_DESCRIPTION
      ? rawDescription
      : autoDetails.description;
  const finalFeatures =
    Array.isArray(body.features) && body.features.length > 0
      ? body.features.map((f) => String(f).trim()).filter(Boolean)
      : autoDetails.features;
  const id = newId('proj');
  const ts = nowIso();

  await c.env.MASTER_DB.prepare(
    `INSERT INTO catalog_projects (
       id, slug, name, tagline, description, tier_name, capacity_weight,
       price_bdt, renewal_bdt, billing_days, demo_url, release_feed_url, thumbnail_url, github_repo, github_workflow,
       github_ref, bundle_version, domain_mode, features_json, is_active, created_at, updated_at
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, 'main', ?16, ?17, ?18, ?19, ?20, ?20)`
  )
    .bind(
      id,
      cleanSlug,
      body.name.trim(),
      finalTagline,
      finalDescription,
      tierName,
      body.capacity_weight,
      Math.max(0, Math.round(body.price_bdt ?? 0)),
      Math.max(0, Math.round(body.renewal_bdt ?? 0)),
      Math.max(1, Math.round(body.billing_days ?? 30)),
      verifiedDemoUrl,
      verifiedFeedUrl,
      verifiedThumb,
      body.github_repo.trim(),
      (body.github_workflow ?? 'provision.yml').trim(),
      (body.bundle_version ?? '1.0.0').trim(),
      domainMode,
      JSON.stringify(finalFeatures),
      body.is_active === false ? 0 : 1,
      ts
    )
    .run();

  let savedProductReleases: Array<ReturnType<typeof mapProductReleaseDbRow>> = [];
  if (Array.isArray(body.product_releases)) {
    const syncRes = await syncProjectProductReleases(c.env.MASTER_DB, id, body.product_releases);
    if (!syncRes.ok) {
      return c.json({ error: syncRes.error ?? 'Invalid release version data.' }, 400);
    }
    savedProductReleases = syncRes.releases;
  }

  return c.json(
    {
      ok: true,
      id,
      tagline: finalTagline,
      description: finalDescription,
      features: finalFeatures,
      product_releases: savedProductReleases,
    },
    201
  );
});

// PATCH /api/admin/projects/:id — Update weight, pricing, demo link, thumbnail, description, features, repo, version, domain_mode, product_releases, or active state
app.patch('/api/admin/projects/:id', verifyAdminAuth, async (c: AppContext) => {
  await ensureCatalogThumbnailColumn(c.env.MASTER_DB);
  const id = c.req.param('id');
  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string;
    tagline?: string;
    description?: string;
    features?: string[];
    capacity_weight?: number;
    price_bdt?: number;
    renewal_bdt?: number;
    demo_url?: string | null;
    release_feed_url?: string | null;
    thumbnail_url?: string | null;
    github_repo?: string;
    github_workflow?: string;
    bundle_version?: string;
    domain_mode?: DomainMode;
    release_notes_json?: string;
    product_releases?: ProductReleaseInput[];
    is_active?: boolean;
  };

  const existing = await c.env.MASTER_DB.prepare(
    `SELECT id, slug, name, tagline, description, features_json, domain_mode, github_repo,
            demo_url, release_feed_url, thumbnail_url
     FROM catalog_projects WHERE id = ?1`
  )
    .bind(id)
    .first<{
      id: string;
      slug: string;
      name: string;
      tagline: string;
      description: string;
      features_json: string;
      domain_mode: DomainMode | null;
      github_repo: string;
      demo_url: string | null;
      release_feed_url: string | null;
      thumbnail_url: string | null;
    }>();
  if (!existing) return c.json({ error: 'Project not found.' }, 404);

  if (body.capacity_weight !== undefined && !isValidWeight(body.capacity_weight)) {
    return c.json({ error: 'capacity_weight must be 20, 50, or 100.' }, 400);
  }
  if (body.domain_mode !== undefined && !isValidDomainMode(body.domain_mode)) {
    return c.json({ error: 'domain_mode must be custom_domain or free_subdomain.' }, 400);
  }

  let nextDemoUrl: string | null = existing.demo_url;
  if (body.demo_url !== undefined) {
    if (body.demo_url === null || body.demo_url.trim() === '') {
      nextDemoUrl = null;
    } else {
      const verified = safeHttpsUrl(body.demo_url);
      if (!verified) {
        return c.json({ error: 'demo_url must be a valid http(s) URL.' }, 400);
      }
      nextDemoUrl = verified;
    }
  }

  let nextReleaseFeedUrl: string | null = existing.release_feed_url;
  if (body.release_feed_url !== undefined) {
    if (body.release_feed_url === null || body.release_feed_url.trim() === '') {
      nextReleaseFeedUrl = null;
    } else {
      const verified = isPublicReleaseFeedUrl(body.release_feed_url);
      if (!verified) {
        return c.json({ error: 'release_feed_url must be a valid public http(s) URL.' }, 400);
      }
      nextReleaseFeedUrl = verified;
    }
  }

  let nextThumbUrl: string | null = existing.thumbnail_url;
  if (body.thumbnail_url !== undefined) {
    if (body.thumbnail_url === null || body.thumbnail_url.trim() === '') {
      nextThumbUrl = null;
    } else {
      if (!isSafeBrandAssetUrl(body.thumbnail_url)) {
        return c.json({ error: 'Invalid thumbnail image URL.' }, 400);
      }
      nextThumbUrl = body.thumbnail_url.trim();
    }
  }

  let syncedProductReleases: Array<ReturnType<typeof mapProductReleaseDbRow>> | undefined;
  if (Array.isArray(body.product_releases)) {
    const syncRes = await syncProjectProductReleases(
      c.env.MASTER_DB,
      existing.id,
      body.product_releases
    );
    if (!syncRes.ok) {
      return c.json({ error: syncRes.error ?? 'Invalid release version data.' }, 400);
    }
    syncedProductReleases = syncRes.releases;
  }

  const tierName =
    body.capacity_weight === 100
      ? 'dedicated'
      : body.capacity_weight === 50
        ? 'shared_medium'
        : body.capacity_weight === 20
          ? 'shared_light'
          : null;

  const activeResellerDomain = await pickActiveManagedDomainForPurpose(c.env, 'reseller').catch(() => null);
  const activeRoot = activeResellerDomain?.domain_name || DEFAULT_MANAGED_ROOT_DOMAIN;
  const effectiveName = (body.name ?? existing.name).trim();
  const effectiveRepo = (body.github_repo ?? existing.github_repo).trim();
  const effectiveDomainMode: DomainMode =
    (body.domain_mode ?? existing.domain_mode) === 'free_subdomain' ? 'free_subdomain' : 'custom_domain';
  const autoDetails = buildAutoProductDetails({
    name: effectiveName,
    slug: existing.slug,
    github_repo: effectiveRepo,
    domain_mode: effectiveDomainMode,
    root_domain: activeRoot,
  });

  const nextTagline: string | null =
    body.tagline !== undefined
      ? body.tagline.trim() && body.tagline.trim() !== 'Managed edge web deployment'
        ? body.tagline.trim()
        : autoDetails.tagline
      : null;

  const nextDescription: string | null =
    body.description !== undefined
      ? body.description.trim() && body.description.trim() !== LEGACY_GENERIC_PRODUCT_DESCRIPTION
        ? body.description.trim()
        : autoDetails.description
      : existing.description === LEGACY_GENERIC_PRODUCT_DESCRIPTION || !existing.description?.trim()
        ? autoDetails.description
        : null;

  const nextFeaturesJson: string | null =
    body.features !== undefined
      ? JSON.stringify(
          Array.isArray(body.features) && body.features.length > 0
            ? body.features.map((f) => String(f).trim()).filter(Boolean)
            : autoDetails.features
        )
      : null;

  await c.env.MASTER_DB.prepare(
    `UPDATE catalog_projects
     SET name = COALESCE(?1, name),
         tagline = COALESCE(?2, tagline),
         description = COALESCE(?18, description),
         features_json = COALESCE(?19, features_json),
         capacity_weight = COALESCE(?3, capacity_weight),
         tier_name = COALESCE(?4, tier_name),
         price_bdt = COALESCE(?5, price_bdt),
         renewal_bdt = COALESCE(?6, renewal_bdt),
         demo_url = ?7,
         release_feed_url = ?8,
         thumbnail_url = ?9,
         github_repo = COALESCE(?10, github_repo),
         github_workflow = COALESCE(?11, github_workflow),
         bundle_version = COALESCE(?12, bundle_version),
         domain_mode = COALESCE(?13, domain_mode),
         release_notes_json = COALESCE(?14, release_notes_json),
         is_active = COALESCE(?15, is_active),
         updated_at = ?16
     WHERE id = ?17`
  )
    .bind(
      body.name ?? null,
      nextTagline,
      body.capacity_weight ?? null,
      tierName,
      body.price_bdt !== undefined ? Math.max(0, Math.round(body.price_bdt)) : null,
      body.renewal_bdt !== undefined ? Math.max(0, Math.round(body.renewal_bdt)) : null,
      nextDemoUrl,
      nextReleaseFeedUrl,
      nextThumbUrl,
      body.github_repo ?? null,
      body.github_workflow ?? null,
      body.bundle_version ?? null,
      body.domain_mode ?? null,
      body.release_notes_json ?? null,
      body.is_active !== undefined ? (body.is_active ? 1 : 0) : null,
      nowIso(),
      id,
      nextDescription,
      nextFeaturesJson
    )
    .run();

  let flaggedUpdates = 0;
  if (body.bundle_version && body.bundle_version.trim()) {
    const targetVersion = body.bundle_version.trim().replace(/^v/i, '');
    const activeDeps = await c.env.MASTER_DB.prepare(
      `SELECT id, deployed_version
       FROM deployments
       WHERE project_id = ?1 AND status = 'live' AND deployed_version IS NOT NULL`
    )
      .bind(id)
      .all<{ id: string; deployed_version: string | null }>();

    const ts = nowIso();
    for (const dep of activeDeps.results) {
      if (isUpgradeAvailable(dep.deployed_version, targetVersion)) {
        await c.env.MASTER_DB.prepare(
          `UPDATE deployments SET update_available = 1, updated_at = ?1 WHERE id = ?2`
        )
          .bind(ts, dep.id)
          .run();
        flaggedUpdates++;
      }
    }
  }

  return c.json({
    ok: true,
    flagged_updates: flaggedUpdates,
    thumbnail_url: nextThumbUrl,
    tagline: nextTagline ?? existing.tagline,
    description: nextDescription ?? existing.description,
    features: parseJsonStringArray(nextFeaturesJson ?? existing.features_json),
    ...(syncedProductReleases !== undefined ? { product_releases: syncedProductReleases } : {}),
  });
});

// Dedicated Multi-Version Product Releases CRUD
app.get('/api/admin/projects/:id/releases', verifyAdminAuth, async (c: AppContext) => {
  await ensureSchema(c.env.MASTER_DB);
  const productId = (c.req.param('id') ?? '').trim();
  const rows = await c.env.MASTER_DB.prepare(
    `SELECT id, product_id, version_label, release_tag, price_bdt, changelog_short,
            is_latest, is_active, created_at, updated_at
     FROM product_releases
     WHERE product_id = ?1
     ORDER BY is_latest DESC, created_at DESC`
  )
    .bind(productId)
    .all<ProductReleaseDbRow>();
  return c.json({ product_releases: (rows.results ?? []).map(mapProductReleaseDbRow) });
});

app.post('/api/admin/projects/:id/releases', verifyAdminAuth, async (c: AppContext) => {
  await ensureSchema(c.env.MASTER_DB);
  const productId = (c.req.param('id') ?? '').trim();
  const body = (await c.req.json().catch(() => ({}))) as ProductReleaseInput;
  const versionLabel = (body.version_label ?? '').trim().slice(0, 100);
  const releaseTag = sanitizeReleaseTag(body.release_tag);
  if (!versionLabel || !releaseTag) {
    return c.json({ error: 'Valid version_label and release_tag are required.' }, 400);
  }
  const priceBdt = Math.max(0, Math.round(Number(body.price_bdt) || 0));
  const changelogShort = (body.changelog_short ?? '').trim().slice(0, 240);
  const isLatest = body.is_latest === true || body.is_latest === 1 ? 1 : 0;
  const isActive = body.is_active === false || body.is_active === 0 ? 0 : 1;
  const id = newId('prel');
  const ts = nowIso();

  if (isLatest === 1) {
    await c.env.MASTER_DB.prepare(
      `UPDATE product_releases SET is_latest = 0, updated_at = ?1 WHERE product_id = ?2`
    )
      .bind(ts, productId)
      .run();
  }

  await c.env.MASTER_DB.prepare(
    `INSERT INTO product_releases (
       id, product_id, version_label, release_tag, price_bdt, changelog_short,
       is_latest, is_active, created_at, updated_at
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)`
  )
    .bind(id, productId, versionLabel, releaseTag, priceBdt, changelogShort, isLatest, isActive, ts)
    .run();

  return c.json(
    {
      ok: true,
      release: {
        id,
        product_id: productId,
        version_label: versionLabel,
        release_tag: releaseTag,
        price_bdt: priceBdt,
        changelog_short: changelogShort,
        is_latest: isLatest === 1,
        is_active: isActive === 1,
        created_at: ts,
        updated_at: ts,
      },
    },
    201
  );
});

app.patch('/api/admin/projects/:id/releases/:releaseId', verifyAdminAuth, async (c: AppContext) => {
  await ensureSchema(c.env.MASTER_DB);
  const productId = (c.req.param('id') ?? '').trim();
  const releaseId = (c.req.param('releaseId') ?? '').trim();
  const body = (await c.req.json().catch(() => ({}))) as ProductReleaseInput;

  const existing = await c.env.MASTER_DB.prepare(
    `SELECT id FROM product_releases WHERE id = ?1 AND product_id = ?2 LIMIT 1`
  )
    .bind(releaseId, productId)
    .first<{ id: string }>();
  if (!existing) return c.json({ error: 'Release version not found.' }, 404);

  if (body.release_tag !== undefined && !sanitizeReleaseTag(body.release_tag)) {
    return c.json({ error: 'Invalid release_tag format.' }, 400);
  }

  const ts = nowIso();
  if (body.is_latest === true || body.is_latest === 1) {
    await c.env.MASTER_DB.prepare(
      `UPDATE product_releases SET is_latest = 0, updated_at = ?1 WHERE product_id = ?2`
    )
      .bind(ts, productId)
      .run();
  }

  await c.env.MASTER_DB.prepare(
    `UPDATE product_releases
     SET version_label = COALESCE(?1, version_label),
         release_tag = COALESCE(?2, release_tag),
         price_bdt = COALESCE(?3, price_bdt),
         changelog_short = COALESCE(?4, changelog_short),
         is_latest = COALESCE(?5, is_latest),
         is_active = COALESCE(?6, is_active),
         updated_at = ?7
     WHERE id = ?8 AND product_id = ?9`
  )
    .bind(
      body.version_label !== undefined ? body.version_label.trim().slice(0, 100) : null,
      body.release_tag !== undefined ? sanitizeReleaseTag(body.release_tag) : null,
      body.price_bdt !== undefined ? Math.max(0, Math.round(Number(body.price_bdt) || 0)) : null,
      body.changelog_short !== undefined ? body.changelog_short.trim().slice(0, 240) : null,
      body.is_latest !== undefined ? (body.is_latest === true || body.is_latest === 1 ? 1 : 0) : null,
      body.is_active !== undefined ? (body.is_active === false || body.is_active === 0 ? 0 : 1) : null,
      ts,
      releaseId,
      productId
    )
    .run();

  return c.json({ ok: true });
});

app.delete('/api/admin/projects/:id/releases/:releaseId', verifyAdminAuth, async (c: AppContext) => {
  await ensureSchema(c.env.MASTER_DB);
  const productId = (c.req.param('id') ?? '').trim();
  const releaseId = (c.req.param('releaseId') ?? '').trim();
  await c.env.MASTER_DB.prepare(
    `DELETE FROM product_releases WHERE id = ?1 AND product_id = ?2`
  )
    .bind(releaseId, productId)
    .run();
  return c.json({ ok: true, deleted_id: releaseId });
});

// DELETE /api/admin/projects/:id — Delete an unused catalog project
app.delete('/api/admin/projects/:id', verifyAdminAuth, async (c: AppContext) => {
  const id = (c.req.param('id') ?? '').trim();
  if (!id) return c.json({ error: 'Project ID is required.' }, 400);

  const inUse = await c.env.MASTER_DB.prepare(
    `SELECT COUNT(*) AS cnt FROM deployments WHERE project_id = ?1 AND status != 'cancelled_ns_expired'`
  )
    .bind(id)
    .first<{ cnt: number }>();

  if ((inUse?.cnt ?? 0) > 0) {
    return c.json({ error: 'Cannot delete package while active or pending orders reference it. Hide it instead.' }, 409);
  }

  // Clean up any orphaned Cloudflare DNS CNAME records for demo hosts belonging to this package
  try {
    const demoDnsRows = await c.env.MASTER_DB.prepare(
      `SELECT cf_dns_record_id, managed_domain_id, branded_subdomain FROM demo_deployments WHERE project_id = ?1 AND cf_dns_record_id IS NOT NULL`
    )
      .bind(id)
      .all<{
        cf_dns_record_id: string | null;
        managed_domain_id: string | null;
        branded_subdomain: string | null;
      }>();
    for (const row of demoDnsRows.results) {
      if (row.cf_dns_record_id) {
        await cleanupAutomatedSubdomainDnsRecord(
          c.env,
          row.cf_dns_record_id,
          row.managed_domain_id,
          row.branded_subdomain
        );
      }
    }
  } catch {
    // Non-fatal DNS cleanup attempt on project delete
  }

  await ensureReleasesTable(c.env.MASTER_DB);
  await c.env.MASTER_DB.prepare(`DELETE FROM demo_deployments WHERE project_id = ?1`).bind(id).run();
  await c.env.MASTER_DB.prepare(`DELETE FROM product_releases WHERE product_id = ?1`).bind(id).run();
  await c.env.MASTER_DB.prepare(`DELETE FROM releases WHERE project_id = ?1`).bind(id).run();
  await c.env.MASTER_DB.prepare(`DELETE FROM catalog_projects WHERE id = ?1`).bind(id).run();
  return c.json({ ok: true, deleted_id: id });
});

// POST /api/admin/projects/:id/thumbnail — Upload/replace package cover photo to R2 (or data-URI fallback) & persist in D1
app.post('/api/admin/projects/:id/thumbnail', verifyAdminAuth, async (c: AppContext) => {
  await ensureCatalogThumbnailColumn(c.env.MASTER_DB);
  const id = (c.req.param('id') ?? '').trim();
  if (!id) return c.json({ error: 'Project ID is required.' }, 400);

  const existing = await c.env.MASTER_DB.prepare(`SELECT id FROM catalog_projects WHERE id = ?1 LIMIT 1`)
    .bind(id)
    .first<{ id: string }>();
  if (!existing) return c.json({ error: 'Package not found in database.' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as { data_url?: string };
  const parsed = validateBrandUploadDataUrl(body.data_url ?? '', 1536 * 1024); // Up to 1.5 MB for package cover photos
  if (!parsed.ok) {
    return c.json({ error: parsed.error }, 400);
  }

  let savedUrl = (body.data_url ?? '').trim();
  const bucket = c.env.MASTER_R2 ?? c.env.R2;
  if (bucket?.put) {
    try {
      const rawPrefix = (c.env.R2_MEDIA_PREFIX ?? 'branding/').replace(/^\/+/, '');
      const prefix = rawPrefix.endsWith('/') ? rawPrefix : `${rawPrefix}/`;
      const safeProjectKey = id.replace(/[^a-z0-9_-]/gi, '').slice(0, 32) || 'pkg';
      const filename = `pkg_${safeProjectKey}_${Date.now()}_${newId('').slice(1)}.${parsed.ext}`;
      await bucket.put(`${prefix}${filename}`, parsed.bytes, {
        httpMetadata: {
          contentType: parsed.mime,
          cacheControl: 'public, max-age=3600',
        },
      });
      savedUrl = `/api/public/media/${filename}`;
    } catch {
      // Safe data-URI fallback if R2 binding fails at runtime
    }
  }

  await c.env.MASTER_DB.prepare(
    `UPDATE catalog_projects SET thumbnail_url = ?1, updated_at = ?2 WHERE id = ?3`
  )
    .bind(savedUrl, nowIso(), id)
    .run();

  return c.json({ ok: true, id, thumbnail_url: savedUrl }, 201);
});

// DELETE /api/admin/projects/:id/thumbnail — Remove package cover photo and revert to default preview
app.delete('/api/admin/projects/:id/thumbnail', verifyAdminAuth, async (c: AppContext) => {
  await ensureCatalogThumbnailColumn(c.env.MASTER_DB);
  const id = (c.req.param('id') ?? '').trim();
  if (!id) return c.json({ error: 'Project ID is required.' }, 400);

  await c.env.MASTER_DB.prepare(
    `UPDATE catalog_projects SET thumbnail_url = NULL, updated_at = ?1 WHERE id = ?2`
  )
    .bind(nowIso(), id)
    .run();

  return c.json({ ok: true, id, thumbnail_url: null });
});

// POST /api/admin/projects/:id/deploy-demo — Deploy or refresh live demo onto the Dedicated Demo Cloudflare Account (*.workers.dev)
app.post('/api/admin/projects/:id/deploy-demo', verifyAdminAuth, async (c: AppContext) => {
  try {
    if (!c.env.MASTER_DB) {
      return c.json(
        { ok: false, error: 'D1 database binding (DB / MASTER_DB) is not configured.' },
        500
      );
    }

    await ensureSchema(c.env.MASTER_DB);

    const projectId = (c.req.param('id') ?? '').trim();
    if (!projectId) {
      return c.json({ ok: false, error: 'Project ID is required.' }, 400);
    }

    const project = await c.env.MASTER_DB.prepare(
      `SELECT id, slug, name, github_repo, github_workflow, github_ref, bundle_version, demo_url
       FROM catalog_projects WHERE id = ?1 LIMIT 1`
    )
      .bind(projectId)
      .first<{
        id: string;
        slug: string;
        name: string;
        github_repo: string;
        github_workflow: string;
        github_ref: string;
        bundle_version: string;
        demo_url: string | null;
      }>();

    if (!project) {
      return c.json({ ok: false, error: 'Catalog package not found.' }, 404);
    }

    // Demo accounts have unlimited demo web builds (never blocked by capacity/'full' status)
    const demoAccount = await c.env.MASTER_DB.prepare(
      `SELECT * FROM cf_accounts
       WHERE COALESCE(purpose, 'production') = 'demo'
         AND status IN ('active', 'full')
       ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END ASC, updated_at DESC
       LIMIT 1`
    ).first<CfAccountRecord>();

    if (!demoAccount) {
      return c.json(
        {
          ok: false,
          error:
            'Missing Dedicated Demo Cloudflare Account. Open CF Pool Manager and mark an active account with "Use as Dedicated Demo Account" first.',
        },
        400
      );
    }

    // Auto-normalize legacy 'full' demo accounts back to 'active' since demo web builds are unlimited
    if (demoAccount.status === 'full') {
      await c.env.MASTER_DB.prepare(
        `UPDATE cf_accounts SET status = 'active', updated_at = ?1 WHERE id = ?2`
      )
        .bind(nowIso(), demoAccount.id)
        .run();
    }

    if (!project.github_repo || !project.github_repo.trim()) {
      return c.json(
        {
          ok: false,
          error: `Package "${project.name}" is missing a GitHub repository (owner/repo). Edit the package and select a repository first.`,
        },
        400
      );
    }

    const recordDemoCredentialFailure = async (errMsg: string) => {
      try {
        await c.env.MASTER_DB.prepare(
          `UPDATE demo_deployments SET status = 'failed', last_error = ?1, updated_at = ?2 WHERE project_id = ?3`
        )
          .bind(errMsg.slice(0, 500), nowIso(), project.id)
          .run();
      } catch {
        // Non-fatal if no prior demo_deployments row exists yet
      }
      return c.json({ ok: false, error: errMsg }, 400);
    };

    const cleanDemoCfAccountId = (demoAccount.cf_account_id ?? '').trim();
    const cleanDemoTokenEnc = (demoAccount.api_token_enc ?? '').trim();
    if (!cleanDemoCfAccountId && !cleanDemoTokenEnc) {
      return recordDemoCredentialFailure(
        `Demo dispatch aborted: Dedicated Demo Account "${demoAccount.label}" is missing both cf_account_id (CLOUDFLARE_ACCOUNT_ID) and api_token_enc (CLOUDFLARE_API_TOKEN).`
      );
    }
    if (!cleanDemoCfAccountId) {
      return recordDemoCredentialFailure(
        `Demo dispatch aborted: Dedicated Demo Account "${demoAccount.label}" has an empty cf_account_id (CLOUDFLARE_ACCOUNT_ID).`
      );
    }
    if (!cleanDemoTokenEnc) {
      return recordDemoCredentialFailure(
        `Demo dispatch aborted: Dedicated Demo Account "${demoAccount.label}" has an empty api_token_enc (CLOUDFLARE_API_TOKEN).`
      );
    }

    const settingsMap = await readSettingsMap(c.env.MASTER_DB);
    const githubToken = await resolveGithubDispatchToken(c.env, settingsMap);
    if (!githubToken) {
      return c.json(
        {
          ok: false,
          error:
            'Missing GitHub Dispatch Token. Open Admin -> Settings & Audit -> GitHub Integration and save a valid token (with actions:write permission) before deploying a live demo.',
        },
        400
      );
    }

    let rawCfToken: string;
    try {
      const encSecret = await resolveEncryptionSecret(c.env);
      rawCfToken = (await decryptToken(cleanDemoTokenEnc, encSecret)).trim();
    } catch (err) {
      return recordDemoCredentialFailure(
        `Demo dispatch aborted: could not decrypt api_token_enc (CLOUDFLARE_API_TOKEN) for Dedicated Demo Account "${demoAccount.label}": ${
          err instanceof Error ? err.message : 'decryption failed'
        }. Re-save the account token in CF Pool Manager.`
      );
    }

    if (!rawCfToken) {
      return recordDemoCredentialFailure(
        `Demo dispatch aborted: decrypted CLOUDFLARE_API_TOKEN is empty for Dedicated Demo Account "${demoAccount.label}". Re-save the account token in CF Pool Manager.`
      );
    }

    const verify = await verifyCloudflareAccount(rawCfToken, cleanDemoCfAccountId);
    if (!verify.ok) {
      return c.json(
        {
          ok: false,
          error: `Dedicated Demo Account (${demoAccount.label}) Cloudflare API error: ${
            verify.error ?? 'Check your Account ID and API token.'
          }`,
        },
        502
      );
    }

    const safeSlug =
      project.slug
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '') || 'app';
    const workerName = `demo-${safeSlug}`;
    const d1Name = `awd_demo_${safeSlug.replace(/-/g, '_')}`;
    const ts = nowIso();

    if (verify.subdomain && verify.subdomain !== demoAccount.account_subdomain) {
      await c.env.MASTER_DB.prepare(
        `UPDATE cf_accounts SET account_subdomain = ?1, last_checked_at = ?2, updated_at = ?2 WHERE id = ?3`
      )
        .bind(verify.subdomain, ts, demoAccount.id)
        .run();
    }

    const existingDemo = await c.env.MASTER_DB.prepare(
      `SELECT id, client_d1_id, workers_dev_url, branded_subdomain, cf_dns_record_id, managed_domain_id, custom_domain, subdomain_dns_status
       FROM demo_deployments WHERE project_id = ?1 ORDER BY updated_at DESC LIMIT 1`
    )
      .bind(project.id)
      .first<{
        id: string;
        client_d1_id: string | null;
        workers_dev_url: string | null;
        branded_subdomain: string | null;
        cf_dns_record_id: string | null;
        managed_domain_id: string | null;
        custom_domain: string | null;
        subdomain_dns_status: SubdomainDnsStatus | null;
      }>();

    const demoBody = (await c.req.json().catch(() => ({}))) as {
      domain_mode?: 'auto_subdomain' | 'custom_domain';
      managed_domain_id?: string;
      subdomain_prefix?: string;
      custom_domain?: string;
      demo_ttl_hours?: number;
    };
    const requestedDomainMode: 'auto_subdomain' | 'custom_domain' =
      demoBody.domain_mode === 'custom_domain' || (demoBody.custom_domain && demoBody.custom_domain.trim())
        ? 'custom_domain'
        : 'auto_subdomain';
    const requestedManagedDomainId = (demoBody.managed_domain_id ?? '').trim() || null;
    const customPrefix = (demoBody.subdomain_prefix ?? '').trim();
    const rawCustomDomain = (demoBody.custom_domain ?? '').trim();
    const demoExpiresAt =
      typeof demoBody.demo_ttl_hours === 'number' && demoBody.demo_ttl_hours > 0
        ? addHoursIso(Math.min(720, Math.max(1, Math.round(demoBody.demo_ttl_hours))))
        : null;

    const protectedRoots = await getProtectedManagedRootNames(c.env);

    // Reserve & validate target subdomain WITHOUT writing any Cloudflare DNS record before build succeeds!
    let brandedSubdomain: string | null = existingDemo?.branded_subdomain ?? null;
    let cfDnsRecordId: string | null = existingDemo?.cf_dns_record_id ?? null;
    let managedDomainId: string | null = existingDemo?.managed_domain_id ?? null;
    let customDomainValue: string | null = existingDemo?.custom_domain ?? null;
    let subdomainDnsStatus: SubdomainDnsStatus = 'propagating';
    let subdomainDnsError: string | null = null;

    if (requestedDomainMode === 'custom_domain') {
      if (!rawCustomDomain) {
        return c.json({ ok: false, error: 'Enter a custom domain or subdomain for the demo build.' }, 400);
      }
      const hostCheck = validateHostAgainstProtectedRoots(rawCustomDomain, protectedRoots);
      if (!hostCheck.valid) {
        return c.json(
          { ok: false, error: hostCheck.error ?? ROOT_DOMAIN_BLOCKED_ERROR },
          400
        );
      }

      if (hostCheck.matchedManagedRoot) {
        const reserved = await reserveBrandedSubdomainPlan(c.env, {
          purpose: 'demo',
          exactFqdn: hostCheck.normalized,
        });
        if (!reserved.ok || !reserved.fqdn) {
          return c.json(
            { ok: false, error: reserved.error ?? 'Failed to reserve custom subdomain under managed domain.' },
            400
          );
        }
        // If switching away from a previously assigned managed subdomain, clean up the abandoned DNS record now.
        // If rebuilding the exact same subdomain, preserve `cfDnsRecordId` so post-build deploy-complete
        // performs a clean DELETE -> POST once the live output URL is captured.
        if (cfDnsRecordId && brandedSubdomain && brandedSubdomain !== reserved.fqdn) {
          await cleanupAutomatedSubdomainDnsRecord(c.env, cfDnsRecordId, managedDomainId, brandedSubdomain);
          cfDnsRecordId = null;
        }
        brandedSubdomain = reserved.fqdn;
        managedDomainId = reserved.managed_domain_id;
        customDomainValue = reserved.fqdn;
        subdomainDnsStatus = 'propagating';
        subdomainDnsError = null;
      } else {
        // External custom domain for demo build (e.g. demo.clientbrand.com)
        if (cfDnsRecordId) {
          await cleanupAutomatedSubdomainDnsRecord(c.env, cfDnsRecordId, managedDomainId, brandedSubdomain);
        }
        brandedSubdomain = hostCheck.normalized;
        cfDnsRecordId = null;
        managedDomainId = null;
        customDomainValue = hostCheck.normalized;
        subdomainDnsStatus = 'propagating';
        subdomainDnsError = null;
      }
    } else {
      const existingHostIsNative = Boolean(
        brandedSubdomain && isNativeCustomDomainHost(brandedSubdomain)
      );
      const wantsDifferentPoolDomain = Boolean(
        requestedManagedDomainId &&
          (requestedManagedDomainId === '__native_jahid_host__'
            ? !existingHostIsNative
            : requestedManagedDomainId !== existingDemo?.managed_domain_id)
      );

      if (!brandedSubdomain || Boolean(customPrefix) || wantsDifferentPoolDomain) {
        const reserved = await reserveBrandedSubdomainPlan(c.env, {
          purpose: 'demo',
          managedDomainId: requestedManagedDomainId,
          prefix: customPrefix ? undefined : `demo-${safeSlug}`,
          exactSubdomainLabel: customPrefix || undefined,
        });
        if (reserved.configured) {
          if (reserved.ok && reserved.fqdn) {
            if (cfDnsRecordId && brandedSubdomain && brandedSubdomain !== reserved.fqdn) {
              await cleanupAutomatedSubdomainDnsRecord(c.env, cfDnsRecordId, managedDomainId, brandedSubdomain);
              cfDnsRecordId = null;
            }
            brandedSubdomain = reserved.fqdn;
            managedDomainId = reserved.managed_domain_id;
            customDomainValue = null;
            subdomainDnsStatus = 'propagating';
            subdomainDnsError = null;
          } else {
            if (reserved.error === ROOT_DOMAIN_BLOCKED_ERROR) {
              return c.json({ ok: false, error: ROOT_DOMAIN_BLOCKED_ERROR }, 400);
            }
            subdomainDnsStatus = 'dns_error';
            subdomainDnsError = reserved.error ?? 'Failed to reserve branded demo subdomain.';
          }
        } else if (requestedManagedDomainId) {
          return c.json(
            { ok: false, error: reserved.error ?? 'Selected managed domain is unavailable for demo builds.' },
            400
          );
        }
      } else if (brandedSubdomain && isNativeCustomDomainHost(brandedSubdomain)) {
        const nativeZone = await resolveNativeJahidHostZone(
          c.env,
          rawCfToken,
          cleanDemoCfAccountId
        ).catch(() => null);
        if (nativeZone?.managedDomainId && !managedDomainId) {
          managedDomainId = nativeZone.managedDomainId;
        }
      }
    }

    const plannedDemoUrl = brandedSubdomain ? `https://${brandedSubdomain}` : null;
    const demoJobId = existingDemo?.id ?? newId('demo');
    const existingD1Id = existingDemo?.client_d1_id ?? null;
    const jobToken = generateJobToken(32);
    const jobTokenHash = await sha256Hex(jobToken);
    const tokenExpiresAt = addHoursIso(1);
    const r2Prefix = makeR2Prefix(demoJobId);

    // Handle pre-existing demo_deployments tables that may still carry legacy NOT NULL worker_name/demo_url columns
    const demoCols = await getTableColumns(c.env.MASTER_DB, 'demo_deployments');
    const hasLegacyWorkerName = demoCols.has('worker_name');
    const hasLegacyDemoUrl = demoCols.has('demo_url');

    // Clear stale target URL so DNS only points to the freshly captured live output URL after build succeeds
    if (existingDemo) {
      const setClauses = [
        'cf_account_id = ?1',
        'client_worker_name = ?2',
        'client_d1_name = ?3',
        "workers_dev_url = ''",
        'branded_subdomain = ?4',
        'cf_dns_record_id = ?5',
        'managed_domain_id = ?6',
        'custom_domain = ?7',
        'subdomain_dns_status = ?8',
        'subdomain_dns_error = ?9',
        'expires_at = ?10',
        "status = 'provisioning'",
        'job_token_hash = ?11',
        'job_token_expires = ?12',
        'job_token_used_at = NULL',
        'last_error = NULL',
        'updated_at = ?13',
      ];
      const binds: Array<string | null> = [
        demoAccount.id,
        workerName,
        d1Name,
        brandedSubdomain,
        cfDnsRecordId,
        managedDomainId,
        customDomainValue,
        subdomainDnsStatus,
        subdomainDnsError,
        demoExpiresAt,
        jobTokenHash,
        tokenExpiresAt,
        ts,
      ];
      if (hasLegacyWorkerName) {
        binds.push(workerName);
        setClauses.push(`worker_name = ?${binds.length}`);
      }
      if (hasLegacyDemoUrl) {
        binds.push(plannedDemoUrl ?? '');
        setClauses.push(`demo_url = ?${binds.length}`);
      }
      binds.push(demoJobId);
      await c.env.MASTER_DB.prepare(
        `UPDATE demo_deployments SET ${setClauses.join(', ')} WHERE id = ?${binds.length}`
      )
        .bind(...binds)
        .run();
    } else {
      const cols = [
        'id',
        'project_id',
        'cf_account_id',
        'client_worker_name',
        'client_d1_id',
        'client_d1_name',
        'workers_dev_url',
        'branded_subdomain',
        'cf_dns_record_id',
        'managed_domain_id',
        'custom_domain',
        'subdomain_dns_status',
        'subdomain_dns_error',
        'expires_at',
        'r2_prefix',
        'status',
        'job_token_hash',
        'job_token_expires',
        'created_at',
        'updated_at',
      ];
      const vals: Array<string | null> = [
        demoJobId,
        project.id,
        demoAccount.id,
        workerName,
        null,
        d1Name,
        '',
        brandedSubdomain,
        cfDnsRecordId,
        managedDomainId,
        customDomainValue,
        subdomainDnsStatus,
        subdomainDnsError,
        demoExpiresAt,
        r2Prefix,
        'provisioning',
        jobTokenHash,
        tokenExpiresAt,
        ts,
        ts,
      ];
      if (hasLegacyWorkerName) {
        cols.push('worker_name');
        vals.push(workerName);
      }
      if (hasLegacyDemoUrl) {
        cols.push('demo_url');
        vals.push(plannedDemoUrl ?? '');
      }
      const placeholders = vals.map((_, i) => `?${i + 1}`).join(', ');
      await c.env.MASTER_DB.prepare(
        `INSERT INTO demo_deployments (${cols.join(', ')}) VALUES (${placeholders})`
      )
        .bind(...vals)
        .run();
    }

    const workflowFile =
      (project.github_workflow && project.github_workflow.trim()) ||
      settingsMap.github_default_workflow ||
      'provision.yml';

    let strippedInputs: string[] = [];
    const dispatchStartedMs = Date.now();
    try {
      const callbackOrigin = await resolveRequestOrigin(c, settingsMap);
      const dispatchRes = await triggerProvisionWorkflow({
        githubToken,
        repo: project.github_repo.trim(),
        workflowFile,
        ref: project.github_ref || 'main',
        deploymentId: demoJobId,
        jobToken,
        callbackUrl: callbackOrigin,
        cloudflareApiToken: rawCfToken,
        cloudflareAccountId: cleanDemoCfAccountId,
        d1DatabaseId: existingD1Id,
        customDomain: brandedSubdomain || customDomainValue || null,
        zoneName: isNativeCustomDomainHost(brandedSubdomain || customDomainValue)
          ? 'jahid.host'
          : null,
      });
      strippedInputs = dispatchRes.strippedInputs;
      if (strippedInputs.length > 0) {
        console.warn(
          `[demo-dispatch] ${demoJobId} (${project.github_repo}/${workflowFile}): GitHub Actions returned 422; stripped unexpected workflow_dispatch inputs [${strippedInputs.join(', ')}] and retried successfully.`
        );
      }

      // If refreshing an existing *.jahid.host demo whose Worker script already exists on Cloudflare,
      // pre-attach the native Workers Custom Domain immediately so DNS resolves right away too.
      if (existingDemo && brandedSubdomain && isNativeCustomDomainHost(brandedSubdomain)) {
        const existingWorkersHost = await resolveWorkerOutputHostnameFromCloudflare(
          rawCfToken,
          cleanDemoCfAccountId,
          workerName,
          {
            fallbackAccountSubdomain: verify.subdomain ?? demoAccount.account_subdomain,
            allowSubdomainFallbackOnSuccess: false,
          }
        ).catch(() => null);
        if (existingWorkersHost) {
          const preAttach = await provisionAutomatedBrandedSubdomain(c.env, {
            purpose: 'demo',
            exactFqdn: brandedSubdomain,
            managedDomainId,
            targetUrlOrHost: existingWorkersHost,
            requireLiveOutputTarget: false,
            existingRecordId: cfDnsRecordId,
            workerAccountId: cleanDemoCfAccountId,
            workerApiToken: rawCfToken,
            workerName,
            comment: `ZxStudio pre-attach demo Custom Domain (${project.id})`,
            skipPurposeCheck: true,
          }).catch(() => null);
          if (preAttach?.ok && preAttach.record_id) {
            cfDnsRecordId = preAttach.record_id;
            subdomainDnsStatus = preAttach.dns_status;
            await c.env.MASTER_DB.prepare(
              `UPDATE demo_deployments
               SET workers_dev_url = ?1,
                   cf_dns_record_id = ?2,
                   managed_domain_id = COALESCE(?3, managed_domain_id),
                   subdomain_dns_status = ?4,
                   subdomain_dns_error = NULL,
                   updated_at = ?5
               WHERE id = ?6`
            )
              .bind(
                `https://${existingWorkersHost}`,
                preAttach.record_id,
                preAttach.managed_domain_id,
                preAttach.dns_status,
                nowIso(),
                demoJobId
              )
              .run()
              .catch(() => {});
          }
        }
      }

      try {
        c.executionCtx?.waitUntil(
          syncDemoDeploymentFromGithubOrFallback(c.env, demoJobId, {
            dispatchedAfterMs: dispatchStartedMs,
            pollUntilComplete: true,
          }).catch((pollErr) => {
            console.warn(
              `[demo-auto-sync] ${demoJobId}: background GitHub polling failed:`,
              pollErr instanceof Error ? pollErr.message : pollErr
            );
          })
        );
      } catch {
        // Non-Worker request contexts do not expose ExecutionContext
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'GitHub workflow dispatch rejected.';
      try {
        await c.env.MASTER_DB.prepare(
          `UPDATE demo_deployments
           SET status = 'failed',
               last_error = ?1,
               subdomain_dns_status = CASE WHEN branded_subdomain IS NOT NULL THEN 'dns_error' ELSE subdomain_dns_status END,
               subdomain_dns_error = CASE WHEN branded_subdomain IS NOT NULL THEN ?2 ELSE subdomain_dns_error END,
               updated_at = ?3
           WHERE id = ?4`
        )
          .bind(
            errMsg.slice(0, 500),
            `Skipped DNS provisioning: GitHub dispatch failed (${errMsg.slice(0, 200)}).`,
            nowIso(),
            demoJobId
          )
          .run();
      } catch {
        // Non-fatal status update failure
      }
      return c.json(
        {
          ok: false,
          project_id: project.id,
          demo_url: plannedDemoUrl,
          error: `GitHub API error dispatching ${workflowFile} on ${project.github_repo}: ${errMsg}`,
        },
        502
      );
    }

    const strippedNote =
      strippedInputs.length > 0
        ? ` (Stripped unsupported workflow inputs: ${strippedInputs.join(', ')}.)`
        : '';

    return c.json({
      ok: true,
      project_id: project.id,
      is_demo: true,
      demo_build_limit: 'unlimited',
      demo_url: plannedDemoUrl,
      branded_subdomain: brandedSubdomain,
      cf_dns_record_id: cfDnsRecordId,
      managed_domain_id: managedDomainId,
      subdomain_dns_status: subdomainDnsStatus,
      worker_name: workerName,
      demo_account_label: demoAccount.label,
      demo_account_name: verify.account_name ?? demoAccount.label,
      github_dispatched: true,
      stripped_inputs: strippedInputs,
      message: brandedSubdomain
        ? `Dispatched ${workflowFile} on ${project.github_repo}. Branded subdomain ${brandedSubdomain} will be pointed to the live build output URL automatically once provisioning succeeds.${strippedNote}`
        : `Dispatched ${workflowFile} on ${project.github_repo} targeting Demo Account "${demoAccount.label}" with unlimited demo builds.${strippedNote}`,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected error during live demo deployment.';
    return c.json(
      {
        ok: false,
        error: `Demo deploy failed: ${message}`,
      },
      500
    );
  }
});

// ===========================================================================
// ADMIN RELEASES CRUD (D1 `releases` table + catalog_projects sync)
// ===========================================================================

// GET /api/admin/releases — Full list of saved releases from D1
app.get('/api/admin/releases', verifyAdminAuth, async (c: AppContext) => {
  try {
    await ensureReleasesTable(c.env.MASTER_DB);
    const rows = await c.env.MASTER_DB.prepare(
      `SELECT r.id, r.project_id, p.slug AS project_slug, p.name AS project_name,
              r.version, r.title, r.release_notes, r.highlights_json,
              r.d1_migration_required, r.breaking, r.released_at, r.updated_at
       FROM releases r
       LEFT JOIN catalog_projects p ON p.id = r.project_id
       ORDER BY r.released_at DESC`
    ).all<ReleaseDbRow>();

    return c.json({ releases: rows.results.map(mapReleaseDbRow) });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : 'Failed to load releases.', releases: [] },
      500
    );
  }
});

// POST /api/admin/releases — Create & publish a new release in D1
app.post('/api/admin/releases', verifyAdminAuth, async (c: AppContext) => {
  await ensureReleasesTable(c.env.MASTER_DB);
  const body = (await c.req.json().catch(() => ({}))) as {
    project_id?: string;
    version?: string;
    title?: string;
    release_notes?: string;
    highlights?: string[];
    d1_migration_required?: boolean;
    breaking?: boolean;
  };

  const projectId = (body.project_id ?? '').trim();
  const cleanVer = (body.version ?? '').trim().replace(/^v/i, '');
  if (!projectId) return c.json({ error: 'project_id is required.' }, 400);
  if (!/^\d+\.\d+\.\d+$/.test(cleanVer)) {
    return c.json({ error: 'Version must follow semantic format like 2.5.0.' }, 400);
  }

  const project = await c.env.MASTER_DB.prepare(
    `SELECT id, slug, name FROM catalog_projects WHERE id = ?1 LIMIT 1`
  )
    .bind(projectId)
    .first<{ id: string; slug: string; name: string }>();

  const title = (body.title ?? '').trim() || `Release v${cleanVer}`;
  const highlightsFromBody = Array.isArray(body.highlights)
    ? body.highlights.map((s) => String(s).trim()).filter(Boolean)
    : [];
  const rawNotes = (body.release_notes ?? '').trim();
  const highlights =
    highlightsFromBody.length > 0
      ? highlightsFromBody
      : rawNotes
        ? rawNotes.split('\n').map((s) => s.trim()).filter(Boolean)
        : ['Updated edge Worker bundle and dependency patches.'];
  const releaseNotes = rawNotes || highlights.join('\n');

  const id = newId('rel');
  const ts = nowIso();
  const migrationFlag = body.d1_migration_required ? 1 : 0;
  const breakingFlag = body.breaking ? 1 : 0;

  await c.env.MASTER_DB.prepare(
    `INSERT INTO releases (
       id, project_id, version, title, release_notes, highlights_json,
       d1_migration_required, breaking, released_at, updated_at
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)`
  )
    .bind(
      id,
      projectId,
      cleanVer,
      title.slice(0, 160),
      releaseNotes.slice(0, 4000),
      JSON.stringify(highlights),
      migrationFlag,
      breakingFlag,
      ts
    )
    .run();

  let flaggedUpdates = 0;
  if (project) {
    await syncProjectReleasesCache(c.env.MASTER_DB, projectId);
    const activeDeps = await c.env.MASTER_DB.prepare(
      `SELECT id, deployed_version
       FROM deployments
       WHERE project_id = ?1 AND status = 'live' AND deployed_version IS NOT NULL`
    )
      .bind(projectId)
      .all<{ id: string; deployed_version: string | null }>();

    for (const dep of activeDeps.results) {
      if (isUpgradeAvailable(dep.deployed_version, cleanVer)) {
        await c.env.MASTER_DB.prepare(
          `UPDATE deployments SET update_available = 1, updated_at = ?1 WHERE id = ?2`
        )
          .bind(ts, dep.id)
          .run();
        await writeLog(
          c,
          dep.id,
          'info',
          'lifecycle',
          `New release ${project.name} v${cleanVer} published. Deployment flagged as Update Available.`
        );
        flaggedUpdates++;
      }
    }
  }

  return c.json(
    {
      ok: true,
      flagged_updates: flaggedUpdates,
      release: {
        id,
        project_id: projectId,
        project_slug: project?.slug,
        project_name: project?.name,
        version: cleanVer,
        title: title.slice(0, 160),
        release_notes: releaseNotes.slice(0, 4000),
        highlights,
        d1_migration_required: migrationFlag === 1,
        breaking: breakingFlag === 1,
        released_at: ts,
        updated_at: ts,
      },
    },
    201
  );
});

// PUT /api/admin/releases/:id — Update version, title, release_notes, or migration flag in D1
app.put('/api/admin/releases/:id', verifyAdminAuth, async (c: AppContext) => {
  await ensureReleasesTable(c.env.MASTER_DB);
  const id = (c.req.param('id') ?? '').trim();
  if (!id) return c.json({ error: 'Release ID is required.' }, 400);

  const existing = await c.env.MASTER_DB.prepare(
    `SELECT r.id, r.project_id, p.slug AS project_slug, p.name AS project_name,
            r.version, r.title, r.release_notes, r.highlights_json,
            r.d1_migration_required, r.breaking, r.released_at, r.updated_at
     FROM releases r
     LEFT JOIN catalog_projects p ON p.id = r.project_id
     WHERE r.id = ?1 LIMIT 1`
  )
    .bind(id)
    .first<ReleaseDbRow>();

  if (!existing) {
    return c.json({ error: 'Release not found.' }, 404);
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    version?: string;
    title?: string;
    release_notes?: string;
    highlights?: string[];
    d1_migration_required?: boolean;
    breaking?: boolean;
  };

  const nextVersion =
    body.version !== undefined ? body.version.trim().replace(/^v/i, '') : existing.version;
  if (!/^\d+\.\d+\.\d+$/.test(nextVersion)) {
    return c.json({ error: 'Version must follow semantic format like 2.5.0.' }, 400);
  }

  const nextTitle =
    body.title !== undefined ? body.title.trim().slice(0, 160) : existing.title;
  if (!nextTitle) {
    return c.json({ error: 'Release title cannot be empty.' }, 400);
  }

  let nextHighlights = parseJsonStringArray(existing.highlights_json);
  let nextNotes = existing.release_notes;
  if (body.release_notes !== undefined) {
    nextNotes = body.release_notes.trim().slice(0, 4000);
    nextHighlights = nextNotes
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  } else if (Array.isArray(body.highlights)) {
    nextHighlights = body.highlights.map((h) => String(h).trim()).filter(Boolean);
    nextNotes = nextHighlights.join('\n').slice(0, 4000);
  }

  const nextMigration =
    body.d1_migration_required !== undefined
      ? body.d1_migration_required
        ? 1
        : 0
      : existing.d1_migration_required;
  const nextBreaking =
    body.breaking !== undefined ? (body.breaking ? 1 : 0) : existing.breaking;
  const ts = nowIso();

  await c.env.MASTER_DB.prepare(
    `UPDATE releases
     SET version = ?1,
         title = ?2,
         release_notes = ?3,
         highlights_json = ?4,
         d1_migration_required = ?5,
         breaking = ?6,
         updated_at = ?7
     WHERE id = ?8`
  )
    .bind(
      nextVersion,
      nextTitle,
      nextNotes,
      JSON.stringify(nextHighlights),
      nextMigration,
      nextBreaking,
      ts,
      id
    )
    .run();

  await syncProjectReleasesCache(c.env.MASTER_DB, existing.project_id);

  return c.json({
    ok: true,
    release: {
      id,
      project_id: existing.project_id,
      project_slug: existing.project_slug ?? undefined,
      project_name: existing.project_name ?? undefined,
      version: nextVersion,
      title: nextTitle,
      release_notes: nextNotes,
      highlights: nextHighlights,
      d1_migration_required: nextMigration === 1,
      breaking: nextBreaking === 1,
      released_at: existing.released_at,
      updated_at: ts,
    },
  });
});

// DELETE /api/admin/releases/:id — Permanently delete a release row from D1 & sync catalog cache
app.delete('/api/admin/releases/:id', verifyAdminAuth, async (c: AppContext) => {
  await ensureReleasesTable(c.env.MASTER_DB);
  const id = (c.req.param('id') ?? '').trim();
  if (!id) return c.json({ error: 'Release ID is required.' }, 400);

  const existing = await c.env.MASTER_DB.prepare(
    `SELECT id, project_id, version FROM releases WHERE id = ?1 LIMIT 1`
  )
    .bind(id)
    .first<{ id: string; project_id: string; version: string }>();

  if (!existing) {
    return c.json({ error: 'Release not found.' }, 404);
  }

  await c.env.MASTER_DB.prepare(`DELETE FROM releases WHERE id = ?1`).bind(id).run();
  await syncProjectReleasesCache(c.env.MASTER_DB, existing.project_id);

  return c.json({ ok: true, deleted_id: id, project_id: existing.project_id });
});

// GET /api/admin/docs/context — Admin-only provisioning contract metadata with dynamic origin
app.get('/api/admin/docs/context', verifyAdminAuth, async (c: AppContext) => {
  const origin = await resolveRequestOrigin(c);
  return c.json({
    origin,
    master_panel_url: origin,
    webhook_url: `${origin}/api/webhooks/takapulse`,
    google_redirect_uri: `${origin}/api/auth/google/callback`,
    required_files: ['.github/workflows/provision.yml', 'wrangler.template.toml'],
    placeholders: [
      '__WORKER_NAME__',
      '__CUSTOM_DOMAIN__',
      '__D1_NAME__',
      '__D1_ID__',
      '__DEPLOYMENT_ID__',
      '__R2_PREFIX__',
    ],
  });
});

// GET /api/admin/payment-settings — Read dynamic TakaPulse settings from D1 (never leaks Brand Key)
app.get('/api/admin/payment-settings', verifyAdminAuth, async (c: AppContext) => {
  try {
    if (!c.env.MASTER_DB) {
      return c.json({ error: 'D1 database binding (DB / MASTER_DB) is not configured.' }, 500);
    }

    const tp = await resolveTakaPulseRuntimeConfig(c.env);
    const origin = await resolveRequestOrigin(c);

    return c.json({
      takapulse_enabled: tp.enabled,
      takapulse_base_url: tp.baseUrl,
      has_brand_key: tp.hasBrandKey,
      webhook_url: `${origin}/api/webhooks/takapulse`,
    });
  } catch (err) {
    return c.json(
      {
        error: `Failed to load TakaPulse settings: ${
          err instanceof Error ? err.message : 'Unexpected database error.'
        }`,
      },
      500
    );
  }
});

// POST /api/admin/payment-settings — Validate & save TakaPulse settings into D1 (no runtime DDL)
app.post('/api/admin/payment-settings', verifyAdminAuth, async (c: AppContext) => {
  try {
    if (!c.env.MASTER_DB) {
      return c.json({ error: 'D1 database binding (DB / MASTER_DB) is not configured.' }, 500);
    }

    const rawBody = await c.req.json().catch(() => null);
    if (!rawBody || typeof rawBody !== 'object') {
      return c.json({ error: 'Invalid JSON request body.' }, 400);
    }

    const body = rawBody as {
      takapulse_enabled?: boolean | string | number;
      takapulse_base_url?: string;
      takapulse_brand_key?: string;
    };

    const enabledBool =
      body.takapulse_enabled === true ||
      body.takapulse_enabled === '1' ||
      body.takapulse_enabled === 'true' ||
      body.takapulse_enabled === 1;

    const rawBaseUrl = typeof body.takapulse_base_url === 'string' ? body.takapulse_base_url.trim() : '';
    const cleanBaseUrl = rawBaseUrl.replace(/\/+$/, '');

    if (cleanBaseUrl) {
      const validOrigin = validateGatewayOrigin(cleanBaseUrl);
      if (!validOrigin) {
        return c.json(
          { error: 'App Base URL must be a valid public https:// URL (e.g., https://pay.yourdomain.com).' },
          400
        );
      }
    }

    const incomingBrandKey =
      typeof body.takapulse_brand_key === 'string' ? body.takapulse_brand_key.trim() : '';
    const existingConfig = await resolveTakaPulseRuntimeConfig(c.env);

    const effectiveBaseUrl = cleanBaseUrl || (body.takapulse_base_url === undefined ? existingConfig.baseUrl : '');
    const effectiveHasBrandKey = Boolean(incomingBrandKey) || existingConfig.hasBrandKey;

    if (enabledBool && !effectiveBaseUrl) {
      return c.json({ error: 'App Base URL is required when TakaPulse is enabled.' }, 400);
    }
    if (enabledBool && !effectiveHasBrandKey) {
      return c.json({ error: 'Brand Key is required when TakaPulse is enabled.' }, 400);
    }

    await upsertTakaPulseSetting(c.env.MASTER_DB, 'takapulse_enabled', enabledBool ? '1' : '0', false);
    if (body.takapulse_base_url !== undefined) {
      await upsertTakaPulseSetting(c.env.MASTER_DB, 'takapulse_base_url', cleanBaseUrl, false);
      await upsertTakaPulseSetting(c.env.MASTER_DB, 'takapulse_gateway_url', cleanBaseUrl, false);
    }

    if (incomingBrandKey.length > 0) {
      const aesSecret = await resolveEncryptionSecretNoDdl(c.env);
      if (aesSecret) {
        const encrypted = await encryptToken(incomingBrandKey, aesSecret);
        await upsertTakaPulseSetting(c.env.MASTER_DB, 'takapulse_brand_key', encrypted, true);
      } else {
        await upsertTakaPulseSetting(c.env.MASTER_DB, 'takapulse_brand_key', incomingBrandKey, true);
      }
    }

    const updated = await resolveTakaPulseRuntimeConfig(c.env);
    const origin = await resolveRequestOrigin(c);

    return c.json({
      ok: true,
      takapulse_enabled: updated.enabled,
      takapulse_base_url: updated.baseUrl,
      has_brand_key: updated.hasBrandKey,
      webhook_url: `${origin}/api/webhooks/takapulse`,
    });
  } catch (err) {
    return c.json(
      {
        error: `Failed to save TakaPulse settings: ${
          err instanceof Error ? err.message : 'Unexpected database error.'
        }`,
      },
      500
    );
  }
});

// GET /api/admin/settings — White-label branding, GitHub integration, support links, custom bot intro, auto-detected endpoints & Google OAuth status (never exposes secrets)
app.get('/api/admin/settings', verifyAdminAuth, async (c: AppContext) => {
  const settingsMap = await readSettingsMap(c.env.MASTER_DB);
  const botIntro = await getCachedBotIntro(c.env.MASTER_DB, c.env, 'default');
  const tp = await resolveTakaPulseRuntimeConfig(c.env);
  const origin = await resolveRequestOrigin(c, settingsMap);

  return c.json({
    settings: {
      site_name: settingsMap.site_name || 'Auto Web Delivery',
      site_tagline: settingsMap.site_tagline || 'Managed Web Apps & Instant Custom Domains',
      site_url: settingsMap.site_url || '',
      logo_url: isSafeBrandAssetUrl(settingsMap.logo_url) ? settingsMap.logo_url : null,
      favicon_url: isSafeBrandAssetUrl(settingsMap.favicon_url) ? settingsMap.favicon_url : null,
      google_login_enabled: settingsMap.google_login_enabled !== 'false',
      google_client_id: settingsMap.google_client_id || '',
      google_client_secret_configured: Boolean(
        settingsMap.google_client_secret_enc || c.env.GOOGLE_CLIENT_SECRET
      ),
      google_client_secret_hint: settingsMap.google_client_secret_hint || null,
      support_telegram: settingsMap.support_telegram || '',
      support_whatsapp: settingsMap.support_whatsapp || '',
      support_email: settingsMap.support_email || '',
      bkash_number: settingsMap.bkash_number || '',
      nagad_number: settingsMap.nagad_number || '',
      rocket_number: settingsMap.rocket_number || '',
      takapulse_gateway_url: tp.baseUrl,
      takapulse_enabled: tp.enabled,
      takapulse_brand_key_configured: tp.hasBrandKey,
      ns_deadline_hours: Number(settingsMap.ns_deadline_hours) || 72,
      default_billing_days: Number(settingsMap.default_billing_days) || 30,
      master_r2_bucket: settingsMap.master_r2_bucket || 'zxstudio-assets',
      github_org: settingsMap.github_org || '',
      github_default_workflow: settingsMap.github_default_workflow || 'provision.yml',
      github_token_configured: Boolean(
        settingsMap.github_dispatch_token_enc || c.env.GITHUB_DISPATCH_TOKEN
      ),
      github_token_hint: settingsMap.github_dispatch_token_hint || null,
      auto_suspend_expired: settingsMap.auto_suspend_expired !== 'false',
      bot_id: botIntro.bot_id,
      bot_name: botIntro.bot_name,
      bot_tagline: botIntro.bot_tagline,
      bot_welcome_message: botIntro.welcome_message,
      bot_parse_mode: botIntro.parse_mode,
      bot_intro_banner_url: botIntro.banner_image_url,
      bot_intro_buttons: botIntro.inline_buttons,
      bot_token_configured: botIntro.bot_token_configured,
      bot_token_hint: botIntro.bot_token_hint,
      bot_webhook_secret_configured: botIntro.webhook_secret_configured,
      bot_webhook_secret_hint: botIntro.webhook_secret_hint,
      master_domain: settingsMap.master_domain || c.env.MASTER_DOMAIN || '',
      cloudflare_zone_id: settingsMap.cloudflare_zone_id || c.env.CLOUDFLARE_ZONE_ID || '',
      default_cname_target: settingsMap.default_cname_target || c.env.DEFAULT_CNAME_TARGET || '',
      cloudflare_dns_token_configured: Boolean(
        settingsMap.cloudflare_dns_api_token_enc || c.env.CLOUDFLARE_DNS_API_TOKEN
      ),
      cloudflare_dns_token_hint: settingsMap.cloudflare_dns_api_token_hint || null,
    },
    detected_origin: origin,
    webhook_url: `${origin}/api/webhooks/takapulse`,
    telegram_webhook_url: `${origin}/api/webhook/telegram/${encodeURIComponent(botIntro.bot_id || 'default')}`,
    google_redirect_uri: `${origin}/api/auth/google/callback`,
  });
});

// ---------------------------------------------------------------------------
// Cloudflare Master Domain Configuration & Live DNS Test APIs
// ---------------------------------------------------------------------------

// GET /api/admin/master-domain — Reads Master Domain routing config (never returns raw DNS API token)
app.get('/api/admin/master-domain', verifyAdminAuth, async (c: AppContext) => {
  const cfg = await resolveMasterDomainRuntimeConfig(c.env);
  c.header('Cache-Control', 'no-store');
  return c.json({
    ok: true,
    config: serializePublicMasterDomainConfig(cfg),
  });
});

// PUT /api/admin/master-domain — Saves Master Domain, Zone ID, optional Default CNAME Target & AES-256-GCM encrypted DNS API Token
app.put('/api/admin/master-domain', verifyAdminAuth, async (c: AppContext) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    master_domain?: string;
    cloudflare_zone_id?: string;
    cloudflare_dns_api_token?: string;
    clear_dns_api_token?: boolean;
    default_cname_target?: string;
  };

  const rawDomain = (body.master_domain ?? '').trim();
  let cleanMasterDomain = '';
  if (rawDomain) {
    const domCheck = normalizeDomain(rawDomain);
    if (!domCheck.valid) {
      return c.json({ error: domCheck.error ?? 'Enter a valid root Master Domain (e.g., yourdomain.com).' }, 400);
    }
    cleanMasterDomain = domCheck.normalized;
  }

  const cleanZoneId = (body.cloudflare_zone_id ?? '').trim();
  if (cleanZoneId && !/^[a-fA-F0-9]{16,64}$/.test(cleanZoneId)) {
    return c.json({ error: 'Cloudflare Zone ID must be a valid 32-character hexadecimal ID.' }, 400);
  }

  const cnameCheck = normalizeCnameTargetHost(body.default_cname_target);
  if (!cnameCheck.valid) {
    return c.json({ error: cnameCheck.error ?? 'Invalid Default CNAME Target hostname.' }, 400);
  }

  try {
    await upsertSetting(c.env.MASTER_DB, 'master_domain', cleanMasterDomain, false);
    await upsertSetting(c.env.MASTER_DB, 'cloudflare_zone_id', cleanZoneId, false);
    await upsertSetting(c.env.MASTER_DB, 'default_cname_target', cnameCheck.host, false);

    if (body.clear_dns_api_token) {
      await upsertSetting(c.env.MASTER_DB, 'cloudflare_dns_api_token_enc', '', true);
      await upsertSetting(c.env.MASTER_DB, 'cloudflare_dns_api_token_hint', '', false);
    } else if (body.cloudflare_dns_api_token && body.cloudflare_dns_api_token.trim().length > 0) {
      const rawToken = body.cloudflare_dns_api_token.trim();
      if (rawToken.length < 8) {
        return c.json({ error: 'Cloudflare DNS API Token looks too short.' }, 400);
      }
      const aesSecret = await resolveEncryptionSecret(c.env);
      const encrypted = await encryptToken(rawToken, aesSecret);
      const hint = getTokenHint(rawToken);
      await upsertSetting(c.env.MASTER_DB, 'cloudflare_dns_api_token_enc', encrypted, true);
      await upsertSetting(c.env.MASTER_DB, 'cloudflare_dns_api_token_hint', hint, false);
    }

    const refreshed = await resolveMasterDomainRuntimeConfig(c.env);
    return c.json({
      ok: true,
      config: serializePublicMasterDomainConfig(refreshed),
    });
  } catch (err) {
    return c.json(
      {
        error: `Failed to save Master Domain configuration: ${
          err instanceof Error ? err.message : 'Unexpected database error.'
        }`,
      },
      500
    );
  }
});

// POST /api/admin/master-domain/test — Live Cloudflare API verification of Zone ID & DNS API token
app.post('/api/admin/master-domain/test', verifyAdminAuth, async (c: AppContext) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    master_domain?: string;
    cloudflare_zone_id?: string;
    cloudflare_dns_api_token?: string;
  };

  const saved = await resolveMasterDomainRuntimeConfig(c.env);
  const rawDomain = (body.master_domain ?? saved.master_domain).trim();
  const domainCheck = rawDomain ? normalizeDomain(rawDomain) : { valid: true, normalized: '' };
  if (rawDomain && !domainCheck.valid) {
    return c.json({ ok: false, error: domainCheck.error ?? 'Invalid Master Domain.' }, 400);
  }

  const zoneId = (body.cloudflare_zone_id ?? saved.cloudflare_zone_id).trim();
  const token = (body.cloudflare_dns_api_token ?? '').trim() || saved.api_token;

  if (!zoneId) {
    return c.json({ ok: false, error: 'Cloudflare Zone ID is required to test DNS connection.' }, 400);
  }
  if (!token) {
    return c.json(
      { ok: false, error: 'Cloudflare DNS API Token is not configured. Paste a token with "Edit zone DNS" permission.' },
      400
    );
  }

  const result = await verifyCloudflareMasterZone(token, zoneId, domainCheck.normalized || undefined);
  if (!result.ok) {
    return c.json({ ok: false, error: result.error, zone_name: result.zone_name, zone_status: result.zone_status }, 400);
  }

  return c.json({
    ok: true,
    zone_id: result.zone_id,
    zone_name: result.zone_name,
    zone_status: result.zone_status,
    dns_permission_verified: result.dns_permission_verified,
  });
});

// GET /api/managed-domains/public — Public-safe list of active Managed Domains Pool entries & protected roots (edge-cached, ZERO secrets)
app.get('/api/managed-domains/public', async (c: AppContext) => {
  const [all, protectedRoots] = await Promise.all([
    listManagedDomains(c.env),
    getProtectedManagedRootNames(c.env),
  ]);
  const domains: PublicManagedDomainOption[] = all
    .filter((d) => d.is_active)
    .map((d) => ({
      id: d.id,
      domain_name: d.domain_name,
      allow_for_demo: d.allow_for_demo,
      allow_for_reseller: d.allow_for_reseller,
      is_active: d.is_active,
    }));
  c.header('Cache-Control', PUBLIC_EDGE_CACHE_CONTROL);
  return c.json({ ok: true, domains, protected_roots: protectedRoots });
});

// GET /api/admin/managed-domains — List all Managed Domains Pool records (never returns raw DNS API token)
app.get('/api/admin/managed-domains', verifyAdminAuth, async (c: AppContext) => {
  const domains = await listManagedDomains(c.env);
  c.header('Cache-Control', 'no-store');
  return c.json({ ok: true, domains });
});

// POST /api/admin/managed-domains — Add a base domain to the Managed Domains Pool (supports reusing DNS/Router tokens)
app.post('/api/admin/managed-domains', verifyAdminAuth, async (c: AppContext) => {
  await ensureManagedDomainsRouterColumns(c.env.MASTER_DB);
  const body = (await c.req.json().catch(() => ({}))) as {
    domain_name?: string;
    zone_id?: string;
    dns_api_token?: string;
    copy_token_from_domain_id?: string;
    default_cname_target?: string;
    router_account_id?: string;
    router_kv_namespace_id?: string;
    router_api_token?: string;
    copy_router_token_from_domain_id?: string;
    allow_for_demo?: boolean;
    allow_for_reseller?: boolean;
    is_active?: boolean;
  };

  const domCheck = normalizeDomain(body.domain_name ?? '');
  if (!domCheck.valid) {
    return c.json({ error: domCheck.error ?? 'Enter a valid base domain (e.g., jahid.host).' }, 400);
  }
  const cleanZoneId = (body.zone_id ?? '').trim();
  if (!cleanZoneId || !/^[a-fA-F0-9]{16,64}$/.test(cleanZoneId)) {
    return c.json({ error: 'Cloudflare Zone ID must be a valid 32-character hexadecimal ID.' }, 400);
  }

  const cnameCheck = normalizeCnameTargetHost(body.default_cname_target);
  if (!cnameCheck.valid) {
    return c.json({ error: cnameCheck.error ?? 'Invalid Default CNAME Target hostname.' }, 400);
  }

  const cleanRouterAccountId = (body.router_account_id ?? '').trim();
  if (cleanRouterAccountId && !/^[a-fA-F0-9]{16,64}$/.test(cleanRouterAccountId)) {
    return c.json({ error: 'Router Account ID must be a valid 32-character hexadecimal ID.' }, 400);
  }
  const cleanRouterKvNamespaceId = (body.router_kv_namespace_id ?? '').trim();
  if (cleanRouterKvNamespaceId && !/^[a-fA-F0-9]{16,64}$/.test(cleanRouterKvNamespaceId)) {
    return c.json({ error: 'Router KV Namespace ID must be a valid 32-character hexadecimal ID.' }, 400);
  }

  const duplicate = await c.env.MASTER_DB.prepare(
    `SELECT id FROM managed_domains WHERE LOWER(domain_name) = ?1 LIMIT 1`
  )
    .bind(domCheck.normalized)
    .first<{ id: string }>();
  if (duplicate) {
    return c.json({ error: `"${domCheck.normalized}" already exists in the Managed Domains Pool.` }, 409);
  }

  let tokenEnc = '';
  let tokenHint: string | null = null;
  const rawToken = (body.dns_api_token ?? '').trim();

  if (rawToken) {
    if (rawToken.length < 8) {
      return c.json({ error: 'Cloudflare DNS API Token looks too short.' }, 400);
    }
    const aesSecret = await resolveEncryptionSecret(c.env);
    tokenEnc = await encryptToken(rawToken, aesSecret);
    tokenHint = getTokenHint(rawToken);
  } else if (body.copy_token_from_domain_id && body.copy_token_from_domain_id.trim()) {
    const sourceRow = await c.env.MASTER_DB.prepare(
      `SELECT dns_api_token_enc, dns_api_token_hint FROM managed_domains WHERE id = ?1 LIMIT 1`
    )
      .bind(body.copy_token_from_domain_id.trim())
      .first<{ dns_api_token_enc: string; dns_api_token_hint: string | null }>();
    if (!sourceRow || !sourceRow.dns_api_token_enc) {
      return c.json({ error: 'Selected source domain does not have a saved Cloudflare DNS API token to reuse.' }, 400);
    }
    tokenEnc = sourceRow.dns_api_token_enc;
    tokenHint = sourceRow.dns_api_token_hint;
  } else {
    return c.json(
      { error: 'Provide a Cloudflare DNS API Token or choose an existing domain to reuse its token.' },
      400
    );
  }

  let routerTokenEnc = '';
  let routerTokenHint: string | null = null;
  const rawRouterToken = (body.router_api_token ?? '').trim();
  if (rawRouterToken) {
    if (rawRouterToken.length < 8) {
      return c.json({ error: 'Router API Token looks too short.' }, 400);
    }
    const aesSecret = await resolveEncryptionSecret(c.env);
    routerTokenEnc = await encryptToken(rawRouterToken, aesSecret);
    routerTokenHint = getTokenHint(rawRouterToken);
  } else if (body.copy_router_token_from_domain_id && body.copy_router_token_from_domain_id.trim()) {
    const sourceRow = await c.env.MASTER_DB.prepare(
      `SELECT router_api_token_enc, router_api_token_hint FROM managed_domains WHERE id = ?1 LIMIT 1`
    )
      .bind(body.copy_router_token_from_domain_id.trim())
      .first<{ router_api_token_enc: string | null; router_api_token_hint: string | null }>();
    if (!sourceRow || !sourceRow.router_api_token_enc) {
      return c.json({ error: 'Selected source domain does not have a saved Router API token to reuse.' }, 400);
    }
    routerTokenEnc = sourceRow.router_api_token_enc;
    routerTokenHint = sourceRow.router_api_token_hint;
  }

  const id = newId('mdom');
  const ts = nowIso();
  const allowDemo = body.allow_for_demo === false ? 0 : 1;
  const allowReseller = body.allow_for_reseller === false ? 0 : 1;
  const isActive = body.is_active === false ? 0 : 1;

  await c.env.MASTER_DB.prepare(
    `INSERT INTO managed_domains (
       id, domain_name, zone_id, dns_api_token_enc, dns_api_token_hint,
       router_account_id, router_kv_namespace_id, router_api_token_enc, router_api_token_hint,
       default_cname_target, allow_for_demo, allow_for_reseller, is_active, created_at, updated_at
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14)`
  )
    .bind(
      id,
      domCheck.normalized,
      cleanZoneId,
      tokenEnc,
      tokenHint,
      cleanRouterAccountId,
      cleanRouterKvNamespaceId,
      routerTokenEnc,
      routerTokenHint,
      cnameCheck.host,
      allowDemo,
      allowReseller,
      isActive,
      ts
    )
    .run();

  const created = await c.env.MASTER_DB.prepare(
    `SELECT * FROM managed_domains WHERE id = ?1 LIMIT 1`
  )
    .bind(id)
    .first<ManagedDomainDbRow>();

  return c.json(
    {
      ok: true,
      domain: created ? serializeManagedDomainRow(created) : null,
    },
    201
  );
});

async function handleUpdateManagedDomain(c: AppContext) {
  await ensureManagedDomainsRouterColumns(c.env.MASTER_DB);
  const id = (c.req.param('id') ?? '').trim();
  if (!id) return c.json({ error: 'Managed domain ID is required.' }, 400);

  const existing = await c.env.MASTER_DB.prepare(
    `SELECT * FROM managed_domains WHERE id = ?1 LIMIT 1`
  )
    .bind(id)
    .first<ManagedDomainDbRow>();
  if (!existing) return c.json({ error: 'Managed domain not found.' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as {
    domain_name?: string;
    zone_id?: string;
    dns_api_token?: string;
    copy_token_from_domain_id?: string;
    default_cname_target?: string;
    router_account_id?: string;
    router_kv_namespace_id?: string;
    router_api_token?: string;
    copy_router_token_from_domain_id?: string;
    clear_router_api_token?: boolean;
    allow_for_demo?: boolean;
    allow_for_reseller?: boolean;
    is_active?: boolean;
  };

  let nextDomainName = existing.domain_name;
  if (body.domain_name !== undefined) {
    const domCheck = normalizeDomain(body.domain_name);
    if (!domCheck.valid) {
      return c.json({ error: domCheck.error ?? 'Enter a valid base domain.' }, 400);
    }
    if (domCheck.normalized !== existing.domain_name) {
      const dup = await c.env.MASTER_DB.prepare(
        `SELECT id FROM managed_domains WHERE LOWER(domain_name) = ?1 AND id != ?2 LIMIT 1`
      )
        .bind(domCheck.normalized, id)
        .first<{ id: string }>();
      if (dup) {
        return c.json({ error: `"${domCheck.normalized}" already exists in the Managed Domains Pool.` }, 409);
      }
      nextDomainName = domCheck.normalized;
    }
  }

  let nextZoneId = existing.zone_id;
  if (body.zone_id !== undefined) {
    const cleanZone = body.zone_id.trim();
    if (!cleanZone || !/^[a-fA-F0-9]{16,64}$/.test(cleanZone)) {
      return c.json({ error: 'Cloudflare Zone ID must be a valid 32-character hexadecimal ID.' }, 400);
    }
    nextZoneId = cleanZone;
  }

  let nextCnameTarget = existing.default_cname_target || '';
  if (body.default_cname_target !== undefined) {
    const cnameCheck = normalizeCnameTargetHost(body.default_cname_target);
    if (!cnameCheck.valid) {
      return c.json({ error: cnameCheck.error ?? 'Invalid Default CNAME Target hostname.' }, 400);
    }
    nextCnameTarget = cnameCheck.host;
  }

  let nextRouterAccountId = (existing.router_account_id ?? '').trim();
  if (body.router_account_id !== undefined) {
    const cleanRouterAcc = body.router_account_id.trim();
    if (cleanRouterAcc && !/^[a-fA-F0-9]{16,64}$/.test(cleanRouterAcc)) {
      return c.json({ error: 'Router Account ID must be a valid 32-character hexadecimal ID.' }, 400);
    }
    nextRouterAccountId = cleanRouterAcc;
  }

  let nextRouterKvId = (existing.router_kv_namespace_id ?? '').trim();
  if (body.router_kv_namespace_id !== undefined) {
    const cleanKvId = body.router_kv_namespace_id.trim();
    if (cleanKvId && !/^[a-fA-F0-9]{16,64}$/.test(cleanKvId)) {
      return c.json({ error: 'Router KV Namespace ID must be a valid 32-character hexadecimal ID.' }, 400);
    }
    nextRouterKvId = cleanKvId;
  }

  let nextTokenEnc = existing.dns_api_token_enc;
  let nextTokenHint = existing.dns_api_token_hint;
  const rawToken = (body.dns_api_token ?? '').trim();
  if (rawToken) {
    if (rawToken.length < 8) {
      return c.json({ error: 'Cloudflare DNS API Token looks too short.' }, 400);
    }
    const aesSecret = await resolveEncryptionSecret(c.env);
    nextTokenEnc = await encryptToken(rawToken, aesSecret);
    nextTokenHint = getTokenHint(rawToken);
  } else if (body.copy_token_from_domain_id && body.copy_token_from_domain_id.trim()) {
    const src = await c.env.MASTER_DB.prepare(
      `SELECT dns_api_token_enc, dns_api_token_hint FROM managed_domains WHERE id = ?1 LIMIT 1`
    )
      .bind(body.copy_token_from_domain_id.trim())
      .first<{ dns_api_token_enc: string; dns_api_token_hint: string | null }>();
    if (!src || !src.dns_api_token_enc) {
      return c.json({ error: 'Source domain has no saved Cloudflare DNS API token to reuse.' }, 400);
    }
    nextTokenEnc = src.dns_api_token_enc;
    nextTokenHint = src.dns_api_token_hint;
  }

  let nextRouterTokenEnc = existing.router_api_token_enc ?? '';
  let nextRouterTokenHint = existing.router_api_token_hint ?? null;
  const rawRouterToken = (body.router_api_token ?? '').trim();
  if (body.clear_router_api_token) {
    nextRouterTokenEnc = '';
    nextRouterTokenHint = null;
  } else if (rawRouterToken) {
    if (rawRouterToken.length < 8) {
      return c.json({ error: 'Router API Token looks too short.' }, 400);
    }
    const aesSecret = await resolveEncryptionSecret(c.env);
    nextRouterTokenEnc = await encryptToken(rawRouterToken, aesSecret);
    nextRouterTokenHint = getTokenHint(rawRouterToken);
  } else if (body.copy_router_token_from_domain_id && body.copy_router_token_from_domain_id.trim()) {
    const src = await c.env.MASTER_DB.prepare(
      `SELECT router_api_token_enc, router_api_token_hint FROM managed_domains WHERE id = ?1 LIMIT 1`
    )
      .bind(body.copy_router_token_from_domain_id.trim())
      .first<{ router_api_token_enc: string | null; router_api_token_hint: string | null }>();
    if (!src || !src.router_api_token_enc) {
      return c.json({ error: 'Source domain has no saved Router API token to reuse.' }, 400);
    }
    nextRouterTokenEnc = src.router_api_token_enc;
    nextRouterTokenHint = src.router_api_token_hint;
  }

  const nextAllowDemo = body.allow_for_demo === undefined ? existing.allow_for_demo : body.allow_for_demo ? 1 : 0;
  const nextAllowReseller =
    body.allow_for_reseller === undefined ? existing.allow_for_reseller : body.allow_for_reseller ? 1 : 0;
  const nextIsActive = body.is_active === undefined ? existing.is_active : body.is_active ? 1 : 0;
  const ts = nowIso();

  await c.env.MASTER_DB.prepare(
    `UPDATE managed_domains
     SET domain_name = ?1,
         zone_id = ?2,
         dns_api_token_enc = ?3,
         dns_api_token_hint = ?4,
         router_account_id = ?5,
         router_kv_namespace_id = ?6,
         router_api_token_enc = ?7,
         router_api_token_hint = ?8,
         default_cname_target = ?9,
         allow_for_demo = ?10,
         allow_for_reseller = ?11,
         is_active = ?12,
         updated_at = ?13
     WHERE id = ?14`
  )
    .bind(
      nextDomainName,
      nextZoneId,
      nextTokenEnc,
      nextTokenHint,
      nextRouterAccountId,
      nextRouterKvId,
      nextRouterTokenEnc,
      nextRouterTokenHint,
      nextCnameTarget,
      nextAllowDemo,
      nextAllowReseller,
      nextIsActive,
      ts,
      id
    )
    .run();

  const updated = await c.env.MASTER_DB.prepare(
    `SELECT * FROM managed_domains WHERE id = ?1 LIMIT 1`
  )
    .bind(id)
    .first<ManagedDomainDbRow>();

  return c.json({
    ok: true,
    domain: updated ? serializeManagedDomainRow(updated) : null,
  });
}

app.put('/api/admin/managed-domains/:id', verifyAdminAuth, handleUpdateManagedDomain);
app.patch('/api/admin/managed-domains/:id', verifyAdminAuth, handleUpdateManagedDomain);

// DELETE /api/admin/managed-domains/:id — Remove a base domain from the Managed Domains Pool
app.delete('/api/admin/managed-domains/:id', verifyAdminAuth, async (c: AppContext) => {
  const id = (c.req.param('id') ?? '').trim();
  if (!id) return c.json({ error: 'Managed domain ID is required.' }, 400);

  const existing = await c.env.MASTER_DB.prepare(
    `SELECT id, domain_name FROM managed_domains WHERE id = ?1 LIMIT 1`
  )
    .bind(id)
    .first<{ id: string; domain_name: string }>();
  if (!existing) return c.json({ error: 'Managed domain not found.' }, 404);

  await c.env.MASTER_DB.prepare(`DELETE FROM managed_domains WHERE id = ?1`).bind(id).run();
  return c.json({ ok: true, deleted_id: id, domain_name: existing.domain_name });
});

// POST /api/admin/managed-domains/test & /api/admin/managed-domains/:id/test — Live Cloudflare Zone + DNS + ROUTES_KV verification
async function handleTestManagedDomain(c: AppContext) {
  const paramId = (c.req.param('id') ?? '').trim();
  const body = (await c.req.json().catch(() => ({}))) as {
    id?: string;
    domain_name?: string;
    zone_id?: string;
    dns_api_token?: string;
    copy_token_from_domain_id?: string;
    router_account_id?: string;
    router_kv_namespace_id?: string;
    router_api_token?: string;
    copy_router_token_from_domain_id?: string;
  };

  const targetId = paramId || (body.id ?? '').trim();
  const saved = targetId ? await resolveManagedDomainById(c.env, targetId) : null;

  const rawDomain = (body.domain_name ?? saved?.domain_name ?? '').trim();
  const domainCheck = rawDomain ? normalizeDomain(rawDomain) : { valid: true, normalized: '' };
  if (rawDomain && !domainCheck.valid) {
    return c.json({ ok: false, error: domainCheck.error ?? 'Invalid domain name.' }, 400);
  }

  const zoneId = (body.zone_id ?? saved?.zone_id ?? '').trim();
  let token = (body.dns_api_token ?? '').trim();
  if (!token && body.copy_token_from_domain_id?.trim()) {
    const src = await resolveManagedDomainById(c.env, body.copy_token_from_domain_id.trim());
    token = src?.api_token ?? '';
  }
  if (!token && saved?.api_token) {
    token = saved.api_token;
  }

  if (!zoneId) {
    return c.json({ ok: false, error: 'Cloudflare Zone ID is required to test DNS connection.' }, 400);
  }
  if (!token) {
    return c.json(
      { ok: false, error: 'Cloudflare DNS API Token is missing. Paste a token or reuse an existing domain token.' },
      400
    );
  }

  const result = await verifyCloudflareMasterZone(token, zoneId, domainCheck.normalized || undefined);
  if (!result.ok) {
    return c.json(
      { ok: false, error: result.error, zone_name: result.zone_name, zone_status: result.zone_status },
      400
    );
  }

  const routerAccountId = (body.router_account_id ?? saved?.router_account_id ?? '').trim();
  const routerKvNamespaceId = (
    body.router_kv_namespace_id ??
    saved?.router_kv_namespace_id ??
    ''
  ).trim();
  let routerToken = (body.router_api_token ?? '').trim();
  if (!routerToken && body.copy_router_token_from_domain_id?.trim()) {
    const src = await resolveManagedDomainById(c.env, body.copy_router_token_from_domain_id.trim());
    routerToken = src?.router_api_token ?? '';
  }
  if (!routerToken && saved?.router_api_token) {
    routerToken = saved.router_api_token;
  }

  let routerKvVerified: boolean | undefined;
  const hasAnyRouterField = Boolean(
    body.router_account_id?.trim() ||
      body.router_kv_namespace_id?.trim() ||
      body.router_api_token?.trim() ||
      body.copy_router_token_from_domain_id?.trim() ||
      (saved?.router_account_id && saved?.router_kv_namespace_id)
  );

  if (hasAnyRouterField) {
    if (!routerAccountId || !routerKvNamespaceId || !routerToken) {
      return c.json(
        {
          ok: false,
          zone_id: result.zone_id,
          zone_name: result.zone_name,
          zone_status: result.zone_status,
          dns_permission_verified: result.dns_permission_verified,
          router_kv_verified: false,
          error: 'Zone DNS verified, but Router KV config is incomplete (provide Router Account ID, ROUTES_KV Namespace ID, and Router API Token).',
        },
        400
      );
    }

    const kvCheck = await verifyRouterKvNamespace(routerToken, routerAccountId, routerKvNamespaceId);
    if (!kvCheck.ok) {
      return c.json(
        {
          ok: false,
          zone_id: result.zone_id,
          zone_name: result.zone_name,
          zone_status: result.zone_status,
          dns_permission_verified: result.dns_permission_verified,
          router_kv_verified: false,
          error: `Zone DNS verified, but ROUTES_KV check failed: ${kvCheck.error ?? 'Unknown error'}`,
        },
        400
      );
    }
    routerKvVerified = true;
  }

  return c.json({
    ok: true,
    zone_id: result.zone_id,
    zone_name: result.zone_name,
    zone_status: result.zone_status,
    dns_permission_verified: result.dns_permission_verified,
    router_kv_verified: routerKvVerified,
  });
}

app.post('/api/admin/managed-domains/test', verifyAdminAuth, handleTestManagedDomain);
app.post('/api/admin/managed-domains/:id/test', verifyAdminAuth, handleTestManagedDomain);

// POST /api/admin/deployments/:id/check-subdomain-dns — Live check & on-demand sync of Managed Domain ROUTES_KV / Custom Domain / CNAME status
app.post('/api/admin/deployments/:id/check-subdomain-dns', verifyAdminAuth, async (c: AppContext) => {
  await ensureManagedDomainsRouterColumns(c.env.MASTER_DB);
  const id = (c.req.param('id') ?? '').trim();
  if (!id) return c.json({ error: 'Deployment ID is required.' }, 400);

  const dep = await c.env.MASTER_DB.prepare(
    `SELECT id, status, cf_account_id, client_worker_name, workers_dev_url, domain_normalized, buyer_domain, branded_subdomain, cf_dns_record_id, managed_domain_id, subdomain_dns_status
     FROM deployments WHERE id = ?1 LIMIT 1`
  )
    .bind(id)
    .first<{
      id: string;
      status: string;
      cf_account_id: string | null;
      client_worker_name: string | null;
      workers_dev_url: string | null;
      domain_normalized: string;
      buyer_domain: string | null;
      branded_subdomain: string | null;
      cf_dns_record_id: string | null;
      managed_domain_id: string | null;
      subdomain_dns_status: SubdomainDnsStatus | null;
    }>();
  if (!dep) return c.json({ error: 'Deployment not found.' }, 404);

  const protectedRoots = await getProtectedManagedRootNames(c.env);
  let targetFqdn = dep.branded_subdomain ? normalizeKvSubdomainKey(dep.branded_subdomain) : null;
  if (!targetFqdn) {
    for (const candidate of [dep.buyer_domain, dep.domain_normalized]) {
      if (!candidate) continue;
      const hostCheck = validateHostAgainstProtectedRoots(
        normalizeKvSubdomainKey(candidate),
        protectedRoots
      );
      if (hostCheck.valid && hostCheck.matchedManagedRoot) {
        targetFqdn = hostCheck.normalized;
        break;
      }
    }
  }

  let matchedDom: ManagedDomainRuntimeRecord | null = null;
  if (dep.managed_domain_id) {
    matchedDom = await resolveManagedDomainById(c.env, dep.managed_domain_id);
  }
  if (!matchedDom && targetFqdn) {
    const allDomains = await c.env.MASTER_DB.prepare(`SELECT * FROM managed_domains`).all<ManagedDomainDbRow>();
    for (const row of allDomains.results) {
      if (targetFqdn.endsWith(`.${row.domain_name.toLowerCase()}`)) {
        matchedDom = await hydrateManagedDomainRuntime(c.env, row);
        break;
      }
    }
  }

  const isNativeCustom = Boolean(targetFqdn && isNativeCustomDomainHost(targetFqdn));
  const globalCfg = await resolveMasterDomainRuntimeConfig(c.env);
  const routerConfigured =
    !isNativeCustom &&
    Boolean(
      (matchedDom?.router_account_id && matchedDom?.router_kv_namespace_id && matchedDom?.router_api_token) ||
        (globalCfg.router_account_id && globalCfg.router_kv_namespace_id && globalCfg.router_api_token)
    );
  const needsSync =
    Boolean(targetFqdn) &&
    (!dep.cf_dns_record_id ||
      dep.subdomain_dns_status === 'dns_error' ||
      (isNativeCustom && !dep.cf_dns_record_id.startsWith('wdom:')) ||
      (routerConfigured && !dep.cf_dns_record_id.startsWith('kvroute:')));

  if (needsSync && targetFqdn && dep.status === 'live') {
    let cfAccountIdRaw: string | null = null;
    let rawWorkerTok: string | null = null;
    let accountSubdomain: string | null = null;
    if (dep.cf_account_id) {
      const cfAcct = await c.env.MASTER_DB.prepare(
        `SELECT cf_account_id, api_token_enc, account_subdomain FROM cf_accounts WHERE id = ?1 OR cf_account_id = ?1 LIMIT 1`
      )
        .bind(dep.cf_account_id)
        .first<{ cf_account_id: string; api_token_enc: string; account_subdomain: string | null }>();
      if (cfAcct) {
        cfAccountIdRaw = cfAcct.cf_account_id;
        accountSubdomain = cfAcct.account_subdomain;
        try {
          const encSecret = await resolveEncryptionSecret(c.env);
          rawWorkerTok = (await decryptToken(cfAcct.api_token_enc, encSecret)).trim() || null;
        } catch {
          rawWorkerTok = null;
        }
      }
    }

    const candidateWorkerName =
      (dep.client_worker_name ?? '').trim() ||
      `site-${dep.id.replace(/[^a-z0-9]/gi, '').toLowerCase()}`;
    const capturedOutputHost = await resolveVerifiedLiveOutputHostname({
      callbackUrls: [],
      fallbackStoredUrls: [dep.workers_dev_url],
      forbiddenHost: targetFqdn,
      cfAccountId: cfAccountIdRaw,
      workerApiToken: rawWorkerTok,
      workerName: candidateWorkerName,
      fallbackAccountSubdomain: accountSubdomain,
      allowSubdomainFallbackOnSuccess: true,
    });

    if (capturedOutputHost || (isNativeCustom && candidateWorkerName)) {
      const subRes = await provisionAutomatedBrandedSubdomain(c.env, {
        purpose: 'reseller',
        exactFqdn: targetFqdn,
        managedDomainId: dep.managed_domain_id ?? matchedDom?.id ?? null,
        targetUrlOrHost: capturedOutputHost,
        requireLiveOutputTarget: !isNativeCustom,
        existingRecordId: dep.cf_dns_record_id,
        workerAccountId: cfAccountIdRaw,
        workerApiToken: rawWorkerTok,
        workerName: candidateWorkerName,
        comment: `ZxStudio manual sync (${dep.id})`,
        excludeDeploymentId: dep.id,
        skipPurposeCheck: true,
      });

      const ts = nowIso();
      if (subRes.ok && subRes.record_id) {
        const syncMsg =
          subRes.routing_mode === 'router_kv'
            ? `Synced to ROUTES_KV: ${targetFqdn} -> https://${capturedOutputHost}`
            : subRes.routing_mode === 'worker_custom_domain'
              ? `Attached Cloudflare Workers Custom Domain: ${targetFqdn} -> Worker ${candidateWorkerName}`
              : `Synced ${targetFqdn} -> ${capturedOutputHost ?? candidateWorkerName} (${subRes.routing_mode ?? 'dns'})`;
        await c.env.MASTER_DB.prepare(
          `UPDATE deployments
           SET branded_subdomain = ?1,
               cf_dns_record_id = ?2,
               managed_domain_id = ?3,
               workers_dev_url = COALESCE(NULLIF(?4, ''), workers_dev_url),
               subdomain_dns_status = ?5,
               subdomain_dns_error = ?6,
               ssl_detail = ?7,
               updated_at = ?8
           WHERE id = ?9`
        )
          .bind(
            targetFqdn,
            subRes.record_id,
            subRes.managed_domain_id,
            capturedOutputHost ? `https://${capturedOutputHost}` : '',
            subRes.dns_status,
            subRes.warning ?? null,
            syncMsg,
            ts,
            dep.id
          )
          .run();
        await writeLog(c, dep.id, subRes.warning ? 'warn' : 'success', 'dns', syncMsg);
        return c.json({
          ok: true,
          branded_subdomain: targetFqdn,
          cf_dns_record_id: subRes.record_id,
          managed_domain_id: subRes.managed_domain_id,
          subdomain_dns_status: subRes.dns_status,
          ssl_detail: syncMsg,
          detail: syncMsg,
        });
      }

      const errMsg = subRes.error ?? 'Failed to sync subdomain route in Cloudflare.';
      await c.env.MASTER_DB.prepare(
        `UPDATE deployments
         SET subdomain_dns_status = 'dns_error',
             subdomain_dns_error = ?1,
             ssl_detail = ?1,
             updated_at = ?2
         WHERE id = ?3`
      )
        .bind(errMsg.slice(0, 500), ts, dep.id)
        .run();
      await writeLog(c, dep.id, 'error', 'dns', errMsg);
      return c.json(
        {
          ok: false,
          branded_subdomain: targetFqdn,
          subdomain_dns_status: 'dns_error',
          detail: errMsg,
        },
        400
      );
    }
  }

  if (!dep.cf_dns_record_id) {
    return c.json(
      {
        ok: false,
        status: 'dns_error',
        detail: targetFqdn
          ? `No Custom Domain or DNS record attached for ${targetFqdn} yet, and no live Worker output URL (*.workers.dev) could be resolved. Re-deploy to capture the live Worker URL.`
          : 'No Managed Domain Custom Domain or DNS record is attached to this host.',
      },
      400
    );
  }

  let zoneId = matchedDom?.zone_id || globalCfg.cloudflare_zone_id;
  let apiToken = matchedDom?.api_token || globalCfg.api_token;
  let routerToken = matchedDom?.router_api_token || globalCfg.router_api_token;
  const parsedWdom = parseWorkerCustomDomainRef(dep.cf_dns_record_id);
  const workerToken = parsedWdom.isWorkerDomain
    ? await resolveWorkerTokenForAccountId(c.env, parsedWdom.accountId)
    : null;
  const parsedKv = parseRouterKvRouteRef(dep.cf_dns_record_id);

  if (parsedKv.isRouterKv && !routerToken && !apiToken) {
    return c.json({ ok: false, status: 'dns_error', detail: 'Router API Token is not configured to check ROUTES_KV mapping.' }, 400);
  }
  if (!parsedKv.isRouterKv && (!zoneId || !apiToken) && !workerToken) {
    return c.json({ ok: false, status: 'dns_error', detail: 'Managed Domain Cloudflare DNS credentials are not configured.' }, 400);
  }

  const check = await checkSubdomainDnsRecordStatus(
    apiToken,
    zoneId,
    dep.cf_dns_record_id,
    workerToken,
    routerToken
  );
  const ts = nowIso();
  await c.env.MASTER_DB.prepare(
    `UPDATE deployments
     SET subdomain_dns_status = ?1,
         subdomain_dns_error = ?2,
         ssl_detail = ?3,
         updated_at = ?4
     WHERE id = ?5`
  )
    .bind(
      check.status,
      check.status === 'dns_error' ? check.detail.slice(0, 500) : null,
      check.detail.slice(0, 500),
      ts,
      dep.id
    )
    .run();

  return c.json({
    ok: check.status !== 'dns_error',
    branded_subdomain: targetFqdn ?? dep.branded_subdomain,
    cf_dns_record_id: dep.cf_dns_record_id,
    managed_domain_id: dep.managed_domain_id ?? matchedDom?.id ?? null,
    subdomain_dns_status: check.status,
    ssl_detail: check.detail,
    detail: check.detail,
  });
});

// POST /api/admin/deployments/:id/force-sync-kv — 1-click admin Force Sync to Cloudflare ROUTES_KV (extracts GitHub log URL or uses stored/CF Worker URL)
app.post('/api/admin/deployments/:id/force-sync-kv', verifyAdminAuth, async (c: AppContext) => {
  const id = (c.req.param('id') ?? '').trim();
  if (!id) return c.json({ error: 'Deployment ID is required.' }, 400);

  const body = (await c.req.json().catch(() => ({}))) as { workers_dev_url?: string };
  const result = await syncDeploymentFromGithubOrFallback(c.env, id, {
    pollUntilComplete: false,
    overrideWorkersDevUrl: body.workers_dev_url ?? null,
  });

  if (!result.ok) {
    return c.json(result, result.status as 400 | 404 | 409 | 500);
  }
  return c.json(result);
});

// POST /api/admin/projects/:id/force-sync-kv — 1-click admin Force Sync KV for a project's latest Demo build
app.post('/api/admin/projects/:id/force-sync-kv', verifyAdminAuth, async (c: AppContext) => {
  const projectId = (c.req.param('id') ?? '').trim();
  if (!projectId) return c.json({ error: 'Project ID is required.' }, 400);

  const latestDemo = await c.env.MASTER_DB.prepare(
    `SELECT id FROM demo_deployments WHERE project_id = ?1 ORDER BY updated_at DESC LIMIT 1`
  )
    .bind(projectId)
    .first<{ id: string }>();

  if (!latestDemo) {
    return c.json({ ok: false, error: 'No demo deployment found for this project yet. Deploy Demo first.' }, 404);
  }

  const body = (await c.req.json().catch(() => ({}))) as { workers_dev_url?: string };
  const result = await syncDemoDeploymentFromGithubOrFallback(c.env, latestDemo.id, {
    pollUntilComplete: false,
    overrideWorkersDevUrl: body.workers_dev_url ?? null,
  });

  if (!result.ok) {
    return c.json(result, result.status as 400 | 404 | 409 | 500);
  }
  return c.json(result);
});

// PATCH /api/admin/settings — Save Site Branding, GitHub Integration, Support Links, optional site_url override & encrypted credentials
app.patch('/api/admin/settings', verifyAdminAuth, async (c: AppContext) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    site_name?: string;
    site_tagline?: string;
    site_url?: string;
    logo_url?: string | null;
    favicon_url?: string | null;
    google_login_enabled?: boolean;
    google_client_id?: string;
    google_client_secret?: string;
    clear_google_secret?: boolean;
    support_telegram?: string;
    support_whatsapp?: string;
    support_email?: string;
    admin_password?: string;
    bkash_number?: string;
    nagad_number?: string;
    rocket_number?: string;
    takapulse_gateway_url?: string;
    takapulse_enabled?: boolean;
    ns_deadline_hours?: number;
    default_billing_days?: number;
    master_r2_bucket?: string;
    auto_suspend_expired?: boolean;
    github_org?: string;
    github_default_workflow?: string;
    github_dispatch_token?: string;
    clear_github_token?: boolean;
  };

  if (body.site_url !== undefined) {
    const trimmedUrl = body.site_url.trim();
    if (trimmedUrl !== '' && !safeHttpsUrl(trimmedUrl)) {
      return c.json({ error: 'site_url override must be a valid https:// URL or left blank.' }, 400);
    }
    await upsertSetting(
      c.env.MASTER_DB,
      'site_url',
      trimmedUrl ? new URL(trimmedUrl).origin : ''
    );
  }

  if (body.site_name !== undefined) {
    const cleanName = body.site_name.trim().slice(0, 80);
    if (!cleanName) return c.json({ error: 'Site Name cannot be empty.' }, 400);
    await upsertSetting(c.env.MASTER_DB, 'site_name', cleanName);
  }

  if (body.site_tagline !== undefined) {
    await upsertSetting(c.env.MASTER_DB, 'site_tagline', body.site_tagline.trim().slice(0, 140));
  }

  if (body.logo_url !== undefined) {
    if (body.logo_url !== null && body.logo_url !== '' && !isSafeBrandAssetUrl(body.logo_url)) {
      return c.json({ error: 'Invalid logo image URL.' }, 400);
    }
    await upsertSetting(c.env.MASTER_DB, 'logo_url', body.logo_url ?? '');
  }

  if (body.favicon_url !== undefined) {
    if (body.favicon_url !== null && body.favicon_url !== '' && !isSafeBrandAssetUrl(body.favicon_url)) {
      return c.json({ error: 'Invalid favicon image URL.' }, 400);
    }
    await upsertSetting(c.env.MASTER_DB, 'favicon_url', body.favicon_url ?? '');
  }

  if (body.support_telegram !== undefined) {
    const raw = body.support_telegram.trim();
    if (raw && !resolveSafeSupportChannels({ support_telegram: raw }).telegramHref) {
      return c.json({ error: 'Enter a valid Telegram link (https://t.me/...) or @username.' }, 400);
    }
    await upsertSetting(c.env.MASTER_DB, 'support_telegram', raw.slice(0, 160));
  }

  if (body.support_whatsapp !== undefined) {
    const raw = body.support_whatsapp.trim();
    if (raw && !resolveSafeSupportChannels({ support_whatsapp: raw }).whatsappHref) {
      return c.json({ error: 'Enter a valid WhatsApp link (https://wa.me/...) or phone number.' }, 400);
    }
    await upsertSetting(c.env.MASTER_DB, 'support_whatsapp', raw.slice(0, 160));
  }

  if (body.support_email !== undefined) {
    const raw = body.support_email.trim().toLowerCase();
    if (raw && !resolveSafeSupportChannels({ support_email: raw }).emailHref) {
      return c.json({ error: 'Enter a valid support email address.' }, 400);
    }
    await upsertSetting(c.env.MASTER_DB, 'support_email', raw.slice(0, 160));
  }

  if (body.bkash_number !== undefined) {
    await upsertSetting(c.env.MASTER_DB, 'bkash_number', body.bkash_number.trim().slice(0, 40));
  }
  if (body.nagad_number !== undefined) {
    await upsertSetting(c.env.MASTER_DB, 'nagad_number', body.nagad_number.trim().slice(0, 40));
  }
  if (body.rocket_number !== undefined) {
    await upsertSetting(c.env.MASTER_DB, 'rocket_number', body.rocket_number.trim().slice(0, 40));
  }
  if (body.takapulse_gateway_url !== undefined) {
    const rawGw = body.takapulse_gateway_url.trim().replace(/\/+$/, '');
    if (rawGw && !validateGatewayOrigin(rawGw)) {
      return c.json({ error: 'TakaPulse App Base URL must be a valid public https:// URL.' }, 400);
    }
    await upsertTakaPulseSetting(c.env.MASTER_DB, 'takapulse_base_url', rawGw, false);
    await upsertTakaPulseSetting(c.env.MASTER_DB, 'takapulse_gateway_url', rawGw, false);
  }
  if (body.takapulse_enabled !== undefined) {
    await upsertTakaPulseSetting(c.env.MASTER_DB, 'takapulse_enabled', body.takapulse_enabled ? '1' : '0', false);
  }
  if (body.ns_deadline_hours !== undefined) {
    const hours = Math.max(24, Math.min(168, Math.round(Number(body.ns_deadline_hours) || 72)));
    await upsertSetting(c.env.MASTER_DB, 'ns_deadline_hours', String(hours));
  }
  if (body.default_billing_days !== undefined) {
    const days = Math.max(7, Math.min(365, Math.round(Number(body.default_billing_days) || 30)));
    await upsertSetting(c.env.MASTER_DB, 'default_billing_days', String(days));
  }
  if (body.master_r2_bucket !== undefined) {
    await upsertSetting(c.env.MASTER_DB, 'master_r2_bucket', body.master_r2_bucket.trim().slice(0, 100));
  }
  if (body.auto_suspend_expired !== undefined) {
    await upsertSetting(
      c.env.MASTER_DB,
      'auto_suspend_expired',
      body.auto_suspend_expired ? 'true' : 'false'
    );
  }

  // GitHub Integration settings
  if (body.github_org !== undefined) {
    const cleanOrg = body.github_org.trim();
    if (cleanOrg && !/^[A-Za-z0-9_.-]{1,100}$/.test(cleanOrg)) {
      return c.json({ error: 'GitHub Owner / Org may only contain letters, numbers, dots, underscores, or hyphens.' }, 400);
    }
    await upsertSetting(c.env.MASTER_DB, 'github_org', cleanOrg);
  }

  if (body.github_default_workflow !== undefined) {
    const cleanWorkflow = body.github_default_workflow.trim() || 'provision.yml';
    if (!/^[A-Za-z0-9_.-]+\.ya?ml$/.test(cleanWorkflow)) {
      return c.json({ error: 'Default Workflow File must end with .yml or .yaml (for example: provision.yml).' }, 400);
    }
    await upsertSetting(c.env.MASTER_DB, 'github_default_workflow', cleanWorkflow);
  }

  if (body.clear_github_token) {
    await upsertSetting(c.env.MASTER_DB, 'github_dispatch_token_enc', '', true);
    await upsertSetting(c.env.MASTER_DB, 'github_dispatch_token_hint', '', false);
  } else if (body.github_dispatch_token && body.github_dispatch_token.trim().length > 0) {
    const rawGhToken = body.github_dispatch_token.trim();
    const aesSecret = await resolveEncryptionSecret(c.env);
    const encrypted = await encryptToken(rawGhToken, aesSecret);
    const hint = getTokenHint(rawGhToken);
    await upsertSetting(c.env.MASTER_DB, 'github_dispatch_token_enc', encrypted, true);
    await upsertSetting(c.env.MASTER_DB, 'github_dispatch_token_hint', hint, false);
  }

  if (body.admin_password && body.admin_password.trim().length > 0) {
    const cleanPass = body.admin_password.trim();
    if (cleanPass.length < 8) {
      return c.json({ error: 'Admin password must be at least 8 characters.' }, 400);
    }
    const hashed = await hashPasswordSafe(cleanPass);
    await upsertSetting(c.env.MASTER_DB, 'admin_password_hash', hashed, true);
    if (c.env.MASTER_ENCRYPTION_KEY?.trim()) {
      try {
        const enc = await encryptToken(cleanPass, c.env.MASTER_ENCRYPTION_KEY);
        await upsertSetting(c.env.MASTER_DB, 'admin_password_enc', enc, true);
      } catch {
        // Non-fatal: admin_password_hash is safely persisted
      }
    }
  }

  if (body.google_login_enabled !== undefined) {
    await upsertSetting(
      c.env.MASTER_DB,
      'google_login_enabled',
      body.google_login_enabled ? 'true' : 'false'
    );
  }

  if (body.google_client_id !== undefined) {
    await upsertSetting(c.env.MASTER_DB, 'google_client_id', body.google_client_id.trim());
  }

  if (body.clear_google_secret) {
    await upsertSetting(c.env.MASTER_DB, 'google_client_secret_enc', '', true);
    await upsertSetting(c.env.MASTER_DB, 'google_client_secret_hint', '', false);
  } else if (body.google_client_secret && body.google_client_secret.trim().length > 0) {
    const rawSecret = body.google_client_secret.trim();
    const aesSecret = await resolveEncryptionSecret(c.env);
    const encrypted = await encryptToken(rawSecret, aesSecret);
    const hint = getTokenHint(rawSecret);
    await upsertSetting(c.env.MASTER_DB, 'google_client_secret_enc', encrypted, true);
    await upsertSetting(c.env.MASTER_DB, 'google_client_secret_hint', hint, false);
  }

  const refreshed = await readSettingsMap(c.env.MASTER_DB);
  const origin = await resolveRequestOrigin(c, refreshed);
  return c.json({
    ok: true,
    detected_origin: origin,
    google_redirect_uri: `${origin}/api/auth/google/callback`,
    google_client_secret_configured: Boolean(
      refreshed.google_client_secret_enc || c.env.GOOGLE_CLIENT_SECRET
    ),
    google_client_secret_hint: refreshed.google_client_secret_hint || null,
    github_token_configured: Boolean(
      refreshed.github_dispatch_token_enc || c.env.GITHUB_DISPATCH_TOKEN
    ),
    github_token_hint: refreshed.github_dispatch_token_hint || null,
  });
});

// ---------------------------------------------------------------------------
// Custom Introduction & Telegram Bot Branding Admin API + Webhook Handler
// ---------------------------------------------------------------------------

// GET /api/admin/bot-intro — Reads Custom Introduction & Telegram Bot Branding config (never exposes raw secrets)
app.get('/api/admin/bot-intro', verifyAdminAuth, async (c: AppContext) => {
  const botId = normalizeBotIdSlug(c.req.query('bot_id') ?? 'default');
  const settingsMap = await readSettingsMap(c.env.MASTER_DB);
  const origin = await resolveRequestOrigin(c, settingsMap);
  const config = await getCachedBotIntro(c.env.MASTER_DB, c.env, botId);
  c.header('Cache-Control', 'no-store');
  return c.json({
    ok: true,
    config: serializePublicBotIntro(config, origin),
  });
});

// PUT /api/admin/bot-intro — Saves Custom Introduction & Branding to D1 and immediately invalidates Worker memory cache
app.put('/api/admin/bot-intro', verifyAdminAuth, async (c: AppContext) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    bot_id?: string;
    bot_name?: string;
    bot_tagline?: string;
    welcome_message?: string;
    parse_mode?: BotIntroParseMode;
    banner_image_url?: string;
    inline_buttons?: Array<{ id?: string; label?: string; url?: string }>;
    bot_token?: string;
    clear_bot_token?: boolean;
    webhook_secret?: string;
    clear_webhook_secret?: boolean;
  };

  const botId = normalizeBotIdSlug(body.bot_id ?? 'default');
  const botName = (body.bot_name ?? '').trim().slice(0, 80);
  const botTagline = (body.bot_tagline ?? '').trim().slice(0, 140);
  const welcomeMessage = (body.welcome_message ?? '').trim().slice(0, 4096);
  const parseMode = normalizeBotParseMode(body.parse_mode);
  const bannerImageUrl = (body.banner_image_url ?? '').trim().slice(0, 2048);

  if (!botName) {
    return c.json({ error: 'Bot Name is required.' }, 400);
  }
  if (!welcomeMessage) {
    return c.json({ error: 'Welcome / Start (/start) Message cannot be empty.' }, 400);
  }
  if (bannerImageUrl && !isSafeIntroBannerUrl(bannerImageUrl)) {
    return c.json(
      { error: 'Intro Banner Image URL must be a valid public https:// image URL.' },
      400
    );
  }

  const rawButtons = Array.isArray(body.inline_buttons) ? body.inline_buttons : [];
  if (rawButtons.length > 8) {
    return c.json({ error: 'You can configure up to 8 inline buttons.' }, 400);
  }

  const cleanButtons: BotIntroButton[] = [];
  for (let i = 0; i < rawButtons.length; i++) {
    const btn = rawButtons[i];
    const label = (btn?.label ?? '').trim().slice(0, 64);
    const url = (btn?.url ?? '').trim().slice(0, 2048);
    if (!label) {
      return c.json({ error: `Button #${i + 1} requires a label.` }, 400);
    }
    if (!isSafeTelegramButtonUrl(url)) {
      return c.json(
        { error: `Button "${label}" must use a valid public https://, http://, or tg:// URL.` },
        400
      );
    }
    cleanButtons.push({
      id: typeof btn?.id === 'string' && btn.id.trim() ? btn.id.trim().slice(0, 48) : `btn_${i + 1}`,
      label,
      url,
    });
  }

  try {
    await ensureSchema(c.env.MASTER_DB);

    const existing = await c.env.MASTER_DB.prepare(
      `SELECT bot_token_enc, bot_token_hint, webhook_secret_enc, webhook_secret_hint
       FROM bot_intro_configs
       WHERE bot_id = ?1
       LIMIT 1`
    )
      .bind(botId)
      .first<{
        bot_token_enc: string | null;
        bot_token_hint: string | null;
        webhook_secret_enc: string | null;
        webhook_secret_hint: string | null;
      }>();

    let nextBotTokenEnc = existing?.bot_token_enc ?? '';
    let nextBotTokenHint = existing?.bot_token_hint ?? '';
    if (body.clear_bot_token) {
      nextBotTokenEnc = '';
      nextBotTokenHint = '';
    } else if (body.bot_token && body.bot_token.trim()) {
      const rawToken = body.bot_token.trim();
      if (!/^\d{5,15}:[A-Za-z0-9_-]{20,120}$/.test(rawToken)) {
        return c.json(
          { error: 'Telegram Bot Token format looks invalid (expected format: 123456789:AAH...).' },
          400
        );
      }
      const aesSecret = await resolveEncryptionSecret(c.env);
      nextBotTokenEnc = await encryptToken(rawToken, aesSecret);
      nextBotTokenHint = getTokenHint(rawToken);
    }

    let nextWebhookSecretEnc = existing?.webhook_secret_enc ?? '';
    let nextWebhookSecretHint = existing?.webhook_secret_hint ?? '';
    if (body.clear_webhook_secret) {
      nextWebhookSecretEnc = '';
      nextWebhookSecretHint = '';
    } else if (body.webhook_secret && body.webhook_secret.trim()) {
      const rawSecret = body.webhook_secret.trim();
      if (!/^[A-Za-z0-9_-]{8,256}$/.test(rawSecret)) {
        return c.json(
          { error: 'Webhook Secret Token must be 8–256 letters, numbers, hyphens, or underscores.' },
          400
        );
      }
      const aesSecret = await resolveEncryptionSecret(c.env);
      nextWebhookSecretEnc = await encryptToken(rawSecret, aesSecret);
      nextWebhookSecretHint = getTokenHint(rawSecret);
    }

    const updatedAt = nowIso();
    await c.env.MASTER_DB.prepare(
      `INSERT INTO bot_intro_configs (
         bot_id, bot_name, bot_tagline, welcome_message, parse_mode,
         banner_image_url, inline_buttons_json,
         bot_token_enc, bot_token_hint,
         webhook_secret_enc, webhook_secret_hint, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
       ON CONFLICT(bot_id) DO UPDATE SET
         bot_name = excluded.bot_name,
         bot_tagline = excluded.bot_tagline,
         welcome_message = excluded.welcome_message,
         parse_mode = excluded.parse_mode,
         banner_image_url = excluded.banner_image_url,
         inline_buttons_json = excluded.inline_buttons_json,
         bot_token_enc = excluded.bot_token_enc,
         bot_token_hint = excluded.bot_token_hint,
         webhook_secret_enc = excluded.webhook_secret_enc,
         webhook_secret_hint = excluded.webhook_secret_hint,
         updated_at = excluded.updated_at`
    )
      .bind(
        botId,
        botName,
        botTagline,
        welcomeMessage,
        parseMode,
        bannerImageUrl,
        JSON.stringify(cleanButtons),
        nextBotTokenEnc,
        nextBotTokenHint,
        nextWebhookSecretEnc,
        nextWebhookSecretHint,
        updatedAt
      )
      .run();

    // Immediately invalidate Worker memory cache so /start replies reflect changes on next request
    invalidateBotIntroCache(botId);

    const settingsMap = await readSettingsMap(c.env.MASTER_DB);
    const origin = await resolveRequestOrigin(c, settingsMap);
    const fresh = await getCachedBotIntro(c.env.MASTER_DB, c.env, botId);

    return c.json({
      ok: true,
      cache_invalidated: true,
      config: serializePublicBotIntro(fresh, origin),
    });
  } catch (err) {
    return c.json(
      {
        error: `Failed to save Custom Introduction settings: ${
          err instanceof Error ? err.message : 'Unexpected database error.'
        }`,
      },
      500
    );
  }
});

/**
 * POST /api/webhook/telegram/:botId
 *
 * Telegram Bot Webhook Handler:
 *   - Uses Worker in-memory cache (90s TTL, invalidated immediately on Admin save) to avoid D1 reads on every update.
 *   - When a user sends `/start` in a private chat (DM), replies with the configured Custom Introduction
 *     (optional banner image via sendPhoto, dynamic placeholder-formatted message, and inline keyboard buttons).
 */
app.post('/api/webhook/telegram/:botId', async (c: AppContext) => {
  const rawBotId = (c.req.param('botId') ?? '').trim();
  if (!rawBotId || !/^[A-Za-z0-9_-]{1,64}$/.test(rawBotId)) {
    return c.json({ ok: false, error: 'Invalid botId parameter.' }, 400);
  }

  const botId = normalizeBotIdSlug(rawBotId);
  const config = await getCachedBotIntro(c.env.MASTER_DB, c.env, botId);

  // Verify Telegram webhook secret header if configured
  if (config.webhook_secret) {
    const providedSecret = (c.req.header('x-telegram-bot-api-secret-token') ?? '').trim();
    if (!providedSecret || !timingSafeEqual(providedSecret, config.webhook_secret)) {
      return c.json({ ok: false, error: 'Unauthorized Telegram webhook secret token.' }, 401);
    }
  }

  const update = (await c.req.json().catch(() => null)) as {
    message?: {
      text?: string;
      chat?: {
        id?: number | string;
        type?: string;
        title?: string;
      };
      from?: {
        id?: number;
        first_name?: string;
        last_name?: string;
        username?: string;
      };
    };
  } | null;

  const message = update?.message;
  const chatId = message?.chat?.id;
  const chatType = message?.chat?.type;
  const text = typeof message?.text === 'string' ? message.text.trim() : '';

  // Reply only to `/start` sent in a private chat (DM)
  if (!chatId || chatType !== 'private') {
    return c.json({ ok: true, ignored: true });
  }

  const startMatch = text.match(/^\/start(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/i);
  if (!startMatch) {
    return c.json({ ok: true, ignored: true });
  }

  if (!config.bot_token) {
    return c.json({
      ok: false,
      skipped: true,
      error: 'Telegram Bot Token is not configured in Admin Settings or TELEGRAM_BOT_TOKEN secret.',
    });
  }

  const fullName = [message?.from?.first_name, message?.from?.last_name]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .join(' ')
    .trim();
  const userDisplay =
    fullName ||
    (message?.from?.username ? `@${message.from.username}` : 'there');
  const startPayload = (startMatch[1] ?? '').trim().slice(0, 128);
  const botDisplayName = config.bot_name || 'Auto Web Delivery';
  const groupDisplay = startPayload || message?.chat?.title || botDisplayName;

  const formattedMessage = formatBotIntroMessage(
    config.welcome_message || DEFAULT_BOT_WELCOME_MESSAGE,
    {
      user: userDisplay,
      group: groupDisplay,
      bot_name: botDisplayName,
    },
    config.parse_mode
  );

  // Build inline keyboard rows (2 buttons per row for compact layout)
  const validButtons = config.inline_buttons.filter(
    (b) => b.label.trim().length > 0 && isSafeTelegramButtonUrl(b.url)
  );
  const inlineKeyboard: Array<Array<{ text: string; url: string }>> = [];
  for (let i = 0; i < validButtons.length; i += 2) {
    const row = validButtons.slice(i, i + 2).map((btn) => ({
      text: btn.label.trim(),
      url: btn.url.trim(),
    }));
    inlineKeyboard.push(row);
  }
  const replyMarkup =
    inlineKeyboard.length > 0 ? { inline_keyboard: inlineKeyboard } : undefined;
  const tgParseMode =
    config.parse_mode === 'HTML'
      ? 'HTML'
      : config.parse_mode === 'Markdown'
        ? 'Markdown'
        : undefined;

  const callTelegramApi = async (
    method: 'sendPhoto' | 'sendMessage',
    payload: Record<string, unknown>
  ): Promise<{ ok: boolean; status: number; description?: string }> => {
    const res = await fetch(`https://api.telegram.org/bot${config.bot_token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
    };
    return {
      ok: res.ok && Boolean(data.ok),
      status: res.status,
      description: data.description,
    };
  };

  try {
    const hasBanner = Boolean(
      config.banner_image_url && isSafeIntroBannerUrl(config.banner_image_url)
    );

    if (hasBanner && formattedMessage.length <= 1024) {
      let result = await callTelegramApi('sendPhoto', {
        chat_id: chatId,
        photo: config.banner_image_url,
        caption: formattedMessage,
        ...(tgParseMode ? { parse_mode: tgParseMode } : {}),
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      });

      // Fallback cleanly to plain text if admin's custom HTML/Markdown tags are malformed
      if (!result.ok && tgParseMode && result.status === 400) {
        result = await callTelegramApi('sendPhoto', {
          chat_id: chatId,
          photo: config.banner_image_url,
          caption: formattedMessage,
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        });
      }

      return c.json({
        ok: result.ok,
        method: 'sendPhoto',
        bot_id: botId,
        ...(result.ok ? {} : { error: result.description || 'Telegram API rejected sendPhoto.' }),
      });
    }

    if (hasBanner && formattedMessage.length > 1024) {
      await callTelegramApi('sendPhoto', {
        chat_id: chatId,
        photo: config.banner_image_url,
      });
    }

    let result = await callTelegramApi('sendMessage', {
      chat_id: chatId,
      text: formattedMessage.slice(0, 4096),
      ...(tgParseMode ? { parse_mode: tgParseMode } : {}),
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });

    if (!result.ok && tgParseMode && result.status === 400) {
      result = await callTelegramApi('sendMessage', {
        chat_id: chatId,
        text: formattedMessage.slice(0, 4096),
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      });
    }

    return c.json({
      ok: result.ok,
      method: 'sendMessage',
      bot_id: botId,
      ...(result.ok ? {} : { error: result.description || 'Telegram API rejected sendMessage.' }),
    });
  } catch (err) {
    return c.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Telegram webhook delivery failed.',
      },
      502
    );
  }
});

// POST /api/admin/github/test — Test saved (or newly entered) GitHub Dispatch Token via GET https://api.github.com/user
app.post('/api/admin/github/test', verifyAdminAuth, async (c: AppContext) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    github_dispatch_token?: string;
  };

  const inlineToken = (body.github_dispatch_token ?? '').trim();
  const token = inlineToken || (await resolveGithubDispatchToken(c.env));

  if (!token) {
    return c.json(
      { ok: false, error: 'No GitHub dispatch token is configured. Paste a token and save first.' },
      400
    );
  }

  try {
    const res = await fetch('https://api.github.com/user', {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'ZxStudio-ControlPanel/1.0',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: AbortSignal.timeout(8000),
    });

    const payload = (await res.json().catch(() => ({}))) as {
      login?: string;
      name?: string | null;
      message?: string;
    };

    if (!res.ok || !payload.login) {
      const detail = payload.message || `HTTP ${res.status}`;
      return c.json(
        { ok: false, error: `GitHub rejected the token (${res.status}): ${detail}` },
        400
      );
    }

    return c.json({
      ok: true,
      username: payload.login,
      name: payload.name ?? null,
      scopes: res.headers.get('x-oauth-scopes') ?? '',
    });
  } catch (err) {
    return c.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to reach GitHub API.',
      },
      502
    );
  }
});

// POST /api/admin/test-all-apis — Comprehensive live health check across all configured platform APIs & bindings
app.post('/api/admin/test-all-apis', verifyAdminAuth, async (c: AppContext) => {
  const timedCheck = async (
    key: string,
    label: string,
    runner: () => Promise<{
      status: ApiDiagnosticCheckResult['status'];
      summary: string;
      detail?: string;
    }>
  ): Promise<ApiDiagnosticCheckResult> => {
    const started = Date.now();
    try {
      const outcome = await runner();
      return {
        key,
        label,
        status: outcome.status,
        latency_ms: Math.max(0, Date.now() - started),
        summary: outcome.summary,
        detail: outcome.detail,
      };
    } catch (err) {
      return {
        key,
        label,
        status: 'error',
        latency_ms: Math.max(0, Date.now() - started),
        summary: err instanceof Error ? err.message : 'Unexpected diagnostic failure.',
      };
    }
  };

  const settingsMap = await readSettingsMap(c.env.MASTER_DB).catch(() => ({} as Record<string, string>));
  const masterCfg = await resolveMasterDomainRuntimeConfig(c.env, settingsMap).catch(() => null);

  const checks = await Promise.all([
    // 1. Master Database (D1)
    timedCheck('master_db', 'Master Database (Cloudflare D1)', async () => {
      if (!c.env.MASTER_DB) {
        return {
          status: 'error',
          summary: 'MASTER_DB binding is not attached to this Worker.',
        };
      }
      const probe = await c.env.MASTER_DB.prepare(`SELECT 1 AS ok`).first<{ ok: number }>();
      if (probe?.ok !== 1) {
        return { status: 'error', summary: 'D1 query did not return expected result.' };
      }
      const counts = await c.env.MASTER_DB.prepare(
        `SELECT
           (SELECT COUNT(*) FROM catalog_projects) AS projects,
           (SELECT COUNT(*) FROM deployments) AS deployments,
           (SELECT COUNT(*) FROM cf_accounts) AS cf_accounts`
      ).first<{ projects: number; deployments: number; cf_accounts: number }>();
      return {
        status: 'ok',
        summary: 'D1 SQLite online and responsive.',
        detail: counts
          ? `${counts.projects} packages · ${counts.deployments} hosts · ${counts.cf_accounts} CF pool accounts`
          : undefined,
      };
    }),

    // 2. Master Object Storage (R2)
    timedCheck('master_r2', 'Master Storage (Cloudflare R2)', async () => {
      if (!c.env.MASTER_R2) {
        return {
          status: 'warning',
          summary: 'MASTER_R2 binding not attached (using data-URI fallback for assets).',
        };
      }
      await c.env.MASTER_R2.list({ limit: 1 });
      return {
        status: 'ok',
        summary: 'MASTER_R2 bucket reachable and listable.',
        detail: settingsMap.master_r2_bucket
          ? `Bucket: ${settingsMap.master_r2_bucket}`
          : undefined,
      };
    }),

    // 3. GitHub Actions Dispatch API
    timedCheck('github', 'GitHub Integration (Actions Dispatch)', async () => {
      const token = await resolveGithubDispatchToken(c.env, settingsMap);
      if (!token) {
        return {
          status: 'unconfigured',
          summary: 'No GitHub dispatch token saved.',
          detail: 'Add a PAT with repo + actions:write in Admin Settings -> GitHub Integration.',
        };
      }
      const res = await fetch('https://api.github.com/user', {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'User-Agent': 'ZxStudio-ControlPanel/1.0',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: AbortSignal.timeout(8000),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        login?: string;
        name?: string | null;
        message?: string;
      };
      if (!res.ok || !payload.login) {
        return {
          status: 'error',
          summary: `GitHub API rejected token (HTTP ${res.status}).`,
          detail: payload.message || 'Check token expiration and actions:write permission.',
        };
      }
      const scopes = res.headers.get('x-oauth-scopes') || '';
      return {
        status: 'ok',
        summary: `Authenticated as @${payload.login}${payload.name ? ` (${payload.name})` : ''}.`,
        detail: scopes ? `Scopes: ${scopes}` : 'Fine-grained PAT verified.',
      };
    }),

    // 4. Managed Domains Pool — Cloudflare Zone DNS API
    timedCheck('managed_domains_dns', 'Managed Domains Pool (Cloudflare DNS)', async () => {
      if (!c.env.MASTER_DB) {
        return { status: 'error', summary: 'Database unavailable.' };
      }
      await ensureLegacyMasterDomainMigrated(c.env);
      const rows = await c.env.MASTER_DB.prepare(
        `SELECT * FROM managed_domains WHERE is_active = 1 ORDER BY created_at ASC`
      ).all<ManagedDomainDbRow>();

      if (rows.results.length === 0) {
        const nativeJahidHost = await resolveNativeJahidHostZone(c.env).catch(() => null);
        if (nativeJahidHost) {
          return {
            status: 'ok',
            summary: `Native Cloudflare Custom Domain zone ${nativeJahidHost.rootDomain} verified.`,
            detail: `Zone ${nativeJahidHost.zoneId.slice(0, 8)}… ready for *.jahid.host direct Workers Custom Domains.`,
          };
        }
        if (masterCfg?.cloudflare_zone_id && masterCfg?.api_token) {
          const check = await verifyCloudflareMasterZone(
            masterCfg.api_token,
            masterCfg.cloudflare_zone_id,
            masterCfg.master_domain || undefined
          );
          return check.ok
            ? {
                status: 'ok',
                summary: `Master zone ${check.zone_name ?? masterCfg.master_domain} verified.`,
              }
            : {
                status: 'error',
                summary: check.error ?? 'Master domain DNS verification failed.',
              };
        }
        return {
          status: 'unconfigured',
          summary: 'No active managed domains in pool.',
          detail: 'Add a domain (e.g. jahid.host) under Managed Domains Pool.',
        };
      }

      const results = await Promise.all(
        rows.results.map(async (row) => {
          const hydrated = await hydrateManagedDomainRuntime(c.env, row);
          if (!hydrated.zone_id || !hydrated.api_token) {
            return {
              domain: hydrated.domain_name,
              ok: false,
              skipped: Boolean(
                !isNativeCustomDomainHost(hydrated.domain_name) &&
                  hydrated.router_account_id &&
                  hydrated.router_kv_namespace_id &&
                  hydrated.router_api_token
              ),
              detail: 'Zone ID or DNS token missing',
            };
          }
          const verified = await verifyCloudflareMasterZone(
            hydrated.api_token,
            hydrated.zone_id,
            hydrated.domain_name
          );
          return {
            domain: hydrated.domain_name,
            ok: verified.ok,
            skipped: false,
            detail: verified.ok
              ? `zone ${verified.zone_status ?? 'active'}`
              : verified.error ?? 'DNS verification failed',
          };
        })
      );

      const failures = results.filter((r) => !r.ok && !r.skipped);
      const passed = results.filter((r) => r.ok);
      const kvOnly = results.filter((r) => r.skipped);

      if (failures.length > 0) {
        return {
          status: 'error',
          summary: `${passed.length}/${results.length} domain zones passed; ${failures.length} failed.`,
          detail: failures.map((f) => `${f.domain}: ${f.detail}`).join(' | '),
        };
      }
      if (passed.length === 0 && kvOnly.length > 0) {
        return {
          status: 'ok',
          summary: `${kvOnly.length} active domain(s) configured in ROUTES_KV-only mode.`,
          detail: kvOnly.map((d) => d.domain).join(', '),
        };
      }
      return {
        status: 'ok',
        summary: `All ${passed.length} active managed domain zone(s) verified.`,
        detail: passed.map((p) => `${p.domain} (${p.detail})`).join(' · '),
      };
    }),

    // 5. Reverse Proxy Router (Cloudflare ROUTES_KV) — bypassed for native *.jahid.host Custom Domains
    timedCheck('router_kv', 'Reverse Proxy Router (ROUTES_KV)', async () => {
      if (!c.env.MASTER_DB) {
        return { status: 'error', summary: 'Database unavailable.' };
      }
      await ensureManagedDomainsRouterColumns(c.env.MASTER_DB);
      await ensureLegacyMasterDomainMigrated(c.env);
      const rows = await c.env.MASTER_DB.prepare(
        `SELECT * FROM managed_domains WHERE is_active = 1 ORDER BY created_at ASC`
      ).all<ManagedDomainDbRow>();

      const targets: Array<{
        label: string;
        accountId: string;
        namespaceId: string;
        token: string;
      }> = [];
      const partialWarnings: string[] = [];
      const seenKey = new Set<string>();
      let hasNativeCustomDomain = false;

      for (const row of rows.results) {
        const hydrated = await hydrateManagedDomainRuntime(c.env, row);
        if (isNativeCustomDomainHost(hydrated.domain_name)) {
          hasNativeCustomDomain = true;
          continue;
        }
        const hasAny = Boolean(
          hydrated.router_account_id || hydrated.router_kv_namespace_id || hydrated.router_api_token
        );
        if (!hasAny) continue;
        if (
          !hydrated.router_account_id ||
          !hydrated.router_kv_namespace_id ||
          !hydrated.router_api_token
        ) {
          const miss: string[] = [];
          if (!hydrated.router_account_id) miss.push('router_account_id');
          if (!hydrated.router_kv_namespace_id) miss.push('router_kv_namespace_id');
          if (!hydrated.router_api_token) miss.push('router_api_token');
          partialWarnings.push(`${hydrated.domain_name} missing ${miss.join(', ')}`);
          continue;
        }
        const dedupe = `${hydrated.router_account_id}:${hydrated.router_kv_namespace_id}`;
        if (!seenKey.has(dedupe)) {
          seenKey.add(dedupe);
          targets.push({
            label: hydrated.domain_name,
            accountId: hydrated.router_account_id,
            namespaceId: hydrated.router_kv_namespace_id,
            token: hydrated.router_api_token,
          });
        }
      }

      if (
        targets.length === 0 &&
        masterCfg?.router_account_id &&
        masterCfg?.router_kv_namespace_id &&
        masterCfg?.router_api_token &&
        !isNativeCustomDomainHost(masterCfg.master_domain)
      ) {
        targets.push({
          label: masterCfg.master_domain || 'Global Router KV',
          accountId: masterCfg.router_account_id,
          namespaceId: masterCfg.router_kv_namespace_id,
          token: masterCfg.router_api_token,
        });
      }

      if (targets.length === 0 && partialWarnings.length > 0) {
        return {
          status: 'error',
          summary: 'Incomplete ROUTES_KV configuration.',
          detail: partialWarnings.join(' | '),
        };
      }
      if (targets.length === 0) {
        const nativeJahidHost = hasNativeCustomDomain
          ? true
          : Boolean(await resolveNativeJahidHostZone(c.env).catch(() => null));
        if (nativeJahidHost) {
          return {
            status: 'ok',
            summary: 'Native *.jahid.host Custom Domains active (ROUTES_KV bypassed).',
            detail: 'Deployed Workers bind directly to *.jahid.host on Cloudflare without reverse-proxy KV lookups.',
          };
        }
        return {
          status: 'unconfigured',
          summary: 'No ROUTES_KV namespace configured.',
          detail: 'Native Cloudflare Custom Domains (*.jahid.host) do not require ROUTES_KV.',
        };
      }

      const kvChecks = await Promise.all(
        targets.map(async (t) => {
          const check = await verifyRouterKvNamespace(t.token, t.accountId, t.namespaceId);
          return { ...t, ok: check.ok, error: check.error };
        })
      );

      const failures = kvChecks.filter((k) => !k.ok);
      if (failures.length > 0 || partialWarnings.length > 0) {
        return {
          status: 'error',
          summary: `${kvChecks.length - failures.length}/${kvChecks.length} ROUTES_KV namespace(s) reachable.`,
          detail: [
            ...failures.map((f) => `${f.label}: ${f.error ?? 'KV check failed'}`),
            ...partialWarnings,
          ].join(' | '),
        };
      }

      return {
        status: 'ok',
        summary: `Verified ${kvChecks.length} ROUTES_KV namespace(s) ready for auto-sync.`,
        detail: kvChecks.map((k) => `${k.label} (${k.namespaceId.slice(0, 8)}…)`).join(' · '),
      };
    }),

    // 6. Cloudflare Account Pool (`cf_accounts`)
    timedCheck('cf_accounts', 'Cloudflare Worker Pool Accounts', async () => {
      if (!c.env.MASTER_DB) {
        return { status: 'error', summary: 'Database unavailable.' };
      }
      const rows = await c.env.MASTER_DB.prepare(
        `SELECT id, label, cf_account_id, api_token_enc, purpose, status
         FROM cf_accounts
         WHERE status != 'disabled'
         ORDER BY created_at ASC`
      ).all<{
        id: string;
        label: string;
        cf_account_id: string;
        api_token_enc: string;
        purpose: string;
        status: string;
      }>();

      if (rows.results.length === 0) {
        return {
          status: 'unconfigured',
          summary: 'No active Cloudflare pool accounts configured.',
          detail: 'Add at least one account under CF Pool Manager to deploy demos & reseller sites.',
        };
      }

      const encSecret = await resolveEncryptionSecret(c.env);
      const accountChecks = await Promise.all(
        rows.results.map(async (acct) => {
          try {
            const rawToken = (await decryptToken(acct.api_token_enc, encSecret)).trim();
            const res = await verifyCloudflareAccount(rawToken, acct.cf_account_id);
            return {
              label: acct.label,
              purpose: acct.purpose,
              ok: res.ok,
              detail: res.ok
                ? res.subdomain
                  ? `${res.subdomain}.workers.dev`
                  : res.account_name ?? acct.cf_account_id
                : res.error ?? 'Token rejected',
            };
          } catch (err) {
            return {
              label: acct.label,
              purpose: acct.purpose,
              ok: false,
              detail: err instanceof Error ? err.message : 'Token decryption failed',
            };
          }
        })
      );

      const failed = accountChecks.filter((a) => !a.ok);
      if (failed.length > 0) {
        return {
          status: 'error',
          summary: `${accountChecks.length - failed.length}/${accountChecks.length} pool account(s) verified; ${failed.length} failed.`,
          detail: failed.map((f) => `${f.label}: ${f.detail}`).join(' | '),
        };
      }
      return {
        status: 'ok',
        summary: `All ${accountChecks.length} Cloudflare pool account(s) authenticated.`,
        detail: accountChecks.map((a) => `${a.label} (${a.purpose})`).join(' · '),
      };
    }),

    // 7. TakaPulse Payment Gateway
    timedCheck('takapulse', 'TakaPulse Payment Gateway', async () => {
      const tp = await resolveTakaPulseRuntimeConfig(c.env);
      if (!tp.baseUrl && !tp.hasBrandKey) {
        return {
          status: 'unconfigured',
          summary: 'TakaPulse checkout not configured.',
          detail: 'Set App Base URL and Brand Key in Admin Settings -> TakaPulse Payment Gateway.',
        };
      }
      if (!tp.baseUrl) {
        return {
          status: 'error',
          summary: 'TakaPulse Brand Key is saved, but App Base URL is missing.',
        };
      }
      if (!tp.brandKey) {
        return {
          status: 'error',
          summary: 'TakaPulse App Base URL is set, but Brand Key is missing or unreadable.',
        };
      }
      const originCheck = validateGatewayOrigin(tp.baseUrl);
      if (!originCheck.valid) {
        return {
          status: 'error',
          summary: originCheck.error ?? 'Invalid TakaPulse App Base URL.',
        };
      }
      const probeRes = await fetch(tp.baseUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
      });
      if (probeRes.status >= 500) {
        return {
          status: 'error',
          summary: `TakaPulse host returned HTTP ${probeRes.status}.`,
          detail: tp.baseUrl,
        };
      }
      return {
        status: tp.enabled ? 'ok' : 'warning',
        summary: tp.enabled
          ? `Gateway reachable (HTTP ${probeRes.status}) & Brand Key configured.`
          : `Gateway reachable (HTTP ${probeRes.status}), but TakaPulse toggle is disabled.`,
        detail: tp.baseUrl,
      };
    }),

    // 8. Telegram Bot API
    timedCheck('telegram_bot', 'Telegram Bot API', async () => {
      const bot = await readBotIntroFromDb(c.env.MASTER_DB, c.env, 'default');
      if (!bot.bot_token) {
        return {
          status: 'unconfigured',
          summary: 'No Telegram Bot Token configured.',
          detail: 'Optional: paste your BotFather token under Telegram Bot Branding.',
        };
      }
      const res = await fetch(`https://api.telegram.org/bot${bot.bot_token}/getMe`, {
        method: 'GET',
        signal: AbortSignal.timeout(8000),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        description?: string;
        result?: { username?: string; first_name?: string; id?: number };
      } | null;

      if (!res.ok || !payload?.ok || !payload.result) {
        return {
          status: 'error',
          summary: `Telegram API rejected bot token (HTTP ${res.status}).`,
          detail: payload?.description ?? 'Verify token with @BotFather.',
        };
      }
      return {
        status: 'ok',
        summary: `Connected to @${payload.result.username ?? payload.result.first_name ?? payload.result.id}.`,
        detail: bot.webhook_secret_configured
          ? 'Webhook secret token configured.'
          : 'No webhook secret token set (optional).',
      };
    }),

    // 9. Google OAuth 2.0
    timedCheck('google_oauth', 'Google Login (OAuth 2.0)', async () => {
      const clientId = (settingsMap.google_client_id || c.env.GOOGLE_CLIENT_ID || '').trim();
      const enabled = settingsMap.google_login_enabled === 'true' || settingsMap.google_login_enabled === '1';
      let hasSecret = Boolean((c.env.GOOGLE_CLIENT_SECRET ?? '').trim());
      if (settingsMap.google_client_secret_enc && settingsMap.google_client_secret_enc.trim()) {
        try {
          const aesSecret = await resolveEncryptionSecret(c.env);
          const dec = (await decryptToken(settingsMap.google_client_secret_enc, aesSecret)).trim();
          if (dec) hasSecret = true;
        } catch {
          return {
            status: 'error',
            summary: 'Google Client Secret failed AES-256-GCM decryption.',
            detail: 'Re-enter and save your Google Client Secret.',
          };
        }
      }

      if (!clientId && !hasSecret) {
        return {
          status: 'unconfigured',
          summary: 'Google OAuth 2.0 not configured.',
          detail: 'Optional: add Client ID & Client Secret under Google Login.',
        };
      }
      if (!clientId || !hasSecret) {
        return {
          status: 'error',
          summary: !clientId ? 'Google Client ID is missing.' : 'Google Client Secret is missing.',
        };
      }
      if (!clientId.endsWith('.apps.googleusercontent.com')) {
        return {
          status: 'warning',
          summary: 'Google Client ID does not end with .apps.googleusercontent.com.',
          detail: 'Double-check your OAuth Web Client ID in Google Cloud Console.',
        };
      }

      const discRes = await fetch('https://accounts.google.com/.well-known/openid-configuration', {
        method: 'GET',
        signal: AbortSignal.timeout(8000),
      });
      if (!discRes.ok) {
        return {
          status: 'error',
          summary: `Google OAuth discovery endpoint returned HTTP ${discRes.status}.`,
        };
      }
      return {
        status: enabled ? 'ok' : 'warning',
        summary: enabled
          ? 'Google OAuth credentials & discovery endpoint verified.'
          : 'Credentials valid, but "Enable Google Login" toggle is off.',
        detail: `Client ID: ${clientId.slice(0, 18)}…`,
      };
    }),
  ]);

  const summary = {
    total: checks.length,
    passed: checks.filter((item) => item.status === 'ok').length,
    failed: checks.filter((item) => item.status === 'error').length,
    warnings: checks.filter((item) => item.status === 'warning').length,
    unconfigured: checks.filter((item) => item.status === 'unconfigured').length,
  };

  const result: AllApisTestResult = {
    ok: summary.failed === 0,
    tested_at: nowIso(),
    summary,
    checks,
  };

  c.header('Cache-Control', 'no-store');
  return c.json(result);
});

// GET /api/admin/github/repos — List accessible GitHub repositories for package repo dropdown
app.get('/api/admin/github/repos', verifyAdminAuth, async (c: AppContext) => {
  const token = await resolveGithubDispatchToken(c.env);
  if (!token) {
    return c.json(
      {
        ok: false,
        error: 'GitHub Dispatch Token is not configured. Save your token in Settings -> GitHub Integration first.',
        repos: [],
      },
      400
    );
  }

  try {
    const res = await fetch('https://api.github.com/user/repos?per_page=100&sort=updated', {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'ZxStudio-ControlPanel/1.0',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: AbortSignal.timeout(8000),
    });

    const payload = (await res.json().catch(() => null)) as
      | Array<{
          id?: number;
          full_name?: string;
          name?: string;
          owner?: { login?: string };
          private?: boolean;
          default_branch?: string;
          updated_at?: string;
        }>
      | { message?: string }
      | null;

    if (!res.ok || !Array.isArray(payload)) {
      const msg =
        payload && !Array.isArray(payload) && payload.message
          ? payload.message
          : `GitHub API returned HTTP ${res.status}`;
      return c.json({ ok: false, error: `Failed to load GitHub repositories: ${msg}`, repos: [] }, 400);
    }

    const repos = payload
      .filter((r) => typeof r.full_name === 'string' && r.full_name.includes('/'))
      .map((r) => ({
        id: Number(r.id ?? 0),
        full_name: r.full_name!,
        name: r.name ?? r.full_name!.split('/')[1] ?? r.full_name!,
        owner: r.owner?.login ?? r.full_name!.split('/')[0] ?? '',
        private: Boolean(r.private),
        default_branch: r.default_branch ?? 'main',
        updated_at: r.updated_at ?? null,
      }));

    return c.json({ ok: true, repos });
  } catch (err) {
    return c.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to reach GitHub API.',
        repos: [],
      },
      502
    );
  }
});

// POST /api/admin/branding/upload — Secure Logo / Favicon upload to Master R2 (with safe data-URI fallback)
app.post('/api/admin/branding/upload', verifyAdminAuth, async (c: AppContext) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    target?: 'logo' | 'favicon';
    data_url?: string;
  };

  if (body.target !== 'logo' && body.target !== 'favicon') {
    return c.json({ error: 'target must be "logo" or "favicon".' }, 400);
  }

  const parsed = validateBrandUploadDataUrl(body.data_url ?? '', 512 * 1024);
  if (!parsed.ok) {
    return c.json({ error: parsed.error }, 400);
  }

  let savedUrl = (body.data_url ?? '').trim();
  const bucket = c.env.MASTER_R2 ?? c.env.R2;
  if (bucket?.put) {
    try {
      const rawPrefix = (c.env.R2_MEDIA_PREFIX ?? 'branding/').replace(/^\/+/, '');
      const prefix = rawPrefix.endsWith('/') ? rawPrefix : `${rawPrefix}/`;
      const filename = `${body.target}_${Date.now()}_${newId('').slice(1)}.${parsed.ext}`;
      await bucket.put(`${prefix}${filename}`, parsed.bytes, {
        httpMetadata: {
          contentType: parsed.mime,
          cacheControl: 'public, max-age=3600',
        },
      });
      savedUrl = `/api/public/media/${filename}`;
    } catch {
      // Safe data-URI fallback if R2 binding is unavailable
    }
  }

  const settingKey = body.target === 'logo' ? 'logo_url' : 'favicon_url';
  await upsertSetting(c.env.MASTER_DB, settingKey, savedUrl);

  return c.json({ ok: true, target: body.target, url: savedUrl }, 201);
});

// GET /api/admin/cf-accounts — View pool capacity & purpose (NEVER returns `api_token_enc` or plaintext)
app.get('/api/admin/cf-accounts', verifyAdminAuth, async (c: AppContext) => {
  try {
    await ensureSchema(c.env.MASTER_DB);
    const rows = await c.env.MASTER_DB.prepare(
      `SELECT id, label, cf_email, cf_account_id, account_subdomain, token_hint, max_capacity,
              used_capacity, status, COALESCE(purpose, 'production') AS purpose,
              notes, last_checked_at, created_at, updated_at
       FROM cf_accounts
       ORDER BY CASE WHEN COALESCE(purpose, 'production') = 'demo' THEN 1 ELSE 0 END ASC,
                (max_capacity - used_capacity) ASC,
                created_at DESC`
    ).all<Record<string, unknown>>();

    const accounts = rows.results.map((row) => {
      const isDemoAcct = row.purpose === 'demo';
      return {
        ...row,
        status: isDemoAcct && row.status === 'full' ? 'active' : row.status,
        demo_build_limit: isDemoAcct ? 'unlimited' : null,
      };
    });

    return c.json({ accounts });
  } catch (err) {
    return c.json(
      {
        error: `Failed to load Cloudflare accounts: ${
          err instanceof Error ? err.message : 'database error'
        }`,
      },
      500
    );
  }
});

// POST /api/admin/cf-accounts/test — Test unsaved Cloudflare Account ID + API token live before saving
app.post('/api/admin/cf-accounts/test', verifyAdminAuth, async (c: AppContext) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    account_id?: string;
    cf_account_id?: string;
    api_token?: string;
  };

  let cfAccountId = (body.cf_account_id ?? '').trim();
  let apiToken = (body.api_token ?? '').trim();

  // If editing an existing account and leaving token blank, decrypt stored token server-side
  if (body.account_id && (!apiToken || !cfAccountId)) {
    const existing = await c.env.MASTER_DB.prepare(
      `SELECT cf_account_id, api_token_enc FROM cf_accounts WHERE id = ?1 LIMIT 1`
    )
      .bind(body.account_id.trim())
      .first<{ cf_account_id: string; api_token_enc: string }>();
    if (!existing) {
      return c.json({ ok: false, error: 'Cloudflare account not found.' }, 404);
    }
    if (!cfAccountId) cfAccountId = existing.cf_account_id;
    if (!apiToken) {
      try {
        const encSecret = await resolveEncryptionSecret(c.env);
        apiToken = await decryptToken(existing.api_token_enc, encSecret);
      } catch (err) {
        return c.json(
          {
            ok: false,
            error: `Failed to decrypt saved token: ${err instanceof Error ? err.message : 'invalid key'}`,
          },
          500
        );
      }
    }
  }

  if (!cfAccountId || !apiToken) {
    return c.json({ ok: false, error: 'Cloudflare Account ID and API Token are required.' }, 400);
  }

  const result = await verifyCloudflareAccount(apiToken, cfAccountId);
  if (!result.ok) {
    return c.json({ ok: false, error: result.error ?? 'Cloudflare connection failed.' }, 400);
  }

  return c.json({
    ok: true,
    account_id: result.account_id,
    account_name: result.account_name,
    subdomain: result.subdomain ?? null,
    checked_at: nowIso(),
  });
});

// POST /api/admin/cf-accounts/:id/test — Live Cloudflare API verification for a saved pool account
app.post('/api/admin/cf-accounts/:id/test', verifyAdminAuth, async (c: AppContext) => {
  await ensureCfAccountPurposeColumn(c.env.MASTER_DB);
  const id = (c.req.param('id') ?? '').trim();
  if (!id) return c.json({ ok: false, error: 'Account ID is required.' }, 400);

  const account = await c.env.MASTER_DB.prepare(
    `SELECT id, label, cf_account_id, api_token_enc FROM cf_accounts WHERE id = ?1 LIMIT 1`
  )
    .bind(id)
    .first<{ id: string; label: string; cf_account_id: string; api_token_enc: string }>();

  if (!account) {
    return c.json({ ok: false, error: 'Cloudflare pool account not found.' }, 404);
  }

  let rawToken: string;
  try {
    const encSecret = await resolveEncryptionSecret(c.env);
    rawToken = await decryptToken(account.api_token_enc, encSecret);
  } catch (err) {
    return c.json(
      {
        ok: false,
        error: `Could not decrypt saved API token: ${err instanceof Error ? err.message : 'key mismatch'}`,
      },
      500
    );
  }

  const result = await verifyCloudflareAccount(rawToken, account.cf_account_id);
  const checkedAt = nowIso();

  if (!result.ok) {
    return c.json(
      {
        ok: false,
        error: result.error ?? 'Cloudflare API verification failed.',
        checked_at: checkedAt,
      },
      400
    );
  }

  await c.env.MASTER_DB.prepare(
    `UPDATE cf_accounts
     SET account_subdomain = COALESCE(?1, account_subdomain),
         last_checked_at = ?2,
         updated_at = ?2
     WHERE id = ?3`
  )
    .bind(result.subdomain ?? null, checkedAt, account.id)
    .run();

  return c.json({
    ok: true,
    account_id: result.account_id,
    account_name: result.account_name,
    subdomain: result.subdomain ?? null,
    checked_at: checkedAt,
  });
});

// POST /api/admin/cf-accounts — Add free Cloudflare account with AES-GCM encrypted API token
app.post('/api/admin/cf-accounts', verifyAdminAuth, async (c: AppContext) => {
  try {
    await ensureSchema(c.env.MASTER_DB);
    const body = (await c.req.json().catch(() => ({}))) as {
      label?: string;
      cf_email?: string;
      cf_account_id?: string;
      api_token?: string;
      purpose?: CfAccountPurpose;
      notes?: string;
    };

    if (!body.label || !body.cf_email || !body.cf_account_id || !body.api_token) {
      return c.json({ error: 'label, cf_email, cf_account_id, and api_token are required.' }, 400);
    }

    const purpose: CfAccountPurpose = isValidAccountPurpose(body.purpose) ? body.purpose : 'production';
    const encSecret = await resolveEncryptionSecret(c.env);
    const encrypted = await encryptToken(body.api_token.trim(), encSecret);
    const hint = getTokenHint(body.api_token.trim());
    const id = newId('cfa');
    const ts = nowIso();

    await c.env.MASTER_DB.prepare(
      `INSERT INTO cf_accounts (
         id, label, cf_email, cf_account_id, api_token_enc, token_hint,
         max_capacity, used_capacity, status, purpose, notes, created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 100, 0, 'active', ?7, ?8, ?9, ?9)`
    )
      .bind(
        id,
        body.label.trim(),
        body.cf_email.trim().toLowerCase(),
        body.cf_account_id.trim(),
        encrypted,
        hint,
        purpose,
        (body.notes ?? '').trim() || null,
        ts
      )
      .run();

    return c.json(
      {
        ok: true,
        id,
        token_hint: hint,
        purpose,
        demo_build_limit: purpose === 'demo' ? 'unlimited' : null,
      },
      201
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to save Cloudflare account.';
    if (/UNIQUE constraint failed/i.test(msg)) {
      return c.json({ error: 'A Cloudflare account with this Account ID already exists.' }, 409);
    }
    return c.json({ error: `Failed to save Cloudflare account: ${msg}` }, 500);
  }
});

// PATCH /api/admin/cf-accounts/:id — Update label, email, account ID, purpose (production/demo), token, status, or notes
app.patch('/api/admin/cf-accounts/:id', verifyAdminAuth, async (c: AppContext) => {
  try {
    await ensureSchema(c.env.MASTER_DB);
    const id = (c.req.param('id') ?? '').trim();
    if (!id) return c.json({ error: 'Account ID is required.' }, 400);

    const body = (await c.req.json().catch(() => ({}))) as {
      label?: string;
      cf_email?: string;
      cf_account_id?: string;
      api_token?: string;
      status?: string;
      purpose?: string;
      notes?: string;
    };

    if (body.status !== undefined && !isValidAccountStatus(body.status)) {
      return c.json({ error: 'Invalid status. Use active, disabled, flagged, or full.' }, 400);
    }
    if (body.purpose !== undefined && !isValidAccountPurpose(body.purpose)) {
      return c.json({ error: 'Invalid purpose. Use production or demo.' }, 400);
    }

    const existing = await c.env.MASTER_DB.prepare(
      `SELECT COALESCE(purpose, 'production') AS purpose, status FROM cf_accounts WHERE id = ?1 LIMIT 1`
    )
      .bind(id)
      .first<{ purpose: string; status: string }>();

    const effectivePurpose = body.purpose ?? existing?.purpose ?? 'production';
    // Demo accounts have unlimited demo web builds and must never be capped/blocked with status='full'
    let effectiveStatus: string | null = body.status ?? null;
    if (effectivePurpose === 'demo') {
      if (effectiveStatus === 'full' || (!effectiveStatus && existing?.status === 'full')) {
        effectiveStatus = 'active';
      }
    }

    let nextEncrypted: string | null = null;
    let nextHint: string | null = null;
    if (body.api_token && body.api_token.trim().length > 0) {
      if (body.api_token.trim().length < 8) {
        return c.json({ error: 'API token must be at least 8 characters.' }, 400);
      }
      const encSecret = await resolveEncryptionSecret(c.env);
      nextEncrypted = await encryptToken(body.api_token.trim(), encSecret);
      nextHint = getTokenHint(body.api_token.trim());
    }

    await c.env.MASTER_DB.prepare(
      `UPDATE cf_accounts
       SET label = COALESCE(?1, label),
           cf_email = COALESCE(?2, cf_email),
           cf_account_id = COALESCE(?3, cf_account_id),
           api_token_enc = COALESCE(?4, api_token_enc),
           token_hint = COALESCE(?5, token_hint),
           status = COALESCE(?6, status),
           purpose = COALESCE(?7, purpose),
           notes = COALESCE(?8, notes),
           updated_at = ?9
       WHERE id = ?10`
    )
      .bind(
        body.label?.trim() || null,
        body.cf_email?.trim().toLowerCase() || null,
        body.cf_account_id?.trim() || null,
        nextEncrypted,
        nextHint,
        effectiveStatus,
        body.purpose ?? null,
        body.notes !== undefined ? body.notes.trim() : null,
        nowIso(),
        id
      )
      .run();

    return c.json({
      ok: true,
      token_hint: nextHint ?? undefined,
      demo_build_limit: effectivePurpose === 'demo' ? 'unlimited' : null,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to update Cloudflare account.';
    if (/UNIQUE constraint failed/i.test(msg)) {
      return c.json({ error: 'Another Cloudflare account already uses this Account ID.' }, 409);
    }
    return c.json({ error: `Failed to update Cloudflare account: ${msg}` }, 500);
  }
});

// DELETE /api/admin/cf-accounts/:id — Remove Cloudflare account from pool (warns/blocks unless force=true if deployments mapped)
app.delete('/api/admin/cf-accounts/:id', verifyAdminAuth, async (c: AppContext) => {
  const id = (c.req.param('id') ?? '').trim();
  if (!id) return c.json({ error: 'Account ID is required.' }, 400);

  const body = (await c.req.json().catch(() => ({}))) as { force?: boolean };
  const force = c.req.query('force') === 'true' || body.force === true;

  const existing = await c.env.MASTER_DB.prepare(
    `SELECT id, label FROM cf_accounts WHERE id = ?1 LIMIT 1`
  )
    .bind(id)
    .first<{ id: string; label: string }>();

  if (!existing) {
    return c.json({ error: 'Cloudflare pool account not found.' }, 404);
  }

  const mappedRow = await c.env.MASTER_DB.prepare(
    `SELECT COUNT(*) AS cnt FROM deployments
     WHERE cf_account_id = ?1 AND status NOT IN ('cancelled_ns_expired')`
  )
    .bind(id)
    .first<{ cnt: number }>();
  const activeCount = Number(mappedRow?.cnt ?? 0);

  if (activeCount > 0 && !force) {
    return c.json(
      {
        error: `${existing.label} currently has ${activeCount} active deployment${activeCount === 1 ? '' : 's'} mapped. Pass force=true to remove anyway.`,
        active_deployments: activeCount,
        requires_force: true,
      },
      409
    );
  }

  const ts = nowIso();
  await c.env.MASTER_DB.batch([
    c.env.MASTER_DB.prepare(
      `UPDATE deployments SET cf_account_id = NULL, updated_at = ?1 WHERE cf_account_id = ?2`
    ).bind(ts, id),
    c.env.MASTER_DB.prepare(`DELETE FROM cf_accounts WHERE id = ?1`).bind(id),
  ]);

  return c.json({
    ok: true,
    deleted_id: id,
    label: existing.label,
    unmapped_deployments: activeCount,
  });
});

// DELETE /api/admin/orders/:id (and /api/admin/deployments/:id) — Delete host/order cleanly, remove orphaned Cloudflare subdomain CNAME record, cascade logs/tickets, and release pool capacity
async function handleDeleteOrderOrHost(c: AppContext) {
  const id = (c.req.param('id') ?? '').trim();
  if (!id) return c.json({ error: 'Order ID is required.' }, 400);

  const existing = await c.env.MASTER_DB.prepare(
    `SELECT id, domain_normalized, branded_subdomain, cf_dns_record_id, managed_domain_id, cf_account_id, capacity_weight, status
     FROM deployments WHERE id = ?1 LIMIT 1`
  )
    .bind(id)
    .first<{
      id: string;
      domain_normalized: string;
      branded_subdomain: string | null;
      cf_dns_record_id: string | null;
      managed_domain_id: string | null;
      cf_account_id: string | null;
      capacity_weight: number;
      status: string;
    }>();

  if (!existing) {
    return c.json({ error: 'Order not found.' }, 404);
  }

  // Clean up orphaned Managed Domain CNAME record in Cloudflare DNS (`DELETE /zones/{zone_id}/dns_records/{record_id}`)
  let dnsCleaned = false;
  if (existing.cf_dns_record_id) {
    const cleanup = await cleanupAutomatedSubdomainDnsRecord(
      c.env,
      existing.cf_dns_record_id,
      existing.managed_domain_id,
      existing.branded_subdomain
    );
    dnsCleaned = cleanup.deleted;
  }

  const shouldReleaseCapacity =
    Boolean(existing.cf_account_id) && existing.status !== 'cancelled_ns_expired';
  const releasedWeight = shouldReleaseCapacity ? Number(existing.capacity_weight || 0) : 0;
  const ts = nowIso();

  const statements = [
    c.env.MASTER_DB.prepare(`DELETE FROM deployment_logs WHERE deployment_id = ?1`).bind(id),
    c.env.MASTER_DB.prepare(`DELETE FROM support_tickets WHERE deployment_id = ?1`).bind(id),
    c.env.MASTER_DB.prepare(`DELETE FROM deployments WHERE id = ?1`).bind(id),
  ];

  if (shouldReleaseCapacity && existing.cf_account_id && releasedWeight > 0) {
    statements.push(
      c.env.MASTER_DB.prepare(
        `UPDATE cf_accounts
         SET used_capacity = CASE
               WHEN COALESCE(purpose, 'production') = 'demo' THEN used_capacity
               ELSE MAX(0, used_capacity - ?1)
             END,
             status = CASE WHEN status = 'full' THEN 'active' ELSE status END,
             updated_at = ?2
         WHERE id = ?3`
      ).bind(releasedWeight, ts, existing.cf_account_id)
    );
  }

  await c.env.MASTER_DB.batch(statements);

  return c.json({
    ok: true,
    deleted_id: id,
    domain: existing.domain_normalized,
    branded_subdomain: existing.branded_subdomain,
    cleaned_dns_record_id: dnsCleaned ? existing.cf_dns_record_id : null,
    released_capacity: releasedWeight,
  });
}

app.delete('/api/admin/orders/:id', verifyAdminAuth, handleDeleteOrderOrHost);
app.delete('/api/admin/deployments/:id', verifyAdminAuth, handleDeleteOrderOrHost);

// GET /api/admin/deployments
app.get('/api/admin/deployments', verifyAdminAuth, async (c: AppContext) => {
  try {
    const rows = await c.env.MASTER_DB.prepare(
      `SELECT d.*, p.name AS project_name, b.email AS buyer_email, b.full_name AS buyer_name,
              a.label AS cf_account_label
       FROM deployments d
       LEFT JOIN catalog_projects p ON p.id = d.project_id
       LEFT JOIN buyers b ON b.id = d.buyer_id
       LEFT JOIN cf_accounts a ON a.id = d.cf_account_id
       ORDER BY d.created_at DESC`
    ).all<Record<string, unknown>>();

    return c.json({
      deployments: rows.results.map((r: Record<string, unknown>) => ({
        ...r,
        workers_dev: r.workers_dev === 1,
        is_preview_subdomain: r.is_preview_subdomain === 1,
        cf_nameservers: parseJsonStringArray(r.cf_nameservers_json),
        job_token_hash: undefined, // Never expose hashes on listing endpoints
      })),
    });
  } catch {
    return c.json({ deployments: [] });
  }
});

// GET /api/admin/buyers — Real buyer & demo accounts stored in D1 (never returns password_hash)
app.get('/api/admin/buyers', verifyAdminAuth, async (c: AppContext) => {
  try {
    await ensureBuyersTable(c.env.MASTER_DB);
    const rows = await c.env.MASTER_DB.prepare(
      `SELECT id, email, full_name, phone, avatar_url, auth_provider, role, is_active,
              account_mode, allow_production_build, allow_custom_domain, allow_live_api, created_at, updated_at
       FROM buyers
       ORDER BY created_at DESC`
    ).all<Record<string, unknown>>();
    return c.json({
      buyers: rows.results.map((r: Record<string, unknown>) => normalizeBuyerPublicRow(r)),
    });
  } catch {
    return c.json({ buyers: [] });
  }
});

// POST /api/admin/buyers — Admin creates a buyer or demo/trial account with explicit permission flags
app.post('/api/admin/buyers', verifyAdminAuth, async (c: AppContext) => {
  try {
    await ensureBuyersTable(c.env.MASTER_DB);
    const body = (await c.req.json().catch(() => ({}))) as {
      full_name?: string;
      email?: string;
      phone?: string | null;
      password?: string;
      account_mode?: AccountMode;
      allow_production_build?: boolean;
      allow_custom_domain?: boolean;
      allow_live_api?: boolean;
    };

    const fullName = (body.full_name ?? '').trim().slice(0, 80);
    const email = (body.email ?? '').trim().toLowerCase();
    const phone = (body.phone ?? '').trim().slice(0, 32) || null;
    const accountMode: AccountMode = body.account_mode === 'demo' ? 'demo' : 'production';
    const allowProductionBuild =
      accountMode === 'production' ? 1 : body.allow_production_build === true ? 1 : 0;
    const allowCustomDomain =
      accountMode === 'production' ? 1 : body.allow_custom_domain === true ? 1 : 0;
    const allowLiveApi = accountMode === 'production' ? 1 : body.allow_live_api === true ? 1 : 0;

    if (fullName.length < 2) {
      return c.json({ ok: false, error: 'Full name must be at least 2 characters.' }, 400);
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return c.json({ ok: false, error: 'Enter a valid email address.' }, 400);
    }

    const existing = await c.env.MASTER_DB.prepare(
      `SELECT id FROM buyers WHERE email = ?1 LIMIT 1`
    )
      .bind(email)
      .first<{ id: string }>();
    if (existing) {
      return c.json({ ok: false, error: 'A buyer account with this email already exists.' }, 409);
    }

    const buyerId = newId('buyer');
    const ts = nowIso();
    const rawPassword =
      typeof body.password === 'string' && body.password.trim().length >= 6
        ? body.password.trim()
        : '';
    const passwordHash = rawPassword ? await hashPasswordSafe(rawPassword) : '';

    await c.env.MASTER_DB.prepare(
      `INSERT INTO buyers (
         id, email, full_name, phone, avatar_url, auth_provider, password_hash, role, is_active,
         account_mode, allow_production_build, allow_custom_domain, allow_live_api, created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, NULL, 'password', ?5, 'buyer', 1, ?6, ?7, ?8, ?9, ?10, ?10)`
    )
      .bind(
        buyerId,
        email,
        fullName,
        phone,
        passwordHash,
        accountMode,
        allowProductionBuild,
        allowCustomDomain,
        allowLiveApi,
        ts
      )
      .run();

    await writeAdminAuditLog(c, {
      action: 'buyer.created',
      targetType: 'buyer',
      targetId: buyerId,
      targetLabel: email,
      level: 'success',
      message: `Admin created ${accountMode === 'demo' ? 'demo' : 'production'} account ${email} (Prod Build: ${allowProductionBuild ? 'ON' : 'OFF'}, Live API: ${allowLiveApi ? 'ON' : 'OFF'}, Custom Domains: ${allowCustomDomain ? 'ON' : 'OFF'}).`,
      meta: {
        account_mode: accountMode,
        allow_production_build: Boolean(allowProductionBuild),
        allow_custom_domain: Boolean(allowCustomDomain),
        allow_live_api: Boolean(allowLiveApi),
      },
    });

    const created = await c.env.MASTER_DB.prepare(
      `SELECT id, email, full_name, phone, avatar_url, auth_provider, role, is_active,
              account_mode, allow_production_build, allow_custom_domain, allow_live_api, created_at, updated_at
       FROM buyers WHERE id = ?1 LIMIT 1`
    )
      .bind(buyerId)
      .first<Record<string, unknown>>();

    return c.json({ ok: true, buyer: created ? normalizeBuyerPublicRow(created) : null }, 201);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to create account.';
    return c.json({ ok: false, error: message }, 500);
  }
});

// PATCH / PUT /api/admin/buyers/:id — Update buyer/demo permissions & active state with immutable audit log
async function handleAdminUpdateBuyer(c: AppContext) {
  try {
    await ensureBuyersTable(c.env.MASTER_DB);
    const buyerId = (c.req.param('id') ?? '').trim();
    if (!buyerId) {
      return c.json({ ok: false, error: 'Buyer ID is required.' }, 400);
    }

    const existing = await c.env.MASTER_DB.prepare(
      `SELECT id, email, full_name, phone, avatar_url, auth_provider, role, is_active,
              account_mode, allow_production_build, allow_custom_domain, allow_live_api, created_at, updated_at
       FROM buyers WHERE id = ?1 LIMIT 1`
    )
      .bind(buyerId)
      .first<Record<string, unknown>>();

    if (!existing) {
      return c.json({ ok: false, error: 'Account not found.' }, 404);
    }

    const prev = normalizeBuyerPublicRow(existing);
    const body = (await c.req.json().catch(() => ({}))) as {
      full_name?: string;
      phone?: string | null;
      is_active?: boolean;
      account_mode?: AccountMode;
      allow_production_build?: boolean;
      allow_custom_domain?: boolean;
      allow_live_api?: boolean;
    };

    const nextFullName =
      typeof body.full_name === 'string' && body.full_name.trim().length >= 2
        ? body.full_name.trim().slice(0, 80)
        : prev.full_name;
    const nextPhone =
      body.phone !== undefined
        ? (typeof body.phone === 'string' ? body.phone.trim().slice(0, 32) || null : null)
        : prev.phone;
    const nextIsActive = typeof body.is_active === 'boolean' ? body.is_active : prev.is_active;

    let nextMode: AccountMode = prev.account_mode;
    if (body.account_mode === 'demo' || body.account_mode === 'production') {
      nextMode = body.account_mode;
    }

    // When switching from production -> demo without explicit flags, default demo flags to sandboxed (false)
    const switchingToDemo = prev.account_mode !== 'demo' && nextMode === 'demo';
    const nextAllowProdBuild =
      nextMode === 'production'
        ? true
        : typeof body.allow_production_build === 'boolean'
          ? body.allow_production_build
          : switchingToDemo
            ? false
            : prev.allow_production_build;
    const nextAllowCustomDomain =
      nextMode === 'production'
        ? true
        : typeof body.allow_custom_domain === 'boolean'
          ? body.allow_custom_domain
          : switchingToDemo
            ? false
            : prev.allow_custom_domain;
    const nextAllowLiveApi =
      nextMode === 'production'
        ? true
        : typeof body.allow_live_api === 'boolean'
          ? body.allow_live_api
          : switchingToDemo
            ? false
            : prev.allow_live_api;

    const ts = nowIso();
    await c.env.MASTER_DB.prepare(
      `UPDATE buyers
       SET full_name = ?1,
           phone = ?2,
           is_active = ?3,
           account_mode = ?4,
           allow_production_build = ?5,
           allow_custom_domain = ?6,
           allow_live_api = ?7,
           updated_at = ?8
       WHERE id = ?9`
    )
      .bind(
        nextFullName,
        nextPhone,
        nextIsActive ? 1 : 0,
        nextMode,
        nextAllowProdBuild ? 1 : 0,
        nextAllowCustomDomain ? 1 : 0,
        nextAllowLiveApi ? 1 : 0,
        ts,
        buyerId
      )
      .run();

    const changes: string[] = [];
    let isUpgrade = false;
    let isDowngrade = false;

    if (prev.account_mode !== nextMode) {
      changes.push(`Mode: ${prev.account_mode} -> ${nextMode}`);
      if (nextMode === 'production') isUpgrade = true;
      else isDowngrade = true;
    }
    if (prev.allow_production_build !== nextAllowProdBuild) {
      changes.push(`Production Build: ${nextAllowProdBuild ? 'ENABLED' : 'DISABLED'}`);
      if (nextAllowProdBuild) isUpgrade = true;
      else isDowngrade = true;
    }
    if (prev.allow_live_api !== nextAllowLiveApi) {
      changes.push(`Live API & Webhooks: ${nextAllowLiveApi ? 'ENABLED' : 'DISABLED'}`);
      if (nextAllowLiveApi) isUpgrade = true;
      else isDowngrade = true;
    }
    if (prev.allow_custom_domain !== nextAllowCustomDomain) {
      changes.push(`Custom Domains: ${nextAllowCustomDomain ? 'ENABLED' : 'DISABLED'}`);
      if (nextAllowCustomDomain) isUpgrade = true;
      else isDowngrade = true;
    }
    if (prev.is_active !== nextIsActive) {
      changes.push(`Status: ${nextIsActive ? 'ACTIVE' : 'SUSPENDED'}`);
      if (!nextIsActive) isDowngrade = true;
    }

    if (changes.length > 0) {
      const actionType =
        isUpgrade && !isDowngrade
          ? 'buyer.permission_upgraded'
          : isDowngrade && !isUpgrade
            ? 'buyer.permission_downgraded'
            : 'buyer.permission_updated';
      await writeAdminAuditLog(c, {
        action: actionType,
        targetType: 'buyer',
        targetId: buyerId,
        targetLabel: prev.email,
        level: isDowngrade && !isUpgrade ? 'warn' : 'success',
        message: `Permissions updated for ${prev.email}: ${changes.join(' · ')}`,
        meta: {
          before: {
            account_mode: prev.account_mode,
            allow_production_build: prev.allow_production_build,
            allow_custom_domain: prev.allow_custom_domain,
            allow_live_api: prev.allow_live_api,
            is_active: prev.is_active,
          },
          after: {
            account_mode: nextMode,
            allow_production_build: nextAllowProdBuild,
            allow_custom_domain: nextAllowCustomDomain,
            allow_live_api: nextAllowLiveApi,
            is_active: nextIsActive,
          },
          timestamp: ts,
        },
      });
    }

    const updated = await c.env.MASTER_DB.prepare(
      `SELECT id, email, full_name, phone, avatar_url, auth_provider, role, is_active,
              account_mode, allow_production_build, allow_custom_domain, allow_live_api, created_at, updated_at
       FROM buyers WHERE id = ?1 LIMIT 1`
    )
      .bind(buyerId)
      .first<Record<string, unknown>>();

    return c.json({ ok: true, buyer: updated ? normalizeBuyerPublicRow(updated) : null });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to update account permissions.';
    return c.json({ ok: false, error: message }, 500);
  }
}

app.patch('/api/admin/buyers/:id', verifyAdminAuth, handleAdminUpdateBuyer);
app.put('/api/admin/buyers/:id', verifyAdminAuth, handleAdminUpdateBuyer);

// GET /api/admin/logs — Merged real deployment logs + admin permission audit logs from D1
app.get('/api/admin/logs', verifyAdminAuth, async (c: AppContext) => {
  try {
    await ensureSchema(c.env.MASTER_DB);
    const [depRows, auditRows] = await Promise.all([
      c.env.MASTER_DB.prepare(
        `SELECT id, deployment_id, level, stage, message, meta_json, created_at
         FROM deployment_logs
         ORDER BY created_at DESC
         LIMIT 200`
      )
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] as Record<string, unknown>[] })),
      c.env.MASTER_DB.prepare(
        `SELECT id, actor, action, target_type, target_id, target_label, level, message, meta_json, created_at
         FROM admin_audit_logs
         ORDER BY created_at DESC
         LIMIT 100`
      )
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] as Record<string, unknown>[] })),
    ]);

    const mappedAudits = auditRows.results.map((r: Record<string, unknown>) => ({
      id: String(r.id ?? ''),
      deployment_id: String(r.target_label || r.target_id || 'admin'),
      level: (r.level as LogLevel) || 'info',
      stage: 'permissions' as LogStage,
      message: String(r.message ?? ''),
      meta_json: typeof r.meta_json === 'string' ? r.meta_json : null,
      created_at: String(r.created_at ?? nowIso()),
    }));

    const merged = [...depRows.results, ...mappedAudits].sort((a, b) =>
      String(b.created_at ?? '').localeCompare(String(a.created_at ?? ''))
    );

    return c.json({ logs: merged.slice(0, 250) });
  } catch {
    return c.json({ logs: [] });
  }
});

// GET /api/admin/deployments/:id/logs
app.get('/api/admin/deployments/:id/logs', verifyAdminAuth, async (c: AppContext) => {
  const id = c.req.param('id');
  try {
    const rows = await c.env.MASTER_DB.prepare(
      `SELECT id, deployment_id, level, stage, message, meta_json, created_at
       FROM deployment_logs
       WHERE deployment_id = ?1
       ORDER BY created_at DESC
       LIMIT 200`
    )
      .bind(id)
      .all<Record<string, unknown>>();

    return c.json({ logs: rows.results });
  } catch {
    return c.json({ logs: [] });
  }
});

/**
 * Shared Payment-Gated Best-Fit Packing + Cloudflare Zone Creation helper.
 * Used by both the verified TakaPulse webhook (automated) and Admin manual TrxID approval (fallback).
 */
async function allocateBestFitAndCreateZone(
  c: AppContext,
  deployment: {
    id: string;
    domain_normalized: string;
    domain_mode?: DomainMode | null;
    capacity_weight: CapacityWeight;
    payment_trx_id: string | null;
    billing_days: number;
    bundle_version?: string;
    is_preview_subdomain?: boolean | number | null;
  },
  verifiedBy: string,
  sourceLabel: string,
  options?: {
    allowDemoPool?: boolean;
    preferDemoPool?: boolean;
    bypassQuota?: boolean;
    strictDispatch?: boolean;
    skipManagedDomainPurposeCheck?: boolean;
    exactSubdomainFqdn?: string | null;
  }
): Promise<
  | {
      ok: true;
      status: 'awaiting_ns' | 'live';
      cf_account_label: string;
      cf_account_purpose: CfAccountPurpose;
      cf_zone_id: string | null;
      nameservers: string[];
      ns_deadline_at: string | null;
      workers_dev_url: string;
      live_url: string | null;
    }
  | { ok: false; status: 400 | 409 | 502 | 503; error: string }
> {
  const deadlineHours = Math.min(72, Math.max(48, Number(c.env.NS_DEADLINE_HOURS ?? 72)));
  const isFreeSubdomain = deployment.domain_mode === 'free_subdomain';
  const allowDemoPool = Boolean(options?.allowDemoPool);
  const preferDemoPool = Boolean(options?.preferDemoPool);
  const bypassQuota = Boolean(options?.bypassQuota);

  await ensureCfAccountPurposeColumn(c.env.MASTER_DB);

  let nativeZoneAccountId: string | null = null;
  if (isFreeSubdomain || isNativeCustomDomainHost(deployment.domain_normalized)) {
    const nativeJahidHost = await resolveNativeJahidHostZone(c.env).catch(() => null);
    nativeZoneAccountId = nativeJahidHost?.zoneAccountId ?? null;
  }

  const pickDemoSuperAccount = async (): Promise<CfAccountRecord | null> => {
    return c.env.MASTER_DB.prepare(
      `SELECT * FROM cf_accounts
       WHERE COALESCE(purpose, 'production') = 'demo'
         AND status IN ('active', 'full')
       ORDER BY CASE WHEN ?1 != '' AND cf_account_id = ?1 THEN 0 ELSE 1 END ASC,
                CASE WHEN status = 'active' THEN 0 ELSE 1 END ASC,
                updated_at DESC
       LIMIT 1`
    )
      .bind(nativeZoneAccountId ?? '')
      .first<CfAccountRecord>();
  };

  const pickProductionWithCapacity = async (): Promise<CfAccountRecord | null> => {
    if (nativeZoneAccountId) {
      const nativeMatch = await c.env.MASTER_DB.prepare(
        `SELECT * FROM cf_accounts
         WHERE status = 'active'
           AND COALESCE(purpose, 'production') != 'demo'
           AND cf_account_id = ?1
           AND (max_capacity - used_capacity) >= ?2
         ORDER BY (max_capacity - used_capacity) ASC
         LIMIT 1`
      )
        .bind(nativeZoneAccountId, deployment.capacity_weight)
        .first<CfAccountRecord>();
      if (nativeMatch) return nativeMatch;
    }

    return c.env.MASTER_DB.prepare(
      `SELECT * FROM cf_accounts
       WHERE status = 'active'
         AND COALESCE(purpose, 'production') != 'demo'
         AND (max_capacity - used_capacity) >= ?1
       ORDER BY (max_capacity - used_capacity) ASC
       LIMIT 1`
    )
      .bind(deployment.capacity_weight)
      .first<CfAccountRecord>();
  };

  const pickQuotaBypassedFallback = async (): Promise<CfAccountRecord | null> => {
    return c.env.MASTER_DB.prepare(
      `SELECT * FROM cf_accounts
       WHERE status IN ('active', 'full')
       ORDER BY CASE WHEN COALESCE(purpose, 'production') = 'demo' THEN 0 ELSE 1 END ASC,
                CASE WHEN ?1 != '' AND cf_account_id = ?1 THEN 0 ELSE 1 END ASC,
                CASE WHEN status = 'active' THEN 0 ELSE 1 END ASC,
                (max_capacity - used_capacity) DESC,
                updated_at DESC
       LIMIT 1`
    )
      .bind(nativeZoneAccountId ?? '')
      .first<CfAccountRecord>();
  };

  // Account selection:
  // - When preferDemoPool is true (admin_comp / demo target user), use unlimited Demo/Super accounts first.
  // - Otherwise pack production pool first, then seamlessly fall back to unlimited Demo/Super or quota-bypassed pool if enabled.
  let account: CfAccountRecord | null = null;
  if (preferDemoPool && allowDemoPool) {
    account = await pickDemoSuperAccount();
  }
  if (!account) {
    account = await pickProductionWithCapacity();
  }
  if (!account && allowDemoPool) {
    account = await pickDemoSuperAccount();
  }
  if (!account && bypassQuota) {
    account = await pickQuotaBypassedFallback();
  }

  if (!account) {
    let errorMessage = 'No Cloudflare production pool account has enough free capacity.';
    if (allowDemoPool || bypassQuota) {
      const counts = await c.env.MASTER_DB.prepare(
        `SELECT COUNT(*) AS total FROM cf_accounts`
      )
        .first<{ total: number }>()
        .catch(() => ({ total: 0 }));
      errorMessage =
        Number(counts?.total ?? 0) === 0
          ? 'No Cloudflare account is configured in CF Pool Manager. Add a Cloudflare production or Demo/Super account first.'
          : 'All configured Cloudflare pool accounts are disabled or flagged. Activate a production or Demo/Super account in CF Pool Manager.';
    }
    await writeLog(c, deployment.id, 'error', 'allocation', errorMessage);
    return { ok: false, status: 503, error: errorMessage };
  }

  const accountPurpose: CfAccountPurpose = account.purpose === 'demo' ? 'demo' : 'production';
  const isDemoSuperAccount = accountPurpose === 'demo';
  let reservedCapacityDelta = 0;

  if (isDemoSuperAccount) {
    // Demo/Super accounts have UNLIMITED deployment limits: never increment used_capacity or mark 'full'.
    const demoActivateRes = await c.env.MASTER_DB.prepare(
      `UPDATE cf_accounts
       SET status = 'active',
           updated_at = ?1
       WHERE id = ?2
         AND status IN ('active', 'full')`
    )
      .bind(nowIso(), account.id)
      .run();
    if (!demoActivateRes.meta?.changes) {
      return {
        ok: false,
        status: 409,
        error: `Selected Demo/Super account "${account.label}" is no longer active. Check CF Pool Manager.`,
      };
    }
  } else if (Number(account.max_capacity) - Number(account.used_capacity) >= deployment.capacity_weight) {
    // Atomic capacity reservation preventing race conditions across concurrent approvals/webhooks
    const reserveRes = await c.env.MASTER_DB.prepare(
      `UPDATE cf_accounts
       SET used_capacity = used_capacity + ?1,
           status = CASE WHEN (used_capacity + ?1) >= max_capacity THEN 'full' ELSE 'active' END,
           updated_at = ?2
       WHERE id = ?3
         AND status = 'active'
         AND COALESCE(purpose, 'production') != 'demo'
         AND (max_capacity - used_capacity) >= ?1`
    )
      .bind(deployment.capacity_weight, nowIso(), account.id)
      .run();

    if (!reserveRes.meta?.changes) {
      return {
        ok: false,
        status: 409,
        error: 'Selected account capacity changed concurrently. Retry allocation.',
      };
    }
    reservedCapacityDelta = deployment.capacity_weight;
  } else if (bypassQuota) {
    // Admin/Super quota bypass on a production account: clamp used_capacity within SQLite CHECK (used_capacity <= max_capacity).
    const remainingHeadroom = Math.max(
      0,
      Number(account.max_capacity ?? 100) - Number(account.used_capacity ?? 0)
    );
    const clampedDelta = Math.min(deployment.capacity_weight, remainingHeadroom);
    const bypassRes = await c.env.MASTER_DB.prepare(
      `UPDATE cf_accounts
       SET used_capacity = MIN(max_capacity, used_capacity + ?1),
           status = CASE WHEN (used_capacity + ?1) >= max_capacity THEN 'full' ELSE status END,
           updated_at = ?2
       WHERE id = ?3
         AND status IN ('active', 'full')`
    )
      .bind(clampedDelta, nowIso(), account.id)
      .run();

    if (!bypassRes.meta?.changes) {
      return {
        ok: false,
        status: 409,
        error: `Selected Cloudflare account "${account.label}" status changed concurrently. Retry allocation.`,
      };
    }
    reservedCapacityDelta = clampedDelta;
  } else {
    return {
      ok: false,
      status: 503,
      error: 'No Cloudflare production pool account has enough free capacity.',
    };
  }

  try {
    let rawToken = '';
    try {
      const encSecret = await resolveEncryptionSecret(c.env);
      rawToken = (await decryptToken(account.api_token_enc, encSecret)).trim();
    } catch (decErr) {
      throw new Error(
        `Failed to decrypt Cloudflare API token for account "${account.label}": ${
          decErr instanceof Error ? decErr.message : 'encryption key mismatch'
        }. Re-save the API token in CF Pool Manager.`
      );
    }
    if (!rawToken) {
      throw new Error(
        `Decrypted Cloudflare API token is empty for account "${account.label}". Re-save the API token in CF Pool Manager.`
      );
    }

    const safeSlug = deployment.id.replace(/[^a-z0-9]/gi, '').toLowerCase();
    const workerName = `site-${safeSlug}`;
    const d1Name = `awd_${safeSlug}`;
    const fetchedSubdomain = await fetchAccountWorkersSubdomain(rawToken, account.cf_account_id);
    const accountSub = fetchedSubdomain ?? account.account_subdomain ?? account.label;
    const workersDevUrl = buildWorkersDevUrl(workerName, accountSub);
    const expiresAt = addDaysIso(deployment.billing_days || 30);
    const ts = nowIso();

    // Reserve a clean branded subdomain (e.g. store-abc12.jahid.host) WITHOUT creating Cloudflare DNS yet.
    // Native Custom Domain / DNS sync runs strictly AFTER the GitHub Actions build completes and returns a verified live output URL.
    const protectedRoots = await getProtectedManagedRootNames(c.env);
    const orderedHostCheck = validateHostAgainstProtectedRoots(
      deployment.domain_normalized,
      protectedRoots
    );
    const isOrderedManagedSubdomain = Boolean(
      !isFreeSubdomain && orderedHostCheck.valid && orderedHostCheck.matchedManagedRoot
    );

    const requestedPrefix =
      orderedHostCheck.subdomainLabel ||
      (deployment.is_preview_subdomain && deployment.domain_normalized
        ? deployment.domain_normalized.split('.')[0]
        : null) ||
      'store';
    const subdomainPurpose: 'demo' | 'reseller' = isDemoSuperAccount ? 'demo' : 'reseller';
    const explicitFqdn = options?.exactSubdomainFqdn?.trim() || null;
    const subReservation = isOrderedManagedSubdomain
      ? await reserveBrandedSubdomainPlan(c.env, {
          purpose: subdomainPurpose,
          exactFqdn: orderedHostCheck.normalized,
          excludeDeploymentId: deployment.id,
          skipPurposeCheck: Boolean(options?.skipManagedDomainPurposeCheck),
        })
      : explicitFqdn
        ? await reserveBrandedSubdomainPlan(c.env, {
            purpose: subdomainPurpose,
            exactFqdn: explicitFqdn,
            excludeDeploymentId: deployment.id,
            skipPurposeCheck: Boolean(options?.skipManagedDomainPurposeCheck),
          })
        : await reserveBrandedSubdomainPlan(c.env, {
            purpose: subdomainPurpose,
            prefix: requestedPrefix,
            excludeDeploymentId: deployment.id,
            skipPurposeCheck: Boolean(options?.skipManagedDomainPurposeCheck),
          });

    if (options?.strictDispatch && subReservation.configured && !subReservation.ok) {
      throw new Error(subReservation.error ?? 'Failed to reserve managed subdomain for this order.');
    }

    const brandedSubdomain = subReservation.ok ? subReservation.fqdn : null;
    const managedDomainId = subReservation.ok ? subReservation.managed_domain_id : null;
    const subdomainDnsStatus: SubdomainDnsStatus | null = subReservation.configured
      ? subReservation.ok
        ? 'propagating'
        : 'dns_error'
      : null;
    const subdomainDnsError =
      subReservation.configured && !subReservation.ok
        ? (subReservation.error ?? 'Subdomain reservation error')
        : null;

    if (isFreeSubdomain || isOrderedManagedSubdomain) {
      const resolvedSubFqdn = brandedSubdomain || (isOrderedManagedSubdomain ? orderedHostCheck.normalized : null);
      const publicUrl = resolvedSubFqdn ? `https://${resolvedSubFqdn}` : null;
      const host = resolvedSubFqdn || getPublicSiteHost(workersDevUrl);
      await c.env.MASTER_DB.prepare(
        `UPDATE deployments
         SET cf_account_id = ?1,
             cf_zone_id = NULL,
             cf_nameservers_json = '[]',
             domain = ?2,
             domain_normalized = ?2,
             buyer_domain = ?3,
             workers_dev = 1,
             workers_dev_url = NULL,
             branded_subdomain = ?4,
             cf_dns_record_id = NULL,
             managed_domain_id = ?5,
             subdomain_dns_status = ?6,
             subdomain_dns_error = ?7,
             live_url = ?8,
             client_worker_name = ?9,
             client_d1_name = ?10,
             deployed_version = COALESCE(?11, deployed_version),
             ns_verified_at = ?12,
             ns_deadline_at = NULL,
             expires_at = ?13,
             payment_verified_at = ?12,
             payment_verified_by = ?14,
             status = 'live',
             updated_at = ?12
         WHERE id = ?15`
      )
        .bind(
          account.id,
          host,
          isOrderedManagedSubdomain ? host : null,
          resolvedSubFqdn,
          managedDomainId,
          subdomainDnsStatus,
          subdomainDnsError,
          publicUrl,
          workerName,
          d1Name,
          deployment.bundle_version ?? '1.0.0',
          ts,
          expiresAt,
          verifiedBy,
          deployment.id
        )
        .run();

      await writeLog(
        c,
        deployment.id,
        'success',
        'allocation',
        isDemoSuperAccount
          ? `${sourceLabel} verified (${deployment.payment_trx_id ?? 'gateway'}). Provisioned on Unlimited Demo/Super Account ${account.label}.`
          : `${sourceLabel} verified (${deployment.payment_trx_id ?? 'gateway'}). Best-Fit packed onto ${account.label} (+${reservedCapacityDelta}).`
      );
      await writeLog(
        c,
        deployment.id,
        subdomainDnsError ? 'warn' : 'info',
        'dns',
        resolvedSubFqdn
          ? isNativeCustomDomainHost(resolvedSubFqdn)
            ? `Reserved native subdomain ${resolvedSubFqdn}. Cloudflare Custom Domain will bind directly once GitHub Actions build completes.`
            : `Reserved managed subdomain ${resolvedSubFqdn}. Cloudflare Custom Domain / ROUTES_KV will sync once GitHub Actions build completes.`
          : subdomainDnsError
            ? `Automated Subdomain reservation failed (${subdomainDnsError}).`
            : `Free subdomain mode allocated onto ${account.label}; DNS will bind after build completion.`
      );

      const dispatchedStatus: 'live' | 'awaiting_ns' = 'live';
      try {
        await dispatchDeploymentJob(
          c,
          deployment.id,
          isOrderedManagedSubdomain ? 'Managed subdomain allocated' : 'Free subdomain allocated'
        );
      } catch (dispatchErr) {
        if (options?.strictDispatch) {
          throw dispatchErr;
        }
        // Non-fatal in background/checkout flow if GitHub token is not configured yet; admin can trigger Redeploy manually
      }

      return {
        ok: true,
        status: dispatchedStatus,
        cf_account_label: account.label,
        cf_account_purpose: accountPurpose,
        cf_zone_id: null,
        nameservers: [],
        ns_deadline_at: null,
        workers_dev_url: '',
        live_url: publicUrl,
      };
    }

    const zone = await addCloudflareZone(rawToken, account.cf_account_id, deployment.domain_normalized);
    const deadlineAt = addHoursIso(deadlineHours);

    await c.env.MASTER_DB.prepare(
      `UPDATE deployments
       SET cf_account_id = ?1,
           cf_zone_id = ?2,
           cf_nameservers_json = ?3,
           buyer_domain = COALESCE(buyer_domain, domain_normalized),
           workers_dev = 1,
           workers_dev_url = NULL,
           branded_subdomain = COALESCE(?4, branded_subdomain),
           cf_dns_record_id = NULL,
           managed_domain_id = COALESCE(?5, managed_domain_id),
           subdomain_dns_status = COALESCE(?6, subdomain_dns_status),
           subdomain_dns_error = ?7,
           client_worker_name = COALESCE(client_worker_name, ?8),
           client_d1_name = COALESCE(client_d1_name, ?9),
           ns_deadline_at = ?10,
           expires_at = ?11,
           payment_verified_at = ?12,
           payment_verified_by = ?13,
           status = 'awaiting_ns',
           updated_at = ?12
       WHERE id = ?14`
    )
      .bind(
        account.id,
        zone.zoneId,
        JSON.stringify(zone.nameservers),
        brandedSubdomain,
        managedDomainId,
        subdomainDnsStatus,
        subdomainDnsError,
        workerName,
        d1Name,
        deadlineAt,
        expiresAt,
        ts,
        verifiedBy,
        deployment.id
      )
      .run();

    await writeLog(
      c,
      deployment.id,
      'success',
      'allocation',
      isDemoSuperAccount
        ? `${sourceLabel} verified (${deployment.payment_trx_id ?? 'gateway'}). Provisioned on Unlimited Demo/Super Account ${account.label}.`
        : `${sourceLabel} verified (${deployment.payment_trx_id ?? 'gateway'}). Best-Fit packed onto ${account.label} (+${reservedCapacityDelta}).`
    );
    await writeLog(
      c,
      deployment.id,
      'info',
      'dns',
      `Zone created (${zone.zoneId}). Awaiting buyer Nameserver update before ${deadlineAt}.${brandedSubdomain ? ` Reserved staging subdomain ${brandedSubdomain} (DNS will point after build output URL is captured).` : ''}`,
      { nameservers: zone.nameservers.join(',') }
    );

    return {
      ok: true,
      status: 'awaiting_ns',
      cf_account_label: account.label,
      cf_account_purpose: accountPurpose,
      cf_zone_id: zone.zoneId,
      nameservers: zone.nameservers,
      ns_deadline_at: deadlineAt,
      workers_dev_url: '',
      live_url: brandedSubdomain ? `https://${brandedSubdomain}` : null,
    };
  } catch (err) {
    // Roll back reserved capacity if allocation or upstream dispatch fails (Demo/Super accounts never consume capacity)
    if (reservedCapacityDelta > 0) {
      await c.env.MASTER_DB.prepare(
        `UPDATE cf_accounts
         SET used_capacity = CASE
               WHEN COALESCE(purpose, 'production') = 'demo' THEN used_capacity
               ELSE MAX(0, used_capacity - ?1)
             END,
             status = 'active',
             updated_at = ?2
         WHERE id = ?3`
      )
        .bind(reservedCapacityDelta, nowIso(), account.id)
        .run()
        .catch(() => {});
    }

    const msg = err instanceof Error ? err.message : 'Upstream provisioning failed.';
    await writeLog(
      c,
      deployment.id,
      'error',
      'dns',
      reservedCapacityDelta > 0
        ? `Allocation step failed; released +${reservedCapacityDelta} units back to ${account.label}: ${msg}`
        : `Provisioning step failed on ${account.label}: ${msg}`
    ).catch(() => {});
    return { ok: false, status: 502, error: msg };
  }
}

/**
 * POST /api/webhooks/takapulse
 *
 * Verified server-to-server webhook from the centralized TakaPulse Payment Gateway.
 * Automatically validates signature/API key, marks the order paid, runs Best-Fit pool
 * allocation, creates the DNS zone, and assigns the 2 Nameservers to the buyer dashboard.
 */
app.post('/api/webhooks/takapulse', async (c: AppContext) => {
  const rawBody = await c.req.text();
  const sigHeader = c.req.header('x-takapulse-signature') ?? c.req.header('x-webhook-signature');
  const authHeader = c.req.header('authorization') ?? '';
  const bearerKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const apiKeyHeader = c.req.header('x-api-key') ?? bearerKey;
  const brandKeyHeader = c.req.header('x-brand-key') ?? c.req.header('brand-key');

  const tpConfig = await resolveTakaPulseRuntimeConfig(c.env);
  if (!tpConfig.brandKey && !tpConfig.webhookSecret) {
    return c.json({ error: 'TakaPulse gateway credentials are not configured.' }, 503);
  }

  const verified = await verifyTakaPulseWebhook(
    rawBody,
    {
      signatureHeader: sigHeader,
      apiKeyHeader,
      brandKeyHeader,
    },
    {
      webhookSecret: tpConfig.webhookSecret,
      apiKey: tpConfig.brandKey,
      brandKey: tpConfig.brandKey,
    }
  );

  if (!verified) {
    return c.json({ error: 'Invalid TakaPulse webhook signature or Brand Key.' }, 401);
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return c.json({ error: 'Malformed JSON payload.' }, 400);
  }

  const paymentStatus = String(payload.status ?? '').toLowerCase();
  const rawOrderId = String(payload.order_id ?? payload.deployment_id ?? '').trim();
  const isRenewalWebhook =
    rawOrderId.endsWith(':renewal') ||
    String(payload.purpose ?? '').toLowerCase() === 'renewal';
  const orderId = rawOrderId.replace(/:renewal$/, '');
  const invoiceId = String(payload.invoice_id ?? '').trim();
  const trxId = String(payload.trx_id ?? payload.transaction_id ?? invoiceId).trim().toUpperCase();
  const methodRaw = String(payload.payment_method ?? payload.method ?? 'bkash').toLowerCase();
  const method: PaymentMethod =
    methodRaw === 'nagad' || methodRaw === 'rocket' || methodRaw === 'usdt_bep20' ? methodRaw : 'bkash';
  const senderNumber = String(payload.sender_number ?? payload.customer_phone ?? '').trim();
  const paidAmount = Number(payload.amount ?? 0);

  if (!orderId && !invoiceId) {
    return c.json({ error: 'Missing order_id or invoice_id.' }, 400);
  }

  if (paymentStatus !== 'completed' && paymentStatus !== 'paid' && paymentStatus !== 'verified') {
    return c.json({ ok: true, ignored: true, status: paymentStatus });
  }

  const deployment = await c.env.MASTER_DB.prepare(
    `SELECT d.id, d.domain_normalized, d.domain_mode, d.status, d.capacity_weight, d.amount_bdt,
            d.payment_trx_id, d.cf_nameservers_json, d.expires_at,
            p.billing_days, p.renewal_bdt, p.bundle_version
     FROM deployments d
     JOIN catalog_projects p ON p.id = d.project_id
     WHERE (d.id = ?1 OR (d.gateway_invoice_id IS NOT NULL AND d.gateway_invoice_id = ?2))
     LIMIT 1`
  )
    .bind(orderId, invoiceId)
    .first<{
      id: string;
      domain_normalized: string;
      domain_mode: DomainMode | null;
      status: string;
      capacity_weight: CapacityWeight;
      amount_bdt: number;
      payment_trx_id: string | null;
      cf_nameservers_json: string | null;
      expires_at: string | null;
      billing_days: number;
      renewal_bdt: number;
      bundle_version: string;
    }>();

  if (!deployment) {
    return c.json({ error: 'Order not found.' }, 404);
  }

  // Handle verified Renewal webhooks: extend expires_at and lift suspension immediately
  if (
    isRenewalWebhook ||
    deployment.status === 'suspended_expired' ||
    deployment.status === 'suspended'
  ) {
    if (paidAmount > 0 && paidAmount < deployment.renewal_bdt) {
      return c.json({ error: 'Renewal payment is below the required renewal fee.' }, 400);
    }
    const nowMs = Date.now();
    const baseMs =
      deployment.expires_at && Date.parse(deployment.expires_at) > nowMs
        ? Date.parse(deployment.expires_at)
        : nowMs;
    const nextExpiry = new Date(baseMs + (deployment.billing_days || 30) * 86400 * 1000).toISOString();
    const nextStatus =
      deployment.status === 'suspended_expired' || deployment.status === 'suspended'
        ? 'live'
        : deployment.status;

    await c.env.MASTER_DB.prepare(
      `UPDATE deployments SET expires_at = ?1, status = ?2, updated_at = ?3 WHERE id = ?4`
    )
      .bind(nextExpiry, nextStatus, nowIso(), deployment.id)
      .run();

    await writeLog(
      c,
      deployment.id,
      'success',
      'payment',
      `TakaPulse renewal verified (${trxId || invoiceId}). Extended until ${nextExpiry} (status: ${nextStatus}).`
    );

    return c.json({ ok: true, renewed: true, status: nextStatus, expires_at: nextExpiry });
  }

  // Idempotent: already allocated or live
  if (
    deployment.status === 'awaiting_ns' ||
    deployment.status === 'provisioning' ||
    deployment.status === 'live'
  ) {
    return c.json({
      ok: true,
      idempotent: true,
      status: deployment.status,
      nameservers: parseJsonStringArray(deployment.cf_nameservers_json),
    });
  }

  if (paidAmount > 0 && paidAmount < deployment.amount_bdt) {
    await writeLog(
      c,
      deployment.id,
      'warn',
      'payment',
      `TakaPulse webhook rejected: paid ${paidAmount} BDT is less than required ${deployment.amount_bdt} BDT.`
    );
    return c.json({ error: 'Paid amount is below the required order total.' }, 400);
  }

  const ts = nowIso();
  await c.env.MASTER_DB.prepare(
    `UPDATE deployments
     SET payment_provider = 'takapulse',
         payment_method = ?1,
         payment_sender = COALESCE(NULLIF(?2, ''), payment_sender),
         payment_trx_id = ?3,
         gateway_invoice_id = COALESCE(NULLIF(?4, ''), gateway_invoice_id),
         status = 'payment_submitted',
         updated_at = ?5
     WHERE id = ?6`
  )
    .bind(method, senderNumber, trxId || `TP_${deployment.id}`, invoiceId, ts, deployment.id)
    .run();

  await writeLog(
    c,
    deployment.id,
    'info',
    'payment',
    `TakaPulse webhook confirmed ${method.toUpperCase()} payment (${trxId || invoiceId}). Starting automated allocation.`
  );

  const alloc = await allocateBestFitAndCreateZone(
    c,
    {
      id: deployment.id,
      domain_normalized: deployment.domain_normalized,
      domain_mode: deployment.domain_mode,
      capacity_weight: deployment.capacity_weight,
      payment_trx_id: trxId || invoiceId,
      billing_days: deployment.billing_days,
      bundle_version: deployment.bundle_version,
    },
    'takapulse_webhook',
    'TakaPulse gateway'
  );

  if (!alloc.ok) {
    return c.json({ error: alloc.error }, alloc.status);
  }

  dispatchOutgoingAdminAlert(c, {
    event: 'payment.verified',
    title: 'Payment Verified (TakaPulse)',
    message: `Order ${deployment.id} (${deployment.domain_normalized}) verified via ${method.toUpperCase()} (${trxId || invoiceId}). Status: ${alloc.status}.`,
    details: {
      order_id: deployment.id,
      domain: deployment.domain_normalized,
      method,
      trx_id: trxId || invoiceId,
      status: alloc.status,
    },
  });

  return c.json({
    ok: true,
    status: alloc.status,
    nameservers: alloc.nameservers,
    ns_deadline_at: alloc.ns_deadline_at,
    workers_dev_url: alloc.workers_dev_url,
    live_url: alloc.live_url,
  });
});

/**
 * POST /api/admin/deployments/:id/approve
 *
 * Manual Admin Payment-Gated Approval Fallback (for manual TrxID submissions).
 */
app.post('/api/admin/deployments/:id/approve', verifyAdminAuth, async (c: AppContext) => {
  const deploymentId = c.req.param('id') ?? '';
  if (!deploymentId) return c.json({ error: 'Deployment ID is required.' }, 400);
  const admin = c.get('user')!;

  const deployment = await c.env.MASTER_DB.prepare(
    `SELECT d.id, d.domain_normalized, d.domain_mode, d.status, d.capacity_weight, d.payment_trx_id,
            p.billing_days, p.bundle_version
     FROM deployments d
     JOIN catalog_projects p ON p.id = d.project_id
     WHERE d.id = ?1 LIMIT 1`
  )
    .bind(deploymentId)
    .first<{
      id: string;
      domain_normalized: string;
      domain_mode: DomainMode | null;
      status: string;
      capacity_weight: CapacityWeight;
      payment_trx_id: string | null;
      billing_days: number;
      bundle_version: string;
    }>();

  if (!deployment) return c.json({ error: 'Deployment not found.' }, 404);
  if (deployment.status !== 'payment_submitted' || !deployment.payment_trx_id) {
    return c.json({ error: 'Payment TrxID must be submitted before approving allocation.' }, 409);
  }

  const alloc = await allocateBestFitAndCreateZone(c, deployment, admin.id, 'Payment', {
    allowDemoPool: true,
    bypassQuota: true,
  });
  if (!alloc.ok) {
    return c.json({ error: alloc.error }, alloc.status);
  }

  dispatchOutgoingAdminAlert(c, {
    event: 'payment.verified',
    title: 'Payment Approved (Admin)',
    message: `Order ${deployment.id} (${deployment.domain_normalized}) approved by ${admin.id}. Status: ${alloc.status}.`,
    details: {
      order_id: deployment.id,
      domain: deployment.domain_normalized,
      trx_id: deployment.payment_trx_id ?? '',
      status: alloc.status,
    },
  });

  return c.json({
    ok: true,
    status: alloc.status,
    cf_account_label: alloc.cf_account_label,
    cf_zone_id: alloc.cf_zone_id,
    nameservers: alloc.nameservers,
    ns_deadline_at: alloc.ns_deadline_at,
    workers_dev_url: alloc.workers_dev_url,
    live_url: alloc.live_url,
  });
});

// POST /api/admin/deployments/:id/add-domain — Admin attach/connect custom domain
app.post('/api/admin/deployments/:id/add-domain', verifyAdminAuth, async (c: AppContext) => {
  const deploymentId = c.req.param('id') ?? '';
  if (!deploymentId) return c.json({ error: 'Deployment ID is required.' }, 400);
  const body = (await c.req.json().catch(() => ({}))) as { domain?: string };
  return attachCustomDomainToDeployment(c, deploymentId, body.domain ?? '', 'admin');
});

// POST /api/admin/deployments/:id/remove-domain — Admin remove custom domain & delete CF zone
app.post('/api/admin/deployments/:id/remove-domain', verifyAdminAuth, async (c: AppContext) => {
  const deploymentId = c.req.param('id') ?? '';
  if (!deploymentId) return c.json({ error: 'Deployment ID is required.' }, 400);
  return detachCustomDomainFromDeployment(c, deploymentId, 'admin');
});

// POST /api/admin/fleet/upgrade — Admin-only rolling fleet upgrade queue
app.post('/api/admin/fleet/upgrade', verifyAdminAuth, async (c: AppContext) => {
  const body = (await c.req.json().catch(() => ({}))) as { project_id?: string };
  const projectFilter = typeof body.project_id === 'string' && body.project_id !== 'all' ? body.project_id : null;

  const rows = await c.env.MASTER_DB.prepare(
    `SELECT d.id, d.domain_normalized, d.project_id, d.deployed_version, d.client_d1_id, d.status,
            p.name AS project_name, p.bundle_version
     FROM deployments d
     JOIN catalog_projects p ON p.id = d.project_id
     WHERE d.cf_account_id IS NOT NULL
       AND d.status IN ('live', 'suspended')
       AND (?1 IS NULL OR d.project_id = ?1)`
  )
    .bind(projectFilter)
    .all<{
      id: string;
      domain_normalized: string;
      project_id: string;
      deployed_version: string | null;
      client_d1_id: string | null;
      status: string;
      project_name: string;
      bundle_version: string;
    }>();

  const targets = rows.results.filter((r) => isUpgradeAvailable(r.deployed_version, r.bundle_version));
  const results: Array<{
    deploymentId: string;
    domain: string;
    fromVersion: string;
    toVersion: string;
    state: 'updating' | 'failed';
    message: string;
  }> = [];

  for (const item of targets) {
    try {
      await dispatchDeploymentJob(c, item.id, 'Fleet rolling upgrade', {
        targetStatus: 'updating',
        d1DatabaseId: item.client_d1_id,
      });
      results.push({
        deploymentId: item.id,
        domain: item.domain_normalized,
        fromVersion: item.deployed_version ?? '0.0.0',
        toVersion: item.bundle_version,
        state: 'updating',
        message: `Updating to v${item.bundle_version}…`,
      });
    } catch (err) {
      results.push({
        deploymentId: item.id,
        domain: item.domain_normalized,
        fromVersion: item.deployed_version ?? '0.0.0',
        toVersion: item.bundle_version,
        state: 'failed',
        message: err instanceof Error ? err.message : 'Dispatch failed',
      });
    }
  }

  return c.json({ ok: true, queued_count: targets.length, results });
});

// POST /api/admin/central-update/push — One-Click Central Update Push to reseller/child hosts
// Preserves each host's isolated D1 database (client_d1_id), Master R2 prefix, and worker secrets.
app.post('/api/admin/central-update/push', verifyAdminAuth, async (c: AppContext) => {
  await ensureSchema(c.env.MASTER_DB);
  const body = (await c.req.json().catch(() => ({}))) as {
    project_id?: string;
    deployment_ids?: string[];
    force_all?: boolean;
    release_tag?: string | null;
    reason?: string;
  };

  const projectFilter =
    typeof body.project_id === 'string' && body.project_id.trim() && body.project_id !== 'all'
      ? body.project_id.trim()
      : null;
  const forceAll = Boolean(body.force_all);
  const releaseTagOverride =
    typeof body.release_tag === 'string' && body.release_tag.trim() ? body.release_tag.trim() : null;
  const requestedIds = Array.isArray(body.deployment_ids)
    ? new Set(body.deployment_ids.map((id) => String(id).trim()).filter(Boolean))
    : null;
  const pushReason = (body.reason ?? '').trim() || 'One-Click Central Update Push';

  const rows = await c.env.MASTER_DB.prepare(
    `SELECT d.id, d.domain_normalized, d.project_id, d.deployed_version, d.client_d1_id,
            d.client_worker_name, d.status, d.release_tag,
            p.name AS project_name, p.bundle_version,
            a.label AS cf_account_label
     FROM deployments d
     JOIN catalog_projects p ON p.id = d.project_id
     LEFT JOIN cf_accounts a ON (a.id = d.cf_account_id OR a.cf_account_id = d.cf_account_id)
     WHERE d.cf_account_id IS NOT NULL
       AND d.status IN ('live', 'suspended')
       AND (?1 IS NULL OR d.project_id = ?1)
     ORDER BY d.updated_at DESC`
  )
    .bind(projectFilter)
    .all<{
      id: string;
      domain_normalized: string;
      project_id: string;
      deployed_version: string | null;
      client_d1_id: string | null;
      client_worker_name: string | null;
      status: string;
      release_tag: string | null;
      project_name: string;
      bundle_version: string;
      cf_account_label: string | null;
    }>();

  const targets = rows.results.filter((r) => {
    if (requestedIds && requestedIds.size > 0) {
      return requestedIds.has(r.id);
    }
    if (forceAll) return true;
    return isUpgradeAvailable(r.deployed_version, r.bundle_version);
  });

  const results: Array<{
    deploymentId: string;
    domain: string;
    projectName: string;
    cfAccountLabel: string | null;
    workerName: string | null;
    preservedD1Id: string | null;
    fromVersion: string;
    toVersion: string;
    state: 'updating' | 'failed';
    message: string;
  }> = [];

  let dispatchedCount = 0;
  let failedCount = 0;

  for (const item of targets) {
    try {
      await dispatchDeploymentJob(
        c,
        item.id,
        `${pushReason} (preserving D1 DB & worker secrets)`,
        {
          targetStatus: 'updating',
          d1DatabaseId: item.client_d1_id,
          releaseTag: releaseTagOverride ?? item.release_tag ?? null,
        }
      );
      dispatchedCount++;
      results.push({
        deploymentId: item.id,
        domain: item.domain_normalized,
        projectName: item.project_name,
        cfAccountLabel: item.cf_account_label,
        workerName: item.client_worker_name,
        preservedD1Id: item.client_d1_id,
        fromVersion: item.deployed_version ?? '0.0.0',
        toVersion: releaseTagOverride || item.bundle_version,
        state: 'updating',
        message: `Dispatched safely to ${item.cf_account_label ?? 'assigned pool'} (D1 & secrets preserved).`,
      });
    } catch (err) {
      failedCount++;
      results.push({
        deploymentId: item.id,
        domain: item.domain_normalized,
        projectName: item.project_name,
        cfAccountLabel: item.cf_account_label,
        workerName: item.client_worker_name,
        preservedD1Id: item.client_d1_id,
        fromVersion: item.deployed_version ?? '0.0.0',
        toVersion: releaseTagOverride || item.bundle_version,
        state: 'failed',
        message: err instanceof Error ? err.message : 'Central update dispatch failed.',
      });
    }
  }

  return c.json({
    ok: true,
    queued_count: targets.length,
    dispatched_count: dispatchedCount,
    failed_count: failedCount,
    preserves_database: true,
    preserves_secrets: true,
    results,
  });
});

// POST /api/admin/deployments/:id/check-domain-ssl — Admin trigger for Cloudflare DNS & SSL verification
app.post('/api/admin/deployments/:id/check-domain-ssl', verifyAdminAuth, async (c: AppContext) => {
  const deploymentId = (c.req.param('id') ?? '').trim();
  if (!deploymentId) return c.json({ ok: false, error: 'Deployment ID is required.' }, 400);
  return verifyDeploymentDomainAndSsl(c, deploymentId, 'admin');
});

// GET /api/admin/usage — Admin overview of all reseller host resource usage & quota alerts
app.get('/api/admin/usage', verifyAdminAuth, async (c: AppContext) => {
  await ensureSchema(c.env.MASTER_DB);
  const periods = getCurrentPeriodKeys();
  const deps = await c.env.MASTER_DB.prepare(
    `SELECT id, domain, capacity_weight FROM deployments ORDER BY created_at DESC LIMIT 200`
  ).all<{ id: string; domain: string; capacity_weight: number }>();

  const metricsRows = await c.env.MASTER_DB.prepare(
    `SELECT deployment_id, period_key, period_type, api_requests, bandwidth_mb,
            topup_count, quota_requests, quota_bandwidth_mb, quota_topups, updated_at
     FROM reseller_usage_metrics
     WHERE (period_type = 'daily' AND period_key = ?1)
        OR (period_type = 'monthly' AND period_key = ?2)`
  )
    .bind(periods.daily, periods.monthly)
    .all<{
      deployment_id: string;
      period_key: string;
      period_type: 'daily' | 'monthly';
      api_requests: number;
      bandwidth_mb: number;
      topup_count: number;
      quota_requests: number;
      quota_bandwidth_mb: number;
      quota_topups: number;
      updated_at: string;
    }>();

  const dailyMap = new Map<string, (typeof metricsRows.results)[number]>();
  const monthlyMap = new Map<string, (typeof metricsRows.results)[number]>();
  for (const r of metricsRows.results) {
    if (r.period_type === 'daily') dailyMap.set(r.deployment_id, r);
    if (r.period_type === 'monthly') monthlyMap.set(r.deployment_id, r);
  }

  const usage = deps.results.map((dep) => ({
    deployment_id: dep.id,
    domain: dep.domain,
    daily: buildUsageBucket(periods.daily, 'daily', dep.capacity_weight || 20, dailyMap.get(dep.id)),
    monthly: buildUsageBucket(periods.monthly, 'monthly', dep.capacity_weight || 20, monthlyMap.get(dep.id)),
  }));

  return c.json({ ok: true, periods, usage });
});

// POST /api/admin/deployments/:id/usage — Admin record usage increment or update quotas
app.post('/api/admin/deployments/:id/usage', verifyAdminAuth, async (c: AppContext) => {
  await ensureSchema(c.env.MASTER_DB);
  const deploymentId = (c.req.param('id') ?? '').trim();
  if (!deploymentId) return c.json({ ok: false, error: 'Deployment ID is required.' }, 400);

  const dep = await c.env.MASTER_DB.prepare(
    `SELECT id, capacity_weight FROM deployments WHERE id = ?1 LIMIT 1`
  )
    .bind(deploymentId)
    .first<{ id: string; capacity_weight: number }>();
  if (!dep) return c.json({ ok: false, error: 'Deployment not found.' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as {
    api_requests?: number;
    bandwidth_mb?: number;
    topup_count?: number;
    quota_requests?: number;
    quota_bandwidth_mb?: number;
    quota_topups?: number;
  };

  await incrementResellerUsage(c.env.MASTER_DB, dep.id, dep.capacity_weight || 20, {
    api_requests: body.api_requests ?? 0,
    bandwidth_mb: body.bandwidth_mb ?? 0,
    topup_count: body.topup_count ?? 0,
  });

  if (
    body.quota_requests !== undefined ||
    body.quota_bandwidth_mb !== undefined ||
    body.quota_topups !== undefined
  ) {
    const periods = getCurrentPeriodKeys();
    const defaults = getDefaultQuotasForWeight(dep.capacity_weight || 20, 'monthly');
    await c.env.MASTER_DB.prepare(
      `INSERT INTO reseller_usage_metrics (
         id, deployment_id, period_key, period_type,
         api_requests, bandwidth_mb, topup_count,
         quota_requests, quota_bandwidth_mb, quota_topups, updated_at
       ) VALUES (?1, ?2, ?3, 'monthly', 0, 0, 0, ?4, ?5, ?6, ?7)
       ON CONFLICT(deployment_id, period_key, period_type) DO UPDATE SET
         quota_requests = COALESCE(?8, reseller_usage_metrics.quota_requests),
         quota_bandwidth_mb = COALESCE(?9, reseller_usage_metrics.quota_bandwidth_mb),
         quota_topups = COALESCE(?10, reseller_usage_metrics.quota_topups),
         updated_at = ?7`
    )
      .bind(
        newId('usg'),
        dep.id,
        periods.monthly,
        body.quota_requests ?? defaults.quota_requests,
        body.quota_bandwidth_mb ?? defaults.quota_bandwidth_mb,
        body.quota_topups ?? defaults.quota_topups,
        nowIso(),
        body.quota_requests ?? null,
        body.quota_bandwidth_mb ?? null,
        body.quota_topups ?? null
      )
      .run();
  }

  return c.json({ ok: true, deployment_id: dep.id });
});

// POST /api/admin/deployments/:id/push-update — Admin-only single-site update trigger (preserves D1 DB)
app.post('/api/admin/deployments/:id/push-update', verifyAdminAuth, async (c: AppContext) => {
  const deploymentId = c.req.param('id') ?? '';
  if (!deploymentId) return c.json({ error: 'Deployment ID is required.' }, 400);

  const row = await c.env.MASTER_DB.prepare(
    `SELECT d.id, d.cf_account_id, d.client_d1_id, d.deployed_version, d.status, p.bundle_version
     FROM deployments d
     JOIN catalog_projects p ON p.id = d.project_id
     WHERE d.id = ?1 LIMIT 1`
  )
    .bind(deploymentId)
    .first<{
      id: string;
      cf_account_id: string | null;
      client_d1_id: string | null;
      deployed_version: string | null;
      status: string;
      bundle_version: string;
    }>();

  if (!row) return c.json({ error: 'Deployment not found.' }, 404);
  if (!row.cf_account_id) return c.json({ error: 'Allocate a Cloudflare pool account first.' }, 409);

  try {
    const result = await dispatchDeploymentJob(
      c,
      deploymentId,
      `Admin push update (${row.deployed_version ?? 'initial'} -> v${row.bundle_version})`,
      {
        targetStatus: 'updating',
        d1DatabaseId: row.client_d1_id,
      }
    );
    return c.json({ ...result, target_version: row.bundle_version, d1_database_id: row.client_d1_id });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Provisioning dispatch aborted.';
    return c.json({ ok: false, error: message }, 400);
  }
});

/**
 * Helper to generate a 1-time SHA-256 hashed job_token, read assigned Cloudflare credentials,
 * and trigger GitHub Actions workflow_dispatch with CLOUDFLARE_API_TOKEN & CLOUDFLARE_ACCOUNT_ID.
 */
async function dispatchDeploymentJob(
  c: AppContext,
  deploymentId: string,
  reason: string,
  options?: {
    targetStatus?: 'provisioning' | 'updating';
    d1DatabaseId?: string | null;
    releaseTag?: string | null;
    ref?: string | null;
    callbackOriginOverride?: string | null;
  }
) {
  const row = await c.env.MASTER_DB.prepare(
    `SELECT d.id, d.domain_normalized, d.buyer_domain, d.branded_subdomain, d.managed_domain_id, d.domain_mode, d.status, d.client_d1_id,
            d.cf_account_id AS assigned_cf_account_row_id,
            d.product_release_id, d.release_tag, d.version_label,
            p.github_repo, p.github_workflow, p.github_ref,
            a.id AS pool_account_row_id,
            a.label AS pool_account_label,
            a.cf_account_id AS cloudflare_account_id,
            a.api_token_enc AS cloudflare_api_token_enc
     FROM deployments d
     JOIN catalog_projects p ON p.id = d.project_id
     LEFT JOIN cf_accounts a ON (a.id = d.cf_account_id OR a.cf_account_id = d.cf_account_id)
     WHERE d.id = ?1 LIMIT 1`
  )
    .bind(deploymentId)
    .first<{
      id: string;
      domain_normalized: string;
      buyer_domain: string | null;
      branded_subdomain: string | null;
      managed_domain_id: string | null;
      domain_mode: DomainMode | null;
      status: string;
      client_d1_id: string | null;
      assigned_cf_account_row_id: string | null;
      product_release_id: string | null;
      release_tag: string | null;
      version_label: string | null;
      github_repo: string;
      github_workflow: string;
      github_ref: string;
      pool_account_row_id: string | null;
      pool_account_label: string | null;
      cloudflare_account_id: string | null;
      cloudflare_api_token_enc: string | null;
    }>();

  if (!row) throw new Error('Deployment not found.');

  const failDispatch = async (errMsg: string): Promise<never> => {
    try {
      await writeLog(c, deploymentId, 'error', 'dispatch', errMsg);
    } catch {
      // Non-fatal log failure
    }
    try {
      await c.env.MASTER_DB.prepare(
        `UPDATE deployments SET last_error = ?1, updated_at = ?2 WHERE id = ?3`
      )
        .bind(errMsg.slice(0, 500), nowIso(), deploymentId)
        .run();
    } catch {
      // Non-fatal error persistence failure
    }
    throw new Error(errMsg);
  };

  if (!row.assigned_cf_account_row_id || !row.pool_account_row_id) {
    await failDispatch(
      'Dispatch aborted: assigned Cloudflare pool account is missing (deployments.cf_account_id is empty or account record not found). Allocate a Cloudflare account before dispatching.'
    );
  }

  const accountLabel = (row.pool_account_label ?? row.pool_account_row_id ?? 'unknown').trim();
  const cleanCfAccountId = (row.cloudflare_account_id ?? '').trim();
  const cleanCfTokenEnc = (row.cloudflare_api_token_enc ?? '').trim();

  if (!cleanCfAccountId && !cleanCfTokenEnc) {
    await failDispatch(
      `Dispatch aborted: assigned Cloudflare account "${accountLabel}" is missing both cf_account_id (CLOUDFLARE_ACCOUNT_ID) and api_token_enc (CLOUDFLARE_API_TOKEN).`
    );
  }
  if (!cleanCfAccountId) {
    await failDispatch(
      `Dispatch aborted: assigned Cloudflare account "${accountLabel}" has an empty cf_account_id (CLOUDFLARE_ACCOUNT_ID).`
    );
  }
  if (!cleanCfTokenEnc) {
    await failDispatch(
      `Dispatch aborted: assigned Cloudflare account "${accountLabel}" has an empty api_token_enc (CLOUDFLARE_API_TOKEN).`
    );
  }

  let cleanCfApiToken = '';
  try {
    const encSecret = await resolveEncryptionSecret(c.env);
    cleanCfApiToken = (await decryptToken(cleanCfTokenEnc, encSecret)).trim();
  } catch (err) {
    await failDispatch(
      `Dispatch aborted: failed to decrypt api_token_enc (CLOUDFLARE_API_TOKEN) for assigned Cloudflare account "${accountLabel}": ${
        err instanceof Error ? err.message : 'decryption failed'
      }. Re-save the API token in CF Pool Manager.`
    );
  }

  if (!cleanCfApiToken) {
    await failDispatch(
      `Dispatch aborted: decrypted CLOUDFLARE_API_TOKEN is empty for assigned Cloudflare account "${accountLabel}". Re-save the API token in CF Pool Manager.`
    );
  }

  const settingsMap = await readSettingsMap(c.env.MASTER_DB);
  const githubToken = await resolveGithubDispatchToken(c.env, settingsMap);
  if (!githubToken) {
    await failDispatch(
      'Dispatch aborted: GitHub Dispatch Token is not configured. Save a token in Admin -> Settings -> GitHub Integration.'
    );
  }

  const targetStatus = options?.targetStatus ?? 'provisioning';
  const existingD1Id = options?.d1DatabaseId ?? row.client_d1_id ?? null;
  const selectedReleaseTag = (options?.releaseTag ?? row.release_tag ?? '').trim() || null;
  const jobToken = generateJobToken(32);
  const jobTokenHash = await sha256Hex(jobToken);
  const tokenExpiresAt = addHoursIso(1);

  await c.env.MASTER_DB.prepare(
    `UPDATE deployments
     SET job_token_hash = ?1,
         job_token_expires = ?2,
         job_token_used_at = NULL,
         status = ?3,
         last_error = NULL,
         updated_at = ?4
     WHERE id = ?5`
  )
    .bind(jobTokenHash, tokenExpiresAt, targetStatus, nowIso(), deploymentId)
    .run();

  const workflowFile =
    (row.github_workflow && row.github_workflow.trim()) ||
    settingsMap.github_default_workflow ||
    'provision.yml';
  const callbackOrigin =
    options?.callbackOriginOverride?.trim() || (await resolveRequestOrigin(c, settingsMap));
  const selectedRef = (options?.ref ?? row.github_ref ?? '').trim() || 'main';
  const dispatchStartedMs = Date.now();

  const dispatchCustomDomain = normalizeKvSubdomainKey(
    row.domain_mode === 'free_subdomain'
      ? row.branded_subdomain || row.domain_normalized
      : row.buyer_domain || row.branded_subdomain || row.domain_normalized
  );
  let dispatchZoneName: string | null = null;
  if (isNativeCustomDomainHost(dispatchCustomDomain)) {
    dispatchZoneName = 'jahid.host';
  } else if (row.managed_domain_id) {
    const md = await resolveManagedDomainById(c.env, row.managed_domain_id).catch(() => null);
    dispatchZoneName = md?.domain_name ?? null;
  }

  let strippedInputs: string[] = [];
  try {
    const dispatchRes = await triggerProvisionWorkflow({
      githubToken,
      repo: row.github_repo,
      workflowFile,
      ref: selectedRef,
      deploymentId,
      jobToken,
      callbackUrl: callbackOrigin,
      cloudflareApiToken: cleanCfApiToken,
      cloudflareAccountId: cleanCfAccountId,
      d1DatabaseId: existingD1Id,
      releaseTag: selectedReleaseTag,
      customDomain: dispatchCustomDomain || null,
      zoneName: dispatchZoneName,
    });
    strippedInputs = dispatchRes.strippedInputs;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'GitHub workflow dispatch rejected.';
    await failDispatch(`GitHub dispatch failed for ${workflowFile} on ${row.github_repo}: ${errMsg}`);
  }

  if (strippedInputs.length > 0) {
    await writeLog(
      c,
      deploymentId,
      'warn',
      'dispatch',
      `GitHub Actions returned 422 (Unexpected inputs provided) for ${row.github_repo}/${workflowFile}. Stripped unsupported input(s) [${strippedInputs.join(', ')}] and retried workflow_dispatch successfully.`,
      {
        stripped_inputs: strippedInputs.join(', '),
        repo: row.github_repo,
        workflow: workflowFile,
      }
    );
  }

  await writeLog(
    c,
    deploymentId,
    'info',
    'dispatch',
    `${reason}: dispatched ${workflowFile}${selectedReleaseTag ? ` (release_tag=${selectedReleaseTag})` : ''} with assigned Cloudflare account "${accountLabel}" credentials${strippedInputs.length > 0 ? ` (retried without unsupported inputs: ${strippedInputs.join(', ')})` : ' (CLOUDFLARE_ACCOUNT_ID + redacted CLOUDFLARE_API_TOKEN)'} and 1-time SHA-256 hashed job_token${existingD1Id ? ` (preserving D1 ${existingD1Id})` : ''}.`
  );

  try {
    c.executionCtx?.waitUntil(
      syncDeploymentFromGithubOrFallback(c.env, deploymentId, {
        dispatchedAfterMs: dispatchStartedMs,
        pollUntilComplete: true,
      }).catch((pollErr) => {
        console.warn(
          `[auto-kv-sync] ${deploymentId}: background GitHub polling failed:`,
          pollErr instanceof Error ? pollErr.message : pollErr
        );
      })
    );
  } catch {
    // Non-Worker request contexts do not expose ExecutionContext
  }

  return { ok: true, status: targetStatus, release_tag: selectedReleaseTag, stripped_inputs: strippedInputs };
}

type QueueOrderRedeployResult =
  | {
      ok: true;
      order_id: string;
      worker_name: string;
      github_repo: string;
      d1_database_id: string | null;
      status: 'redeploying';
      job_id: string;
      ref: string;
      release_tag: string | null;
    }
  | { ok: false; statusCode: 400 | 404 | 409; error: string };

async function queueDeploymentRedeploy(
  c: AppContext,
  orderId: string,
  options: {
    actor: string;
    reason?: string;
    ref?: string | null;
    releaseTag?: string | null;
    auditAction?: string;
  }
): Promise<QueueOrderRedeployResult> {
  const row = await c.env.MASTER_DB.prepare(
    `SELECT d.id, d.domain, d.domain_normalized, d.status, d.cf_account_id,
            d.client_worker_name, d.client_d1_id, d.release_tag, d.deployed_version,
            p.name AS project_name, p.github_repo, p.github_ref, p.bundle_version,
            a.id AS cf_row_id, a.cf_account_id AS cloudflare_account_id,
            a.api_token_enc AS cloudflare_api_token_enc, a.label AS cf_account_label
     FROM deployments d
     INNER JOIN catalog_projects p ON p.id = d.project_id
     LEFT JOIN cf_accounts a ON (a.id = d.cf_account_id OR a.cf_account_id = d.cf_account_id)
     WHERE d.id = ?1
     LIMIT 1`
  )
    .bind(orderId)
    .first<{
      id: string;
      domain: string;
      domain_normalized: string;
      status: DeploymentStatus;
      cf_account_id: string | null;
      client_worker_name: string | null;
      client_d1_id: string | null;
      release_tag: string | null;
      deployed_version: string | null;
      project_name: string;
      github_repo: string;
      github_ref: string;
      bundle_version: string;
      cf_row_id: string | null;
      cloudflare_account_id: string | null;
      cloudflare_api_token_enc: string | null;
      cf_account_label: string | null;
    }>();

  if (!row) {
    return { ok: false, statusCode: 404, error: 'Order not found.' };
  }
  if (row.status === 'cancelled_ns_expired') {
    return { ok: false, statusCode: 409, error: 'Cancelled orders cannot be redeployed.' };
  }
  const cleanRepo = (row.github_repo ?? '').trim();
  if (!cleanRepo) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Product has no GitHub repository configured for deployment.',
    };
  }
  if (
    !row.cf_account_id ||
    !row.cf_row_id ||
    !row.cloudflare_account_id?.trim() ||
    !row.cloudflare_api_token_enc?.trim()
  ) {
    return {
      ok: false,
      statusCode: 409,
      error:
        'Order has no allocated Cloudflare account with valid credentials yet. Approve or allocate the order first.',
    };
  }

  const rawRef = typeof options.ref === 'string' && options.ref.trim() ? options.ref.trim() : null;
  if (rawRef && !/^[a-zA-Z0-9._/-]{1,80}$/.test(rawRef)) {
    return { ok: false, statusCode: 400, error: 'Invalid git ref/branch format.' };
  }
  const rawReleaseTag =
    typeof options.releaseTag === 'string' && options.releaseTag.trim()
      ? options.releaseTag.trim()
      : null;
  if (rawReleaseTag && !/^[a-zA-Z0-9._/-]{1,80}$/.test(rawReleaseTag)) {
    return { ok: false, statusCode: 400, error: 'Invalid release_tag format.' };
  }

  const settingsMap = await readSettingsMap(c.env.MASTER_DB);
  const githubToken = await resolveGithubDispatchToken(c.env, settingsMap);
  if (!githubToken) {
    return {
      ok: false,
      statusCode: 400,
      error: 'GitHub Dispatch Token is not configured in Admin Settings.',
    };
  }

  const callbackOrigin = await resolveRequestOrigin(c, settingsMap);
  const safeSlug = row.id.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const workerName = (row.client_worker_name ?? '').trim() || `site-${safeSlug}`;
  const preservedD1Id = row.client_d1_id?.trim() || null;
  const selectedRef = rawRef || row.github_ref?.trim() || 'main';
  const selectedReleaseTag = rawReleaseTag || row.release_tag?.trim() || null;
  const jobId = `job_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const previousStatus = row.status;
  const ts = nowIso();
  const dispatchReason =
    options.reason?.trim() ||
    `Async redeploy ${jobId} (${row.deployed_version ?? 'current'} -> v${row.bundle_version})`;

  await c.env.MASTER_DB.prepare(
    `UPDATE deployments
     SET status = 'updating',
         last_error = NULL,
         updated_at = ?1
     WHERE id = ?2`
  )
    .bind(ts, row.id)
    .run();

  await Promise.all([
    writeLog(
      c,
      row.id,
      'info',
      'dispatch',
      `Queued non-blocking redeploy (${jobId}) for worker "${workerName}" on ${cleanRepo}@${selectedRef}${preservedD1Id ? ` (preserving D1 ${preservedD1Id})` : ' (D1 preserved)'}.`
    ),
    writeAdminAuditLog(c, {
      actor: options.actor,
      action: options.auditAction ?? 'order_redeploy',
      targetType: 'deployment',
      targetId: row.id,
      targetLabel: row.domain,
      level: 'info',
      message: `Queued async redeploy (${jobId}) for ${row.domain} (${workerName}) preserving existing D1 database.`,
      meta: {
        job_id: jobId,
        worker_name: workerName,
        d1_database_id: preservedD1Id,
        ref: selectedRef,
        release_tag: selectedReleaseTag,
      },
    }),
  ]);

  const bgTask = (async () => {
    try {
      await dispatchDeploymentJob(c, row.id, dispatchReason, {
        targetStatus: 'updating',
        d1DatabaseId: preservedD1Id,
        releaseTag: selectedReleaseTag,
        ref: selectedRef,
        callbackOriginOverride: callbackOrigin,
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Async redeploy dispatch failed.';
      const fallbackStatus: DeploymentStatus = previousStatus === 'live' ? 'live' : 'failed';
      await c.env.MASTER_DB.prepare(
        `UPDATE deployments SET status = ?1, last_error = ?2, updated_at = ?3 WHERE id = ?4`
      )
        .bind(fallbackStatus, errMsg.slice(0, 500), nowIso(), row.id)
        .run()
        .catch(() => {});
    }
  })();

  try {
    c.executionCtx?.waitUntil(bgTask);
  } catch {
    void bgTask;
  }

  return {
    ok: true,
    order_id: row.id,
    worker_name: workerName,
    github_repo: cleanRepo,
    d1_database_id: preservedD1Id,
    status: 'redeploying',
    job_id: jobId,
    ref: selectedRef,
    release_tag: selectedReleaseTag,
  };
}

// POST /api/admin/deployments/:id/verify-ns — Check NS active & dispatch GitHub Action
app.post('/api/admin/deployments/:id/verify-ns', verifyAdminAuth, async (c: AppContext) => {
  const deploymentId = c.req.param('id') ?? '';
  if (!deploymentId) return c.json({ error: 'Deployment ID is required.' }, 400);
  const row = await c.env.MASTER_DB.prepare(
    `SELECT d.cf_zone_id, d.status, a.api_token_enc
     FROM deployments d
     JOIN cf_accounts a ON a.id = d.cf_account_id
     WHERE d.id = ?1 LIMIT 1`
  )
    .bind(deploymentId)
    .first<{ cf_zone_id: string | null; status: string; api_token_enc: string }>();

  if (!row || !row.cf_zone_id) return c.json({ error: 'Zone has not been created yet.' }, 404);

  const encKey = await resolveEncryptionSecret(c.env);
  const rawToken = await decryptToken(row.api_token_enc, encKey);
  const check = await checkZoneActiveStatus(rawToken, row.cf_zone_id);

  if (!check.active) {
    return c.json({ ok: false, active: false, status: check.status, nameservers: check.nameservers });
  }

  await c.env.MASTER_DB.prepare(
    `UPDATE deployments SET ns_verified_at = ?1, updated_at = ?1 WHERE id = ?2`
  )
    .bind(nowIso(), deploymentId)
    .run();

  await writeLog(c, deploymentId, 'success', 'dns', 'Nameservers verified active on Cloudflare.');
  try {
    const dispatched = await dispatchDeploymentJob(c, deploymentId, 'NS verified');
    return c.json({ ...dispatched, active: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Provisioning dispatch aborted.';
    return c.json({ ok: false, active: true, error: message }, 400);
  }
});

// POST /api/admin/deployments/:id/redeploy — Non-blocking redeploy preserving client D1 database
app.post('/api/admin/deployments/:id/redeploy', verifyAdminAuth, async (c: AppContext) => {
  const deploymentId = (c.req.param('id') ?? '').trim();
  if (!deploymentId) return c.json({ ok: false, error: 'Deployment ID is required.' }, 400);
  const adminUser = c.get('adminUser');
  const actor = adminUser?.email ? `admin:${adminUser.email}` : 'admin:session';
  const res = await queueDeploymentRedeploy(c, deploymentId, {
    actor,
    reason: 'Admin manual re-deploy (D1 preserved)',
    auditAction: 'admin_order_redeploy',
  });
  if (!res.ok) {
    return c.json({ ok: false, error: res.error }, res.statusCode);
  }
  return c.json(
    {
      ok: true,
      order_id: res.order_id,
      status: res.status,
      job_id: res.job_id,
      worker_name: res.worker_name,
      d1_database_id: res.d1_database_id,
    },
    202
  );
});

// POST /api/admin/deployments/:id/suspend
app.post('/api/admin/deployments/:id/suspend', verifyAdminAuth, async (c: AppContext) => {
  const deploymentId = c.req.param('id') ?? '';
  if (!deploymentId) return c.json({ error: 'Deployment ID is required.' }, 400);
  await c.env.MASTER_DB.prepare(
    `UPDATE deployments SET status = 'suspended', updated_at = ?1 WHERE id = ?2`
  )
    .bind(nowIso(), deploymentId)
    .run();
  await writeLog(c, deploymentId, 'warn', 'lifecycle', 'Site suspended by administrator.');
  return c.json({ ok: true, status: 'suspended' });
});

// POST /api/admin/deployments/:id/resume
app.post('/api/admin/deployments/:id/resume', verifyAdminAuth, async (c: AppContext) => {
  const deploymentId = c.req.param('id') ?? '';
  if (!deploymentId) return c.json({ error: 'Deployment ID is required.' }, 400);
  await c.env.MASTER_DB.prepare(
    `UPDATE deployments SET status = 'live', updated_at = ?1 WHERE id = ?2`
  )
    .bind(nowIso(), deploymentId)
    .run();
  await writeLog(c, deploymentId, 'success', 'lifecycle', 'Site resumed by administrator.');
  return c.json({ ok: true, status: 'live' });
});

// ===========================================================================
// INTERNAL ZERO-LEAK ENDPOINTS (Called strictly by GitHub Actions Runner)
// ===========================================================================

/**
 * POST /api/internal/deploy-context
 * Authenticates via 1-time `job_token` (SHA-256 matched against D1), atomically marks it consumed
 * so it cannot be replayed, decrypts the pool Cloudflare API token in memory, and returns ONLY
 * the minimal credentials required for this single deployment.
 */
async function handleDeployContext(c: AppContext) {
  const toHostname = (raw: string | null | undefined): string => {
    const trimmed = (raw ?? '').trim();
    if (!trimmed) return '';
    try {
      const parsed = trimmed.includes('://') ? new URL(trimmed) : new URL(`https://${trimmed}`);
      return parsed.hostname.toLowerCase();
    } catch {
      return getPublicSiteHost(trimmed).split('/')[0].split('?')[0].split('#')[0].toLowerCase();
    }
  };

  try {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON request body.' }, 400);
    }

    const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as {
      deployment_id?: unknown;
      job_token?: unknown;
    };

    const deploymentId = typeof body.deployment_id === 'string' ? body.deployment_id.trim() : '';
    const headerToken = (c.req.header('X-Job-Token') ?? '').trim();
    const jobToken = (typeof body.job_token === 'string' ? body.job_token.trim() : '') || headerToken;

    if (!deploymentId || !jobToken) {
      return c.json({ error: 'deployment_id and job_token are required.' }, 400);
    }

    if (!c.env.MASTER_DB) {
      return c.json({ error: 'D1 database binding (DB / MASTER_DB) is not configured.' }, 500);
    }

    await ensureSchema(c.env.MASTER_DB);

    const providedHash = await sha256Hex(jobToken);

    type DemoJobRow = {
      id: string;
      project_id: string | null;
      client_worker_name: string | null;
      client_d1_id: string | null;
      client_d1_name: string | null;
      workers_dev_url: string | null;
      branded_subdomain: string | null;
      managed_domain_id: string | null;
      r2_prefix: string | null;
      job_token_hash: string | null;
      job_token_expires: string | null;
      job_token_used_at: string | null;
      legacy_worker_name?: string | null;
      legacy_demo_url?: string | null;
      legacy_custom_domain?: string | null;
      project_slug: string | null;
      bundle_version: string | null;
      cf_account_row_id: string | null;
      cf_account_id: string | null;
      api_token_enc: string | null;
      account_subdomain: string | null;
      account_label: string | null;
    };

    type RegularJobRow = {
      id: string;
      domain_normalized: string | null;
      domain_mode: DomainMode | null;
      buyer_domain: string | null;
      branded_subdomain: string | null;
      managed_domain_id: string | null;
      workers_dev: number | null;
      workers_dev_url: string | null;
      r2_prefix: string | null;
      cf_zone_id: string | null;
      client_d1_id: string | null;
      client_d1_name: string | null;
      client_worker_name: string | null;
      job_token_hash: string | null;
      job_token_expires: string | null;
      job_token_used_at: string | null;
      project_id: string | null;
      project_slug: string | null;
      bundle_version: string | null;
      cf_account_row_id: string | null;
      cf_account_id: string | null;
      api_token_enc: string | null;
      account_subdomain: string | null;
    };

    const findDemoJob = async (): Promise<DemoJobRow | null> => {
      const demoCols = await getTableColumns(c.env.MASTER_DB, 'demo_deployments');
      const legacyWorkerSelect = demoCols.has('worker_name')
        ? 'dd.worker_name AS legacy_worker_name,'
        : 'NULL AS legacy_worker_name,';
      const legacyDemoUrlSelect = demoCols.has('demo_url')
        ? 'dd.demo_url AS legacy_demo_url,'
        : 'NULL AS legacy_demo_url,';
      const legacyCustomDomainSelect = demoCols.has('custom_domain')
        ? 'dd.custom_domain AS legacy_custom_domain,'
        : 'NULL AS legacy_custom_domain,';
      const brandedSubdomainSelect = demoCols.has('branded_subdomain')
        ? 'dd.branded_subdomain,'
        : 'NULL AS branded_subdomain,';
      const managedDomainSelect = demoCols.has('managed_domain_id')
        ? 'dd.managed_domain_id,'
        : 'NULL AS managed_domain_id,';

      return c.env.MASTER_DB.prepare(
        `SELECT dd.id, dd.project_id, dd.client_worker_name, dd.client_d1_id, dd.client_d1_name,
                dd.workers_dev_url, ${brandedSubdomainSelect} ${managedDomainSelect}
                dd.r2_prefix, dd.job_token_hash, dd.job_token_expires, dd.job_token_used_at,
                ${legacyWorkerSelect}
                ${legacyDemoUrlSelect}
                ${legacyCustomDomainSelect}
                p.slug AS project_slug, p.bundle_version,
                a.id AS cf_account_row_id, a.cf_account_id, a.api_token_enc,
                a.account_subdomain, a.label AS account_label
         FROM demo_deployments dd
         LEFT JOIN catalog_projects p ON p.id = dd.project_id
         LEFT JOIN cf_accounts a ON (a.id = dd.cf_account_id OR a.cf_account_id = dd.cf_account_id)
         WHERE dd.id = ?1 LIMIT 1`
      )
        .bind(deploymentId)
        .first<DemoJobRow>();
    };

    const findRegularJob = async (): Promise<RegularJobRow | null> => {
      return c.env.MASTER_DB.prepare(
        `SELECT d.id, d.domain_normalized, d.domain_mode, d.buyer_domain,
                d.branded_subdomain, d.managed_domain_id,
                d.workers_dev, d.workers_dev_url,
                d.r2_prefix, d.cf_zone_id, d.client_d1_id,
                d.client_d1_name, d.client_worker_name, d.job_token_hash,
                d.job_token_expires, d.job_token_used_at,
                p.id AS project_id, p.slug AS project_slug, p.bundle_version,
                a.id AS cf_account_row_id, a.cf_account_id, a.api_token_enc, a.account_subdomain
         FROM deployments d
         LEFT JOIN catalog_projects p ON p.id = d.project_id
         LEFT JOIN cf_accounts a ON (a.id = d.cf_account_id OR a.cf_account_id = d.cf_account_id)
         WHERE d.id = ?1 LIMIT 1`
      )
        .bind(deploymentId)
        .first<RegularJobRow>();
    };

    let isDemo = deploymentId.startsWith('demo_');
    let demoJob: DemoJobRow | null = null;
    let regularJob: RegularJobRow | null = null;

    if (isDemo) {
      demoJob = await findDemoJob();
      if (!demoJob) {
        regularJob = await findRegularJob();
        if (regularJob) {
          isDemo = false;
        }
      }
    } else {
      regularJob = await findRegularJob();
      if (!regularJob) {
        demoJob = await findDemoJob();
        if (demoJob) {
          isDemo = true;
        }
      }
    }

    const record = isDemo ? demoJob : regularJob;
    if (!record) {
      return c.json(
        {
          error: isDemo
            ? `Demo deployment "${deploymentId}" not found.`
            : `Deployment "${deploymentId}" not found.`,
        },
        404
      );
    }

    if (!record.job_token_hash) {
      return c.json({ error: 'No active job_token is configured for this deployment.' }, 401);
    }
    if (record.job_token_used_at) {
      return c.json({ error: 'Job token has already been consumed.' }, 401);
    }
    const expiresMs = record.job_token_expires ? Date.parse(record.job_token_expires) : NaN;
    if (Number.isNaN(expiresMs) || Date.now() > expiresMs) {
      return c.json({ error: 'Job token has expired.' }, 401);
    }
    if (!timingSafeEqual(providedHash, record.job_token_hash)) {
      return c.json({ error: 'Job token verification failed.' }, 401);
    }

    if (!record.project_slug) {
      return c.json({ error: 'Associated catalog package record not found.' }, 404);
    }
    if (!record.cf_account_row_id) {
      return c.json({ error: 'Associated Cloudflare account record not found.' }, 404);
    }
    const cfAccountId = (record.cf_account_id ?? '').trim();
    if (!cfAccountId) {
      return c.json({ error: 'Cloudflare account ID (cf_account_id) is missing.' }, 500);
    }
    if (!record.api_token_enc || !record.api_token_enc.trim()) {
      return c.json({ error: 'Encrypted Cloudflare API token is missing on the linked account.' }, 500);
    }

    // Decrypt BEFORE consuming the 1-time token so transient key/config failures don't burn the job token
    let cfApiToken: string;
    try {
      const encSecret = await resolveEncryptionSecret(c.env);
      cfApiToken = (await decryptToken(record.api_token_enc, encSecret)).trim();
    } catch (err) {
      return c.json(
        {
          error: `Failed to decrypt Cloudflare API token: ${
            err instanceof Error ? err.message : 'decryption error'
          }. Re-save the account token in CF Pool Manager.`,
        },
        500
      );
    }

    if (!cfApiToken) {
      return c.json({ error: 'Decrypted Cloudflare API token (cf_api_token) is empty.' }, 500);
    }

    // Opportunistically populate cf_accounts.account_subdomain if missing so future lookups always have it
    let resolvedAccountSubdomain = (record.account_subdomain ?? '').trim().toLowerCase() || null;
    if (!resolvedAccountSubdomain) {
      const fetchedSub = await fetchAccountWorkersSubdomain(cfApiToken, cfAccountId).catch(() => null);
      if (fetchedSub) {
        resolvedAccountSubdomain = fetchedSub;
        await c.env.MASTER_DB.prepare(
          `UPDATE cf_accounts SET account_subdomain = ?1, updated_at = ?2 WHERE id = ?3`
        )
          .bind(fetchedSub, nowIso(), record.cf_account_row_id)
          .run()
          .catch(() => {});
      }
    }

    let workerName = '';
    let customDomain = '';
    let d1DatabaseName = '';
    let d1DatabaseId: string | null = null;
    let r2Prefix = '';
    let domainMode: DomainMode = 'custom_domain';
    let buyerDomain: string | null = null;
    let workersDev = false;
    let workersDevUrl: string | null = null;
    let cloudflareZoneId: string | null = null;
    let isManagedSubdomain = false;

    if (isDemo && demoJob) {
      const safeSlug =
        (demoJob.project_slug ?? 'app')
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9-]/g, '-')
          .replace(/-+/g, '-')
          .replace(/^-|-$/g, '') || 'app';
      workerName =
        (demoJob.client_worker_name ?? '').trim() ||
        (demoJob.legacy_worker_name ?? '').trim() ||
        `demo-${safeSlug}`;
      d1DatabaseName =
        (demoJob.client_d1_name ?? '').trim() ||
        `awd_demo_${safeSlug.replace(/-/g, '_')}`;
      d1DatabaseId = demoJob.client_d1_id ? demoJob.client_d1_id.trim() || null : null;
      r2Prefix = (demoJob.r2_prefix ?? '').trim() || makeR2Prefix(demoJob.id);

      const candidateStoredUrl =
        (demoJob.workers_dev_url ?? '').trim() || (demoJob.legacy_demo_url ?? '').trim();
      const validStoredWorkersHost =
        candidateStoredUrl && candidateStoredUrl.includes('.workers.dev')
          ? extractCleanOutputHostname(candidateStoredUrl)
          : null;
      const computedWorkersHost =
        validStoredWorkersHost ||
        (resolvedAccountSubdomain
          ? extractCleanOutputHostname(`${workerName}.${resolvedAccountSubdomain}.workers.dev`)
          : null);
      workersDevUrl = computedWorkersHost ? `https://${computedWorkersHost}` : null;

      const explicitDemoDomain = toHostname(demoJob.branded_subdomain || demoJob.legacy_custom_domain);
      customDomain = explicitDemoDomain || computedWorkersHost || `${workerName}.workers.dev`;
      domainMode = explicitDemoDomain ? 'custom_domain' : 'free_subdomain';
      buyerDomain = explicitDemoDomain || null;
      workersDev = true;
      isManagedSubdomain = true;
      cloudflareZoneId = null;
    } else if (regularJob) {
      const safeDepSlug = regularJob.id.replace(/[^a-z0-9]/gi, '').toLowerCase();
      workerName = (regularJob.client_worker_name ?? '').trim() || `site-${safeDepSlug}`;
      d1DatabaseName = (regularJob.client_d1_name ?? '').trim() || `awd_${safeDepSlug}`;
      d1DatabaseId = regularJob.client_d1_id ? regularJob.client_d1_id.trim() || null : null;
      r2Prefix = (regularJob.r2_prefix ?? '').trim() || makeR2Prefix(regularJob.id);

      domainMode = regularJob.domain_mode ?? 'custom_domain';
      buyerDomain = regularJob.buyer_domain ? regularJob.buyer_domain.trim() || null : null;
      const storedWorkersHost = extractCleanOutputHostname(regularJob.workers_dev_url);
      const computedWorkersHost =
        storedWorkersHost ||
        (resolvedAccountSubdomain
          ? extractCleanOutputHostname(`${workerName}.${resolvedAccountSubdomain}.workers.dev`)
          : null);
      workersDevUrl = computedWorkersHost ? `https://${computedWorkersHost}` : null;
      cloudflareZoneId = regularJob.cf_zone_id ? regularJob.cf_zone_id.trim() || null : null;

      const protectedRoots = await getProtectedManagedRootNames(c.env);
      const hostToCheck = normalizeKvSubdomainKey(
        regularJob.branded_subdomain || buyerDomain || regularJob.domain_normalized
      );
      const managedCheck = hostToCheck
        ? validateHostAgainstProtectedRoots(hostToCheck, protectedRoots)
        : null;
      isManagedSubdomain = Boolean(
        regularJob.branded_subdomain ||
          regularJob.managed_domain_id ||
          domainMode === 'free_subdomain' ||
          (managedCheck?.valid && managedCheck.matchedManagedRoot)
      );
      workersDev = regularJob.workers_dev === 1 || isManagedSubdomain;

      const workersDevHost = toHostname(workersDevUrl);
      const buyerDomainHost = toHostname(buyerDomain);
      const normalizedHost = toHostname(regularJob.domain_normalized);

      customDomain =
        domainMode === 'free_subdomain'
          ? normalizeKvSubdomainKey(regularJob.branded_subdomain) || workersDevHost || normalizedHost
          : buyerDomainHost || normalizedHost || workersDevHost;
    }

    const missingFields: string[] = [];
    if (!cfApiToken) missingFields.push('cf_api_token');
    if (!cfAccountId) missingFields.push('cf_account_id');
    if (!workerName) missingFields.push('worker_name');
    if (!customDomain) missingFields.push('custom_domain');
    if (!d1DatabaseName) missingFields.push('d1_database_name');
    if (!r2Prefix) missingFields.push('r2_prefix');

    if (missingFields.length > 0) {
      return c.json(
        { error: `Deployment context is missing required field(s): ${missingFields.join(', ')}.` },
        500
      );
    }

    // Atomic one-time consumption prevents replay races
    const consumeSql = isDemo
      ? `UPDATE demo_deployments
         SET job_token_used_at = ?1, updated_at = ?1
         WHERE id = ?2 AND job_token_hash = ?3 AND job_token_used_at IS NULL`
      : `UPDATE deployments
         SET job_token_used_at = ?1, updated_at = ?1
         WHERE id = ?2 AND job_token_hash = ?3 AND job_token_used_at IS NULL`;

    const consume = await c.env.MASTER_DB.prepare(consumeSql)
      .bind(nowIso(), record.id, providedHash)
      .run();

    if (!consume.meta?.changes) {
      return c.json({ error: 'Job token has already been consumed.' }, 401);
    }

    if (!isDemo) {
      try {
        await writeLog(
          c,
          record.id,
          'info',
          'deploy',
          'GitHub Actions consumed 1-time job_token and fetched scoped deploy context.'
        );
      } catch {
        // Non-fatal logging error
      }
    }

    let masterR2Bucket = 'zxstudio-assets';
    try {
      const r2Row = await c.env.MASTER_DB.prepare(
        `SELECT value FROM settings WHERE key = 'master_r2_bucket' LIMIT 1`
      ).first<{ value: string | null }>();
      if (r2Row?.value && r2Row.value.trim()) {
        masterR2Bucket = r2Row.value.trim();
      }
    } catch {
      // Non-fatal fallback to default bucket
    }

    let resolvedSubdomainHost: string | null = null;
    let resolvedManagedDomainId: string | null = null;
    const ctxProtectedRoots = await getProtectedManagedRootNames(c.env);
    if (isDemo && demoJob) {
      resolvedManagedDomainId = demoJob.managed_domain_id ?? null;
      const demoSubCandidate = normalizeKvSubdomainKey(
        demoJob.branded_subdomain || demoJob.legacy_custom_domain
      );
      if (demoSubCandidate) {
        const chk = validateHostAgainstProtectedRoots(demoSubCandidate, ctxProtectedRoots);
        if (chk.valid && chk.matchedManagedRoot) {
          resolvedSubdomainHost = chk.normalized;
        }
      }
    } else if (regularJob) {
      resolvedManagedDomainId = regularJob.managed_domain_id ?? null;
      for (const candidate of [
        regularJob.branded_subdomain,
        regularJob.buyer_domain,
        regularJob.domain_normalized,
      ]) {
        if (!candidate) continue;
        const clean = normalizeKvSubdomainKey(candidate);
        const chk = validateHostAgainstProtectedRoots(clean, ctxProtectedRoots);
        if (chk.valid && chk.matchedManagedRoot) {
          resolvedSubdomainHost = chk.normalized;
          break;
        }
      }
    }

    let ctxRouterAccountId: string | null = null;
    let ctxRouterKvNamespaceId: string | null = null;
    let ctxRouterApiToken: string | null = null;
    const targetSubdomainHost = normalizeKvSubdomainKey(resolvedSubdomainHost || customDomain);
    const isNativeCustom = isNativeCustomDomainHost(targetSubdomainHost);
    let ctxZoneName: string | null = null;
    let ctxNativeCustomDomain = false;
    const ctxBypassRouterKv = isNativeCustom;

    if (isNativeCustom) {
      const nativeZone = await resolveNativeJahidHostZone(
        c.env,
        cfApiToken,
        cfAccountId
      ).catch(() => null);
      if (!cloudflareZoneId && nativeZone?.zoneId) {
        cloudflareZoneId = nativeZone.zoneId;
      }
      ctxZoneName = nativeZone?.rootDomain ?? 'jahid.host';
      ctxNativeCustomDomain = Boolean(
        !nativeZone?.zoneAccountId ||
          nativeZone.zoneAccountId.toLowerCase() === cfAccountId.toLowerCase()
      );
    } else if (resolvedSubdomainHost) {
      const hostCheck = validateHostAgainstProtectedRoots(resolvedSubdomainHost, ctxProtectedRoots);
      const md =
        (hostCheck.matchedManagedRoot
          ? await resolveManagedDomainByRootName(c.env, hostCheck.matchedManagedRoot).catch(() => null)
          : null) ||
        (resolvedManagedDomainId
          ? await resolveManagedDomainById(c.env, resolvedManagedDomainId).catch(() => null)
          : null);
      ctxZoneName = hostCheck.matchedManagedRoot ?? md?.domain_name ?? null;
      ctxRouterAccountId = (md?.router_account_id ?? '').trim() || null;
      ctxRouterKvNamespaceId = (md?.router_kv_namespace_id ?? '').trim() || null;
      ctxRouterApiToken = (md?.router_api_token ?? '').trim() || null;
      if (!ctxRouterAccountId || !ctxRouterKvNamespaceId || !ctxRouterApiToken) {
        const legacy = await resolveMasterDomainRuntimeConfig(c.env).catch(() => null);
        ctxRouterAccountId =
          ctxRouterAccountId || (legacy?.router_account_id ?? '').trim() || (c.env.ROUTER_ACCOUNT_ID ?? '').trim() || null;
        ctxRouterKvNamespaceId =
          ctxRouterKvNamespaceId || (legacy?.router_kv_namespace_id ?? '').trim() || (c.env.ROUTER_KV_NAMESPACE_ID ?? '').trim() || null;
        ctxRouterApiToken =
          ctxRouterApiToken || (legacy?.router_api_token ?? '').trim() || (c.env.ROUTER_API_TOKEN ?? '').trim() || null;
      }
    } else if (cloudflareZoneId) {
      const zoneDetails = await fetchZoneDetails(cfApiToken, cloudflareZoneId).catch(() => null);
      ctxZoneName = zoneDetails?.name ?? (toHostname(buyerDomain || customDomain) || null);
    }

    return c.json({
      deployment_id: record.id,
      is_demo: isDemo,
      build_limit: isDemo ? 'unlimited' : null,
      // Canonical required fields
      cf_api_token: cfApiToken,
      cf_account_id: cfAccountId,
      worker_name: workerName,
      custom_domain: customDomain,
      zone_name: ctxZoneName,
      native_custom_domain: ctxNativeCustomDomain,
      bypass_router_kv: ctxBypassRouterKv,
      d1_database_name: d1DatabaseName,
      d1_database_id: d1DatabaseId,
      r2_prefix: r2Prefix,
      master_r2_bucket: masterR2Bucket,
      // Subdomain & Reverse Proxy Router (ROUTES_KV) metadata for legacy domains (null when *.jahid.host bypasses KV)
      subdomain_host: resolvedSubdomainHost,
      branded_subdomain: resolvedSubdomainHost,
      router_account_id: ctxRouterAccountId,
      router_kv_namespace_id: ctxRouterKvNamespaceId,
      router_api_token: ctxRouterApiToken,
      // Backward-compatible aliases used by provision.yml
      cloudflare_api_token: cfApiToken,
      cloudflare_account_id: cfAccountId,
      cloudflare_zone_id: cloudflareZoneId,
      client_worker_name: workerName,
      client_d1_name: d1DatabaseName,
      client_d1_id: d1DatabaseId,
      master_r2_prefix: r2Prefix,
      domain: customDomain,
      domain_mode: domainMode,
      buyer_domain: buyerDomain,
      workers_dev: workersDev,
      use_workers_dev: isDemo || isManagedSubdomain,
      workers_dev_url: workersDevUrl,
      account_subdomain: resolvedAccountSubdomain,
      project_slug: record.project_slug,
      bundle_version: record.bundle_version ?? '1.0.0',
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    return c.json({ error: `Failed to resolve deploy context: ${message}` }, 500);
  }
}

app.post('/api/internal/deploy-context', handleDeployContext);
app.post('/api/internal/deploy-context/', handleDeployContext);

/**
 * POST /api/internal/deploy-complete (and root CALLBACK_URL / standard callback aliases)
 * Callback executed by GitHub Actions at the end of provisioning (success or failure).
 * Verified using the same SHA-256 `job_token` that was issued for the job.
 */
async function handleDeployComplete(c: AppContext) {
  try {
    if (!c.env.MASTER_DB) {
      return c.json({ error: 'MASTER_DB binding is missing.' }, 500);
    }
    await ensureSchema(c.env.MASTER_DB);
    await ensureManagedDomainsRouterColumns(c.env.MASTER_DB);

    const body = (await c.req.json().catch(() => ({}))) as {
      deployment_id?: string;
      job_token?: string;
      status?: string;
      success?: boolean;
      d1_database_id?: string | null;
      client_d1_id?: string | null;
      client_d1_name?: string | null;
      worker_name?: string | null;
      client_worker_name?: string | null;
      deployed_version?: string | null;
      live_url?: string | null;
      workers_dev_url?: string | null;
      worker_url?: string | null;
      output_url?: string | null;
      deployment_url?: string | null;
      target_url?: string | null;
      deployed_url?: string | null;
      workers_url?: string | null;
      worker_origin?: string | null;
      origin_url?: string | null;
      url?: string | null;
      subdomain?: string | null;
      subdomain_host?: string | null;
      branded_subdomain?: string | null;
      custom_domain?: string | null;
      hostname?: string | null;
      admin_setup_url?: string | null;
      github_run_url?: string | null;
      error?: string | null;
      error_message?: string | null;
    };

    const deploymentId = (body.deployment_id ?? '').trim();
    const authHeader = (c.req.header('Authorization') ?? '').trim();
    const bearerJobToken = /^Bearer\s+/i.test(authHeader)
      ? authHeader.replace(/^Bearer\s+/i, '').trim()
      : '';
    const jobToken = (
      body.job_token ??
      c.req.header('X-Job-Token') ??
      bearerJobToken ??
      ''
    ).trim();

    if (!deploymentId || !jobToken) {
      return c.json({ error: 'deployment_id and job_token are required.' }, 400);
    }

    const callbackCandidateUrls = [
      body.workers_dev_url,
      body.worker_url,
      body.output_url,
      body.deployment_url,
      body.target_url,
      body.deployed_url,
      body.workers_url,
      body.worker_origin,
      body.origin_url,
      body.url,
      body.live_url,
    ];

    const providedHash = await sha256Hex(jobToken);
    const normalizedStatus = (body.status ?? '').trim().toLowerCase();
    const hasOutputUrl = callbackCandidateUrls.some(
      (candidate) => typeof candidate === 'string' && candidate.trim().length > 0
    );
    const isSucceeded =
      typeof body.success === 'boolean'
        ? body.success
        : normalizedStatus
          ? ['live', 'success', 'succeeded', 'completed', 'ok', 'deployed'].includes(normalizedStatus)
          : !body.error && !body.error_message && hasOutputUrl;

    const resolvedD1Id =
      (body.d1_database_id ?? body.client_d1_id ?? '').trim() || null;
    const resolvedD1Name = (body.client_d1_name ?? '').trim() || null;
    const resolvedWorkerName =
      (body.worker_name ?? body.client_worker_name ?? '').trim() || null;
    const resolvedRunUrl =
      body.github_run_url && body.github_run_url.startsWith('https://')
        ? body.github_run_url
        : null;
    const resolvedError = (
      body.error ??
      body.error_message ??
      'Unknown GitHub Actions error'
    )
      .trim()
      .slice(0, 500);

    if (deploymentId.startsWith('demo_')) {
      const demoJob = await c.env.MASTER_DB.prepare(
        `SELECT id, project_id, cf_account_id, client_worker_name, workers_dev_url, branded_subdomain, cf_dns_record_id, managed_domain_id, custom_domain, subdomain_dns_status, subdomain_dns_error, job_token_hash, job_token_expires
         FROM demo_deployments WHERE id = ?1 LIMIT 1`
      )
        .bind(deploymentId)
        .first<{
          id: string;
          project_id: string;
          cf_account_id: string | null;
          client_worker_name: string | null;
          workers_dev_url: string;
          branded_subdomain: string | null;
          cf_dns_record_id: string | null;
          managed_domain_id: string | null;
          custom_domain: string | null;
          subdomain_dns_status: SubdomainDnsStatus | null;
          subdomain_dns_error: string | null;
          job_token_hash: string | null;
          job_token_expires: string | null;
        }>();

      if (!demoJob) {
        return c.json({ error: `Demo deployment '${deploymentId}' was not found.` }, 404);
      }
      if (!demoJob.job_token_hash || !timingSafeEqual(providedHash, demoJob.job_token_hash)) {
        return c.json({ error: 'Unauthorized demo callback.' }, 401);
      }
      if (!demoJob.job_token_expires || Date.now() > Date.parse(demoJob.job_token_expires)) {
        return c.json({ error: 'Demo callback job token has expired.' }, 401);
      }

      const ts = nowIso();

      if (!isSucceeded) {
        const skipMsg = `Skipped subdomain route sync because the demo build failed: ${resolvedError}`;
        await c.env.MASTER_DB.prepare(
          `UPDATE demo_deployments
           SET status = 'failed',
               last_error = ?1,
               subdomain_dns_status = CASE WHEN branded_subdomain IS NOT NULL THEN 'dns_error' ELSE subdomain_dns_status END,
               subdomain_dns_error = CASE WHEN branded_subdomain IS NOT NULL THEN ?2 ELSE subdomain_dns_error END,
               job_token_hash = NULL,
               updated_at = ?3
           WHERE id = ?4`
        )
          .bind(resolvedError, skipMsg.slice(0, 500), ts, demoJob.id)
          .run();

        return c.json({ ok: true, status: 'failed', demo_url: null, error: resolvedError });
      }

      let cfAccountIdRaw: string | null = null;
      let rawWorkerTok: string | null = null;
      let cfAccountSubdomain: string | null = null;
      if (demoJob.cf_account_id) {
        const cfAcct = await c.env.MASTER_DB.prepare(
          `SELECT id, cf_account_id, api_token_enc, account_subdomain FROM cf_accounts WHERE id = ?1 OR cf_account_id = ?1 LIMIT 1`
        )
          .bind(demoJob.cf_account_id)
          .first<{ id: string; cf_account_id: string; api_token_enc: string; account_subdomain: string | null }>();
        if (cfAcct) {
          cfAccountIdRaw = cfAcct.cf_account_id;
          cfAccountSubdomain = cfAcct.account_subdomain;
          try {
            const encSecret = await resolveEncryptionSecret(c.env);
            rawWorkerTok = (await decryptToken(cfAcct.api_token_enc, encSecret)).trim() || null;
          } catch {
            rawWorkerTok = null;
          }
          if (!cfAccountSubdomain && rawWorkerTok && cfAccountIdRaw) {
            const fetchedSub = await fetchAccountWorkersSubdomain(rawWorkerTok, cfAccountIdRaw).catch(() => null);
            if (fetchedSub) {
              cfAccountSubdomain = fetchedSub;
              await c.env.MASTER_DB.prepare(
                `UPDATE cf_accounts SET account_subdomain = ?1, updated_at = ?2 WHERE id = ?3`
              )
                .bind(fetchedSub, ts, cfAcct.id)
                .run()
                .catch(() => {});
            }
          }
        }
      }

      const protectedRoots = await getProtectedManagedRootNames(c.env);
      let targetDemoSubdomain = demoJob.branded_subdomain
        ? normalizeKvSubdomainKey(demoJob.branded_subdomain)
        : null;
      let demoMatchesManagedRoot = Boolean(
        targetDemoSubdomain &&
          validateHostAgainstProtectedRoots(targetDemoSubdomain, protectedRoots).matchedManagedRoot
      );
      if (!targetDemoSubdomain) {
        for (const candidateSub of [
          demoJob.custom_domain,
          body.branded_subdomain,
          body.subdomain_host,
          body.subdomain,
          body.custom_domain,
          body.hostname,
        ]) {
          if (!candidateSub) continue;
          const customCheck = validateHostAgainstProtectedRoots(
            normalizeKvSubdomainKey(candidateSub),
            protectedRoots
          );
          if (customCheck.valid && customCheck.matchedManagedRoot) {
            targetDemoSubdomain = customCheck.normalized;
            demoMatchesManagedRoot = true;
            break;
          }
        }
      }

      const candidateWorkerName =
        resolvedWorkerName || demoJob.client_worker_name || '';

      // Capture the exact live output hostname from workflow callback URLs or live Cloudflare Workers API
      const capturedOutputHost = await resolveVerifiedLiveOutputHostname({
        callbackUrls: callbackCandidateUrls,
        fallbackStoredUrls: [demoJob.workers_dev_url],
        forbiddenHost: targetDemoSubdomain || demoJob.custom_domain,
        cfAccountId: cfAccountIdRaw,
        workerApiToken: rawWorkerTok,
        workerName: candidateWorkerName,
        fallbackAccountSubdomain: cfAccountSubdomain,
        allowSubdomainFallbackOnSuccess: true,
      });

      const resolvedWorkerUrl = capturedOutputHost ? `https://${capturedOutputHost}` : '';
      let nextDemoRecordId = demoJob.cf_dns_record_id;
      let nextDemoManagedDomainId = demoJob.managed_domain_id;
      let nextDemoDnsStatus: SubdomainDnsStatus | null = demoJob.subdomain_dns_status;
      let nextDemoDnsError: string | null = null;
      let demoRoutingMode: string | null = null;
      let demoRouteStatusMessage: string | null = null;
      let demoKvHttpStatus: number | null = null;
      let demoKvSynced = false;

      const isExternalCustomDemo = Boolean(
        !demoJob.managed_domain_id &&
          !demoMatchesManagedRoot &&
          demoJob.custom_domain &&
          targetDemoSubdomain &&
          normalizeKvSubdomainKey(demoJob.custom_domain) === targetDemoSubdomain
      );

      const isNativeDemoCallback = Boolean(
        targetDemoSubdomain && isNativeCustomDomainHost(targetDemoSubdomain)
      );
      if (targetDemoSubdomain && !isExternalCustomDemo) {
        const derivedWorkerName =
          candidateWorkerName ||
          (capturedOutputHost && capturedOutputHost.endsWith('.workers.dev')
            ? capturedOutputHost.split('.')[0]
            : '');
        if (!capturedOutputHost && !(isNativeDemoCallback && derivedWorkerName)) {
          nextDemoDnsStatus = 'dns_error';
          nextDemoDnsError =
            'Build succeeded, but no valid live output URL/hostname was returned by the workflow or Cloudflare Workers API; skipped subdomain route sync.';
          demoRouteStatusMessage = nextDemoDnsError;
          console.warn(`[deploy-complete] ${demoJob.id}: ${nextDemoDnsError}`);
        } else {
          const subResult = await provisionAutomatedBrandedSubdomain(c.env, {
            purpose: 'demo',
            exactFqdn: targetDemoSubdomain,
            managedDomainId: demoJob.managed_domain_id,
            targetUrlOrHost: capturedOutputHost,
            requireLiveOutputTarget: !isNativeDemoCallback,
            existingRecordId: demoJob.cf_dns_record_id,
            workerAccountId: cfAccountIdRaw,
            workerApiToken: rawWorkerTok,
            workerName: derivedWorkerName || null,
            comment: `ZxStudio demo subdomain (${demoJob.project_id})`,
            skipPurposeCheck: true,
          });

          demoRoutingMode = subResult.routing_mode ?? null;
          demoKvHttpStatus = subResult.kv_http_status ?? null;
          if (subResult.ok && subResult.record_id) {
            nextDemoRecordId = subResult.record_id;
            nextDemoManagedDomainId = subResult.managed_domain_id;
            nextDemoDnsStatus = subResult.dns_status;
            nextDemoDnsError = subResult.warning ?? null;
            demoKvSynced = subResult.routing_mode === 'router_kv';
            const httpTag = demoKvHttpStatus ? ` [HTTP ${demoKvHttpStatus}]` : '';
            demoRouteStatusMessage =
              subResult.routing_mode === 'router_kv'
                ? `Synced to ROUTES_KV${httpTag}: ${targetDemoSubdomain} -> https://${capturedOutputHost}`
                : subResult.routing_mode === 'worker_custom_domain'
                  ? `Attached native Cloudflare Workers Custom Domain: ${targetDemoSubdomain} -> Worker ${derivedWorkerName}`
                  : `Subdomain ${targetDemoSubdomain} pointed to ${capturedOutputHost ?? derivedWorkerName} (${subResult.routing_mode ?? 'dns'})`;
            console.log(`[deploy-complete] ${demoJob.id}: ${demoRouteStatusMessage}`);
          } else {
            nextDemoDnsStatus = 'dns_error';
            nextDemoDnsError = subResult.error ?? 'Failed to sync demo subdomain route in Cloudflare.';
            demoRouteStatusMessage = nextDemoDnsError;
            console.error(
              `[deploy-complete] ${demoJob.id}: subdomain route sync failed (HTTP ${demoKvHttpStatus ?? 'N/A'}): ${nextDemoDnsError}`
            );
          }
        }
      } else if (!capturedOutputHost && targetDemoSubdomain) {
        nextDemoDnsStatus = 'dns_error';
        nextDemoDnsError = 'Build succeeded, but workflow returned no live output URL/hostname.';
        demoRouteStatusMessage = nextDemoDnsError;
      }

      const finalDemoUrl = targetDemoSubdomain
        ? `https://${targetDemoSubdomain}`
        : resolvedWorkerUrl;

      await c.env.MASTER_DB.batch([
        c.env.MASTER_DB.prepare(
          `UPDATE demo_deployments
           SET status = 'live',
               client_d1_id = COALESCE(?1, client_d1_id),
               client_d1_name = COALESCE(?2, client_d1_name),
               client_worker_name = COALESCE(?3, client_worker_name),
               workers_dev_url = COALESCE(NULLIF(?4, ''), workers_dev_url),
               branded_subdomain = COALESCE(?5, branded_subdomain),
               cf_dns_record_id = ?6,
               managed_domain_id = ?7,
               subdomain_dns_status = ?8,
               subdomain_dns_error = ?9,
               job_token_hash = NULL,
               last_error = NULL,
               updated_at = ?10
           WHERE id = ?11`
        ).bind(
          resolvedD1Id,
          resolvedD1Name,
          resolvedWorkerName || candidateWorkerName || null,
          resolvedWorkerUrl,
          targetDemoSubdomain,
          nextDemoRecordId,
          nextDemoManagedDomainId,
          nextDemoDnsStatus ?? (nextDemoRecordId ? 'live_ssl_active' : null),
          nextDemoDnsError,
          ts,
          demoJob.id
        ),
        c.env.MASTER_DB.prepare(
          `UPDATE catalog_projects SET demo_url = COALESCE(NULLIF(?1, ''), demo_url), updated_at = ?2 WHERE id = ?3`
        ).bind(finalDemoUrl, ts, demoJob.project_id),
      ]);

      return c.json({
        ok: true,
        status: 'live',
        demo_url: finalDemoUrl,
        target_host: capturedOutputHost,
        kv_synced: demoKvSynced,
        kv_http_status: demoKvHttpStatus,
        kv_key: targetDemoSubdomain,
        kv_value: resolvedWorkerUrl || null,
        cf_dns_record_id: nextDemoRecordId,
        routing_mode: demoRoutingMode,
        route_status_message: demoRouteStatusMessage,
        subdomain_dns_status: nextDemoDnsStatus,
        subdomain_dns_error: nextDemoDnsError,
      });
    }

    const dep = await c.env.MASTER_DB.prepare(
      `SELECT id, cf_account_id, client_worker_name, workers_dev_url, job_token_hash, job_token_expires, domain_normalized, buyer_domain, branded_subdomain, cf_dns_record_id, managed_domain_id, subdomain_dns_status, subdomain_dns_error, ssl_detail
       FROM deployments WHERE id = ?1 LIMIT 1`
    )
      .bind(deploymentId)
      .first<{
        id: string;
        cf_account_id: string | null;
        client_worker_name: string | null;
        workers_dev_url: string | null;
        job_token_hash: string | null;
        job_token_expires: string | null;
        domain_normalized: string;
        buyer_domain: string | null;
        branded_subdomain: string | null;
        cf_dns_record_id: string | null;
        managed_domain_id: string | null;
        subdomain_dns_status: SubdomainDnsStatus | null;
        subdomain_dns_error: string | null;
        ssl_detail: string | null;
      }>();

    if (!dep) {
      return c.json({ error: `Deployment '${deploymentId}' was not found.` }, 404);
    }
    if (!dep.job_token_hash || !timingSafeEqual(providedHash, dep.job_token_hash)) {
      return c.json({ error: 'Unauthorized callback.' }, 401);
    }
    if (!dep.job_token_expires || Date.now() > Date.parse(dep.job_token_expires)) {
      return c.json({ error: 'Callback job token has expired.' }, 401);
    }

    const ts = nowIso();
    const protectedRoots = await getProtectedManagedRootNames(c.env);
    let targetSubdomainFqdn = dep.branded_subdomain
      ? normalizeKvSubdomainKey(dep.branded_subdomain)
      : null;

    if (!targetSubdomainFqdn) {
      for (const candidateHost of [
        dep.buyer_domain,
        dep.domain_normalized,
        body.branded_subdomain,
        body.subdomain_host,
        body.subdomain,
        body.custom_domain,
        body.hostname,
      ]) {
        if (!candidateHost) continue;
        const cleanCandidate = normalizeKvSubdomainKey(candidateHost);
        const hostCheck = validateHostAgainstProtectedRoots(cleanCandidate, protectedRoots);
        if (hostCheck.valid && hostCheck.matchedManagedRoot) {
          targetSubdomainFqdn = hostCheck.normalized;
          break;
        }
      }
    }

    if (!isSucceeded) {
      const skipMsg = `Skipped subdomain route sync because provisioning failed: ${resolvedError}`;
      await c.env.MASTER_DB.prepare(
        `UPDATE deployments
         SET status = 'failed',
             last_error = ?1,
             subdomain_dns_status = CASE WHEN branded_subdomain IS NOT NULL OR ?6 IS NOT NULL THEN 'dns_error' ELSE subdomain_dns_status END,
             subdomain_dns_error = CASE WHEN branded_subdomain IS NOT NULL OR ?6 IS NOT NULL THEN ?2 ELSE subdomain_dns_error END,
             ssl_detail = CASE WHEN branded_subdomain IS NOT NULL OR ?6 IS NOT NULL THEN ?2 ELSE ssl_detail END,
             github_run_url = COALESCE(?3, github_run_url),
             job_token_hash = NULL,
             updated_at = ?4
         WHERE id = ?5`
      )
        .bind(resolvedError, skipMsg.slice(0, 500), resolvedRunUrl, ts, dep.id, targetSubdomainFqdn)
        .run();

      await writeLog(c, dep.id, 'error', 'deploy', `Provisioning failed: ${resolvedError}`);
      if (targetSubdomainFqdn) {
        await writeLog(c, dep.id, 'error', 'dns', skipMsg);
      }

      dispatchOutgoingAdminAlert(c, {
        event: 'deployment.failed',
        title: 'Deployment Failed',
        message: `Deployment ${dep.id} (${dep.domain_normalized}) failed: ${resolvedError.slice(0, 220)}`,
        details: {
          order_id: dep.id,
          domain: dep.domain_normalized,
          error: resolvedError.slice(0, 240),
          run_url: resolvedRunUrl ?? '',
        },
      });

      return c.json({ ok: true, status: 'failed', live_url: null, error: resolvedError });
    }

    let cfAccountIdRaw: string | null = null;
    let rawWorkerTok: string | null = null;
    let cfAccountSubdomain: string | null = null;
    if (dep.cf_account_id) {
      const cfAcct = await c.env.MASTER_DB.prepare(
        `SELECT id, cf_account_id, api_token_enc, account_subdomain FROM cf_accounts WHERE id = ?1 OR cf_account_id = ?1 LIMIT 1`
      )
        .bind(dep.cf_account_id)
        .first<{ id: string; cf_account_id: string; api_token_enc: string; account_subdomain: string | null }>();
      if (cfAcct) {
        cfAccountIdRaw = cfAcct.cf_account_id;
        cfAccountSubdomain = cfAcct.account_subdomain;
        try {
          const encSecret = await resolveEncryptionSecret(c.env);
          rawWorkerTok = (await decryptToken(cfAcct.api_token_enc, encSecret)).trim() || null;
        } catch {
          rawWorkerTok = null;
        }
        if (!cfAccountSubdomain && rawWorkerTok && cfAccountIdRaw) {
          const fetchedSub = await fetchAccountWorkersSubdomain(rawWorkerTok, cfAccountIdRaw).catch(() => null);
          if (fetchedSub) {
            cfAccountSubdomain = fetchedSub;
            await c.env.MASTER_DB.prepare(
              `UPDATE cf_accounts SET account_subdomain = ?1, updated_at = ?2 WHERE id = ?3`
            )
              .bind(fetchedSub, ts, cfAcct.id)
              .run()
              .catch(() => {});
          }
        }
      }
    }

    const candidateWorkerName =
      resolvedWorkerName ||
      dep.client_worker_name ||
      `site-${dep.id.replace(/[^a-z0-9]/gi, '').toLowerCase()}`;

    const capturedOutputHost = await resolveVerifiedLiveOutputHostname({
      callbackUrls: callbackCandidateUrls,
      fallbackStoredUrls: [dep.workers_dev_url],
      forbiddenHost: targetSubdomainFqdn || dep.buyer_domain || dep.domain_normalized,
      cfAccountId: cfAccountIdRaw,
      workerApiToken: rawWorkerTok,
      workerName: candidateWorkerName,
      fallbackAccountSubdomain: cfAccountSubdomain,
      allowSubdomainFallbackOnSuccess: true,
    });

    const nextWorkersDevUrl = capturedOutputHost
      ? `https://${capturedOutputHost}`
      : dep.workers_dev_url;

    const safeLiveUrl =
      targetSubdomainFqdn && !dep.buyer_domain
        ? `https://${targetSubdomainFqdn}`
        : body.live_url && safeHttpsUrl(body.live_url)
          ? safeHttpsUrl(body.live_url)!
          : targetSubdomainFqdn
            ? `https://${targetSubdomainFqdn}`
            : nextWorkersDevUrl || `https://${dep.domain_normalized}`;
    const safeAdminSetupUrl =
      body.admin_setup_url && body.admin_setup_url.startsWith('https://')
        ? body.admin_setup_url
        : null;

    let nextDepRecordId = dep.cf_dns_record_id;
    let nextDepManagedDomainId = dep.managed_domain_id;
    let nextDepDnsStatus: SubdomainDnsStatus | null = dep.subdomain_dns_status;
    let nextDepDnsError: string | null = null;
    let nextDepSslDetail: string | null = dep.ssl_detail;

    let depRoutingMode: string | null = null;
    let depRouteStatusMessage: string | null = null;
    let depKvHttpStatus: number | null = null;
    let depKvSynced = false;

    const isNativeDepCallback = Boolean(
      targetSubdomainFqdn && isNativeCustomDomainHost(targetSubdomainFqdn)
    );
    if (targetSubdomainFqdn) {
      const derivedWorkerName =
        candidateWorkerName ||
        (capturedOutputHost && capturedOutputHost.endsWith('.workers.dev')
          ? capturedOutputHost.split('.')[0]
          : '');
      if (!capturedOutputHost && !(isNativeDepCallback && derivedWorkerName)) {
        nextDepDnsStatus = 'dns_error';
        nextDepDnsError =
          'Build succeeded, but no valid live output URL/hostname was returned by GitHub Actions or Cloudflare Workers API; skipped subdomain route sync.';
        nextDepSslDetail = nextDepDnsError;
        depRouteStatusMessage = nextDepDnsError;
        await writeLog(c, dep.id, 'error', 'dns', nextDepDnsError);
      } else {
        const subRes = await provisionAutomatedBrandedSubdomain(c.env, {
          purpose: 'reseller',
          exactFqdn: targetSubdomainFqdn,
          managedDomainId: dep.managed_domain_id,
          targetUrlOrHost: capturedOutputHost,
          requireLiveOutputTarget: !isNativeDepCallback,
          existingRecordId: dep.cf_dns_record_id,
          workerAccountId: cfAccountIdRaw,
          workerApiToken: rawWorkerTok,
          workerName: derivedWorkerName || null,
          comment: `ZxStudio reseller subdomain (${dep.id})`,
          excludeDeploymentId: dep.id,
          skipPurposeCheck: true,
        });

        depRoutingMode = subRes.routing_mode ?? null;
        depKvHttpStatus = subRes.kv_http_status ?? null;
        if (subRes.ok && subRes.record_id) {
          nextDepRecordId = subRes.record_id;
          nextDepManagedDomainId = subRes.managed_domain_id;
          nextDepDnsStatus = subRes.dns_status;
          nextDepDnsError = subRes.warning ?? null;
          depKvSynced = subRes.routing_mode === 'router_kv';
          const httpTag = depKvHttpStatus ? ` [HTTP ${depKvHttpStatus}]` : '';
          depRouteStatusMessage =
            subRes.routing_mode === 'router_kv'
              ? `Synced to ROUTES_KV${httpTag}: ${targetSubdomainFqdn} -> https://${capturedOutputHost}`
              : subRes.routing_mode === 'worker_custom_domain'
                ? `Attached native Cloudflare Workers Custom Domain: ${targetSubdomainFqdn} -> Worker ${derivedWorkerName}`
                : subRes.warning
                  ? `Subdomain ${targetSubdomainFqdn} pointed to live build output ${capturedOutputHost ?? derivedWorkerName} (record ${subRes.record_id}). Warning: ${subRes.warning}`
                  : `Subdomain ${targetSubdomainFqdn} synced to live build output ${capturedOutputHost ?? derivedWorkerName} (record ${subRes.record_id}, mode=${subRes.routing_mode ?? 'dns'}).`;
          nextDepSslDetail = depRouteStatusMessage;
          console.log(`[deploy-complete] ${dep.id}: ${depRouteStatusMessage}`);
          await writeLog(
            c,
            dep.id,
            subRes.warning ? 'warn' : 'success',
            'dns',
            subRes.routing_mode === 'router_kv'
              ? `Synced to ROUTES_KV (HTTP ${depKvHttpStatus ?? 200}): ${targetSubdomainFqdn} -> https://${capturedOutputHost} (${subRes.record_id}).`
              : depRouteStatusMessage,
            {
              kv_http_status: depKvHttpStatus,
              kv_key: targetSubdomainFqdn,
              kv_value: capturedOutputHost ? `https://${capturedOutputHost}` : undefined,
              worker_name: derivedWorkerName || undefined,
              dns_record_id: subRes.record_id,
              routing_mode: depRoutingMode,
            }
          );
        } else {
          nextDepDnsStatus = 'dns_error';
          nextDepDnsError =
            subRes.error ?? 'Failed to sync reseller subdomain route in Cloudflare.';
          nextDepSslDetail = nextDepDnsError;
          depRouteStatusMessage = nextDepDnsError;
          console.error(
            `[deploy-complete] ${dep.id}: subdomain route sync failed (HTTP ${depKvHttpStatus ?? 'N/A'}): ${nextDepDnsError}`
          );
          await writeLog(c, dep.id, 'error', 'dns', nextDepDnsError, {
            kv_http_status: depKvHttpStatus,
            kv_key: targetSubdomainFqdn,
            kv_value: capturedOutputHost ? `https://${capturedOutputHost}` : undefined,
            worker_name: derivedWorkerName || undefined,
            account_id: cfAccountIdRaw ?? undefined,
            routing_mode: depRoutingMode,
          });
        }
      }
    }

    await c.env.MASTER_DB.prepare(
      `UPDATE deployments
       SET status = 'live',
           client_d1_id = COALESCE(?1, client_d1_id),
           client_d1_name = COALESCE(?2, client_d1_name),
           client_worker_name = COALESCE(?3, client_worker_name),
           deployed_version = COALESCE(?4, deployed_version),
           workers_dev_url = COALESCE(?5, workers_dev_url),
           live_url = ?6,
           branded_subdomain = COALESCE(?7, branded_subdomain),
           cf_dns_record_id = ?8,
           managed_domain_id = ?9,
           subdomain_dns_status = ?10,
           subdomain_dns_error = ?11,
           ssl_detail = ?12,
           admin_setup_url = COALESCE(?13, admin_setup_url),
           github_run_url = COALESCE(?14, github_run_url),
           job_token_hash = NULL,
           update_available = 0,
           last_error = NULL,
           updated_at = ?15
       WHERE id = ?16`
    )
      .bind(
        resolvedD1Id,
        resolvedD1Name,
        resolvedWorkerName || candidateWorkerName || null,
        body.deployed_version ?? null,
        nextWorkersDevUrl,
        safeLiveUrl,
        targetSubdomainFqdn,
        nextDepRecordId,
        nextDepManagedDomainId,
        nextDepDnsStatus ?? (nextDepRecordId ? 'live_ssl_active' : null),
        nextDepDnsError,
        nextDepSslDetail,
        safeAdminSetupUrl,
        resolvedRunUrl,
        ts,
        dep.id
      )
      .run();

    await writeLog(c, dep.id, 'success', 'deploy', `Provisioning completed. Site live at ${safeLiveUrl}.`);

    return c.json({
      ok: true,
      status: 'live',
      live_url: safeLiveUrl,
      target_host: capturedOutputHost,
      kv_synced: depKvSynced,
      kv_http_status: depKvHttpStatus,
      kv_key: targetSubdomainFqdn,
      kv_value: nextWorkersDevUrl || null,
      cf_dns_record_id: nextDepRecordId,
      managed_domain_id: nextDepManagedDomainId,
      routing_mode: depRoutingMode,
      route_status_message: depRouteStatusMessage,
      subdomain_dns_status: nextDepDnsStatus,
      subdomain_dns_error: nextDepDnsError,
      ssl_detail: nextDepSslDetail,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    return c.json({ error: `Failed to process deploy completion: ${message}` }, 500);
  }
}

const DEPLOY_CALLBACK_ROUTES = [
  '/',
  '/api/internal/deploy-complete',
  '/api/internal/deploy-complete/',
  '/api/provision/callback',
  '/api/provision/callback/',
  '/api/webhooks/github-actions',
  '/api/webhooks/github-actions/',
  '/api/deploy-complete',
  '/api/deploy-complete/',
  '/api/callback',
  '/api/callback/',
] as const;

for (const routePath of DEPLOY_CALLBACK_ROUTES) {
  app.post(routePath, handleDeployComplete);
  app.put(routePath, handleDeployComplete);
}

// ===========================================================================
// SECURE APK BUILD BRIDGE (TakaPulse -> ZxStudio -> GitHub Actions build-apk.yml)
// ===========================================================================

async function verifyApkBridgeAuth(
  c: AppContext,
  allowAdminFallback = false
): Promise<{ ok: true } | { ok: false; status: 401 | 503; error: string }> {
  const configuredSecret = (c.env.ZXSTUDIO_BRIDGE_SECRET ?? '').trim();
  const providedSecret = (c.req.header('X-Bridge-Secret') ?? '').trim();

  if (providedSecret) {
    if (!configuredSecret) {
      return {
        ok: false,
        status: 503,
        error: 'ZXSTUDIO_BRIDGE_SECRET is not configured on this ZxStudio Worker.',
      };
    }
    if (!timingSafeEqual(providedSecret, configuredSecret)) {
      return {
        ok: false,
        status: 401,
        error: 'Unauthorized: invalid X-Bridge-Secret header.',
      };
    }
    return { ok: true };
  }

  if (allowAdminFallback) {
    const adminSession = await hasValidAdminSession(c);
    if (adminSession.ok) {
      return { ok: true };
    }
  }

  if (!configuredSecret) {
    return {
      ok: false,
      status: 503,
      error: 'ZXSTUDIO_BRIDGE_SECRET is not configured on this ZxStudio Worker.',
    };
  }

  return {
    ok: false,
    status: 401,
    error: 'Unauthorized: missing X-Bridge-Secret header.',
  };
}

// POST /api/apk/dispatch — Trigger white-label APK build (.github/workflows/build-apk.yml on main)
app.post('/api/apk/dispatch', async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  const auth = await verifyApkBridgeAuth(c, false);
  if (!auth.ok) {
    return c.json({ ok: false, error: auth.error }, auth.status);
  }

  try {
    const body = (await c.req.json().catch(() => null)) as {
      repo?: unknown;
      app_name?: unknown;
      base_url?: unknown;
      brand_key?: unknown;
      logo_url?: unknown;
      package_suffix?: unknown;
    } | null;

    if (!body || typeof body !== 'object') {
      return c.json({ ok: false, error: 'Invalid JSON request body.' }, 400);
    }

    const repo = typeof body.repo === 'string' ? body.repo.trim() : '';
    if (!repo || !isValidGithubRepoSlug(repo)) {
      return c.json(
        { ok: false, error: 'Invalid or missing repo. Expected format: owner/repo.' },
        400
      );
    }

    const appName = typeof body.app_name === 'string' ? body.app_name.trim() : '';
    const rawBaseUrl = typeof body.base_url === 'string' ? body.base_url.trim() : '';
    const brandKey = typeof body.brand_key === 'string' ? body.brand_key.trim() : '';
    const logoUrl = typeof body.logo_url === 'string' ? body.logo_url.trim() : '';
    const packageSuffix = typeof body.package_suffix === 'string' ? body.package_suffix.trim() : '';

    if (!appName || appName.length > 120) {
      return c.json({ ok: false, error: 'app_name is required (max 120 chars).' }, 400);
    }
    if (!rawBaseUrl) {
      return c.json({ ok: false, error: 'base_url is required.' }, 400);
    }

    let normalizedBaseUrl: string;
    try {
      const parsed = new URL(/^https?:\/\//i.test(rawBaseUrl) ? rawBaseUrl : `https://${rawBaseUrl}`);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return c.json({ ok: false, error: 'base_url must use http:// or https://.' }, 400);
      }
      normalizedBaseUrl = parsed.toString().replace(/\/+$/, '');
    } catch {
      return c.json({ ok: false, error: 'Invalid base_url.' }, 400);
    }

    if (!brandKey || brandKey.length > 256) {
      return c.json({ ok: false, error: 'brand_key is required.' }, 400);
    }

    if (!packageSuffix || !/^[a-zA-Z0-9_.-]{1,64}$/.test(packageSuffix)) {
      return c.json(
        {
          ok: false,
          error: 'package_suffix is required and may only contain letters, digits, dots, underscores, or hyphens.',
        },
        400
      );
    }

    if (logoUrl && !/^https?:\/\/\S+$/i.test(logoUrl)) {
      return c.json({ ok: false, error: 'logo_url must be a valid http(s) URL when provided.' }, 400);
    }

    const githubToken = await resolveGithubDispatchToken(c.env);
    if (!githubToken) {
      return c.json(
        { ok: false, error: 'GitHub dispatch PAT is not configured in ZxStudio settings or environment.' },
        503
      );
    }

    const inputs = {
      app_name: appName,
      base_url: normalizedBaseUrl,
      brand_key: brandKey,
      logo_url: logoUrl,
      package_suffix: packageSuffix,
    };

    const result = await triggerApkBuildWorkflow({
      githubToken,
      repo,
      workflowFile: 'build-apk.yml',
      ref: 'main',
      inputs,
    });

    const origin = await resolveRequestOrigin(c).catch(() => '');
    const statusPath = `/api/apk/status?repo=${encodeURIComponent(result.repo)}`;

    return c.json({
      ok: true,
      dispatched: true,
      repo: result.repo,
      workflow: result.workflow,
      ref: result.ref,
      inputs,
      status_url: origin ? `${origin}${statusPath}` : statusPath,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to dispatch APK build workflow.';
    return c.json({ ok: false, error: message }, 502);
  }
});

// GET /api/apk/status?repo=... — Return latest GitHub Actions build-apk.yml run status & artifact/download links
app.get('/api/apk/status', async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  const auth = await verifyApkBridgeAuth(c, true);
  if (!auth.ok) {
    return c.json({ ok: false, error: auth.error }, auth.status);
  }

  try {
    const repo = (c.req.query('repo') ?? '').trim();
    if (!repo || !isValidGithubRepoSlug(repo)) {
      return c.json(
        { ok: false, error: 'Query parameter "repo" (owner/repo) is required.' },
        400
      );
    }

    const rawRunId = c.req.query('run_id');
    const runId = rawRunId ? Number(rawRunId) : null;
    if (rawRunId && (!Number.isFinite(runId) || (runId ?? 0) <= 0)) {
      return c.json({ ok: false, error: 'Invalid run_id query parameter.' }, 400);
    }

    const workflowFile = (c.req.query('workflow') ?? 'build-apk.yml').trim() || 'build-apk.yml';

    const githubToken = await resolveGithubDispatchToken(c.env);
    if (!githubToken) {
      return c.json(
        { ok: false, error: 'GitHub dispatch PAT is not configured in ZxStudio settings or environment.' },
        503
      );
    }

    const statusPayload = await fetchApkBuildStatus({
      githubToken,
      repo,
      workflowFile,
      runId,
    });

    const origin = await resolveRequestOrigin(c).catch(() => '');
    const primaryArtifact =
      statusPayload.artifacts.find((a) => !a.expired && /apk/i.test(a.name)) ??
      statusPayload.artifacts.find((a) => !a.expired) ??
      statusPayload.artifacts[0] ??
      null;

    const proxyPath = primaryArtifact
      ? `/api/apk/download?repo=${encodeURIComponent(statusPayload.repo)}&artifact_id=${primaryArtifact.id}`
      : null;

    return c.json({
      ...statusPayload,
      proxy_download_url: proxyPath ? (origin ? `${origin}${proxyPath}` : proxyPath) : null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to fetch APK workflow status.';
    return c.json({ ok: false, error: message }, 502);
  }
});

// GET /api/apk/download?repo=...&artifact_id=... — Stream GitHub Actions APK artifact ZIP using ZxStudio's PAT
app.get('/api/apk/download', async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  const auth = await verifyApkBridgeAuth(c, true);
  if (!auth.ok) {
    return c.json({ ok: false, error: auth.error }, auth.status);
  }

  try {
    const repo = (c.req.query('repo') ?? '').trim();
    const rawArtifactId = (c.req.query('artifact_id') ?? '').trim();
    const artifactId = Number(rawArtifactId);

    if (!repo || !isValidGithubRepoSlug(repo)) {
      return c.json({ ok: false, error: 'Query parameter "repo" (owner/repo) is required.' }, 400);
    }
    if (!rawArtifactId || !Number.isInteger(artifactId) || artifactId <= 0) {
      return c.json({ ok: false, error: 'Valid numeric "artifact_id" query parameter is required.' }, 400);
    }

    const githubToken = await resolveGithubDispatchToken(c.env);
    if (!githubToken) {
      return c.json(
        { ok: false, error: 'GitHub dispatch PAT is not configured in ZxStudio settings or environment.' },
        503
      );
    }

    const ghRes = await fetch(
      `https://api.github.com/repos/${repo}/actions/artifacts/${artifactId}/zip`,
      {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${githubToken}`,
          'User-Agent': 'ZxStudio-ControlPanel/1.0',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(25000),
      }
    );

    if (!ghRes.ok) {
      const errText = await ghRes.text().catch(() => 'Artifact download failed');
      return c.json(
        { ok: false, error: `GitHub artifact download failed (${ghRes.status}): ${errText.slice(0, 200)}` },
        ghRes.status === 404 ? 404 : 502
      );
    }

    const headers = new Headers();
    headers.set('Content-Type', ghRes.headers.get('content-type') || 'application/zip');
    headers.set(
      'Content-Disposition',
      ghRes.headers.get('content-disposition') || `attachment; filename="apk-artifact-${artifactId}.zip"`
    );
    const contentLength = ghRes.headers.get('content-length');
    if (contentLength) {
      headers.set('Content-Length', contentLength);
    }
    headers.set('Cache-Control', 'no-store');

    return new Response(ghRes.body, {
      status: 200,
      headers,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to download APK artifact.';
    return c.json({ ok: false, error: message }, 502);
  }
});

// ===========================================================================
// SCHEDULED CRON HANDLER
// Runs every 6 hours via [triggers] crons = ["0 */6 * * *"]
//   1. Cleans up abandoned `awaiting_ns` zones past `ns_deadline_at` (48–72h)
//      and releases `used_capacity` back to the free Cloudflare pool account.
//   2. Auto-suspends active `live` sites past their `expires_at` renewal date.
// ===========================================================================

async function runMaintenanceCron(env: HonoAppEnv['Bindings']): Promise<{
  cleanedZones: number;
  suspendedExpired: number;
  checkedSslCount: number;
  cleanedSubdomainRecords: number;
}> {
  if (!env.MASTER_DB) {
    return {
      cleanedZones: 0,
      suspendedExpired: 0,
      checkedSslCount: 0,
      cleanedSubdomainRecords: 0,
    };
  }
  await ensureSchema(env.MASTER_DB);

  const ts = nowIso();
  let cleanedZones = 0;
  let suspendedExpired = 0;

  // Task 1: Expired `awaiting_ns` cleanup (uses idx_deployments_status_deadline)
  const staleZones = await env.MASTER_DB.prepare(
    `SELECT d.id, d.cf_zone_id, d.cf_account_id, d.capacity_weight, d.domain_normalized,
            a.api_token_enc, a.label AS account_label
     FROM deployments d
     JOIN cf_accounts a ON a.id = d.cf_account_id
     WHERE d.status = 'awaiting_ns' AND d.ns_deadline_at IS NOT NULL AND d.ns_deadline_at <= ?1
     LIMIT 25`
  )
    .bind(ts)
    .all<{
      id: string;
      cf_zone_id: string | null;
      cf_account_id: string;
      capacity_weight: CapacityWeight;
      domain_normalized: string;
      api_token_enc: string;
      account_label: string;
    }>();

  for (const row of staleZones.results) {
    try {
      if (row.cf_zone_id) {
        const encKey = await resolveEncryptionSecret(env);
        const token = await decryptToken(row.api_token_enc, encKey);
        const delResult = await deletePendingZone(token, row.cf_zone_id);
        if (!delResult.deleted) {
          await writeLog(env, row.id, 'warn', 'cron', delResult.reason ?? 'Zone already active; skipped cleanup.');
          continue;
        }
      }

      await env.MASTER_DB.batch([
        env.MASTER_DB.prepare(
          `UPDATE deployments
           SET status = 'cancelled_ns_expired', cf_zone_id = NULL, updated_at = ?1
           WHERE id = ?2`
        ).bind(ts, row.id),
        env.MASTER_DB.prepare(
          `UPDATE cf_accounts
           SET used_capacity = MAX(0, used_capacity - ?1),
               status = CASE WHEN status = 'full' THEN 'active' ELSE status END,
               updated_at = ?2
           WHERE id = ?3`
        ).bind(row.capacity_weight, ts, row.cf_account_id),
      ]);

      await writeLog(
        env,
        row.id,
        'warn',
        'cron',
        `Deleted unverified zone for ${row.domain_normalized} and released +${row.capacity_weight} capacity back to ${row.account_label}.`
      );
      cleanedZones++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cron zone cleanup error';
      await writeLog(env, row.id, 'error', 'cron', `Cleanup failed for ${row.domain_normalized}: ${msg}`);
    }
  }

  // Task 2: Auto-suspend expired subscriptions (uses idx_deployments_expiry)
  const expiredSites = await env.MASTER_DB.prepare(
    `SELECT id, domain_normalized FROM deployments
     WHERE status = 'live' AND expires_at IS NOT NULL AND expires_at <= ?1
     LIMIT 50`
  )
    .bind(ts)
    .all<{ id: string; domain_normalized: string }>();

  for (const site of expiredSites.results) {
    await env.MASTER_DB.prepare(
      `UPDATE deployments SET status = 'suspended_expired', updated_at = ?1 WHERE id = ?2`
    )
      .bind(ts, site.id)
      .run();

    await writeLog(
      env,
      site.id,
      'warn',
      'cron',
      `Subscription expired for ${site.domain_normalized}. Auto-suspended until renewal.`
    );
    suspendedExpired++;
  }

  // Task 3: Periodic Automated Custom Domain & SSL Checker sweep
  let checkedSslCount = 0;
  try {
    const customDomainSites = await env.MASTER_DB.prepare(
      `SELECT d.id, d.domain_normalized, d.buyer_domain, d.cf_zone_id, a.api_token_enc
       FROM deployments d
       JOIN cf_accounts a ON (a.id = d.cf_account_id OR a.cf_account_id = d.cf_account_id)
       WHERE d.cf_zone_id IS NOT NULL
         AND d.status IN ('awaiting_ns', 'provisioning', 'live')
       ORDER BY COALESCE(d.ssl_last_checked_at, '') ASC
       LIMIT 15`
    ).all<{
      id: string;
      domain_normalized: string;
      buyer_domain: string | null;
      cf_zone_id: string;
      api_token_enc: string;
    }>();

    if (customDomainSites.results.length > 0) {
      const encKey = await resolveEncryptionSecret(env);
      for (const site of customDomainSites.results) {
        try {
          const rawToken = (await decryptToken(site.api_token_enc, encKey)).trim();
          if (!rawToken) continue;
          const result = await checkZoneDnsAndSslStatus(
            rawToken,
            site.cf_zone_id,
            site.buyer_domain || site.domain_normalized
          );
          const sslDbState =
            result.badge === 'Active & SSL Ready'
              ? 'active_ssl_ready'
              : result.badge === 'Checking...'
                ? 'checking'
                : 'cname_ns_error';
          await env.MASTER_DB.prepare(
            `UPDATE deployments
             SET ssl_status = ?1,
                 ssl_last_checked_at = ?2,
                 ssl_detail = ?3,
                 ns_verified_at = CASE WHEN ?4 = 1 THEN COALESCE(ns_verified_at, ?2) ELSE ns_verified_at END,
                 updated_at = ?2
             WHERE id = ?5`
          )
            .bind(sslDbState, ts, result.detail.slice(0, 500), result.zoneActive ? 1 : 0, site.id)
            .run();
          checkedSslCount++;
        } catch {
          // Non-fatal single-site SSL check failure during cron sweep
        }
      }
    }
  } catch {
    // Non-fatal periodic SSL sweep error
  }

  // Task 4: Automated Cloudflare DNS cleanup for expired demo hosts & cancelled reseller subdomains
  let cleanedSubdomainRecords = 0;
  try {
    const expiredDemos = await env.MASTER_DB.prepare(
      `SELECT id, branded_subdomain, cf_dns_record_id, managed_domain_id
       FROM demo_deployments
       WHERE expires_at IS NOT NULL
         AND expires_at <= ?1
         AND cf_dns_record_id IS NOT NULL
       LIMIT 25`
    )
      .bind(ts)
      .all<{
        id: string;
        branded_subdomain: string | null;
        cf_dns_record_id: string;
        managed_domain_id: string | null;
      }>();

    for (const demo of expiredDemos.results) {
      try {
        const res = await cleanupAutomatedSubdomainDnsRecord(
          env,
          demo.cf_dns_record_id,
          demo.managed_domain_id,
          demo.branded_subdomain
        );
        if (res.deleted) {
          const isKvRef = parseRouterKvRouteRef(demo.cf_dns_record_id).isRouterKv;
          await env.MASTER_DB.prepare(
            `UPDATE demo_deployments
             SET status = 'expired',
                 cf_dns_record_id = NULL,
                 subdomain_dns_status = 'dns_error',
                 subdomain_dns_error = ?1,
                 updated_at = ?2
             WHERE id = ?3`
          )
            .bind(
              isKvRef
                ? 'Demo host expired and ROUTES_KV route mapping was deleted.'
                : 'Demo host expired and Cloudflare DNS record was cleaned up.',
              ts,
              demo.id
            )
            .run();
          cleanedSubdomainRecords++;
        }
      } catch {
        // Non-fatal single demo DNS cleanup failure
      }
    }

    const cancelledSubs = await env.MASTER_DB.prepare(
      `SELECT id, branded_subdomain, cf_dns_record_id, managed_domain_id
       FROM deployments
       WHERE status = 'cancelled_ns_expired'
         AND cf_dns_record_id IS NOT NULL
       LIMIT 25`
    ).all<{
      id: string;
      branded_subdomain: string | null;
      cf_dns_record_id: string;
      managed_domain_id: string | null;
    }>();

    for (const dep of cancelledSubs.results) {
      try {
        const res = await cleanupAutomatedSubdomainDnsRecord(
          env,
          dep.cf_dns_record_id,
          dep.managed_domain_id,
          dep.branded_subdomain
        );
        if (res.deleted) {
          const isKvRef = parseRouterKvRouteRef(dep.cf_dns_record_id).isRouterKv;
          await env.MASTER_DB.prepare(
            `UPDATE deployments
             SET cf_dns_record_id = NULL,
                 subdomain_dns_status = 'dns_error',
                 updated_at = ?1
             WHERE id = ?2`
          )
            .bind(ts, dep.id)
            .run();
          await writeLog(
            env,
            dep.id,
            'warn',
            'cron',
            isKvRef
              ? `Deleted ROUTES_KV mapping (${dep.cf_dns_record_id}) for expired/cancelled host ${dep.branded_subdomain ?? dep.id}.`
              : `Cleaned up orphaned Cloudflare DNS record (${dep.cf_dns_record_id}) for ${dep.branded_subdomain ?? dep.id}.`
          );
          cleanedSubdomainRecords++;
        }
      } catch {
        // Non-fatal single deployment DNS cleanup failure
      }
    }
    // Task 5: Catch-up auto-sync for provisioning/updating deployments & demos (or live routes missing KV)
    try {
      const staleIso = new Date(Date.now() - 45_000).toISOString();
      const pendingDeps = await env.MASTER_DB.prepare(
        `SELECT id FROM deployments
         WHERE status IN ('provisioning', 'updating')
           AND updated_at <= ?1
         ORDER BY updated_at ASC
         LIMIT 8`
      )
        .bind(staleIso)
        .all<{ id: string }>();

      for (const row of pendingDeps.results) {
        await syncDeploymentFromGithubOrFallback(env, row.id, {
          pollUntilComplete: false,
        }).catch(() => {});
      }

      const pendingDemos = await env.MASTER_DB.prepare(
        `SELECT id FROM demo_deployments
         WHERE status = 'provisioning'
           AND updated_at <= ?1
         ORDER BY updated_at ASC
         LIMIT 5`
      )
        .bind(staleIso)
        .all<{ id: string }>();

      for (const row of pendingDemos.results) {
        await syncDemoDeploymentFromGithubOrFallback(env, row.id, {
          pollUntilComplete: false,
        }).catch(() => {});
      }
    } catch {
      // Non-fatal catch-up sync error
    }
  } catch {
    // Non-fatal subdomain cleanup task error
  }

  return { cleanedZones, suspendedExpired, checkedSslCount, cleanedSubdomainRecords };
}

// ===========================================================================
// EXTERNAL ADMIN & AUTOMATION API (/api/v1/admin/*) + ADMIN API KEYS & PLUGINS
// ===========================================================================

interface VerifiedExternalApiKey {
  id: string;
  name: string;
  key_prefix: string;
  scopes: AdminApiScope[];
}

async function authenticateExternalApiKey(
  c: AppContext,
  requiredScope?: AdminApiScope | readonly AdminApiScope[]
): Promise<
  | { ok: true; key: VerifiedExternalApiKey }
  | { ok: false; status: 401 | 403; error: string }
> {
  c.header('Cache-Control', 'no-store');
  const xKey = (c.req.header('X-Admin-API-Key') ?? '').trim();
  const authHeader = (c.req.header('Authorization') ?? '').trim();
  const bearerKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const rawKey = xKey || bearerKey;

  if (!rawKey) {
    return {
      ok: false,
      status: 401,
      error: 'Unauthorized: provide X-Admin-API-Key or Authorization: Bearer <key>.',
    };
  }

  await ensureSchema(c.env.MASTER_DB);
  const providedHash = await sha256Hex(rawKey);
  const row = await c.env.MASTER_DB.prepare(
    `SELECT id, name, key_hash, key_prefix, scopes, is_active
     FROM api_keys
     WHERE key_hash = ?1
     LIMIT 1`
  )
    .bind(providedHash)
    .first<{
      id: string;
      name: string;
      key_hash: string;
      key_prefix: string;
      scopes: string;
      is_active: number;
    }>();

  if (!row || !timingSafeEqual(row.key_hash, providedHash)) {
    return { ok: false, status: 401, error: 'Unauthorized: invalid API key.' };
  }

  if (row.is_active !== 1) {
    return { ok: false, status: 403, error: 'Forbidden: API key has been revoked.' };
  }

  const scopes = parseStoredApiScopes(row.scopes);
  if (requiredScope) {
    const allowed = Array.isArray(requiredScope)
      ? hasAnyRequiredApiScope(scopes, requiredScope)
      : hasRequiredApiScope(scopes, requiredScope as AdminApiScope);
    if (!allowed) {
      const label = Array.isArray(requiredScope) ? requiredScope[0] : requiredScope;
      return {
        ok: false,
        status: 403,
        error: `Forbidden: API key is missing required scope "${label}".`,
      };
    }
  }

  // Update last_used_at non-blockingly
  const touchPromise = c.env.MASTER_DB.prepare(
    `UPDATE api_keys SET last_used_at = ?1 WHERE id = ?2`
  )
    .bind(nowIso(), row.id)
    .run()
    .catch(() => {});
  try {
    c.executionCtx?.waitUntil(touchPromise);
  } catch {
    void touchPromise;
  }

  return {
    ok: true,
    key: {
      id: row.id,
      name: row.name,
      key_prefix: row.key_prefix,
      scopes,
    },
  };
}

function mapApiKeyRow(r: {
  id: string;
  name: string;
  key_prefix: string;
  scopes: string;
  is_active: number;
  last_used_at: string | null;
  created_at: string;
}): AdminApiKeyRecord {
  return {
    id: r.id,
    name: r.name,
    key_prefix: r.key_prefix,
    scopes: parseStoredApiScopes(r.scopes),
    is_active: r.is_active === 1,
    last_used_at: r.last_used_at ?? null,
    created_at: r.created_at,
  };
}

function mapPluginRow(r: {
  id: string;
  name: string;
  version: string;
  source_url: string;
  manifest_json: string;
  is_enabled: number;
  installed_at: string;
}): InstalledPluginRecord {
  let manifest: PluginManifestSchema = { name: r.name, version: r.version };
  try {
    const parsed = JSON.parse(r.manifest_json) as PluginManifestSchema;
    if (parsed && typeof parsed === 'object' && typeof parsed.name === 'string') {
      manifest = parsed;
    }
  } catch {
    // fallback to minimal safe summary
  }
  return {
    id: r.id,
    name: r.name,
    version: r.version,
    source_url: r.source_url,
    manifest,
    is_enabled: r.is_enabled === 1,
    installed_at: r.installed_at,
  };
}

interface BuiltInPluginPresetSeed {
  id: string;
  slug: string;
  name: string;
  version: string;
  description: string;
  category: string;
  commands: string[];
  permissions: string[];
  tags: string[];
}

const BUILTIN_ZXSTUDIO_PLUGIN_PRESETS: readonly BuiltInPluginPresetSeed[] = [
  {
    id: 'plugin_boostgrid',
    slug: 'boostgrid',
    name: 'BoostGrid SMM & Automation Suite',
    version: '2.4.0',
    description:
      'High-speed SMM reseller panel, automated provider order sync, and Telegram bot order bridge hosted natively on ZxStudio.',
    category: 'saas-template',
    commands: ['/install boostgrid', '/deploy boostgrid', '/status boostgrid'],
    permissions: ['orders:write', 'demos:read', 'users:read'],
    tags: ['boostgrid', 'smm', 'reseller', 'zxstudio'],
  },
  {
    id: 'plugin_topup_buzz',
    slug: 'topup-buzz',
    name: 'Topup Buzz Digital Storefront',
    version: '2.2.0',
    description:
      'Automated game top-up, voucher delivery, and TakaPulse instant checkout engine built for Cloudflare Workers + D1.',
    category: 'ecommerce-template',
    commands: ['/install topup-buzz', '/deploy topup-buzz', '/status topup-buzz'],
    permissions: ['orders:write', 'products:read', 'demos:read'],
    tags: ['topup-buzz', 'topup', 'digital-goods', 'zxstudio'],
  },
  {
    id: 'plugin_telesync_cloud',
    slug: 'telesync-cloud',
    name: 'TeleSync Cloud Broadcaster',
    version: '1.9.0',
    description:
      'Multi-group Telegram automation, chunked D1 queue forwarding, and scheduled campaign manager for edge deployments.',
    category: 'telegram-bot',
    commands: ['/install telesync-cloud', '/deploy telesync-cloud', '/status telesync-cloud'],
    permissions: ['orders:write', 'demos:read', 'plugins:read'],
    tags: ['telesync-cloud', 'telegram', 'automation', 'zxstudio'],
  },
  {
    id: 'plugin_tele_shop',
    slug: 'tele-shop',
    name: 'Tele Shop Mini-App Commerce',
    version: '2.1.0',
    description:
      'Instant Telegram Mini-App + storefront bundle with automated invoice callbacks, wallet credits, and custom subdomain routing.',
    category: 'telegram-commerce',
    commands: ['/install tele-shop', '/deploy tele-shop', '/status tele-shop'],
    permissions: ['orders:write', 'users:write', 'demos:read'],
    tags: ['tele-shop', 'mini-app', 'telegram', 'zxstudio'],
  },
  {
    id: 'plugin_takapulse_gateway',
    slug: 'takapulse-gateway',
    name: 'TakaPulse Payment Bridge',
    version: '1.4.0',
    description:
      'Automated bKash, Nagad, and Rocket checkout session & HMAC webhook verifier extension for ZxStudio bots.',
    category: 'payment-plugin',
    commands: ['/install takapulse-gateway', '/verify_payment'],
    permissions: ['orders:read', 'orders:write', 'stats:read'],
    tags: ['takapulse', 'payments', 'bkash', 'nagad'],
  },
  {
    id: 'plugin_telegram_alerts',
    slug: 'telegram-alerts',
    name: 'Outgoing Telegram Admin Alerts',
    version: '1.2.0',
    description:
      'Real-time non-blocking notifications for new orders, verified payments, and failed deployments to Admin Telegram chats.',
    category: 'automation-plugin',
    commands: ['/install telegram-alerts', '/test_alert'],
    permissions: ['orders:read', 'stats:read'],
    tags: ['telegram', 'alerts', 'webhook', 'monitoring'],
  },
  {
    id: 'plugin_cloudflare_pool_sync',
    slug: 'cloudflare-pool-sync',
    name: 'Cloudflare Best-Fit Pool & KV Sync',
    version: '1.5.0',
    description:
      'Automated Best-Fit edge capacity packer, custom subdomain DNS provisioning, and reverse-proxy KV route synchronization.',
    category: 'infrastructure-plugin',
    commands: ['/install cloudflare-pool-sync', '/sync_kv'],
    permissions: ['demos:read', 'demos:write', 'orders:write'],
    tags: ['cloudflare', 'dns', 'kv', 'edge'],
  },
];

function mapTierToPluginCategory(tierName: string | null | undefined): string {
  if (tierName === 'dedicated') return 'enterprise-template';
  if (tierName === 'shared_medium') return 'saas-template';
  if (tierName === 'shared_light') return 'starter-template';
  return 'zxstudio-plugin';
}

async function buildBuiltInPluginCatalog(
  c: AppContext
): Promise<{ origin: string; items: CatalogPluginManifestItem[] }> {
  await ensureSchema(c.env.MASTER_DB);
  const [settingsMap, projectRows, installedRows] = await Promise.all([
    readSettingsMap(c.env.MASTER_DB),
    c.env.MASTER_DB.prepare(
      `SELECT id, slug, name, tagline, description, tier_name, bundle_version, demo_url, domain_mode, features_json
       FROM catalog_projects
       WHERE is_active = 1
       ORDER BY capacity_weight DESC, price_bdt DESC, created_at DESC`
    )
      .all<{
        id: string;
        slug: string;
        name: string;
        tagline: string;
        description: string;
        tier_name: string;
        bundle_version: string;
        demo_url: string | null;
        domain_mode: string;
        features_json: string;
      }>()
      .catch(() => ({ results: [] })),
    c.env.MASTER_DB.prepare(`SELECT source_url, name, is_enabled FROM installed_plugins`)
      .all<{ source_url: string; name: string; is_enabled: number }>()
      .catch(() => ({ results: [] })),
  ]);

  const resolvedOrigin = await resolveRequestOrigin(c, settingsMap);
  const baseOrigin =
    resolvedOrigin && resolvedOrigin.startsWith('https://')
      ? resolvedOrigin.replace(/\/+$/, '')
      : 'https://jahid.one';
  const siteAuthor = (settingsMap.site_name || 'ZxStudio').trim() || 'ZxStudio';

  const installedUrls = new Set(
    installedRows.results
      .filter((r) => r.is_enabled === 1)
      .map((r) => r.source_url.trim().toLowerCase())
  );
  const installedNames = new Set(
    installedRows.results
      .filter((r) => r.is_enabled === 1)
      .map((r) => normalizePluginSlug(r.name))
  );

  const items: CatalogPluginManifestItem[] = [];
  const seenSlugs = new Set<string>();

  for (const proj of projectRows.results) {
    const slug = normalizePluginSlug(proj.slug || proj.name);
    if (!slug || seenSlugs.has(slug)) continue;
    seenSlugs.add(slug);

    const manifestUrl = `${baseOrigin}/api/v1/plugins/catalog/${encodeURIComponent(slug)}`;
    const desc = (proj.tagline || proj.description || `${proj.name} managed deployment plugin`).trim().slice(0, 320);
    const features = parseJsonStringArray(proj.features_json);
    const version = (proj.bundle_version || '1.0.0').trim() || '1.0.0';
    const homepage =
      (proj.demo_url && safeHttpsUrl(proj.demo_url)) || `${baseOrigin}/#product-${slug}`;

    items.push({
      id: proj.id,
      slug,
      name: proj.name,
      version,
      description: desc,
      author: siteAuthor,
      category: mapTierToPluginCategory(proj.tier_name),
      homepage,
      commands: [`/install ${slug}`, `/deploy ${slug}`, `/status ${slug}`],
      permissions: ['orders:write', 'demos:read', 'products:read'],
      tags: Array.from(
        new Set([
          slug,
          proj.tier_name || 'standard',
          proj.domain_mode === 'free_subdomain' ? 'subdomain' : 'custom-domain',
          ...features.slice(0, 3).map((f) => normalizePluginSlug(f)).filter(Boolean),
        ])
      ).slice(0, 12),
      source_type: 'd1_catalog',
      manifest_url: manifestUrl,
      installed:
        installedUrls.has(manifestUrl.toLowerCase()) ||
        installedUrls.has(`https://jahid.one/api/v1/plugins/catalog/${slug}`) ||
        installedNames.has(slug) ||
        installedNames.has(normalizePluginSlug(proj.name)),
    });
  }

  for (const preset of BUILTIN_ZXSTUDIO_PLUGIN_PRESETS) {
    if (seenSlugs.has(preset.slug)) continue;
    seenSlugs.add(preset.slug);

    const manifestUrl = `${baseOrigin}/api/v1/plugins/catalog/${encodeURIComponent(preset.slug)}`;
    items.push({
      id: preset.id,
      slug: preset.slug,
      name: preset.name,
      version: preset.version,
      description: preset.description,
      author: siteAuthor,
      category: preset.category,
      homepage: `${baseOrigin}/#plugin-${preset.slug}`,
      commands: preset.commands,
      permissions: preset.permissions,
      tags: preset.tags,
      source_type: 'builtin_config',
      manifest_url: manifestUrl,
      installed:
        installedUrls.has(manifestUrl.toLowerCase()) ||
        installedUrls.has(`https://jahid.one/api/v1/plugins/catalog/${preset.slug}`) ||
        installedNames.has(preset.slug) ||
        installedNames.has(normalizePluginSlug(preset.name)),
    });
  }

  return { origin: baseOrigin, items };
}

function findCatalogPluginByIdentifier(
  items: readonly CatalogPluginManifestItem[],
  rawIdentifier: string
): CatalogPluginManifestItem | null {
  const trimmed = rawIdentifier.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  const normalized = normalizePluginSlug(trimmed);
  return (
    items.find((item) => item.id.toLowerCase() === lower) ??
    items.find((item) => item.slug.toLowerCase() === lower) ??
    items.find((item) => item.slug === normalized) ??
    items.find((item) => normalizePluginSlug(item.name) === normalized) ??
    null
  );
}

function getExtraTrustedSelfHosts(c: AppContext, catalogOrigin: string): string[] {
  const hosts: string[] = [];
  for (const candidate of [c.req.url, c.req.header('x-forwarded-host'), c.req.header('host'), catalogOrigin]) {
    if (!candidate) continue;
    try {
      const u = candidate.includes('://') ? new URL(candidate) : new URL(`https://${candidate}`);
      if (u.hostname) hosts.push(u.hostname.toLowerCase());
    } catch {
      // ignore malformed host header
    }
  }
  return hosts;
}

async function installPluginHelper(
  c: AppContext,
  input: { url?: string; slug?: string },
  actor: string
): Promise<
  | { ok: true; plugin: InstalledPluginRecord; created: boolean }
  | { ok: false; status: 400 | 404 | 422 | 502; error: string }
> {
  const rawSlugInput = (input.slug ?? '').trim();
  const rawUrlInput = (input.url ?? '').trim();

  if (!rawSlugInput && !rawUrlInput) {
    return {
      ok: false,
      status: 400,
      error: 'Provide either a plugin slug (e.g. "boostgrid") or a manifest URL.',
    };
  }

  let resolvedSourceUrl = '';
  let resolvedManifest: PluginManifestSchema | null = null;

  const isBareSlugInUrl =
    Boolean(rawUrlInput) && !rawUrlInput.includes('://') && !rawUrlInput.startsWith('/');
  const effectiveSlug = rawSlugInput || (isBareSlugInUrl ? rawUrlInput : '');

  if (effectiveSlug) {
    const { items } = await buildBuiltInPluginCatalog(c);
    const match = findCatalogPluginByIdentifier(items, effectiveSlug);
    if (!match) {
      return {
        ok: false,
        status: 404,
        error: `Built-in plugin "${effectiveSlug}" not found in ZxStudio catalog. Check GET /api/v1/plugins/catalog for available slugs.`,
      };
    }
    const validation = validatePluginManifest(match);
    if (!validation.valid || !validation.manifest) {
      return {
        ok: false,
        status: 422,
        error: validation.error ?? 'Invalid built-in plugin manifest.',
      };
    }
    resolvedSourceUrl = match.manifest_url;
    resolvedManifest = validation.manifest;
  } else {
    const { origin: catalogOrigin, items } = await buildBuiltInPluginCatalog(c);
    const normalizedUrl = rawUrlInput.startsWith('/') ? `${catalogOrigin}${rawUrlInput}` : rawUrlInput;
    const extraHosts = getExtraTrustedSelfHosts(c, catalogOrigin);
    const selfMatch = matchSameOriginPluginUrl(normalizedUrl, extraHosts);

    if (selfMatch.isSameOrigin && selfMatch.parsed) {
      // 1. Try static hosted asset on jahid.one first when requesting a .json file directly
      if (selfMatch.parsed.pathname.toLowerCase().endsWith('.json') && c.env.ASSETS) {
        try {
          const assetRes = await c.env.ASSETS.fetch(
            new Request(selfMatch.parsed.toString(), {
              method: 'GET',
              headers: { Accept: 'application/json' },
            })
          );
          const contentType = (assetRes.headers.get('content-type') ?? '').toLowerCase();
          if (assetRes.ok && (contentType.includes('json') || contentType.includes('text/plain'))) {
            const parsedAsset: unknown = JSON.parse(await assetRes.text());
            const assetCheck = validatePluginManifest(parsedAsset);
            if (assetCheck.valid && assetCheck.manifest) {
              resolvedSourceUrl = selfMatch.parsed.toString();
              resolvedManifest = assetCheck.manifest;
            }
          }
        } catch {
          // fall through to built-in D1/config catalog resolution
        }
      }

      // 2. Resolve from built-in ZxStudio D1/config plugin catalog (avoids worker self-fetch deadlock)
      if (!resolvedManifest && selfMatch.candidateSlug) {
        const match = findCatalogPluginByIdentifier(items, selfMatch.candidateSlug);
        if (match) {
          const validation = validatePluginManifest(match);
          if (validation.valid && validation.manifest) {
            resolvedSourceUrl = match.manifest_url;
            resolvedManifest = validation.manifest;
          }
        }
      }

      if (!resolvedManifest) {
        return {
          ok: false,
          status: 404,
          error: selfMatch.candidateSlug
            ? `No built-in or hosted plugin manifest found on ${selfMatch.parsed.hostname} for "${selfMatch.candidateSlug}".`
            : `No plugin manifest found at ${selfMatch.parsed.pathname}. Use /api/v1/plugins/catalog/<slug> or pass { "slug": "<name>" }.`,
        };
      }
    } else {
      // External HTTPS manifest fetch with full SSRF hardening
      const fetched = await fetchAndValidateRemoteManifest(normalizedUrl);
      if (!fetched.ok || !fetched.sourceUrl || !fetched.manifest) {
        return {
          ok: false,
          status: fetched.error?.startsWith('Manifest fetch failed') ? 502 : 400,
          error: fetched.error ?? 'Invalid plugin manifest URL.',
        };
      }
      resolvedSourceUrl = fetched.sourceUrl;
      resolvedManifest = fetched.manifest;
    }
  }

  await ensureSchema(c.env.MASTER_DB);
  const ts = nowIso();
  const existing = await c.env.MASTER_DB.prepare(
    `SELECT id FROM installed_plugins WHERE source_url = ?1 OR LOWER(name) = LOWER(?2) LIMIT 1`
  )
    .bind(resolvedSourceUrl, resolvedManifest.name)
    .first<{ id: string }>();

  const pluginId = existing?.id ?? newId('plg');
  const manifestJson = JSON.stringify(resolvedManifest);

  if (existing) {
    await c.env.MASTER_DB.prepare(
      `UPDATE installed_plugins
       SET name = ?1, version = ?2, source_url = ?3, manifest_json = ?4, is_enabled = 1, installed_at = ?5
       WHERE id = ?6`
    )
      .bind(
        resolvedManifest.name,
        resolvedManifest.version,
        resolvedSourceUrl,
        manifestJson,
        ts,
        pluginId
      )
      .run();
  } else {
    await c.env.MASTER_DB.prepare(
      `INSERT INTO installed_plugins (id, name, version, source_url, manifest_json, is_enabled, installed_at)
       VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6)`
    )
      .bind(
        pluginId,
        resolvedManifest.name,
        resolvedManifest.version,
        resolvedSourceUrl,
        manifestJson,
        ts
      )
      .run();
  }

  await writeAdminAuditLog(c, {
    actor,
    action: existing ? 'plugin_updated' : 'plugin_installed',
    targetType: 'plugin',
    targetId: pluginId,
    targetLabel: `${resolvedManifest.name}@${resolvedManifest.version}`,
    level: 'success',
    message: `${existing ? 'Updated' : 'Installed'} plugin/template "${resolvedManifest.name}" v${resolvedManifest.version} from ${resolvedSourceUrl}.`,
    meta: { source_url: resolvedSourceUrl, version: resolvedManifest.version },
  });

  return {
    ok: true,
    created: !existing,
    plugin: {
      id: pluginId,
      name: resolvedManifest.name,
      version: resolvedManifest.version,
      source_url: resolvedSourceUrl,
      manifest: resolvedManifest,
      is_enabled: true,
      installed_at: ts,
    },
  };
}

// ---------------------------------------------------------------------------
// Admin Panel Management Routes (Session-Protected: /api/admin/api-keys* & /api/admin/plugins*)
// ---------------------------------------------------------------------------

app.get('/api/admin/api-keys', verifyAdminAuth, async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  await ensureSchema(c.env.MASTER_DB);
  const rows = await c.env.MASTER_DB.prepare(
    `SELECT id, name, key_prefix, scopes, is_active, last_used_at, created_at
     FROM api_keys
     ORDER BY is_active DESC, created_at DESC`
  ).all<{
    id: string;
    name: string;
    key_prefix: string;
    scopes: string;
    is_active: number;
    last_used_at: string | null;
    created_at: string;
  }>();
  return c.json({ ok: true, api_keys: rows.results.map(mapApiKeyRow) });
});

app.post('/api/admin/api-keys', verifyAdminAuth, async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  await ensureSchema(c.env.MASTER_DB);
  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string;
    scopes?: unknown;
  };
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
  if (name.length < 2) {
    return c.json({ error: 'Provide an API key name (2–80 characters).' }, 400);
  }
  const scopes = normalizeAdminApiScopes(body.scopes);
  const { rawKey, keyPrefix } = generateExternalApiKey();
  const keyHash = await sha256Hex(rawKey);
  const id = newId('ak');
  const ts = nowIso();

  await c.env.MASTER_DB.prepare(
    `INSERT INTO api_keys (id, name, key_hash, key_prefix, scopes, is_active, last_used_at, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, 1, NULL, ?6)`
  )
    .bind(id, name, keyHash, keyPrefix, JSON.stringify(scopes), ts)
    .run();

  await writeAdminAuditLog(c, {
    actor: 'admin',
    action: 'api_key_created',
    targetType: 'api_key',
    targetId: id,
    targetLabel: `${name} (${keyPrefix})`,
    level: 'success',
    message: `Created External Admin API key "${name}" (${keyPrefix}) with scopes: ${scopes.join(', ')}.`,
    meta: { scopes },
  });

  return c.json(
    {
      ok: true,
      raw_key: rawKey,
      api_key: {
        id,
        name,
        key_prefix: keyPrefix,
        scopes,
        is_active: true,
        last_used_at: null,
        created_at: ts,
      } satisfies AdminApiKeyRecord,
    },
    201
  );
});

app.post('/api/admin/api-keys/:id/revoke', verifyAdminAuth, async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  await ensureSchema(c.env.MASTER_DB);
  const id = c.req.param('id').trim();
  const existing = await c.env.MASTER_DB.prepare(
    `SELECT id, name, key_prefix FROM api_keys WHERE id = ?1 LIMIT 1`
  )
    .bind(id)
    .first<{ id: string; name: string; key_prefix: string }>();
  if (!existing) {
    return c.json({ error: 'API key not found.' }, 404);
  }
  await c.env.MASTER_DB.prepare(`UPDATE api_keys SET is_active = 0 WHERE id = ?1`)
    .bind(id)
    .run();

  await writeAdminAuditLog(c, {
    actor: 'admin',
    action: 'api_key_revoked',
    targetType: 'api_key',
    targetId: id,
    targetLabel: `${existing.name} (${existing.key_prefix})`,
    level: 'warn',
    message: `Revoked External Admin API key "${existing.name}" (${existing.key_prefix}).`,
  });

  return c.json({ ok: true, id, is_active: false });
});

app.delete('/api/admin/api-keys/:id', verifyAdminAuth, async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  await ensureSchema(c.env.MASTER_DB);
  const id = c.req.param('id').trim();
  const res = await c.env.MASTER_DB.prepare(`DELETE FROM api_keys WHERE id = ?1`).bind(id).run();
  if (!res.meta?.changes) {
    return c.json({ error: 'API key not found.' }, 404);
  }
  return c.json({ ok: true, id, deleted: true });
});

app.get('/api/admin/plugins', verifyAdminAuth, async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  await ensureSchema(c.env.MASTER_DB);
  const rows = await c.env.MASTER_DB.prepare(
    `SELECT id, name, version, source_url, manifest_json, is_enabled, installed_at
     FROM installed_plugins
     ORDER BY installed_at DESC`
  ).all<{
    id: string;
    name: string;
    version: string;
    source_url: string;
    manifest_json: string;
    is_enabled: number;
    installed_at: string;
  }>();
  return c.json({ ok: true, plugins: rows.results.map(mapPluginRow) });
});

app.post('/api/admin/plugins/install', verifyAdminAuth, async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  const body = (await c.req.json().catch(() => ({}))) as {
    url?: string;
    slug?: string;
    id?: string;
  };
  const result = await installPluginHelper(
    c,
    {
      url: typeof body.url === 'string' ? body.url : '',
      slug:
        typeof body.slug === 'string'
          ? body.slug
          : typeof body.id === 'string'
            ? body.id
            : '',
    },
    'admin'
  );
  if (!result.ok) {
    return c.json({ ok: false, error: result.error }, result.status);
  }
  return c.json({ ok: true, plugin: result.plugin }, result.created ? 201 : 200);
});

app.patch('/api/admin/plugins/:id', verifyAdminAuth, async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  await ensureSchema(c.env.MASTER_DB);
  const id = c.req.param('id').trim();
  const body = (await c.req.json().catch(() => ({}))) as { is_enabled?: boolean };
  if (typeof body.is_enabled !== 'boolean') {
    return c.json({ error: 'is_enabled boolean is required.' }, 400);
  }
  const res = await c.env.MASTER_DB.prepare(
    `UPDATE installed_plugins SET is_enabled = ?1 WHERE id = ?2`
  )
    .bind(body.is_enabled ? 1 : 0, id)
    .run();
  if (!res.meta?.changes) {
    return c.json({ error: 'Plugin not found.' }, 404);
  }
  return c.json({ ok: true, id, is_enabled: body.is_enabled });
});

app.delete('/api/admin/plugins/:id', verifyAdminAuth, async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  await ensureSchema(c.env.MASTER_DB);
  const id = c.req.param('id').trim();
  const existing = await c.env.MASTER_DB.prepare(
    `SELECT id, name, version FROM installed_plugins WHERE id = ?1 LIMIT 1`
  )
    .bind(id)
    .first<{ id: string; name: string; version: string }>();
  if (!existing) {
    return c.json({ error: 'Plugin not found.' }, 404);
  }
  await c.env.MASTER_DB.prepare(`DELETE FROM installed_plugins WHERE id = ?1`).bind(id).run();
  await writeAdminAuditLog(c, {
    actor: 'admin',
    action: 'plugin_uninstalled',
    targetType: 'plugin',
    targetId: id,
    targetLabel: `${existing.name}@${existing.version}`,
    level: 'info',
    message: `Uninstalled plugin/template "${existing.name}" v${existing.version}.`,
  });
  return c.json({ ok: true, id, uninstalled: true });
});

// ---------------------------------------------------------------------------
// Outgoing Telegram Webhook Alerts & Coupons (Helpers + Admin Panel Routes)
// ---------------------------------------------------------------------------

type OutgoingAlertEventType =
  | 'order.created'
  | 'payment.verified'
  | 'deployment.failed'
  | 'test.ping';

interface OutgoingAdminAlertPayload {
  event: OutgoingAlertEventType;
  title: string;
  message: string;
  details?: Record<string, string | number | boolean | null>;
}

async function readOutgoingWebhookConfig(
  db: HonoAppEnv['Bindings']['MASTER_DB']
): Promise<OutgoingWebhookConfig> {
  const settingsMap = await readSettingsMap(db);
  return {
    enabled: settingsMap.alert_webhooks_enabled !== 'false',
    telegram_webhook_url: (settingsMap.alert_webhook_url ?? '').trim(),
    telegram_bot_token_configured: Boolean(settingsMap.alert_telegram_bot_token_enc?.trim()),
    telegram_bot_token_hint: settingsMap.alert_telegram_bot_token_hint?.trim() || null,
    admin_chat_id: (settingsMap.alert_telegram_chat_id ?? '').trim(),
  };
}

async function sendOutgoingAdminAlertNow(
  env: HonoAppEnv['Bindings'],
  alert: OutgoingAdminAlertPayload,
  forceWhenDisabled = false
): Promise<{ ok: boolean; channels_sent: string[]; errors: string[] }> {
  const channelsSent: string[] = [];
  const errors: string[] = [];
  try {
    const settingsMap = await readSettingsMap(env.MASTER_DB);
    const enabled = settingsMap.alert_webhooks_enabled !== 'false';
    if (!enabled && !forceWhenDisabled) {
      return { ok: true, channels_sent: [], errors: [] };
    }

    const webhookUrlRaw = (settingsMap.alert_webhook_url ?? '').trim();
    const botTokenEnc = (settingsMap.alert_telegram_bot_token_enc ?? '').trim();
    const chatId = (settingsMap.alert_telegram_chat_id ?? '').trim();
    const ts = nowIso();

    const tasks: Array<Promise<void>> = [];

    // Channel 1: Direct Telegram Bot API (bot_token + admin_chat_id)
    if (botTokenEnc && chatId) {
      tasks.push(
        (async () => {
          try {
            const encSecret = await resolveEncryptionSecret(env);
            const rawBotToken = (await decryptToken(botTokenEnc, encSecret)).trim();
            if (!rawBotToken) return;

            const icon =
              alert.event === 'deployment.failed'
                ? '🚨'
                : alert.event === 'payment.verified'
                  ? '✅'
                  : alert.event === 'test.ping'
                    ? '🔔'
                    : '🛒';
            const lines = [
              `${icon} ${alert.title}`,
              alert.message,
              `Event: ${alert.event}`,
              `Time: ${ts}`,
            ];
            const res = await fetch(`https://api.telegram.org/bot${rawBotToken}/sendMessage`, {
              method: 'POST',
              redirect: 'manual',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                chat_id: chatId,
                text: lines.join('\n'),
                disable_web_page_preview: true,
              }),
              signal: AbortSignal.timeout(4000),
            });
            if (res.ok) {
              channelsSent.push('telegram_bot');
            } else {
              errors.push(`Telegram API HTTP ${res.status}`);
            }
          } catch (err) {
            errors.push(err instanceof Error ? err.message : 'Telegram alert dispatch failed');
          }
        })()
      );
    }

    // Channel 2: Custom HTTPS Outgoing Webhook URL
    if (webhookUrlRaw) {
      const urlCheck = validateOutgoingWebhookUrl(webhookUrlRaw);
      if (urlCheck.valid && urlCheck.normalizedUrl) {
        const targetUrl = urlCheck.normalizedUrl;
        tasks.push(
          (async () => {
            try {
              const res = await fetch(targetUrl, {
                method: 'POST',
                redirect: 'manual',
                headers: {
                  'Content-Type': 'application/json',
                  'User-Agent': 'ZxStudio-AlertWebhook/1.0',
                  'X-ZxStudio-Event': alert.event,
                },
                body: JSON.stringify({
                  event: alert.event,
                  title: alert.title,
                  message: alert.message,
                  details: alert.details ?? {},
                  timestamp: ts,
                }),
                signal: AbortSignal.timeout(4000),
              });
              if (res.ok) {
                channelsSent.push('webhook_url');
              } else {
                errors.push(`Webhook HTTP ${res.status}`);
              }
            } catch (err) {
              errors.push(err instanceof Error ? err.message : 'Webhook POST failed');
            }
          })()
        );
      }
    }

    if (tasks.length > 0) {
      await Promise.allSettled(tasks);
    }
    return { ok: errors.length === 0, channels_sent: channelsSent, errors };
  } catch (err) {
    return {
      ok: false,
      channels_sent: channelsSent,
      errors: [err instanceof Error ? err.message : 'Outgoing alert error'],
    };
  }
}

function dispatchOutgoingAdminAlert(c: AppContext, alert: OutgoingAdminAlertPayload): void {
  const job = sendOutgoingAdminAlertNow(c.env, alert, false).catch(() => {});
  try {
    c.executionCtx?.waitUntil(job);
  } catch {
    void job;
  }
}

function mapExternalUserRole(dbRole: string | null | undefined, apiRole: string | null | undefined): ExternalUserRole {
  if (dbRole === 'admin' || apiRole === 'admin') return 'admin';
  if (apiRole === 'reseller') return 'reseller';
  return 'user';
}

function mapCouponRow(r: {
  id: string;
  code: string;
  discount_type: string;
  discount_value: number;
  max_uses: number | null;
  used_count: number;
  is_active: number;
  expires_at: string | null;
  created_at: string;
  updated_at?: string;
}): CouponRecord {
  return {
    id: r.id,
    code: r.code,
    discount_type: r.discount_type === 'percent' ? 'percent' : 'fixed',
    discount_value: Number(r.discount_value ?? 0),
    max_uses: r.max_uses === null || r.max_uses === undefined ? null : Number(r.max_uses),
    used_count: Number(r.used_count ?? 0),
    is_active: r.is_active === 1,
    expires_at: r.expires_at ?? null,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

async function upsertCouponHelper(
  c: AppContext,
  body: {
    code?: unknown;
    discount_type?: unknown;
    discount_value?: unknown;
    max_uses?: unknown;
    is_active?: unknown;
    expires_at?: unknown;
  },
  actor: string
): Promise<
  | { ok: true; coupon: CouponRecord; created: boolean }
  | { ok: false; status: 400; error: string }
> {
  const codeCheck = normalizeCouponCode(typeof body.code === 'string' ? body.code : '');
  if (!codeCheck.valid) {
    return { ok: false, status: 400, error: codeCheck.error ?? 'Invalid coupon code.' };
  }

  const discountType: CouponDiscountType | null =
    body.discount_type === 'percent' || body.discount_type === 'fixed'
      ? body.discount_type
      : null;
  if (!discountType) {
    return { ok: false, status: 400, error: 'discount_type must be "percent" or "fixed".' };
  }

  const rawVal =
    typeof body.discount_value === 'number' ? body.discount_value : Number(body.discount_value);
  if (!Number.isFinite(rawVal) || rawVal <= 0) {
    return { ok: false, status: 400, error: 'discount_value must be a positive number.' };
  }
  if (discountType === 'percent' && rawVal > 100) {
    return { ok: false, status: 400, error: 'Percentage discount cannot exceed 100.' };
  }
  const discountValue = Math.round(rawVal * 100) / 100;

  let maxUses: number | null = null;
  if (body.max_uses !== undefined && body.max_uses !== null && body.max_uses !== '') {
    const parsedMax = typeof body.max_uses === 'number' ? body.max_uses : Number(body.max_uses);
    if (!Number.isFinite(parsedMax) || parsedMax < 1 || !Number.isInteger(parsedMax)) {
      return { ok: false, status: 400, error: 'max_uses must be a positive integer or null.' };
    }
    maxUses = parsedMax;
  }

  const isActive = body.is_active === undefined ? true : Boolean(body.is_active);

  let expiresAt: string | null = null;
  if (body.expires_at !== undefined && body.expires_at !== null && body.expires_at !== '') {
    if (typeof body.expires_at !== 'string' || Number.isNaN(Date.parse(body.expires_at))) {
      return { ok: false, status: 400, error: 'expires_at must be a valid ISO timestamp or null.' };
    }
    expiresAt = new Date(body.expires_at).toISOString();
  }

  await ensureSchema(c.env.MASTER_DB);
  const ts = nowIso();
  const existing = await c.env.MASTER_DB.prepare(
    `SELECT id, used_count, created_at FROM coupons WHERE code = ?1 LIMIT 1`
  )
    .bind(codeCheck.code)
    .first<{ id: string; used_count: number; created_at: string }>();

  const couponId = existing?.id ?? newId('cpn');
  const usedCount = Number(existing?.used_count ?? 0);
  const createdAt = existing?.created_at ?? ts;

  if (existing) {
    await c.env.MASTER_DB.prepare(
      `UPDATE coupons
       SET discount_type = ?1, discount_value = ?2, max_uses = ?3, is_active = ?4, expires_at = ?5, updated_at = ?6
       WHERE id = ?7`
    )
      .bind(discountType, discountValue, maxUses, isActive ? 1 : 0, expiresAt, ts, couponId)
      .run();
  } else {
    await c.env.MASTER_DB.prepare(
      `INSERT INTO coupons (id, code, discount_type, discount_value, max_uses, used_count, is_active, expires_at, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7, ?8, ?8)`
    )
      .bind(couponId, codeCheck.code, discountType, discountValue, maxUses, isActive ? 1 : 0, expiresAt, ts)
      .run();
  }

  await writeAdminAuditLog(c, {
    actor,
    action: existing ? 'coupon_updated' : 'coupon_created',
    targetType: 'coupon',
    targetId: couponId,
    targetLabel: codeCheck.code,
    level: 'success',
    message: `${existing ? 'Updated' : 'Created'} coupon "${codeCheck.code}" (${discountType === 'percent' ? `${discountValue}%` : `${discountValue} BDT`}).`,
    meta: { discount_type: discountType, discount_value: discountValue, max_uses: maxUses, is_active: isActive },
  });

  return {
    ok: true,
    created: !existing,
    coupon: {
      id: couponId,
      code: codeCheck.code,
      discount_type: discountType,
      discount_value: discountValue,
      max_uses: maxUses,
      used_count: usedCount,
      is_active: isActive,
      expires_at: expiresAt,
      created_at: createdAt,
      updated_at: ts,
    },
  };
}

// Session-protected Admin UI routes for Outgoing Telegram Webhook Alerts
app.get('/api/admin/webhooks', verifyAdminAuth, async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  const config = await readOutgoingWebhookConfig(c.env.MASTER_DB);
  return c.json({ ok: true, config });
});

app.put('/api/admin/webhooks', verifyAdminAuth, async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  await ensureSchema(c.env.MASTER_DB);
  const body = (await c.req.json().catch(() => ({}))) as {
    enabled?: unknown;
    telegram_webhook_url?: unknown;
    telegram_bot_token?: unknown;
    clear_bot_token?: unknown;
    admin_chat_id?: unknown;
  };

  if (body.telegram_webhook_url !== undefined) {
    const rawUrl = typeof body.telegram_webhook_url === 'string' ? body.telegram_webhook_url : '';
    const check = validateOutgoingWebhookUrl(rawUrl);
    if (!check.valid) {
      return c.json({ ok: false, error: check.error ?? 'Invalid webhook URL.' }, 400);
    }
    await upsertSetting(c.env.MASTER_DB, 'alert_webhook_url', check.normalizedUrl ?? '');
  }

  if (body.admin_chat_id !== undefined) {
    const rawChat = typeof body.admin_chat_id === 'string' ? body.admin_chat_id : '';
    const chatCheck = validateTelegramChatId(rawChat);
    if (!chatCheck.valid) {
      return c.json({ ok: false, error: chatCheck.error ?? 'Invalid Telegram chat ID.' }, 400);
    }
    await upsertSetting(c.env.MASTER_DB, 'alert_telegram_chat_id', chatCheck.chatId);
  }

  if (body.enabled !== undefined) {
    await upsertSetting(c.env.MASTER_DB, 'alert_webhooks_enabled', body.enabled ? 'true' : 'false');
  }

  if (body.clear_bot_token === true) {
    await upsertSetting(c.env.MASTER_DB, 'alert_telegram_bot_token_enc', '');
    await upsertSetting(c.env.MASTER_DB, 'alert_telegram_bot_token_hint', '');
  } else if (typeof body.telegram_bot_token === 'string' && body.telegram_bot_token.trim().length > 0) {
    const rawTok = body.telegram_bot_token.trim();
    if (rawTok.length < 20 || rawTok.length > 160 || !rawTok.includes(':')) {
      return c.json({ ok: false, error: 'Provide a valid Telegram Bot API token (format: 123456:ABC...).' }, 400);
    }
    const encSecret = await resolveEncryptionSecret(c.env);
    const enc = await encryptToken(rawTok, encSecret);
    const hint = getTokenHint(rawTok);
    await upsertSetting(c.env.MASTER_DB, 'alert_telegram_bot_token_enc', enc);
    await upsertSetting(c.env.MASTER_DB, 'alert_telegram_bot_token_hint', hint);
  }

  await writeAdminAuditLog(c, {
    actor: 'admin',
    action: 'webhooks_updated',
    targetType: 'settings',
    targetId: 'outgoing_webhooks',
    targetLabel: 'Outgoing Alert Webhooks',
    level: 'success',
    message: 'Updated outgoing Telegram / webhook alert configuration.',
  });

  const config = await readOutgoingWebhookConfig(c.env.MASTER_DB);
  return c.json({ ok: true, config });
});

app.post('/api/admin/webhooks/test', verifyAdminAuth, async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  const result = await sendOutgoingAdminAlertNow(
    c.env,
    {
      event: 'test.ping',
      title: 'ZxStudio Alert Test',
      message: 'Outgoing Telegram & webhook notifications are connected and working cleanly.',
      details: { source: 'admin_panel' },
    },
    true
  );
  if (result.channels_sent.length === 0) {
    return c.json(
      {
        ok: false,
        error:
          result.errors[0] ||
          'No active webhook URL or Telegram Bot Token + Chat ID configured yet.',
        channels_sent: [],
      },
      400
    );
  }
  return c.json({
    ok: result.ok,
    channels_sent: result.channels_sent,
    errors: result.errors,
  });
});

// Session-protected Admin UI routes for Coupons
app.get('/api/admin/coupons', verifyAdminAuth, async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  await ensureSchema(c.env.MASTER_DB);
  const rows = await c.env.MASTER_DB.prepare(
    `SELECT id, code, discount_type, discount_value, max_uses, used_count, is_active, expires_at, created_at, updated_at
     FROM coupons
     ORDER BY is_active DESC, created_at DESC`
  ).all<{
    id: string;
    code: string;
    discount_type: string;
    discount_value: number;
    max_uses: number | null;
    used_count: number;
    is_active: number;
    expires_at: string | null;
    created_at: string;
    updated_at: string;
  }>();
  return c.json({ ok: true, coupons: rows.results.map(mapCouponRow) });
});

app.post('/api/admin/coupons', verifyAdminAuth, async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const res = await upsertCouponHelper(c, body, 'admin');
  if (!res.ok) return c.json({ ok: false, error: res.error }, res.status);
  return c.json({ ok: true, coupon: res.coupon }, res.created ? 201 : 200);
});

app.delete('/api/admin/coupons/:id', verifyAdminAuth, async (c: AppContext) => {
  c.header('Cache-Control', 'no-store');
  await ensureSchema(c.env.MASTER_DB);
  const id = c.req.param('id').trim();
  const res = await c.env.MASTER_DB.prepare(`DELETE FROM coupons WHERE id = ?1 OR code = ?2`)
    .bind(id, id.toUpperCase())
    .run();
  if (!res.meta?.changes) {
    return c.json({ ok: false, error: 'Coupon not found.' }, 404);
  }
  return c.json({ ok: true, id, deleted: true });
});

// ---------------------------------------------------------------------------
// External Bot / Script Automation API: /api/v1/admin/* (X-Admin-API-Key / Bearer)
// ---------------------------------------------------------------------------

// GET /api/v1/admin/users?search=&limit=50&offset=0
app.get('/api/v1/admin/users', async (c: AppContext) => {
  const auth = await authenticateExternalApiKey(c, 'users:read');
  if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

  const search = (c.req.query('search') ?? '').trim().toLowerCase().slice(0, 120);
  const rawLimit = Number(c.req.query('limit') ?? 50);
  const rawOffset = Number(c.req.query('offset') ?? 0);
  const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 50;
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;

  const whereClause = search ? `WHERE LOWER(email) LIKE ?1 OR LOWER(full_name) LIKE ?1` : '';
  const searchPattern = `%${search}%`;

  const listQuery = search
    ? c.env.MASTER_DB.prepare(
        `SELECT id, email, full_name, role, COALESCE(api_role, 'user') AS api_role,
                COALESCE(wallet_balance, 0) AS wallet_balance,
                is_active, account_mode, allow_production_build, created_at
         FROM buyers
         ${whereClause}
         ORDER BY created_at DESC
         LIMIT ?2 OFFSET ?3`
      ).bind(searchPattern, limit, offset)
    : c.env.MASTER_DB.prepare(
        `SELECT id, email, full_name, role, COALESCE(api_role, 'user') AS api_role,
                COALESCE(wallet_balance, 0) AS wallet_balance,
                is_active, account_mode, allow_production_build, created_at
         FROM buyers
         ORDER BY created_at DESC
         LIMIT ?1 OFFSET ?2`
      ).bind(limit, offset);

  const countQuery = search
    ? c.env.MASTER_DB.prepare(`SELECT COUNT(*) AS cnt FROM buyers ${whereClause}`).bind(searchPattern)
    : c.env.MASTER_DB.prepare(`SELECT COUNT(*) AS cnt FROM buyers`);

  const [rows, totalRow] = await Promise.all([
    listQuery.all<{
      id: string;
      email: string;
      full_name: string;
      role: string;
      api_role: string;
      wallet_balance: number;
      is_active: number;
      account_mode: string;
      allow_production_build: number;
      created_at: string;
    }>(),
    countQuery.first<{ cnt: number }>(),
  ]);

  return c.json({
    ok: true,
    total: Number(totalRow?.cnt ?? 0),
    limit,
    offset,
    users: rows.results.map((u) => ({
      id: u.id,
      email: u.email,
      name: u.full_name,
      role: mapExternalUserRole(u.role, u.api_role),
      wallet_balance: Number(u.wallet_balance ?? 0),
      status: (u.is_active === 1 ? 'active' : 'banned') as ExternalUserStatus,
      account_mode: normalizeAccountMode(u.account_mode),
      allow_production_build: u.allow_production_build === 1,
      created_at: u.created_at,
    })),
  });
});

// POST /api/v1/admin/users/login — Verify user credentials & issue scoped session token
app.post('/api/v1/admin/users/login', async (c: AppContext) => {
  const auth = await authenticateExternalApiKey(c, 'users:read');
  if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

  const body = (await c.req.json().catch(() => ({}))) as {
    email?: string;
    password?: string;
  };
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!email || !password) {
    return c.json({ ok: false, error: 'Both email and password are required.' }, 400);
  }

  const buyer = await c.env.MASTER_DB.prepare(
    `SELECT id, email, full_name, role, password_hash, is_active,
            COALESCE(wallet_balance, 0) AS wallet_balance, account_mode, created_at
     FROM buyers
     WHERE LOWER(email) = ?1
     LIMIT 1`
  )
    .bind(email)
    .first<{
      id: string;
      email: string;
      full_name: string;
      role: string;
      password_hash: string;
      is_active: number;
      wallet_balance: number;
      account_mode: string;
      created_at: string;
    }>();

  if (!buyer || !buyer.password_hash) {
    return c.json({ ok: false, error: 'Invalid email or password.' }, 401);
  }
  if (buyer.is_active !== 1) {
    return c.json({ ok: false, error: 'User account is suspended.' }, 403);
  }

  const verified = await verifyPasswordSafe(password, buyer.password_hash);
  if (!verified) {
    return c.json({ ok: false, error: 'Invalid email or password.' }, 401);
  }

  const signingSecret = await resolveSessionSigningSecret(c.env);
  const role: 'buyer' | 'admin' = buyer.role === 'admin' ? 'admin' : 'buyer';
  const sessionToken = await createBuyerSessionToken(
    { id: buyer.id, email: buyer.email, role },
    signingSecret
  );

  return c.json({
    ok: true,
    session_token: sessionToken,
    token_type: 'Bearer',
    expires_in: 604800,
    user: {
      id: buyer.id,
      email: buyer.email,
      name: buyer.full_name,
      role,
      wallet_balance: Number(buyer.wallet_balance ?? 0),
      status: 'active',
      account_mode: normalizeAccountMode(buyer.account_mode),
      created_at: buyer.created_at,
    },
  });
});

// POST /api/v1/admin/users/:id/balance — Atomic credit/debit + wallet_transactions audit
app.post('/api/v1/admin/users/:id/balance', async (c: AppContext) => {
  const auth = await authenticateExternalApiKey(c, 'users:write');
  if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

  const userId = c.req.param('id').trim();
  const body = (await c.req.json().catch(() => ({}))) as {
    amount?: unknown;
    type?: unknown;
    reason?: unknown;
  };

  const txType: 'credit' | 'debit' | null =
    body.type === 'credit' || body.type === 'debit' ? body.type : null;
  if (!txType) {
    return c.json({ ok: false, error: 'type must be "credit" or "debit".' }, 400);
  }

  const rawAmount = typeof body.amount === 'number' ? body.amount : Number(body.amount);
  if (!Number.isFinite(rawAmount) || rawAmount <= 0 || rawAmount > 10_000_000) {
    return c.json({ ok: false, error: 'amount must be a positive number up to 10,000,000.' }, 400);
  }
  const amount = Math.round(rawAmount * 100) / 100;
  const reason =
    typeof body.reason === 'string' && body.reason.trim().length > 0
      ? body.reason.trim().slice(0, 240)
      : `Admin API ${txType}`;

  const ts = nowIso();
  const actor = `api_key:${auth.key.id}`;

  const updateRes =
    txType === 'credit'
      ? await c.env.MASTER_DB.prepare(
          `UPDATE buyers
           SET wallet_balance = ROUND(COALESCE(wallet_balance, 0) + ?1, 2),
               updated_at = ?2
           WHERE id = ?3`
        )
          .bind(amount, ts, userId)
          .run()
      : await c.env.MASTER_DB.prepare(
          `UPDATE buyers
           SET wallet_balance = ROUND(COALESCE(wallet_balance, 0) - ?1, 2),
               updated_at = ?2
           WHERE id = ?3 AND COALESCE(wallet_balance, 0) >= ?1`
        )
          .bind(amount, ts, userId)
          .run();

  if (!updateRes.meta?.changes) {
    const existing = await c.env.MASTER_DB.prepare(
      `SELECT id, COALESCE(wallet_balance, 0) AS wallet_balance FROM buyers WHERE id = ?1 LIMIT 1`
    )
      .bind(userId)
      .first<{ id: string; wallet_balance: number }>();
    if (!existing) {
      return c.json({ ok: false, error: 'User not found.' }, 404);
    }
    return c.json(
      {
        ok: false,
        error: 'Insufficient wallet balance for debit.',
        current_balance: Number(existing.wallet_balance ?? 0),
      },
      409
    );
  }

  const updated = await c.env.MASTER_DB.prepare(
    `SELECT id, email, full_name, COALESCE(wallet_balance, 0) AS wallet_balance
     FROM buyers WHERE id = ?1 LIMIT 1`
  )
    .bind(userId)
    .first<{ id: string; email: string; full_name: string; wallet_balance: number }>();

  const balanceAfter = Number(updated?.wallet_balance ?? 0);
  const txId = newId('wtx');

  await c.env.MASTER_DB.prepare(
    `INSERT INTO wallet_transactions (id, user_id, type, amount, balance_after, reason, actor, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
  )
    .bind(txId, userId, txType, amount, balanceAfter, reason, actor, ts)
    .run();

  await writeAdminAuditLog(c, {
    actor,
    action: txType === 'credit' ? 'wallet_credit' : 'wallet_debit',
    targetType: 'buyer',
    targetId: userId,
    targetLabel: updated?.email ?? userId,
    level: 'success',
    message: `External API ${txType}ed ${amount} (${reason}). Balance after: ${balanceAfter}.`,
    meta: { tx_id: txId, amount, type: txType, balance_after: balanceAfter, api_key: auth.key.key_prefix },
  });

  return c.json({
    ok: true,
    transaction: {
      id: txId,
      user_id: userId,
      type: txType,
      amount,
      balance_after: balanceAfter,
      reason,
      actor,
      created_at: ts,
    },
    wallet_balance: balanceAfter,
  });
});

// GET /api/v1/admin/products — List available websites, shops, and Telegram bots for external bots
app.get('/api/v1/admin/products', async (c: AppContext) => {
  const auth = await authenticateExternalApiKey(c, 'products:read');
  if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

  const onlyActive = c.req.query('active') === 'true' || c.req.query('active') === '1';
  const rows = await c.env.MASTER_DB.prepare(
    `SELECT id, slug, name, tier_name, price_bdt, renewal_bdt, domain_mode, capacity_weight,
            is_active, COALESCE(maintenance_mode, 0) AS maintenance_mode, demo_url, updated_at
     FROM catalog_projects
     ${onlyActive ? 'WHERE is_active = 1' : ''}
     ORDER BY is_active DESC, capacity_weight DESC, price_bdt DESC`
  ).all<{
    id: string;
    slug: string;
    name: string;
    tier_name: string;
    price_bdt: number;
    renewal_bdt: number;
    domain_mode: string;
    capacity_weight: number;
    is_active: number;
    maintenance_mode: number;
    demo_url: string | null;
    updated_at: string;
  }>();

  return c.json({
    ok: true,
    products: rows.results.map((p) => ({
      id: p.id,
      slug: p.slug,
      name: p.name,
      price: Number(p.price_bdt ?? 0),
      renewal_price: Number(p.renewal_bdt ?? 0),
      category: p.tier_name || 'Standard',
      domain_mode: p.domain_mode === 'free_subdomain' ? 'free_subdomain' : 'custom_domain',
      capacity_weight: Number(p.capacity_weight ?? 20),
      is_active: p.is_active === 1,
      maintenance_mode: p.maintenance_mode === 1,
      demo_url: p.demo_url ?? null,
    })),
  });
});

// POST /api/v1/admin/orders/purchase-for-user — Purchase & optionally auto-deploy a website/bot for any user
app.post('/api/v1/admin/orders/purchase-for-user', async (c: AppContext) => {
  const auth = await authenticateExternalApiKey(c, 'orders:write');
  if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

  const body = (await c.req.json().catch(() => ({}))) as {
    user_id?: unknown;
    product_id?: unknown;
    subdomain?: unknown;
    custom_domain?: unknown;
    billing_mode?: unknown;
    note?: unknown;
    auto_deploy?: unknown;
  };

  const userId = typeof body.user_id === 'string' ? body.user_id.trim() : '';
  const productId = typeof body.product_id === 'string' ? body.product_id.trim() : '';
  const billingMode: PurchaseForUserBillingMode | null =
    body.billing_mode === 'deduct_wallet' ||
    body.billing_mode === 'admin_comp' ||
    body.billing_mode === 'mark_paid'
      ? body.billing_mode
      : null;

  if (!userId || !productId) {
    return c.json({ ok: false, error: 'user_id and product_id are required.' }, 400);
  }
  if (!billingMode) {
    return c.json(
      { ok: false, error: 'billing_mode must be "deduct_wallet", "admin_comp", or "mark_paid".' },
      400
    );
  }

  const autoDeploy = body.auto_deploy !== false;
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 280) : '';
  const rawSubdomain = typeof body.subdomain === 'string' ? body.subdomain.trim() : '';
  const rawCustomDomain = typeof body.custom_domain === 'string' ? body.custom_domain.trim() : '';

  const [targetUser, product, protectedRoots, resellerPool, demoPool, anyCfAccount] =
    await Promise.all([
      c.env.MASTER_DB.prepare(
        `SELECT id, email, full_name, is_active, account_mode, allow_production_build,
                COALESCE(wallet_balance, 0) AS wallet_balance
         FROM buyers
         WHERE id = ?1
         LIMIT 1`
      )
        .bind(userId)
        .first<{
          id: string;
          email: string;
          full_name: string;
          is_active: number;
          account_mode: string | null;
          allow_production_build: number | null;
          wallet_balance: number;
        }>(),
      c.env.MASTER_DB.prepare(
        `SELECT id, slug, name, capacity_weight, domain_mode, price_bdt, billing_days,
                bundle_version, github_repo, github_workflow, github_ref, is_active
         FROM catalog_projects
         WHERE id = ?1 OR slug = ?1
         LIMIT 1`
      )
        .bind(productId)
        .first<{
          id: string;
          slug: string;
          name: string;
          capacity_weight: CapacityWeight;
          domain_mode: DomainMode;
          price_bdt: number;
          billing_days: number;
          bundle_version: string;
          github_repo: string;
          github_workflow: string;
          github_ref: string;
          is_active: number;
        }>(),
      getProtectedManagedRootNames(c.env),
      pickActiveManagedDomainForPurpose(c.env, 'reseller').catch(() => null),
      pickActiveManagedDomainForPurpose(c.env, 'demo').catch(() => null),
      autoDeploy
        ? c.env.MASTER_DB.prepare(
            `SELECT id FROM cf_accounts WHERE status IN ('active', 'full') LIMIT 1`
          )
            .first<{ id: string }>()
            .catch(() => null)
        : Promise.resolve({ id: 'skipped' }),
    ]);

  if (!targetUser) {
    return c.json({ ok: false, error: 'Target user_id not found.' }, 404);
  }
  if (!product) {
    return c.json({ ok: false, error: 'Target product_id not found.' }, 404);
  }
  if (autoDeploy && !anyCfAccount) {
    return c.json(
      {
        ok: false,
        error:
          'No active or Demo/Super Cloudflare account is available in CF Pool Manager. Add or activate an account first.',
      },
      503
    );
  }

  const targetAccountMode = normalizeAccountMode(targetUser.account_mode);
  const preferDemoSuperPool = billingMode === 'admin_comp' || targetAccountMode === 'demo';
  const activePool = preferDemoSuperPool ? demoPool || resellerPool : resellerPool || demoPool;
  const managedRoot = activePool?.domain_name || DEFAULT_MANAGED_ROOT_DOMAIN;

  let assignedDomain = '';
  let resolvedDomainMode: DomainMode = 'free_subdomain';

  if (rawCustomDomain) {
    const domCheck = normalizeDomain(rawCustomDomain);
    if (!domCheck.valid) {
      return c.json({ ok: false, error: domCheck.error ?? 'Invalid custom_domain.' }, 400);
    }
    const rootGuard = validateHostAgainstProtectedRoots(domCheck.normalized, protectedRoots);
    if (!rootGuard.valid) {
      return c.json({ ok: false, error: rootGuard.error ?? ROOT_DOMAIN_BLOCKED_ERROR }, 400);
    }
    assignedDomain = rootGuard.normalized;
    resolvedDomainMode = 'custom_domain';
  } else if (rawSubdomain) {
    const stripped = rawSubdomain
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '')
      .trim();
    const candidate = stripped.includes('.')
      ? stripped
      : (() => {
          const check = normalizeCustomSubdomainLabel(stripped);
          return check.valid ? `${check.label}.${managedRoot}` : '';
        })();
    if (!candidate) {
      return c.json({ ok: false, error: 'Invalid subdomain prefix.' }, 400);
    }
    const rootGuard = validateHostAgainstProtectedRoots(candidate, protectedRoots);
    if (!rootGuard.valid) {
      return c.json({ ok: false, error: rootGuard.error ?? ROOT_DOMAIN_BLOCKED_ERROR }, 400);
    }
    assignedDomain = rootGuard.normalized;
    resolvedDomainMode = 'free_subdomain';
  } else {
    const randSuffix = generateSubdomainLabel(product.slug || 'site');
    assignedDomain = `${randSuffix}.${managedRoot}`;
    resolvedDomainMode = 'free_subdomain';
  }

  // Fast pre-check before touching wallet or order rows when auto_deploy requires GitHub Actions dispatch
  if (autoDeploy && resolvedDomainMode === 'free_subdomain' && (!product.github_repo || !product.github_repo.trim())) {
    return c.json(
      {
        ok: false,
        error: `Cannot auto-deploy "${product.name}": product has no GitHub repository (github_repo) configured.`,
      },
      400
    );
  }

  // Prevent duplicate active domain collision
  const dupDomain = await c.env.MASTER_DB.prepare(
    `SELECT id FROM deployments WHERE domain_normalized = ?1 LIMIT 1`
  )
    .bind(assignedDomain)
    .first<{ id: string }>();
  if (dupDomain) {
    return c.json(
      { ok: false, error: `Domain "${assignedDomain}" is already assigned to another order.` },
      409
    );
  }

  const ts = nowIso();
  const actor = `api_key:${auth.key.id}`;
  const orderId = newId('dep');
  const r2Prefix = makeR2Prefix(orderId);
  const priceBdt = Math.max(0, Math.round(Number(product.price_bdt ?? 0)));
  const billedAmountBdt = billingMode === 'admin_comp' ? 0 : priceBdt;

  let walletDeducted = false;
  let walletBalanceAfter = Number(targetUser.wallet_balance ?? 0);
  let walletTxId: string | null = null;

  if (billingMode === 'deduct_wallet' && priceBdt > 0) {
    const debitRes = await c.env.MASTER_DB.prepare(
      `UPDATE buyers
       SET wallet_balance = ROUND(COALESCE(wallet_balance, 0) - ?1, 2),
           updated_at = ?2
       WHERE id = ?3 AND COALESCE(wallet_balance, 0) >= ?1`
    )
      .bind(priceBdt, ts, targetUser.id)
      .run();

    if (!debitRes.meta?.changes) {
      return c.json(
        {
          ok: false,
          error: `Insufficient wallet balance. Required: ${priceBdt}, available: ${walletBalanceAfter}.`,
          required_amount: priceBdt,
          current_balance: walletBalanceAfter,
        },
        409
      );
    }

    walletDeducted = true;
    const balRow = await c.env.MASTER_DB.prepare(
      `SELECT COALESCE(wallet_balance, 0) AS wallet_balance FROM buyers WHERE id = ?1 LIMIT 1`
    )
      .bind(targetUser.id)
      .first<{ wallet_balance: number }>();
    walletBalanceAfter = Number(balRow?.wallet_balance ?? 0);

    walletTxId = newId('wtx');
    const debitReason =
      note || `Purchased ${product.name} (${assignedDomain}) via External Admin API`;
    await c.env.MASTER_DB.prepare(
      `INSERT INTO wallet_transactions (id, user_id, type, amount, balance_after, reason, actor, created_at)
       VALUES (?1, ?2, 'debit', ?3, ?4, ?5, ?6, ?7)`
    )
      .bind(walletTxId, targetUser.id, priceBdt, walletBalanceAfter, debitReason, actor, ts)
      .run();
  }

  const refundWalletOnRollback = async (refundReason?: string) => {
    if (!walletDeducted || priceBdt <= 0) return;
    const refundTs = nowIso();
    await c.env.MASTER_DB.prepare(
      `UPDATE buyers
       SET wallet_balance = ROUND(COALESCE(wallet_balance, 0) + ?1, 2),
           updated_at = ?2
       WHERE id = ?3`
    )
      .bind(priceBdt, refundTs, targetUser.id)
      .run()
      .catch(() => {});

    if (refundReason) {
      const refundedRow = await c.env.MASTER_DB.prepare(
        `SELECT COALESCE(wallet_balance, 0) AS wallet_balance FROM buyers WHERE id = ?1 LIMIT 1`
      )
        .bind(targetUser.id)
        .first<{ wallet_balance: number }>()
        .catch(() => null);
      const refundBal = Number(refundedRow?.wallet_balance ?? walletBalanceAfter + priceBdt);
      await c.env.MASTER_DB.prepare(
        `INSERT INTO wallet_transactions (id, user_id, type, amount, balance_after, reason, actor, created_at)
         VALUES (?1, ?2, 'credit', ?3, ?4, ?5, ?6, ?7)`
      )
        .bind(
          newId('wtx'),
          targetUser.id,
          priceBdt,
          refundBal,
          refundReason.slice(0, 280),
          actor,
          refundTs
        )
        .run()
        .catch(() => {});
    } else if (walletTxId) {
      await c.env.MASTER_DB.prepare(`DELETE FROM wallet_transactions WHERE id = ?1`)
        .bind(walletTxId)
        .run()
        .catch(() => {});
    }
  };

  const syntheticTrxId = `API_${billingMode.toUpperCase()}_${orderId.slice(-8).toUpperCase()}`;

  try {
    await c.env.MASTER_DB.prepare(
      `INSERT INTO deployments (
         id, buyer_id, project_id, cf_account_id, domain, domain_normalized, domain_mode,
         buyer_domain, workers_dev, is_preview_subdomain,
         capacity_weight, r2_prefix, amount_bdt,
         payment_provider, payment_trx_id, payment_verified_at, payment_verified_by,
         status, created_at, updated_at
       ) VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7, 1, ?8, ?9, ?10, ?11, 'manual', ?12, ?13, ?14, ?15, ?13, ?13)`
    )
      .bind(
        orderId,
        targetUser.id,
        product.id,
        assignedDomain,
        assignedDomain,
        resolvedDomainMode,
        resolvedDomainMode === 'custom_domain' ? assignedDomain : null,
        resolvedDomainMode === 'free_subdomain' ? 1 : 0,
        product.capacity_weight,
        r2Prefix,
        billedAmountBdt,
        syntheticTrxId,
        ts,
        actor,
        autoDeploy ? 'provisioning' : 'awaiting_ns'
      )
      .run();
  } catch (insertErr) {
    await refundWalletOnRollback();
    const errMsg = insertErr instanceof Error ? insertErr.message : 'Failed to create order.';
    return c.json({ ok: false, error: errMsg }, 500);
  }

  if (autoDeploy) {
    const provisionTask = (async () => {
      try {
        await writeLog(
          c,
          orderId,
          'success',
          'order',
          `Order queued via External Admin API (${billingMode}) for ${targetUser.email} on ${assignedDomain}.${note ? ` Note: ${note}` : ''}`,
          {
            billing_mode: billingMode,
            amount_bdt: billedAmountBdt,
            wallet_tx_id: walletTxId,
            auto_deploy: true,
            api_key: auth.key.key_prefix,
            note: note || undefined,
          }
        );

        const alloc = await allocateBestFitAndCreateZone(
          c,
          {
            id: orderId,
            domain_normalized: assignedDomain,
            domain_mode: resolvedDomainMode,
            capacity_weight: product.capacity_weight,
            payment_trx_id: syntheticTrxId,
            billing_days: Math.max(7, Number(product.billing_days) || 30),
            bundle_version: product.bundle_version || '1.0.0',
          },
          actor,
          `External API Auto-Deploy (${billingMode})`,
          {
            allowDemoPool: true,
            preferDemoPool: preferDemoSuperPool,
            bypassQuota: true,
            strictDispatch: true,
            skipManagedDomainPurposeCheck: true,
            exactSubdomainFqdn: rawSubdomain ? assignedDomain : null,
          }
        );

        if (!alloc.ok) {
          await c.env.MASTER_DB.prepare(
            `UPDATE deployments
             SET status = 'failed',
                 last_error = ?1,
                 updated_at = ?2
             WHERE id = ?3`
          )
            .bind(alloc.error.slice(0, 500), nowIso(), orderId)
            .run()
            .catch(() => {});

          await refundWalletOnRollback(
            `Auto-refund for failed provisioning (${orderId}): ${alloc.error}`
          );

          await writeLog(c, orderId, 'error', 'allocation', alloc.error).catch(() => {});

          await writeAdminAuditLog(c, {
            actor,
            action: 'api_purchase_for_user_failed',
            targetType: 'deployment',
            targetId: orderId,
            targetLabel: `${assignedDomain} (${targetUser.email})`,
            level: 'error',
            message: `Background auto-deploy failed for "${product.name}": ${alloc.error}`,
            meta: {
              user_id: targetUser.id,
              product_id: product.id,
              assigned_domain: assignedDomain,
              billing_mode: billingMode,
              wallet_refunded: walletDeducted,
            },
          });

          dispatchOutgoingAdminAlert(c, {
            event: 'order.failed',
            title: 'API Order Provisioning Failed',
            message: `Order ${orderId} (${assignedDomain}) failed: ${alloc.error}`,
            details: {
              order_id: orderId,
              user_id: targetUser.id,
              product_id: product.id,
              domain: assignedDomain,
              billing_mode: billingMode,
              error: alloc.error,
            },
          });
          return;
        }

        await writeAdminAuditLog(c, {
          actor,
          action: 'api_purchase_for_user',
          targetType: 'deployment',
          targetId: orderId,
          targetLabel: `${assignedDomain} (${targetUser.email})`,
          level: 'success',
          message: `Provisioned "${product.name}" for ${targetUser.email} on ${alloc.cf_account_label} [${alloc.cf_account_purpose}] (${billingMode}, auto_deploy=true).`,
          meta: {
            user_id: targetUser.id,
            product_id: product.id,
            assigned_domain: assignedDomain,
            cf_account_label: alloc.cf_account_label,
            cf_account_purpose: alloc.cf_account_purpose,
            billing_mode: billingMode,
            amount_charged: billedAmountBdt,
            note: note || null,
          },
        });

        dispatchOutgoingAdminAlert(c, {
          event: 'order.created',
          title: 'API Order Provisioned',
          message: `Order ${orderId} created for ${targetUser.email} — ${product.name} (${assignedDomain}) [${billingMode}, ${billedAmountBdt} BDT].`,
          details: {
            order_id: orderId,
            user_id: targetUser.id,
            product_id: product.id,
            domain: assignedDomain,
            cf_account_label: alloc.cf_account_label,
            billing_mode: billingMode,
            amount_bdt: billedAmountBdt,
          },
        });
      } catch (bgErr) {
        const bgMsg = bgErr instanceof Error ? bgErr.message : 'Background provisioning error.';
        await c.env.MASTER_DB.prepare(
          `UPDATE deployments SET status = 'failed', last_error = ?1, updated_at = ?2 WHERE id = ?3`
        )
          .bind(bgMsg.slice(0, 500), nowIso(), orderId)
          .run()
          .catch(() => {});
        await refundWalletOnRollback(`Auto-refund for failed provisioning (${orderId}): ${bgMsg}`);
        console.warn(`[api-purchase-auto-deploy] ${orderId} async provisioning error:`, bgMsg);
      }
    })();

    try {
      c.executionCtx?.waitUntil(provisionTask);
    } catch {
      void provisionTask;
    }

    return c.json(
      {
        ok: true,
        order_id: orderId,
        deployment_job_id: orderId,
        status: 'queued',
        assigned_domain: assignedDomain,
        domain_mode: resolvedDomainMode,
        billing_mode: billingMode,
        amount_charged: billedAmountBdt,
        wallet_transaction_id: walletTxId,
        wallet_balance_after: walletBalanceAfter,
        auto_deploy: true,
        message: `Order ${orderId} created and queued for automated provisioning on ${assignedDomain}.`,
      },
      202
    );
  }

  await writeLog(
    c,
    orderId,
    'success',
    'order',
    `Order created via External Admin API (${billingMode}) for ${targetUser.email} on ${assignedDomain}.${note ? ` Note: ${note}` : ''}`,
    {
      billing_mode: billingMode,
      amount_bdt: billedAmountBdt,
      wallet_tx_id: walletTxId,
      auto_deploy: false,
      api_key: auth.key.key_prefix,
      note: note || undefined,
    }
  );

  await writeAdminAuditLog(c, {
    actor,
    action: 'api_purchase_for_user',
    targetType: 'deployment',
    targetId: orderId,
    targetLabel: `${assignedDomain} (${targetUser.email})`,
    level: 'success',
    message: `Provisioned "${product.name}" for ${targetUser.email} (${billingMode}, auto_deploy=false).`,
    meta: {
      user_id: targetUser.id,
      product_id: product.id,
      assigned_domain: assignedDomain,
      billing_mode: billingMode,
      amount_charged: billedAmountBdt,
      note: note || null,
    },
  });

  dispatchOutgoingAdminAlert(c, {
    event: 'order.created',
    title: 'API Order Provisioned',
    message: `Order ${orderId} created for ${targetUser.email} — ${product.name} (${assignedDomain}) [${billingMode}, ${billedAmountBdt} BDT].`,
    details: {
      order_id: orderId,
      user_id: targetUser.id,
      product_id: product.id,
      domain: assignedDomain,
      billing_mode: billingMode,
      amount_bdt: billedAmountBdt,
    },
  });

  return c.json(
    {
      ok: true,
      order_id: orderId,
      deployment_job_id: orderId,
      status: 'awaiting_ns',
      assigned_domain: assignedDomain,
      domain_mode: resolvedDomainMode,
      billing_mode: billingMode,
      amount_charged: billedAmountBdt,
      wallet_transaction_id: walletTxId,
      wallet_balance_after: walletBalanceAfter,
      auto_deploy: false,
      message: `Order ${orderId} created for ${targetUser.email} on ${assignedDomain}.`,
    },
    201
  );
});

// GET /api/v1/admin/demos — List active demo builds
app.get('/api/v1/admin/demos', async (c: AppContext) => {
  const auth = await authenticateExternalApiKey(c, 'demos:read');
  if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

  const rows = await c.env.MASTER_DB.prepare(
    `SELECT dd.id, dd.project_id, p.slug AS project_slug, p.name AS project_name,
            dd.branded_subdomain, dd.custom_domain, dd.workers_dev_url, p.demo_url,
            dd.status, dd.subdomain_dns_status, dd.github_run_url, dd.last_error, dd.updated_at
     FROM demo_deployments dd
     LEFT JOIN catalog_projects p ON p.id = dd.project_id
     ORDER BY dd.updated_at DESC`
  ).all<{
    id: string;
    project_id: string;
    project_slug: string | null;
    project_name: string | null;
    branded_subdomain: string | null;
    custom_domain: string | null;
    workers_dev_url: string | null;
    demo_url: string | null;
    status: string;
    subdomain_dns_status: string | null;
    github_run_url: string | null;
    last_error: string | null;
    updated_at: string;
  }>();

  return c.json({
    ok: true,
    demos: rows.results.map((d) => ({
      id: d.id,
      project_id: d.project_id,
      project_slug: d.project_slug ?? '',
      project_name: d.project_name ?? '',
      subdomain: d.branded_subdomain || d.custom_domain || null,
      demo_url: d.branded_subdomain
        ? `https://${d.branded_subdomain}`
        : d.demo_url || d.workers_dev_url || null,
      status: mapExternalDemoStatus({
        status: d.status,
        github_run_url: d.github_run_url,
        updated_at: d.updated_at,
      }),
      dns_status: d.subdomain_dns_status ?? null,
      github_run_url: d.github_run_url ?? null,
      last_error: d.last_error ?? null,
      last_deployed_at: d.updated_at,
    })),
  });
});

// POST /api/v1/admin/demos/:id/redeploy — Non-blocking re-deploy/update (returns 202 Accepted)
app.post('/api/v1/admin/demos/:id/redeploy', async (c: AppContext) => {
  const auth = await authenticateExternalApiKey(c, 'demos:write');
  if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

  const targetId = c.req.param('id').trim();
  const body = (await c.req.json().catch(() => ({}))) as {
    ref?: unknown;
    branch?: unknown;
    env?: unknown;
    config?: unknown;
  };

  const rawRef =
    typeof body.ref === 'string' && body.ref.trim()
      ? body.ref.trim()
      : typeof body.branch === 'string' && body.branch.trim()
        ? body.branch.trim()
        : null;
  if (rawRef && !/^[a-zA-Z0-9._/-]{1,80}$/.test(rawRef)) {
    return c.json({ ok: false, error: 'Invalid git ref/branch format.' }, 400);
  }

  const demoRow = await c.env.MASTER_DB.prepare(
    `SELECT dd.id, dd.project_id, dd.cf_account_id, dd.client_d1_id, dd.branded_subdomain,
            dd.custom_domain, dd.managed_domain_id,
            p.slug AS project_slug, p.name AS project_name, p.github_repo, p.github_workflow, p.github_ref
     FROM demo_deployments dd
     INNER JOIN catalog_projects p ON p.id = dd.project_id
     WHERE dd.id = ?1 OR dd.project_id = ?1 OR p.slug = ?1
     ORDER BY dd.updated_at DESC
     LIMIT 1`
  )
    .bind(targetId)
    .first<{
      id: string;
      project_id: string;
      cf_account_id: string | null;
      client_d1_id: string | null;
      branded_subdomain: string | null;
      custom_domain: string | null;
      managed_domain_id: string | null;
      project_slug: string;
      project_name: string;
      github_repo: string;
      github_workflow: string;
      github_ref: string;
    }>();

  if (!demoRow) {
    return c.json({ ok: false, error: 'Demo build not found.' }, 404);
  }
  if (!demoRow.github_repo?.trim()) {
    return c.json({ ok: false, error: 'Demo project has no GitHub repository configured.' }, 400);
  }

  const [demoAccount, settingsMap] = await Promise.all([
    c.env.MASTER_DB.prepare(
      `SELECT * FROM cf_accounts
       WHERE (id = ?1 OR COALESCE(purpose, 'production') = 'demo')
         AND status IN ('active', 'full')
       ORDER BY CASE WHEN id = ?1 THEN 0 ELSE 1 END ASC, updated_at DESC
       LIMIT 1`
    )
      .bind(demoRow.cf_account_id ?? '')
      .first<CfAccountRecord>(),
    readSettingsMap(c.env.MASTER_DB),
  ]);

  if (!demoAccount || !demoAccount.cf_account_id?.trim() || !demoAccount.api_token_enc?.trim()) {
    return c.json({ ok: false, error: 'Dedicated Demo Cloudflare account credentials are not configured.' }, 400);
  }

  const githubToken = await resolveGithubDispatchToken(c.env, settingsMap);
  if (!githubToken) {
    return c.json({ ok: false, error: 'GitHub Dispatch Token is not configured in Admin Settings.' }, 400);
  }

  let rawCfToken: string;
  try {
    const encSecret = await resolveEncryptionSecret(c.env);
    rawCfToken = (await decryptToken(demoAccount.api_token_enc.trim(), encSecret)).trim();
  } catch {
    return c.json({ ok: false, error: 'Failed to decrypt Demo Cloudflare API token.' }, 500);
  }

  const jobToken = generateJobToken(32);
  const jobTokenHash = await sha256Hex(jobToken);
  const tokenExpiresAt = addHoursIso(2);
  const ts = nowIso();
  const branchRef = rawRef || demoRow.github_ref || 'main';
  const workflowFile =
    demoRow.github_workflow?.trim() || settingsMap.github_default_workflow || 'provision.yml';
  const callbackOrigin = await resolveRequestOrigin(c, settingsMap);
  const customHost = demoRow.branded_subdomain || demoRow.custom_domain || null;

  await c.env.MASTER_DB.prepare(
    `UPDATE demo_deployments
     SET status = 'provisioning',
         job_token_hash = ?1,
         job_token_expires = ?2,
         job_token_used_at = NULL,
         last_error = NULL,
         updated_at = ?3
     WHERE id = ?4`
  )
    .bind(jobTokenHash, tokenExpiresAt, ts, demoRow.id)
    .run();

  const dispatchStartedMs = Date.now();
  const dispatchPromise = (async () => {
    try {
      await triggerProvisionWorkflow({
        githubToken,
        repo: demoRow.github_repo.trim(),
        workflowFile,
        ref: branchRef,
        deploymentId: demoRow.id,
        jobToken,
        callbackUrl: callbackOrigin,
        cloudflareApiToken: rawCfToken,
        cloudflareAccountId: demoAccount.cf_account_id.trim(),
        d1DatabaseId: demoRow.client_d1_id ?? null,
        customDomain: customHost,
        zoneName: customHost && isNativeCustomDomainHost(customHost) ? 'jahid.host' : null,
      });
      await syncDemoDeploymentFromGithubOrFallback(c.env, demoRow.id, {
        dispatchedAfterMs: dispatchStartedMs,
        pollUntilComplete: true,
      }).catch(() => {});
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Workflow dispatch failed.';
      await c.env.MASTER_DB.prepare(
        `UPDATE demo_deployments SET status = 'failed', last_error = ?1, updated_at = ?2 WHERE id = ?3`
      )
        .bind(errMsg.slice(0, 500), nowIso(), demoRow.id)
        .run()
        .catch(() => {});
    }
  })();

  try {
    c.executionCtx?.waitUntil(dispatchPromise);
  } catch {
    void dispatchPromise;
  }

  await writeAdminAuditLog(c, {
    actor: `api_key:${auth.key.id}`,
    action: 'api_demo_redeploy',
    targetType: 'demo',
    targetId: demoRow.id,
    targetLabel: customHost ?? demoRow.project_slug,
    level: 'info',
    message: `Queued non-blocking redeploy for demo "${demoRow.project_name}" on ref "${branchRef}".`,
    meta: { ref: branchRef, has_env_override: Boolean(body.env || body.config) },
  });

  return c.json(
    {
      ok: true,
      job_id: demoRow.id,
      demo_id: demoRow.id,
      project_slug: demoRow.project_slug,
      subdomain: customHost,
      ref: branchRef,
      status: 'queued',
      status_url: `/api/v1/admin/demos/${demoRow.id}/status`,
      message: `Redeploy queued for ${demoRow.project_slug} (${branchRef}).`,
    },
    202
  );
});

// GET /api/v1/admin/demos/:id/status — Live deployment status
app.get('/api/v1/admin/demos/:id/status', async (c: AppContext) => {
  const auth = await authenticateExternalApiKey(c, 'demos:read');
  if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

  const targetId = c.req.param('id').trim();
  const row = await c.env.MASTER_DB.prepare(
    `SELECT dd.id, dd.project_id, p.slug AS project_slug, p.name AS project_name,
            dd.branded_subdomain, dd.custom_domain, dd.workers_dev_url, p.demo_url,
            dd.status, dd.subdomain_dns_status, dd.github_run_url, dd.last_error, dd.updated_at
     FROM demo_deployments dd
     LEFT JOIN catalog_projects p ON p.id = dd.project_id
     WHERE dd.id = ?1 OR dd.project_id = ?1 OR p.slug = ?1
     ORDER BY dd.updated_at DESC
     LIMIT 1`
  )
    .bind(targetId)
    .first<{
      id: string;
      project_id: string;
      project_slug: string | null;
      project_name: string | null;
      branded_subdomain: string | null;
      custom_domain: string | null;
      workers_dev_url: string | null;
      demo_url: string | null;
      status: string;
      subdomain_dns_status: string | null;
      github_run_url: string | null;
      last_error: string | null;
      updated_at: string;
    }>();

  if (!row) {
    return c.json({ ok: false, error: 'Demo build not found.' }, 404);
  }

  return c.json({
    ok: true,
    job_id: row.id,
    id: row.id,
    project_id: row.project_id,
    project_slug: row.project_slug ?? '',
    subdomain: row.branded_subdomain || row.custom_domain || null,
    demo_url: row.branded_subdomain
      ? `https://${row.branded_subdomain}`
      : row.demo_url || row.workers_dev_url || null,
    status: mapExternalDemoStatus({
      status: row.status,
      github_run_url: row.github_run_url,
      updated_at: row.updated_at,
    }),
    dns_status: row.subdomain_dns_status ?? null,
    github_run_url: row.github_run_url ?? null,
    last_error: row.last_error ?? null,
    last_deployed_at: row.updated_at,
  });
});

// GET /api/v1/plugins/catalog — Public ZxStudio built-in & D1-backed plugin manifest catalog
app.get('/api/v1/plugins/catalog', async (c: AppContext) => {
  const { items } = await buildBuiltInPluginCatalog(c);
  const querySlug = (c.req.query('slug') ?? c.req.query('id') ?? '').trim();

  if (querySlug) {
    const match = findCatalogPluginByIdentifier(items, querySlug);
    if (!match) {
      return c.json({ ok: false, error: `Plugin "${querySlug}" not found in catalog.` }, 404);
    }
    c.header('Cache-Control', PUBLIC_EDGE_CACHE_CONTROL);
    return c.json({ ok: true, ...match });
  }

  c.header('Cache-Control', PUBLIC_EDGE_CACHE_CONTROL);
  return c.json({
    ok: true,
    total: items.length,
    source: 'zxstudio-d1-catalog',
    plugins: items,
  });
});

// GET /api/v1/plugins/catalog/:slug — Single built-in ZxStudio plugin JSON manifest
app.get('/api/v1/plugins/catalog/:slug', async (c: AppContext) => {
  const rawSlug = c.req.param('slug').trim();
  const { items } = await buildBuiltInPluginCatalog(c);
  const match = findCatalogPluginByIdentifier(items, rawSlug);
  if (!match) {
    return c.json({ ok: false, error: `Plugin "${rawSlug}" not found in catalog.` }, 404);
  }
  c.header('Cache-Control', PUBLIC_EDGE_CACHE_CONTROL);
  return c.json({ ok: true, ...match });
});

// POST /api/v1/admin/plugins/install — Install built-in slug, jahid.one URL, or external HTTPS JSON manifest
app.post('/api/v1/admin/plugins/install', async (c: AppContext) => {
  const auth = await authenticateExternalApiKey(c, 'plugins:write');
  if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

  const body = (await c.req.json().catch(() => ({}))) as {
    url?: unknown;
    slug?: unknown;
    id?: unknown;
  };
  const url = typeof body.url === 'string' ? body.url : '';
  const slug =
    typeof body.slug === 'string'
      ? body.slug
      : typeof body.id === 'string'
        ? body.id
        : '';

  const result = await installPluginHelper(c, { url, slug }, `api_key:${auth.key.id}`);
  if (!result.ok) {
    return c.json({ ok: false, error: result.error }, result.status);
  }
  return c.json({ ok: true, plugin: result.plugin }, result.created ? 201 : 200);
});

// GET /api/v1/admin/plugins — List installed plugins/templates
app.get('/api/v1/admin/plugins', async (c: AppContext) => {
  const auth = await authenticateExternalApiKey(c, 'plugins:read');
  if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

  const rows = await c.env.MASTER_DB.prepare(
    `SELECT id, name, version, source_url, manifest_json, is_enabled, installed_at
     FROM installed_plugins
     ORDER BY installed_at DESC`
  ).all<{
    id: string;
    name: string;
    version: string;
    source_url: string;
    manifest_json: string;
    is_enabled: number;
    installed_at: string;
  }>();

  return c.json({
    ok: true,
    plugins: rows.results.map(mapPluginRow),
  });
});

// DELETE /api/v1/admin/plugins/:id — Uninstall or disable a plugin cleanly
app.delete('/api/v1/admin/plugins/:id', async (c: AppContext) => {
  const auth = await authenticateExternalApiKey(c, 'plugins:write');
  if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

  const id = c.req.param('id').trim();
  const disableOnly = c.req.query('mode') === 'disable';
  const existing = await c.env.MASTER_DB.prepare(
    `SELECT id, name, version FROM installed_plugins WHERE id = ?1 LIMIT 1`
  )
    .bind(id)
    .first<{ id: string; name: string; version: string }>();
  if (!existing) {
    return c.json({ ok: false, error: 'Plugin not found.' }, 404);
  }

  if (disableOnly) {
    await c.env.MASTER_DB.prepare(`UPDATE installed_plugins SET is_enabled = 0 WHERE id = ?1`)
      .bind(id)
      .run();
  } else {
    await c.env.MASTER_DB.prepare(`DELETE FROM installed_plugins WHERE id = ?1`).bind(id).run();
  }

  await writeAdminAuditLog(c, {
    actor: `api_key:${auth.key.id}`,
    action: disableOnly ? 'plugin_disabled' : 'plugin_uninstalled',
    targetType: 'plugin',
    targetId: id,
    targetLabel: `${existing.name}@${existing.version}`,
    level: 'info',
    message: `${disableOnly ? 'Disabled' : 'Uninstalled'} plugin "${existing.name}" v${existing.version} via External Admin API.`,
  });

  return c.json({
    ok: true,
    id,
    status: disableOnly ? 'disabled' : 'uninstalled',
  });
});

// ---------------------------------------------------------------------------
// External Admin API Extensions: Orders, Live Stats, User Admin, Coupons & Products
// ---------------------------------------------------------------------------

const VALID_DEPLOYMENT_STATUSES = new Set<string>([
  'awaiting_payment',
  'payment_submitted',
  'awaiting_ns',
  'provisioning',
  'updating',
  'live',
  'suspended',
  'suspended_expired',
  'failed',
  'cancelled_ns_expired',
]);

// GET /api/v1/admin/orders?status=&user_id=&limit=50&offset=0
app.get('/api/v1/admin/orders', async (c: AppContext) => {
  const auth = await authenticateExternalApiKey(c, ['orders:read', 'orders:write']);
  if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

  const statusParam = (c.req.query('status') ?? '').trim().toLowerCase();
  const userIdParam = (c.req.query('user_id') ?? '').trim();
  const rawLimit = Number(c.req.query('limit') ?? 50);
  const rawOffset = Number(c.req.query('offset') ?? 0);
  const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 50;
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;

  if (statusParam && !VALID_DEPLOYMENT_STATUSES.has(statusParam)) {
    return c.json({ ok: false, error: `Invalid status filter "${statusParam}".` }, 400);
  }

  const conditions: string[] = [];
  const binds: unknown[] = [];
  if (statusParam) {
    binds.push(statusParam);
    conditions.push(`status = ?${binds.length}`);
  }
  if (userIdParam) {
    binds.push(userIdParam);
    conditions.push(`buyer_id = ?${binds.length}`);
  }
  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const limitIdx = binds.length + 1;
  const offsetIdx = binds.length + 2;

  const listStmt = c.env.MASTER_DB.prepare(
    `SELECT id, buyer_id, project_id, domain, domain_mode, buyer_domain, branded_subdomain,
            status, expires_at, created_at
     FROM deployments
     ${whereSql}
     ORDER BY created_at DESC
     LIMIT ?${limitIdx} OFFSET ?${offsetIdx}`
  ).bind(...binds, limit, offset);

  const countStmt =
    binds.length > 0
      ? c.env.MASTER_DB.prepare(`SELECT COUNT(*) AS cnt FROM deployments ${whereSql}`).bind(...binds)
      : c.env.MASTER_DB.prepare(`SELECT COUNT(*) AS cnt FROM deployments`);

  const [rows, totalRow] = await Promise.all([
    listStmt.all<{
      id: string;
      buyer_id: string;
      project_id: string;
      domain: string;
      domain_mode: string | null;
      buyer_domain: string | null;
      branded_subdomain: string | null;
      status: DeploymentStatus;
      expires_at: string | null;
      created_at: string;
    }>(),
    countStmt.first<{ cnt: number }>(),
  ]);

  return c.json({
    ok: true,
    total: Number(totalRow?.cnt ?? 0),
    limit,
    offset,
    orders: rows.results.map((o) => ({
      id: o.id,
      user_id: o.buyer_id,
      product_id: o.project_id,
      subdomain:
        o.branded_subdomain || (o.domain_mode === 'free_subdomain' ? o.domain : null),
      custom_domain:
        o.buyer_domain || (o.domain_mode === 'custom_domain' ? o.domain : null),
      status: o.status,
      expires_at: o.expires_at ?? null,
      created_at: o.created_at,
    })),
  });
});

// POST /api/v1/admin/orders/:id/action — suspend | resume | renew | delete | update_domain | redeploy
app.post('/api/v1/admin/orders/:id/action', async (c: AppContext) => {
  const auth = await authenticateExternalApiKey(c, 'orders:write');
  if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

  const orderId = c.req.param('id').trim();
  const body = (await c.req.json().catch(() => ({}))) as {
    action?: unknown;
    days?: unknown;
    custom_domain?: unknown;
    ref?: unknown;
    branch?: unknown;
    release_tag?: unknown;
  };

  const action: ExternalOrderActionType | null =
    body.action === 'suspend' ||
    body.action === 'resume' ||
    body.action === 'renew' ||
    body.action === 'delete' ||
    body.action === 'update_domain' ||
    body.action === 'redeploy'
      ? body.action
      : null;

  if (!action) {
    return c.json(
      {
        ok: false,
        error:
          'action must be one of "suspend", "resume", "renew", "delete", "update_domain", or "redeploy".',
      },
      400
    );
  }

  const actor = `api_key:${auth.key.id}`;

  if (action === 'redeploy') {
    const refInput =
      typeof body.ref === 'string' && body.ref.trim()
        ? body.ref.trim()
        : typeof body.branch === 'string' && body.branch.trim()
          ? body.branch.trim()
          : null;
    const releaseTagInput =
      typeof body.release_tag === 'string' && body.release_tag.trim()
        ? body.release_tag.trim()
        : null;

    const redeployRes = await queueDeploymentRedeploy(c, orderId, {
      actor,
      reason: 'Async redeploy via External Admin API (D1 preserved)',
      ref: refInput,
      releaseTag: releaseTagInput,
      auditAction: 'api_order_redeploy',
    });

    if (!redeployRes.ok) {
      return c.json({ ok: false, error: redeployRes.error }, redeployRes.statusCode);
    }

    return c.json(
      {
        ok: true,
        order_id: redeployRes.order_id,
        id: redeployRes.order_id,
        action,
        deployment_id: redeployRes.order_id,
        worker_name: redeployRes.worker_name,
        github_repo: redeployRes.github_repo,
        d1_database_id: redeployRes.d1_database_id,
        status: redeployRes.status,
        job_id: redeployRes.job_id,
        ref: redeployRes.ref,
      },
      202
    );
  }

  const order = await c.env.MASTER_DB.prepare(
    `SELECT id, buyer_id, project_id, cf_account_id, capacity_weight, domain, domain_normalized,
            domain_mode, buyer_domain, branded_subdomain, status, expires_at, created_at
     FROM deployments
     WHERE id = ?1
     LIMIT 1`
  )
    .bind(orderId)
    .first<{
      id: string;
      buyer_id: string;
      project_id: string;
      cf_account_id: string | null;
      capacity_weight: number;
      domain: string;
      domain_normalized: string;
      domain_mode: string | null;
      buyer_domain: string | null;
      branded_subdomain: string | null;
      status: DeploymentStatus;
      expires_at: string | null;
      created_at: string;
    }>();

  if (!order) {
    return c.json({ ok: false, error: 'Order not found.' }, 404);
  }

  const ts = nowIso();

  if (action === 'suspend') {
    await c.env.MASTER_DB.prepare(
      `UPDATE deployments SET status = 'suspended', updated_at = ?1 WHERE id = ?2`
    )
      .bind(ts, order.id)
      .run();
    await writeLog(c, order.id, 'warn', 'lifecycle', 'Order suspended via External Admin API.');
    await writeAdminAuditLog(c, {
      actor,
      action: 'api_order_suspend',
      targetType: 'deployment',
      targetId: order.id,
      targetLabel: order.domain,
      level: 'warn',
      message: `Suspended order ${order.id} (${order.domain}).`,
    });
    return c.json({ ok: true, id: order.id, action, status: 'suspended' as DeploymentStatus });
  }

  if (action === 'resume') {
    await c.env.MASTER_DB.prepare(
      `UPDATE deployments SET status = 'live', updated_at = ?1 WHERE id = ?2`
    )
      .bind(ts, order.id)
      .run();
    await writeLog(c, order.id, 'success', 'lifecycle', 'Order resumed via External Admin API.');
    await writeAdminAuditLog(c, {
      actor,
      action: 'api_order_resume',
      targetType: 'deployment',
      targetId: order.id,
      targetLabel: order.domain,
      level: 'success',
      message: `Resumed order ${order.id} (${order.domain}).`,
    });
    return c.json({ ok: true, id: order.id, action, status: 'live' as DeploymentStatus });
  }

  if (action === 'renew') {
    const rawDays = body.days === undefined ? 30 : Number(body.days);
    if (!Number.isFinite(rawDays) || rawDays < 1 || rawDays > 3650 || !Number.isInteger(rawDays)) {
      return c.json({ ok: false, error: 'days must be an integer between 1 and 3650.' }, 400);
    }
    const existingMs = order.expires_at ? Date.parse(order.expires_at) : NaN;
    const baseMs = Number.isFinite(existingMs) && existingMs > Date.now() ? existingMs : Date.now();
    const nextExpiresAt = new Date(baseMs + rawDays * 24 * 60 * 60 * 1000).toISOString();
    const nextStatus: DeploymentStatus =
      order.status === 'suspended_expired' ? 'live' : order.status;

    await c.env.MASTER_DB.prepare(
      `UPDATE deployments SET expires_at = ?1, status = ?2, updated_at = ?3 WHERE id = ?4`
    )
      .bind(nextExpiresAt, nextStatus, ts, order.id)
      .run();
    await writeLog(
      c,
      order.id,
      'success',
      'lifecycle',
      `Extended subscription by ${rawDays} days via External Admin API (expires ${nextExpiresAt}).`
    );
    await writeAdminAuditLog(c, {
      actor,
      action: 'api_order_renew',
      targetType: 'deployment',
      targetId: order.id,
      targetLabel: order.domain,
      level: 'success',
      message: `Renewed order ${order.id} (+${rawDays} days -> ${nextExpiresAt}).`,
      meta: { days: rawDays, expires_at: nextExpiresAt },
    });
    return c.json({
      ok: true,
      id: order.id,
      action,
      status: nextStatus,
      days_added: rawDays,
      expires_at: nextExpiresAt,
    });
  }

  if (action === 'update_domain') {
    const rawCustomDomain = typeof body.custom_domain === 'string' ? body.custom_domain.trim() : '';
    const domCheck = normalizeDomain(rawCustomDomain);
    if (!domCheck.valid) {
      return c.json({ ok: false, error: domCheck.error ?? 'Provide a valid custom_domain.' }, 400);
    }
    const protectedRoots = await getProtectedManagedRootNames(c.env);
    const rootGuard = validateHostAgainstProtectedRoots(domCheck.normalized, protectedRoots);
    if (!rootGuard.valid) {
      return c.json({ ok: false, error: rootGuard.error ?? ROOT_DOMAIN_BLOCKED_ERROR }, 400);
    }
    const nextDomain = rootGuard.normalized;

    const collision = await c.env.MASTER_DB.prepare(
      `SELECT id FROM deployments WHERE domain_normalized = ?1 AND id != ?2 LIMIT 1`
    )
      .bind(nextDomain, order.id)
      .first<{ id: string }>();
    if (collision) {
      return c.json({ ok: false, error: `Domain "${nextDomain}" is already assigned to another order.` }, 409);
    }

    await c.env.MASTER_DB.prepare(
      `UPDATE deployments
       SET domain = ?1,
           domain_normalized = ?1,
           buyer_domain = ?1,
           domain_mode = 'custom_domain',
           updated_at = ?2
       WHERE id = ?3`
    )
      .bind(nextDomain, ts, order.id)
      .run();

    await writeLog(
      c,
      order.id,
      'info',
      'dns',
      `Custom domain updated from ${order.domain} to ${nextDomain} via External Admin API.`
    );
    await writeAdminAuditLog(c, {
      actor,
      action: 'api_order_update_domain',
      targetType: 'deployment',
      targetId: order.id,
      targetLabel: nextDomain,
      level: 'info',
      message: `Updated order ${order.id} custom domain to ${nextDomain}.`,
      meta: { previous_domain: order.domain, custom_domain: nextDomain },
    });

    return c.json({
      ok: true,
      id: order.id,
      action,
      custom_domain: nextDomain,
      status: order.status,
    });
  }

  // action === 'delete'
  if (order.cf_account_id) {
    await c.env.MASTER_DB.prepare(
      `UPDATE cf_accounts
       SET used_capacity = MAX(0, used_capacity - ?1),
           status = CASE WHEN status = 'full' AND MAX(0, used_capacity - ?1) < max_capacity THEN 'active' ELSE status END,
           updated_at = ?2
       WHERE id = ?3`
    )
      .bind(Math.max(0, Number(order.capacity_weight ?? 0)), ts, order.cf_account_id)
      .run()
      .catch(() => {});
  }

  await c.env.MASTER_DB.prepare(`DELETE FROM deployments WHERE id = ?1`).bind(order.id).run();
  await writeAdminAuditLog(c, {
    actor,
    action: 'api_order_delete',
    targetType: 'deployment',
    targetId: order.id,
    targetLabel: order.domain,
    level: 'warn',
    message: `Deleted order ${order.id} (${order.domain}) via External Admin API.`,
  });

  return c.json({ ok: true, id: order.id, action, deleted: true });
});

// GET /api/v1/admin/stats — Live summary metrics in a single parallel Promise.all() batch
app.get('/api/v1/admin/stats', async (c: AppContext) => {
  const auth = await authenticateExternalApiKey(c, ['stats:read', 'orders:read', 'users:read']);
  if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

  const todayPrefix = `${new Date().toISOString().slice(0, 10)}%`;

  const [usersRow, ordersAggRow, todayRevRow, activeDemosRow] = await Promise.all([
    c.env.MASTER_DB.prepare(`SELECT COUNT(*) AS cnt FROM buyers`).first<{ cnt: number }>(),
    c.env.MASTER_DB.prepare(
      `SELECT
         SUM(CASE WHEN status = 'live' THEN 1 ELSE 0 END) AS active_orders,
         SUM(CASE WHEN status IN ('awaiting_payment', 'payment_submitted', 'awaiting_ns', 'provisioning') THEN 1 ELSE 0 END) AS pending_orders
       FROM deployments`
    ).first<{ active_orders: number | null; pending_orders: number | null }>(),
    c.env.MASTER_DB.prepare(
      `SELECT COALESCE(SUM(amount_bdt), 0) AS rev
       FROM deployments
       WHERE payment_verified_at IS NOT NULL
         AND status != 'cancelled_ns_expired'
         AND (payment_verified_at LIKE ?1 OR created_at LIKE ?1)`
    )
      .bind(todayPrefix)
      .first<{ rev: number | null }>(),
    c.env.MASTER_DB.prepare(
      `SELECT COUNT(*) AS cnt FROM demo_deployments WHERE status = 'live'`
    ).first<{ cnt: number }>(),
  ]);

  return c.json({
    ok: true,
    stats: {
      total_users: Number(usersRow?.cnt ?? 0),
      active_orders: Number(ordersAggRow?.active_orders ?? 0),
      pending_orders: Number(ordersAggRow?.pending_orders ?? 0),
      today_revenue: Number(todayRevRow?.rev ?? 0),
      active_demos: Number(activeDemosRow?.cnt ?? 0),
    },
    total_users: Number(usersRow?.cnt ?? 0),
    active_orders: Number(ordersAggRow?.active_orders ?? 0),
    pending_orders: Number(ordersAggRow?.pending_orders ?? 0),
    today_revenue: Number(todayRevRow?.rev ?? 0),
    active_demos: Number(activeDemosRow?.cnt ?? 0),
  });
});

// PATCH /api/v1/admin/users/:id — Update user status, role, or reset password safely
app.patch('/api/v1/admin/users/:id', async (c: AppContext) => {
  const auth = await authenticateExternalApiKey(c, 'users:write');
  if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

  const userId = c.req.param('id').trim();
  const body = (await c.req.json().catch(() => ({}))) as {
    status?: unknown;
    role?: unknown;
    new_password?: unknown;
  };

  let nextStatus: ExternalUserStatus | undefined;
  if (body.status !== undefined) {
    if (body.status !== 'active' && body.status !== 'banned') {
      return c.json({ ok: false, error: 'status must be "active" or "banned".' }, 400);
    }
    nextStatus = body.status;
  }

  let nextRole: ExternalUserRole | undefined;
  if (body.role !== undefined) {
    if (body.role !== 'user' && body.role !== 'reseller' && body.role !== 'admin') {
      return c.json({ ok: false, error: 'role must be "user", "reseller", or "admin".' }, 400);
    }
    nextRole = body.role;
  }

  let nextPasswordHash: string | undefined;
  if (body.new_password !== undefined) {
    if (typeof body.new_password !== 'string' || body.new_password.length < 6 || body.new_password.length > 128) {
      return c.json(
        { ok: false, error: 'new_password must be a string between 6 and 128 characters.' },
        400
      );
    }
    nextPasswordHash = await hashPasswordSafe(body.new_password);
  }

  if (nextStatus === undefined && nextRole === undefined && nextPasswordHash === undefined) {
    return c.json(
      { ok: false, error: 'Provide at least one field to update: status, role, or new_password.' },
      400
    );
  }

  const existing = await c.env.MASTER_DB.prepare(
    `SELECT id, email, full_name, role, COALESCE(api_role, 'user') AS api_role, is_active,
            COALESCE(wallet_balance, 0) AS wallet_balance, account_mode, created_at
     FROM buyers WHERE id = ?1 LIMIT 1`
  )
    .bind(userId)
    .first<{
      id: string;
      email: string;
      full_name: string;
      role: string;
      api_role: string;
      is_active: number;
      wallet_balance: number;
      account_mode: string;
      created_at: string;
    }>();

  if (!existing) {
    return c.json({ ok: false, error: 'User not found.' }, 404);
  }

  const setClauses: string[] = [];
  const binds: unknown[] = [];

  if (nextStatus !== undefined) {
    binds.push(nextStatus === 'active' ? 1 : 0);
    setClauses.push(`is_active = ?${binds.length}`);
  }

  if (nextRole !== undefined) {
    const dbRole: 'buyer' | 'admin' = nextRole === 'admin' ? 'admin' : 'buyer';
    binds.push(dbRole);
    setClauses.push(`role = ?${binds.length}`);
    binds.push(nextRole);
    setClauses.push(`api_role = ?${binds.length}`);
    if (nextRole === 'reseller') {
      setClauses.push(
        `account_mode = 'production'`,
        `allow_production_build = 1`,
        `allow_custom_domain = 1`,
        `allow_live_api = 1`
      );
    }
  }

  if (nextPasswordHash !== undefined) {
    binds.push(nextPasswordHash);
    setClauses.push(`password_hash = ?${binds.length}`);
    setClauses.push(`auth_provider = 'password'`);
  }

  const ts = nowIso();
  binds.push(ts);
  setClauses.push(`updated_at = ?${binds.length}`);
  binds.push(userId);

  await c.env.MASTER_DB.prepare(
    `UPDATE buyers SET ${setClauses.join(', ')} WHERE id = ?${binds.length}`
  )
    .bind(...binds)
    .run();

  const updated = await c.env.MASTER_DB.prepare(
    `SELECT id, email, full_name, role, COALESCE(api_role, 'user') AS api_role, is_active,
            COALESCE(wallet_balance, 0) AS wallet_balance, account_mode, created_at, updated_at
     FROM buyers WHERE id = ?1 LIMIT 1`
  )
    .bind(userId)
    .first<{
      id: string;
      email: string;
      full_name: string;
      role: string;
      api_role: string;
      is_active: number;
      wallet_balance: number;
      account_mode: string;
      created_at: string;
      updated_at: string;
    }>();

  await writeAdminAuditLog(c, {
    actor: `api_key:${auth.key.id}`,
    action: 'api_user_updated',
    targetType: 'buyer',
    targetId: userId,
    targetLabel: existing.email,
    level: 'info',
    message: `Updated user ${existing.email} via External Admin API (status=${nextStatus ?? 'unchanged'}, role=${nextRole ?? 'unchanged'}, password_reset=${Boolean(nextPasswordHash)}).`,
    meta: {
      status: nextStatus ?? null,
      role: nextRole ?? null,
      password_reset: Boolean(nextPasswordHash),
    },
  });

  return c.json({
    ok: true,
    password_updated: Boolean(nextPasswordHash),
    user: {
      id: updated?.id ?? existing.id,
      email: updated?.email ?? existing.email,
      name: updated?.full_name ?? existing.full_name,
      role: mapExternalUserRole(updated?.role ?? existing.role, updated?.api_role ?? existing.api_role),
      wallet_balance: Number(updated?.wallet_balance ?? existing.wallet_balance ?? 0),
      status: ((updated?.is_active ?? existing.is_active) === 1 ? 'active' : 'banned') as ExternalUserStatus,
      account_mode: normalizeAccountMode(updated?.account_mode ?? existing.account_mode),
      created_at: updated?.created_at ?? existing.created_at,
      updated_at: updated?.updated_at ?? ts,
    },
  });
});

// GET /api/v1/admin/coupons — List all coupons
app.get('/api/v1/admin/coupons', async (c: AppContext) => {
  const auth = await authenticateExternalApiKey(c, ['coupons:read', 'products:read']);
  if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

  const rows = await c.env.MASTER_DB.prepare(
    `SELECT id, code, discount_type, discount_value, max_uses, used_count, is_active, expires_at, created_at, updated_at
     FROM coupons
     ORDER BY is_active DESC, created_at DESC`
  ).all<{
    id: string;
    code: string;
    discount_type: string;
    discount_value: number;
    max_uses: number | null;
    used_count: number;
    is_active: number;
    expires_at: string | null;
    created_at: string;
    updated_at: string;
  }>();

  return c.json({ ok: true, coupons: rows.results.map(mapCouponRow) });
});

// POST /api/v1/admin/coupons — Create or update a promo code
app.post('/api/v1/admin/coupons', async (c: AppContext) => {
  const auth = await authenticateExternalApiKey(c, ['coupons:write', 'products:write', 'orders:write']);
  if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const res = await upsertCouponHelper(c, body, `api_key:${auth.key.id}`);
  if (!res.ok) return c.json({ ok: false, error: res.error }, res.status);
  return c.json({ ok: true, coupon: res.coupon }, res.created ? 201 : 200);
});

// DELETE /api/v1/admin/coupons/:id — Delete or disable a coupon
app.delete('/api/v1/admin/coupons/:id', async (c: AppContext) => {
  const auth = await authenticateExternalApiKey(c, ['coupons:write', 'products:write', 'orders:write']);
  if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

  const idOrCode = c.req.param('id').trim();
  const disableOnly = c.req.query('mode') === 'disable';

  const existing = await c.env.MASTER_DB.prepare(
    `SELECT id, code FROM coupons WHERE id = ?1 OR code = ?2 LIMIT 1`
  )
    .bind(idOrCode, idOrCode.toUpperCase())
    .first<{ id: string; code: string }>();

  if (!existing) {
    return c.json({ ok: false, error: 'Coupon not found.' }, 404);
  }

  if (disableOnly) {
    await c.env.MASTER_DB.prepare(`UPDATE coupons SET is_active = 0, updated_at = ?1 WHERE id = ?2`)
      .bind(nowIso(), existing.id)
      .run();
  } else {
    await c.env.MASTER_DB.prepare(`DELETE FROM coupons WHERE id = ?1`).bind(existing.id).run();
  }

  await writeAdminAuditLog(c, {
    actor: `api_key:${auth.key.id}`,
    action: disableOnly ? 'coupon_disabled' : 'coupon_deleted',
    targetType: 'coupon',
    targetId: existing.id,
    targetLabel: existing.code,
    level: 'info',
    message: `${disableOnly ? 'Disabled' : 'Deleted'} coupon "${existing.code}" via External Admin API.`,
  });

  return c.json({
    ok: true,
    id: existing.id,
    code: existing.code,
    status: disableOnly ? 'disabled' : 'deleted',
  });
});

// PATCH /api/v1/admin/products/:id — Remotely update product price, is_active, or maintenance_mode
app.patch('/api/v1/admin/products/:id', async (c: AppContext) => {
  const auth = await authenticateExternalApiKey(c, ['products:write', 'orders:write']);
  if (!auth.ok) return c.json({ ok: false, error: auth.error }, auth.status);

  const productIdOrSlug = c.req.param('id').trim();
  const body = (await c.req.json().catch(() => ({}))) as {
    price?: unknown;
    renewal_price?: unknown;
    is_active?: unknown;
    maintenance_mode?: unknown;
  };

  const setClauses: string[] = [];
  const binds: unknown[] = [];

  if (body.price !== undefined) {
    const rawPrice = typeof body.price === 'number' ? body.price : Number(body.price);
    if (!Number.isFinite(rawPrice) || rawPrice < 0 || rawPrice > 10_000_000) {
      return c.json({ ok: false, error: 'price must be a non-negative number.' }, 400);
    }
    binds.push(Math.round(rawPrice));
    setClauses.push(`price_bdt = ?${binds.length}`);
  }

  if (body.renewal_price !== undefined) {
    const rawRenewal =
      typeof body.renewal_price === 'number' ? body.renewal_price : Number(body.renewal_price);
    if (!Number.isFinite(rawRenewal) || rawRenewal < 0 || rawRenewal > 10_000_000) {
      return c.json({ ok: false, error: 'renewal_price must be a non-negative number.' }, 400);
    }
    binds.push(Math.round(rawRenewal));
    setClauses.push(`renewal_bdt = ?${binds.length}`);
  }

  if (body.is_active !== undefined) {
    if (typeof body.is_active !== 'boolean') {
      return c.json({ ok: false, error: 'is_active must be a boolean.' }, 400);
    }
    binds.push(body.is_active ? 1 : 0);
    setClauses.push(`is_active = ?${binds.length}`);
  }

  if (body.maintenance_mode !== undefined) {
    if (typeof body.maintenance_mode !== 'boolean') {
      return c.json({ ok: false, error: 'maintenance_mode must be a boolean.' }, 400);
    }
    binds.push(body.maintenance_mode ? 1 : 0);
    setClauses.push(`maintenance_mode = ?${binds.length}`);
  }

  if (setClauses.length === 0) {
    return c.json(
      { ok: false, error: 'Provide at least one field: price, renewal_price, is_active, or maintenance_mode.' },
      400
    );
  }

  const existing = await c.env.MASTER_DB.prepare(
    `SELECT id, slug, name FROM catalog_projects WHERE id = ?1 OR slug = ?1 LIMIT 1`
  )
    .bind(productIdOrSlug)
    .first<{ id: string; slug: string; name: string }>();

  if (!existing) {
    return c.json({ ok: false, error: 'Product not found.' }, 404);
  }

  const ts = nowIso();
  binds.push(ts);
  setClauses.push(`updated_at = ?${binds.length}`);
  binds.push(existing.id);

  await c.env.MASTER_DB.prepare(
    `UPDATE catalog_projects SET ${setClauses.join(', ')} WHERE id = ?${binds.length}`
  )
    .bind(...binds)
    .run();

  const updated = await c.env.MASTER_DB.prepare(
    `SELECT id, slug, name, tier_name, price_bdt, renewal_bdt, is_active,
            COALESCE(maintenance_mode, 0) AS maintenance_mode, updated_at
     FROM catalog_projects WHERE id = ?1 LIMIT 1`
  )
    .bind(existing.id)
    .first<{
      id: string;
      slug: string;
      name: string;
      tier_name: string;
      price_bdt: number;
      renewal_bdt: number;
      is_active: number;
      maintenance_mode: number;
      updated_at: string;
    }>();

  await writeAdminAuditLog(c, {
    actor: `api_key:${auth.key.id}`,
    action: 'api_product_updated',
    targetType: 'project',
    targetId: existing.id,
    targetLabel: existing.name,
    level: 'info',
    message: `Updated product "${existing.name}" via External Admin API.`,
    meta: {
      price: updated?.price_bdt ?? null,
      is_active: updated?.is_active === 1,
      maintenance_mode: updated?.maintenance_mode === 1,
    },
  });

  return c.json({
    ok: true,
    product: {
      id: updated?.id ?? existing.id,
      slug: updated?.slug ?? existing.slug,
      name: updated?.name ?? existing.name,
      category: updated?.tier_name ?? 'Standard',
      price: Number(updated?.price_bdt ?? 0),
      renewal_price: Number(updated?.renewal_bdt ?? 0),
      is_active: updated?.is_active === 1,
      maintenance_mode: updated?.maintenance_mode === 1,
      updated_at: updated?.updated_at ?? ts,
    },
  });
});

// ===========================================================================
// API 404 GUARD & STATIC ASSETS SPA FALLBACK
// Non-/api/* requests fall back to Cloudflare Static Assets (./dist)
// ===========================================================================

app.all('/api/*', (c: AppContext) => {
  return c.json({ error: 'API route not found.' }, 404);
});

app.all('*', async (c: AppContext) => {
  if (c.env.ASSETS) {
    const assetResponse = await c.env.ASSETS.fetch(c.req.raw);
    return new Response(assetResponse.body, assetResponse);
  }
  return c.text('Static assets binding (ASSETS) is not configured.', 404);
});

function normalizeEnvBindings(env: HonoAppEnv['Bindings']): HonoAppEnv['Bindings'] {
  const rawDb = env.MASTER_DB ?? env.DB;
  return {
    ...env,
    MASTER_DB: (rawDb ? wrapD1WithSchemaRetry(rawDb) : undefined) as HonoAppEnv['Bindings']['MASTER_DB'],
    MASTER_R2: env.MASTER_R2 ?? env.R2!,
  };
}

export default {
  async fetch(
    request: Request,
    env: HonoAppEnv['Bindings'],
    ctx?: Parameters<typeof app.fetch>[2]
  ) {
    return app.fetch(request, normalizeEnvBindings(env), ctx);
  },
  async scheduled(
    _controller: unknown,
    env: HonoAppEnv['Bindings'],
    ctx: { waitUntil(p: Promise<unknown>): void }
  ) {
    ctx.waitUntil(runMaintenanceCron(normalizeEnvBindings(env)));
  },
};
