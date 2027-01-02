/**
 * Shared types, explicit Hono v5 environment bindings, domain validator,
 * and pure Best-Fit Packing algorithm for Auto Web Delivery.
 */

export type TierName = 'dedicated' | 'shared_medium' | 'shared_light';
export type CapacityWeight = 20 | 50 | 100;
export type CfAccountStatus = 'active' | 'disabled' | 'flagged' | 'full';
export type CfAccountPurpose = 'production' | 'demo';
export type PaymentMethod = 'bkash' | 'nagad' | 'rocket' | 'usdt_bep20';
export type PaymentProvider = 'takapulse' | 'manual';
export type DomainMode = 'custom_domain' | 'free_subdomain';
export type DeploymentStatus =
  | 'awaiting_payment'
  | 'payment_submitted'
  | 'awaiting_ns'
  | 'provisioning'
  | 'updating'
  | 'live'
  | 'suspended'
  | 'suspended_expired'
  | 'failed'
  | 'cancelled_ns_expired';

export type LogLevel = 'info' | 'warn' | 'error' | 'success';
export type LogStage =
  | 'order'
  | 'payment'
  | 'allocation'
  | 'dns'
  | 'dispatch'
  | 'deploy'
  | 'cron'
  | 'lifecycle'
  | 'permissions';

export type AccountMode = 'demo' | 'production';

export interface ReleaseEntry {
  id?: string;
  project_id?: string;
  project_slug?: string;
  project_name?: string;
  version: string;
  released_at: string;
  updated_at?: string;
  title: string;
  release_notes?: string;
  highlights: string[];
  d1_migration_required: boolean;
  breaking: boolean;
}

export interface TrackedReleaseRecord {
  id: string;
  project_id: string;
  project_slug?: string;
  project_name?: string;
  version: string;
  title: string;
  release_notes: string;
  highlights: string[];
  d1_migration_required: boolean;
  breaking: boolean;
  released_at: string;
  updated_at?: string;
}

export interface ProductRelease {
  id: string;
  product_id: string;
  version_label: string;
  release_tag: string;
  price_bdt: number;
  changelog_short: string;
  is_latest: boolean;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface CatalogProject {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  description: string;
  tier_name: TierName;
  capacity_weight: CapacityWeight;
  price_bdt: number;
  renewal_bdt: number;
  billing_days: number;
  demo_url: string | null;
  demo_branded_subdomain?: string | null;
  demo_managed_domain_id?: string | null;
  demo_dns_status?: SubdomainDnsStatus | null;
  demo_dns_error?: string | null;
  release_feed_url?: string | null;
  thumbnail_url?: string | null;
  github_repo: string;
  github_workflow: string;
  github_ref: string;
  bundle_version: string;
  domain_mode: DomainMode;
  features: string[];
  releases: ReleaseEntry[];
  product_releases?: ProductRelease[];
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ExternalReleaseFeedItem {
  version: string;
  date: string | null;
  title: string;
  summary: string | null;
  badge: string | null;
  theme_version: string | null;
  changes: string[];
  breaking: boolean;
  d1_migration_required: boolean;
}

export interface ExternalReleaseFeedData {
  configured: boolean;
  ok: boolean;
  feed_url: string;
  latest_version: string | null;
  updated_at: string | null;
  releases: ExternalReleaseFeedItem[];
  fetched_at: string;
}

export interface CfAccountRecord {
  id: string;
  label: string;
  cf_email: string;
  cf_account_id: string;
  account_subdomain?: string | null;
  api_token_enc: string;
  token_hint: string;
  max_capacity: number;
  used_capacity: number;
  status: CfAccountStatus;
  purpose?: CfAccountPurpose;
  demo_build_limit?: 'unlimited' | null;
  notes?: string | null;
  last_checked_at?: string | null;
  created_at: string;
  updated_at: string;
}

export type PublicCfAccount = Omit<CfAccountRecord, 'api_token_enc'>;

export interface Buyer {
  id: string;
  email: string;
  full_name: string;
  phone?: string | null;
  avatar_url?: string | null;
  auth_provider?: 'password' | 'google';
  role: 'buyer' | 'admin';
  is_active: boolean;
  account_mode?: AccountMode;
  allow_production_build?: boolean;
  allow_custom_domain?: boolean;
  allow_live_api?: boolean;
  wallet_balance?: number;
  created_at: string;
  updated_at?: string;
}

export interface BuyerPermissionPatch {
  account_mode?: AccountMode;
  allow_production_build?: boolean;
  allow_custom_domain?: boolean;
  allow_live_api?: boolean;
  is_active?: boolean;
  full_name?: string;
  phone?: string | null;
}

export interface AccountPermissionSubject {
  role?: 'buyer' | 'admin';
  account_mode?: AccountMode | string | null;
  allow_production_build?: boolean | number | null;
  allow_custom_domain?: boolean | number | null;
  allow_live_api?: boolean | number | null;
}

export function normalizeFlag(val: boolean | number | null | undefined): boolean {
  return val === true || val === 1;
}

export function normalizeAccountMode(val: string | null | undefined): AccountMode {
  return val === 'demo' ? 'demo' : 'production';
}

export function isDemoAccount(user: AccountPermissionSubject | null | undefined): boolean {
  if (!user) return false;
  return normalizeAccountMode(user.account_mode) === 'demo';
}

export function canRunProductionBuild(user: AccountPermissionSubject | null | undefined): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  return !isDemoAccount(user) || normalizeFlag(user.allow_production_build);
}

export function canDeployCustomDomain(user: AccountPermissionSubject | null | undefined): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  return (
    !isDemoAccount(user) ||
    normalizeFlag(user.allow_custom_domain) ||
    normalizeFlag(user.allow_production_build)
  );
}

export function canAccessLiveApi(user: AccountPermissionSubject | null | undefined): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  return (
    !isDemoAccount(user) ||
    normalizeFlag(user.allow_live_api) ||
    normalizeFlag(user.allow_production_build)
  );
}

export function isProductionEnabledDemo(user: AccountPermissionSubject | null | undefined): boolean {
  if (!isDemoAccount(user)) return false;
  return (
    normalizeFlag(user?.allow_production_build) ||
    normalizeFlag(user?.allow_custom_domain) ||
    normalizeFlag(user?.allow_live_api)
  );
}

export interface DeploymentRecord {
  id: string;
  buyer_id: string;
  buyer_email?: string;
  buyer_name?: string;
  project_id: string;
  project_name?: string;
  cf_account_id: string | null;
  cf_account_label?: string | null;
  domain: string;
  domain_normalized: string;
  domain_mode?: DomainMode;
  buyer_domain?: string | null;
  workers_dev?: boolean;
  workers_dev_url?: string | null;
  is_preview_subdomain?: boolean;
  preview_subdomain?: string | null;
  capacity_weight: CapacityWeight;
  r2_prefix: string;
  amount_bdt: number;
  payment_provider?: PaymentProvider | null;
  gateway_invoice_id?: string | null;
  gateway_checkout_url?: string | null;
  payment_method: PaymentMethod | null;
  payment_sender: string | null;
  payment_trx_id: string | null;
  payment_verified_at: string | null;
  payment_verified_by: string | null;
  status: DeploymentStatus;
  cf_zone_id: string | null;
  cf_nameservers: string[];
  ns_verified_at: string | null;
  ns_deadline_at: string | null;
  client_d1_id: string | null;
  client_d1_name: string | null;
  client_worker_name: string | null;
  deployed_version: string | null;
  product_release_id?: string | null;
  release_tag?: string | null;
  version_label?: string | null;
  live_url: string | null;
  admin_setup_url: string | null;
  admin_setup_used_at: string | null;
  job_token_hash: string | null;
  job_token_expires: string | null;
  job_token_used_at: string | null;
  update_token_hash?: string | null;
  update_available?: boolean;
  github_run_url: string | null;
  last_error: string | null;
  ssl_status?: 'checking' | 'active_ssl_ready' | 'cname_ns_error' | null;
  ssl_last_checked_at?: string | null;
  ssl_detail?: string | null;
  branded_subdomain?: string | null;
  cf_dns_record_id?: string | null;
  managed_domain_id?: string | null;
  subdomain_dns_status?: SubdomainDnsStatus | null;
  subdomain_dns_error?: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}

export type SubdomainDnsStatus = 'live_ssl_active' | 'propagating' | 'dns_error';
export type SubdomainStatusBadge = 'Live & SSL Active' | 'Propagating' | 'DNS Error';

export interface ManagedDomainRecord {
  id: string;
  domain_name: string;
  zone_id: string;
  default_cname_target: string;
  has_dns_api_token: boolean;
  dns_api_token_hint: string | null;
  router_account_id: string;
  router_kv_namespace_id: string;
  has_router_api_token: boolean;
  router_api_token_hint: string | null;
  allow_for_demo: boolean;
  allow_for_reseller: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface PublicManagedDomainOption {
  id: string;
  domain_name: string;
  allow_for_demo: boolean;
  allow_for_reseller: boolean;
  is_active: boolean;
}

export interface MasterDomainConfig {
  master_domain: string;
  cloudflare_zone_id: string;
  default_cname_target: string;
  has_dns_api_token: boolean;
  dns_api_token_hint: string | null;
  router_account_id?: string;
  router_kv_namespace_id?: string;
  has_router_api_token?: boolean;
  router_api_token_hint?: string | null;
  enabled: boolean;
}

export interface VersionCheckResponse {
  slug: string;
  latest_version: string;
  current_version: string | null;
  update_available: boolean;
  release_notes: ReleaseEntry | null;
  released_at: string | null;
}

export interface DeploymentLog {
  id: string;
  deployment_id: string;
  level: LogLevel;
  stage: LogStage;
  message: string;
  meta?: Record<string, string | number | boolean | null>;
  created_at: string;
}

export interface SystemSettings {
  // White-label Site Branding
  site_name: string;
  site_tagline: string;
  site_url: string; // Optional override; blank auto-detects live origin
  logo_url: string | null;
  favicon_url: string | null;
  // Google OAuth 2.0 (secret stored encrypted via AES-GCM; never exposed in plaintext)
  google_login_enabled: boolean;
  google_client_id: string;
  google_client_secret_enc?: string | null;
  google_client_secret_hint?: string | null;
  google_client_secret_configured?: boolean;
  // Support Links (publicly visible in Header/Footer & Floating Support Widget)
  support_telegram: string;
  support_whatsapp: string;
  support_email: string;
  // Payment & Automation
  bkash_number: string;
  nagad_number: string;
  rocket_number: string;
  takapulse_gateway_url: string;
  takapulse_enabled: boolean;
  takapulse_brand_key_configured?: boolean;
  ns_deadline_hours: number;
  default_billing_days: number;
  master_r2_bucket: string;
  master_panel_url: string;
  github_org: string;
  github_default_workflow: string;
  github_token_configured?: boolean;
  github_token_hint?: string | null;
  auto_suspend_expired: boolean;
  // Custom Introduction & Telegram Bot Branding
  bot_id?: string;
  bot_name?: string;
  bot_tagline?: string;
  bot_welcome_message?: string;
  bot_parse_mode?: BotIntroParseMode;
  bot_intro_banner_url?: string;
  bot_intro_buttons?: BotIntroButton[];
  bot_token_configured?: boolean;
  bot_token_hint?: string | null;
  bot_webhook_secret_configured?: boolean;
  bot_webhook_secret_hint?: string | null;
  // Cloudflare Master Domain Automated Subdomain Routing
  master_domain?: string;
  cloudflare_zone_id?: string;
  default_cname_target?: string;
  cloudflare_dns_token_configured?: boolean;
  cloudflare_dns_token_hint?: string | null;
}

export type BotIntroParseMode = 'HTML' | 'Markdown' | 'plain';

export interface BotIntroButton {
  id?: string;
  label: string;
  url: string;
}

export interface BotIntroConfig {
  bot_id: string;
  bot_name: string;
  bot_tagline: string;
  welcome_message: string;
  parse_mode: BotIntroParseMode;
  banner_image_url: string;
  inline_buttons: BotIntroButton[];
  bot_token_configured: boolean;
  bot_token_hint: string | null;
  webhook_secret_configured: boolean;
  webhook_secret_hint: string | null;
  webhook_url?: string;
  updated_at?: string;
}

export interface CronRunRecord {
  id: string;
  ran_at: string;
  cleaned_zones: number;
  released_capacity: number;
  suspended_sites: number;
}

export type DomainHealthState = 'waiting' | 'connected' | 'action_needed';
export type DomainSslBadge = 'Checking...' | 'Active & SSL Ready' | 'CNAME/NS Error';

export interface DomainHealthResult {
  state: DomainHealthState;
  badge: DomainSslBadge;
  label: string;
  detail: string;
  zoneStatus?: string;
  sslStatus?: string;
  nameservers?: string[];
  checkedAt: string;
}

export type ResourceAlertLevel = 'normal' | 'warning' | 'critical' | 'limit_reached';

export interface ResellerUsageBucket {
  period_key: string;
  period_type: 'daily' | 'monthly';
  api_requests: number;
  quota_requests: number;
  api_requests_pct: number;
  bandwidth_mb: number;
  quota_bandwidth_mb: number;
  bandwidth_pct: number;
  topup_count: number;
  quota_topups: number;
  topups_pct: number;
  overall_pct: number;
  alert_level: ResourceAlertLevel;
  updated_at: string;
}

export interface ResellerDeploymentUsage {
  deployment_id: string;
  domain: string;
  daily: ResellerUsageBucket;
  monthly: ResellerUsageBucket;
}

export interface CentralUpdateHostResult {
  deploymentId: string;
  domain: string;
  projectName: string;
  cfAccountLabel: string | null;
  workerName: string | null;
  preservedD1Id: string | null;
  fromVersion: string;
  toVersion: string;
  state: 'updating' | 'completed' | 'failed';
  message: string;
}

export interface SupportTicketRecord {
  id: string;
  deployment_id: string;
  domain: string;
  buyer_id: string;
  subject: string;
  message: string;
  status: 'open' | 'resolved';
  created_at: string;
}

export type FleetSiteUpdateState = 'queued' | 'updating' | 'completed' | 'failed';

export interface FleetRolloutSiteState {
  deploymentId: string;
  domain: string;
  projectId: string;
  projectName: string;
  fromVersion: string;
  toVersion: string;
  state: FleetSiteUpdateState;
  message?: string;
  updatedAt: string;
}

export type RenewalCountdownState = 'active' | 'expiring_soon' | 'expired' | 'pending';

export interface RenewalCountdown {
  state: RenewalCountdownState;
  label: string;
  daysRemaining: number | null;
}

/**
 * Cloudflare Worker D1/R2/Secrets Bindings for Hono v5
 * Keep literal types minimal so this module also compiles cleanly in Vite client preview.
 */
export interface D1PreparedLike {
  bind(...values: unknown[]): D1PreparedLike;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean }>;
  run(): Promise<{ success: boolean; meta?: { changes?: number } }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedLike;
  batch(statements: D1PreparedLike[]): Promise<unknown[]>;
}

export interface R2BucketLike {
  list(options?: { prefix?: string; limit?: number }): Promise<{ objects: Array<{ key: string; size: number }> }>;
  delete(keys: string | string[]): Promise<void>;
  put?(
    key: string,
    value: ArrayBuffer | Uint8Array | string,
    options?: { httpMetadata?: { contentType?: string; cacheControl?: string } }
  ): Promise<unknown>;
  get?(key: string): Promise<{
    arrayBuffer(): Promise<ArrayBuffer>;
    httpMetadata?: { contentType?: string };
  } | null>;
}

export interface FetcherLike {
  fetch(input: Request | string | URL, init?: RequestInit): Promise<Response>;
}

export interface WorkerBindings {
  ASSETS?: FetcherLike;
  DB?: D1DatabaseLike;
  R2?: R2BucketLike;
  MASTER_DB: D1DatabaseLike;
  MASTER_R2: R2BucketLike;
  MASTER_ENCRYPTION_KEY: string; // Base64-encoded 32-byte AES-GCM master key
  GITHUB_DISPATCH_TOKEN: string; // Scoped PAT / GitHub App token with actions:write
  ADMIN_API_SECRET: string;      // Server-side admin bearer verification secret
  MASTER_PANEL_URL?: string;     // Optional fallback; runtime auto-detects from request.url
  APP_URL?: string;              // Platform runtime origin when behind reverse proxy
  PUBLIC_APP_URL?: string;       // Optional public HTTPS origin override for callbacks
  R2_MEDIA_PREFIX?: string;      // Optional prefix for uploaded branding media in cloud storage
  SESSION_SECRET: string;        // HMAC signing key for buyer/admin JWT sessions
  ALLOWED_ORIGINS: string;       // Comma-separated CORS allowlist
  NS_DEADLINE_HOURS?: string;    // Defaults to "72"
  PAYMENT_GATEWAY_URL?: string;  // Central TakaPulse API base URL
  PAYMENT_GATEWAY_API_KEY?: string; // Server-side TakaPulse X-API-Key secret
  PAYMENT_GATEWAY_WEBHOOK_SECRET?: string; // Optional HMAC-SHA256 webhook verification secret
  GOOGLE_CLIENT_ID?: string;     // Optional env fallback for Google OAuth Client ID
  GOOGLE_CLIENT_SECRET?: string; // Optional env fallback for Google OAuth Client Secret
  TELEGRAM_BOT_TOKEN?: string;   // Optional env fallback for Telegram Bot API token
  TELEGRAM_WEBHOOK_SECRET?: string; // Optional env fallback for X-Telegram-Bot-Api-Secret-Token
  MASTER_DOMAIN?: string;        // Optional env fallback for automated subdomain routing root domain
  CLOUDFLARE_ZONE_ID?: string;   // Optional env fallback for master domain Cloudflare Zone ID
  CLOUDFLARE_DNS_API_TOKEN?: string; // Optional env fallback for master domain Edit zone DNS token
  DEFAULT_CNAME_TARGET?: string; // Optional fallback CNAME target host
  ROUTER_ACCOUNT_ID?: string;    // Optional env fallback for Reverse Proxy Router Cloudflare Account ID
  ROUTER_KV_NAMESPACE_ID?: string; // Optional env fallback for ROUTES_KV namespace ID
  ROUTER_API_TOKEN?: string;     // Optional env fallback for Workers KV Storage: Edit token
  ZXSTUDIO_BRIDGE_SECRET?: string; // Shared secret (X-Bridge-Secret) for TakaPulse -> ZxStudio APK Build Bridge
}

export interface AuthUser {
  id: string;
  email: string;
  role: 'buyer' | 'admin';
  account_mode?: AccountMode;
  allow_production_build?: boolean;
  allow_custom_domain?: boolean;
  allow_live_api?: boolean;
}

export type HonoAppEnv = {
  Bindings: WorkerBindings;
  Variables: {
    user?: AuthUser;
    requestId: string;
  };
};

export type ApiDiagnosticStatus = 'ok' | 'error' | 'warning' | 'unconfigured';

export interface ApiDiagnosticCheckResult {
  key: string;
  label: string;
  status: ApiDiagnosticStatus;
  latency_ms: number;
  summary: string;
  detail?: string;
}

export interface AllApisTestResult {
  ok: boolean;
  tested_at: string;
  summary: {
    total: number;
    passed: number;
    failed: number;
    warnings: number;
    unconfigured: number;
  };
  checks: ApiDiagnosticCheckResult[];
  error?: string;
}

// ---------------------------------------------------------------------------
// Pure Domain Normalization & Validation
// ---------------------------------------------------------------------------

const DOMAIN_REGEX = /^(?!-)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
const IPV4_REGEX = /^\d{1,3}(?:\.\d{1,3}){3}$/;

export interface NormalizedDomainResult {
  valid: boolean;
  normalized: string;
  error?: string;
}

export function normalizeDomain(rawInput: string): NormalizedDomainResult {
  if (!rawInput || typeof rawInput !== 'string') {
    return { valid: false, normalized: '', error: 'Enter a custom domain name.' };
  }

  let cleaned = rawInput.trim().toLowerCase();
  cleaned = cleaned.replace(/^https?:\/\//, '');
  cleaned = cleaned.split('/')[0] ?? '';
  cleaned = cleaned.split('?')[0] ?? '';
  cleaned = cleaned.split('#')[0] ?? '';
  cleaned = cleaned.split(':')[0] ?? '';
  cleaned = cleaned.replace(/^www\./, '');
  cleaned = cleaned.replace(/\.+$/, '');

  if (cleaned.length < 4 || cleaned.length > 253) {
    return { valid: false, normalized: '', error: 'Domain length must be between 4 and 253 characters.' };
  }

  if (IPV4_REGEX.test(cleaned) || cleaned === 'localhost') {
    return { valid: false, normalized: '', error: 'IP addresses and localhost are not supported.' };
  }

  if (!DOMAIN_REGEX.test(cleaned)) {
    return {
      valid: false,
      normalized: '',
      error: 'Use a valid root domain or subdomain (for example: myshop.com).',
    };
  }

  return { valid: true, normalized: cleaned };
}

export const DEFAULT_MANAGED_ROOT_DOMAIN = 'jahid.host';
export const PREVIEW_SUBDOMAIN_ROOT = DEFAULT_MANAGED_ROOT_DOMAIN;

export const NATIVE_CUSTOM_DOMAIN_ROOTS = ['jahid.host'] as const;

export function isNativeCustomDomainHost(hostOrRoot: string | null | undefined): boolean {
  if (!hostOrRoot || typeof hostOrRoot !== 'string') return false;
  const cleaned = hostOrRoot
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    ?.split('?')[0]
    ?.split('#')[0]
    ?.split(':')[0]
    ?.replace(/^www\./, '')
    .replace(/\.+$/, '');
  if (!cleaned) return false;
  return NATIVE_CUSTOM_DOMAIN_ROOTS.some(
    (root) => cleaned === root || cleaned.endsWith(`.${root}`)
  );
}

export function resolveActiveManagedRootDomain(
  managedDomains?: Array<{
    domain_name?: string | null;
    is_active?: boolean;
    allow_for_reseller?: boolean;
    allow_for_demo?: boolean;
  }> | null,
  purpose: 'reseller' | 'demo' = 'reseller'
): string {
  const list = Array.isArray(managedDomains) ? managedDomains : [];
  const active = list.filter((d) => d && d.is_active !== false && Boolean(d.domain_name?.trim()));
  const eligible = active.filter((d) =>
    purpose === 'demo' ? d.allow_for_demo !== false : d.allow_for_reseller !== false
  );
  const pool = eligible.length > 0 ? eligible : active;

  // Prefer native jahid.host custom domain root over legacy jahid.one proxy domain
  const nativeMatch = pool.find((d) => isNativeCustomDomainHost(d.domain_name));
  if (nativeMatch?.domain_name) {
    const check = normalizeDomain(nativeMatch.domain_name);
    if (check.valid) return check.normalized;
  }

  const nonLegacyMatch = pool.find((d) => {
    const check = normalizeDomain(d.domain_name ?? '');
    return check.valid && check.normalized !== 'jahid.one';
  });
  if (nonLegacyMatch?.domain_name) {
    const check = normalizeDomain(nonLegacyMatch.domain_name);
    if (check.valid) return check.normalized;
  }

  return DEFAULT_MANAGED_ROOT_DOMAIN;
}

export function buildWorkersDevUrl(workerName: string, accountSubdomain: string): string {
  const safeWorker = workerName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'app';
  const safeSub = accountSubdomain
    .trim()
    .toLowerCase()
    .replace(/\.workers\.dev$/i, '')
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'edge-pool';
  return `https://${safeWorker}.${safeSub}.workers.dev`;
}

export function getPublicSiteHost(urlOrDomain: string): string {
  return urlOrDomain.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
}

const PREVIEW_SLUG_REGEX = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])?$/;
const RESERVED_PREVIEW_SLUGS = new Set([
  'www',
  'admin',
  'api',
  'app',
  'mail',
  'smtp',
  'ftp',
  'root',
  'support',
  'billing',
  'checkout',
  'status',
  'docs',
]);

export function normalizePreviewSlug(
  rawInput: string,
  rootDomain: string = DEFAULT_MANAGED_ROOT_DOMAIN
): {
  valid: boolean;
  slug: string;
  fullDomain: string;
  error?: string;
} {
  const activeRoot = normalizeDomain(rootDomain).normalized || DEFAULT_MANAGED_ROOT_DOMAIN;
  const escapedRoot = activeRoot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rootSuffixRegex = new RegExp(`\\.${escapedRoot}$`, 'i');

  const cleaned = (rawInput ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(rootSuffixRegex, '')
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  if (cleaned.length < 3 || cleaned.length > 32) {
    return {
      valid: false,
      slug: '',
      fullDomain: '',
      error: 'Choose a subdomain name between 3 and 32 letters, numbers, or hyphens.',
    };
  }

  if (!PREVIEW_SLUG_REGEX.test(cleaned)) {
    return {
      valid: false,
      slug: '',
      fullDomain: '',
      error: 'Subdomain name must start and end with a letter or number.',
    };
  }

  if (RESERVED_PREVIEW_SLUGS.has(cleaned)) {
    return {
      valid: false,
      slug: '',
      fullDomain: '',
      error: 'That subdomain name is reserved. Try adding your brand name.',
    };
  }

  return {
    valid: true,
    slug: cleaned,
    fullDomain: `${cleaned}.${activeRoot}`,
  };
}

export function getRenewalCountdown(
  expiresAt: string | null | undefined,
  status: DeploymentStatus,
  nowMs: number = Date.now()
): RenewalCountdown {
  if (status === 'suspended_expired') {
    return { state: 'expired', label: 'Expired', daysRemaining: 0 };
  }
  if (!expiresAt) {
    return { state: 'pending', label: 'Starts after launch', daysRemaining: null };
  }
  const expMs = Date.parse(expiresAt);
  if (Number.isNaN(expMs)) {
    return { state: 'pending', label: 'Starts after launch', daysRemaining: null };
  }
  const diffDays = Math.ceil((expMs - nowMs) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) {
    return { state: 'expired', label: 'Expired', daysRemaining: 0 };
  }
  if (diffDays <= 7) {
    return { state: 'expiring_soon', label: `Expiring in ${diffDays}d`, daysRemaining: diffDays };
  }
  return { state: 'active', label: `Active · ${diffDays}d left`, daysRemaining: diffDays };
}

export function validateTrxId(rawTrxId: string): { valid: boolean; normalized: string; error?: string } {
  const normalized = (rawTrxId ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (normalized.length < 6 || normalized.length > 24) {
    return { valid: false, normalized: '', error: 'Transaction ID must be 6 to 24 letters or numbers.' };
  }
  return { valid: true, normalized };
}

// ---------------------------------------------------------------------------
// Pure Best-Fit Packing Selector
// Mirrors SQL:
//   SELECT * FROM cf_accounts
//   WHERE status = 'active' AND (max_capacity - used_capacity) >= ?1
//   ORDER BY (max_capacity - used_capacity) ASC
//   LIMIT 1
// ---------------------------------------------------------------------------

export function selectBestFitAccount<
  T extends {
    id: string;
    status: CfAccountStatus;
    purpose?: CfAccountPurpose;
    max_capacity: number;
    used_capacity: number;
  }
>(accounts: T[], requiredWeight: CapacityWeight): T | null {
  const candidates = accounts
    .filter(
      (acct) =>
        acct.status === 'active' &&
        (acct.purpose ?? 'production') !== 'demo' &&
        acct.max_capacity - acct.used_capacity >= requiredWeight
    )
    .sort((a, b) => a.max_capacity - a.used_capacity - (b.max_capacity - b.used_capacity));

  return candidates[0] ?? null;
}

/**
 * Demo accounts bypass all finite build count / capacity quotas (unlimited demo web builds)
 * as long as the account is not explicitly disabled or flagged.
 */
export function isDemoAccountAvailable(
  acct: Pick<CfAccountRecord, 'purpose' | 'status'> | null | undefined
): boolean {
  if (!acct) return false;
  return acct.purpose === 'demo' && acct.status !== 'disabled' && acct.status !== 'flagged';
}

export function getTierLabel(weight: CapacityWeight): string {
  if (weight === 100) return 'Dedicated · 1 site / account';
  if (weight === 50) return 'Medium · 2 sites / account';
  return 'Light · 5 sites / account';
}

export function getTierBadgeName(tier: TierName): string {
  if (tier === 'dedicated') return 'Dedicated';
  if (tier === 'shared_medium') return 'Medium';
  return 'Light';
}

export function getPublicPlanLabel(tier: TierName): string {
  if (tier === 'dedicated') return 'Dedicated Plan';
  if (tier === 'shared_medium') return 'Standard Plan';
  return 'Starter Plan';
}

export function formatPaymentMethodLabel(method: PaymentMethod): string {
  if (method === 'usdt_bep20') return 'USDT (BEP20)';
  if (method === 'bkash') return 'bKash';
  if (method === 'nagad') return 'Nagad';
  return 'Rocket';
}

export function estimateUsdtFromBdt(amountBdt: number, rate = 122): string {
  return (Math.max(0, amountBdt) / rate).toFixed(2);
}

export function safeHttpsUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Dynamically detects the live frontend origin without hardcoding localhost or fixed domains.
 * Respects an optional valid `site_url` override saved in Admin Settings.
 */
export function resolveRuntimeOrigin(siteUrlOverride?: string | null): string {
  const override = (siteUrlOverride ?? '').trim();
  if (override) {
    const parsed = safeHttpsUrl(override);
    if (parsed) {
      return new URL(parsed).origin;
    }
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, '');
  }
  return '';
}

const SAFE_BRAND_DATA_URI_REGEX =
  /^data:image\/(?:png|jpeg|jpg|webp|x-icon|vnd\.microsoft\.icon|svg\+xml);base64,[A-Za-z0-9+/=]+$/i;

export function isSafeBrandAssetUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/api/public/media/')) return true;
  if (SAFE_BRAND_DATA_URI_REGEX.test(trimmed)) return true;
  const parsed = safeHttpsUrl(trimmed);
  return parsed !== null;
}

export interface SafeSupportChannels {
  telegramHref: string | null;
  telegramDisplay: string | null;
  whatsappHref: string | null;
  whatsappDisplay: string | null;
  emailHref: string | null;
  emailDisplay: string | null;
}

const SIMPLE_EMAIL_REGEX = /^[^\s@<>'"`]+@[^\s@<>'"`]+\.[^\s@<>'"`]{2,}$/;

/**
 * Sanitizes admin-configured Telegram, WhatsApp, and Email support contacts
 * into strictly validated https:// or mailto: links (blocks javascript:/data: schemes).
 */
export function resolveSafeSupportChannels(input: {
  support_telegram?: string | null;
  support_whatsapp?: string | null;
  support_email?: string | null;
}): SafeSupportChannels {
  let telegramHref: string | null = null;
  let telegramDisplay: string | null = null;
  const rawTg = (input.support_telegram ?? '').trim();
  if (rawTg) {
    if (/^https?:\/\//i.test(rawTg)) {
      const parsed = safeHttpsUrl(rawTg);
      if (parsed) {
        const u = new URL(parsed);
        if (u.hostname === 't.me' || u.hostname === 'telegram.me' || u.hostname.endsWith('.t.me')) {
          telegramHref = parsed;
          telegramDisplay = `@${u.pathname.replace(/^\/+/, '') || u.hostname}`;
        }
      }
    } else {
      const handle = rawTg.replace(/^@+/, '').replace(/[^a-zA-Z0-9_]/g, '');
      if (handle.length >= 3) {
        telegramHref = `https://t.me/${handle}`;
        telegramDisplay = `@${handle}`;
      }
    }
  }

  let whatsappHref: string | null = null;
  let whatsappDisplay: string | null = null;
  const rawWa = (input.support_whatsapp ?? '').trim();
  if (rawWa) {
    if (/^https?:\/\//i.test(rawWa)) {
      const parsed = safeHttpsUrl(rawWa);
      if (parsed) {
        const u = new URL(parsed);
        if (
          u.hostname === 'wa.me' ||
          u.hostname === 'api.whatsapp.com' ||
          u.hostname === 'chat.whatsapp.com'
        ) {
          whatsappHref = parsed;
          whatsappDisplay = u.pathname.replace(/^\/+/, '') || 'WhatsApp Support';
        }
      }
    } else {
      const digits = rawWa.replace(/[^0-9]/g, '');
      if (digits.length >= 8 && digits.length <= 16) {
        whatsappHref = `https://wa.me/${digits}`;
        whatsappDisplay = `+${digits}`;
      }
    }
  }

  let emailHref: string | null = null;
  let emailDisplay: string | null = null;
  const rawEmail = (input.support_email ?? '').trim().toLowerCase();
  if (rawEmail && SIMPLE_EMAIL_REGEX.test(rawEmail)) {
    emailHref = `mailto:${rawEmail}`;
    emailDisplay = rawEmail;
  }

  return {
    telegramHref,
    telegramDisplay,
    whatsappHref,
    whatsappDisplay,
    emailHref,
    emailDisplay,
  };
}

export function makeR2Prefix(deploymentId: string): string {
  const safeId = deploymentId.replace(/[^a-zA-Z0-9_-]/g, '');
  return `sites/${safeId}/`;
}

export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

export function isUpgradeAvailable(
  deployedVersion: string | null | undefined,
  latestVersion: string
): boolean {
  if (!deployedVersion) return false;
  return compareSemver(latestVersion, deployedVersion) > 0;
}

export function getActiveProductReleases(project: Pick<CatalogProject, 'product_releases'> | null | undefined): ProductRelease[] {
  const list = Array.isArray(project?.product_releases) ? project!.product_releases! : [];
  return list
    .filter((r) => r && r.is_active)
    .slice()
    .sort((a, b) => Number(Boolean(b.is_latest)) - Number(Boolean(a.is_latest)));
}

export function getDefaultProductRelease(project: Pick<CatalogProject, 'product_releases'> | null | undefined): ProductRelease | null {
  const active = getActiveProductReleases(project);
  if (active.length === 0) return null;
  return active.find((r) => r.is_latest) ?? active[0] ?? null;
}

export interface AdminSummary {
  verifiedRevenueBdt: number;
  pendingRevenueBdt: number;
  liveCount: number;
  pendingPaymentCount: number;
  awaitingNsCount: number;
  suspendedCount: number;
  totalPoolCapacity: number;
  usedPoolCapacity: number;
  freeActiveCapacity: number;
  upgradesReadyCount: number;
  cronEligibleCount: number;
}

export function computeAdminSummary(
  projects: CatalogProject[],
  accounts: CfAccountRecord[],
  deployments: DeploymentRecord[],
  nowMs: number = Date.now()
): AdminSummary {
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  let verifiedRevenueBdt = 0;
  let pendingRevenueBdt = 0;
  let liveCount = 0;
  let pendingPaymentCount = 0;
  let awaitingNsCount = 0;
  let suspendedCount = 0;
  let upgradesReadyCount = 0;
  let cronEligibleCount = 0;

  for (const d of deployments) {
    if (d.payment_verified_at && d.status !== 'cancelled_ns_expired') {
      verifiedRevenueBdt += d.amount_bdt;
    } else if (d.status === 'payment_submitted' || d.status === 'awaiting_payment') {
      pendingRevenueBdt += d.amount_bdt;
    }

    if (d.status === 'live') liveCount++;
    if (d.status === 'payment_submitted') pendingPaymentCount++;
    if (d.status === 'awaiting_ns') awaitingNsCount++;
    if (d.status === 'suspended' || d.status === 'suspended_expired') suspendedCount++;

    const proj = projectMap.get(d.project_id);
    if (proj && isUpgradeAvailable(d.deployed_version, proj.bundle_version)) {
      upgradesReadyCount++;
    }

    const nsExpired =
      d.status === 'awaiting_ns' && d.ns_deadline_at && Date.parse(d.ns_deadline_at) <= nowMs;
    const siteExpired =
      d.status === 'live' && d.expires_at && Date.parse(d.expires_at) <= nowMs;
    if (nsExpired || siteExpired) {
      cronEligibleCount++;
    }
  }

  const productionAccounts = accounts.filter((a) => (a.purpose ?? 'production') !== 'demo');
  const totalPoolCapacity = productionAccounts.reduce((sum, a) => sum + a.max_capacity, 0);
  const usedPoolCapacity = productionAccounts.reduce((sum, a) => sum + a.used_capacity, 0);
  const freeActiveCapacity = productionAccounts
    .filter((a) => a.status === 'active')
    .reduce((sum, a) => sum + (a.max_capacity - a.used_capacity), 0);

  return {
    verifiedRevenueBdt,
    pendingRevenueBdt,
    liveCount,
    pendingPaymentCount,
    awaitingNsCount,
    suspendedCount,
    totalPoolCapacity,
    usedPoolCapacity,
    freeActiveCapacity,
    upgradesReadyCount,
    cronEligibleCount,
  };
}

export interface DailyRevenuePoint {
  dateKey: string;
  label: string;
  orders: number;
  verifiedRevenueBdt: number;
  grossRevenueBdt: number;
}

export interface TopProjectSalesPoint {
  projectId: string;
  name: string;
  shortName: string;
  orders: number;
  verifiedRevenueBdt: number;
  grossRevenueBdt: number;
}

export interface RevenueAnalyticsResult {
  dailySeries: DailyRevenuePoint[];
  topProjects: TopProjectSalesPoint[];
  periodOrders: number;
  periodVerifiedRevenueBdt: number;
  avgOrderValueBdt: number;
}

export function computeRevenueAnalytics(
  projects: CatalogProject[],
  deployments: DeploymentRecord[],
  days: number = 14,
  nowMs: number = Date.now()
): RevenueAnalyticsResult {
  const safeDays = Math.max(1, Math.min(90, Math.floor(days)));
  const projectMap = new Map(projects.map((p) => [p.id, p]));

  const toDayKey = (ms: number): string => {
    const d = new Date(ms);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const toDayLabel = (ms: number): string =>
    new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  const dayBuckets = new Map<string, DailyRevenuePoint>();
  const dayKeysOrder: string[] = [];
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;

  for (let offset = safeDays - 1; offset >= 0; offset--) {
    const dayMs = nowMs - offset * ONE_DAY_MS;
    const dateKey = toDayKey(dayMs);
    if (!dayBuckets.has(dateKey)) {
      dayBuckets.set(dateKey, {
        dateKey,
        label: toDayLabel(dayMs),
        orders: 0,
        verifiedRevenueBdt: 0,
        grossRevenueBdt: 0,
      });
      dayKeysOrder.push(dateKey);
    }
  }

  let periodOrders = 0;
  let periodVerifiedRevenueBdt = 0;

  const projectSalesMap = new Map<string, TopProjectSalesPoint>();

  for (const dep of deployments) {
    const isCancelled = dep.status === 'cancelled_ns_expired';
    const isVerified = Boolean(dep.payment_verified_at) && !isCancelled;
    const amount = Number.isFinite(dep.amount_bdt) ? dep.amount_bdt : 0;

    // Daily time-series bucket
    const createdMs = Date.parse(dep.created_at);
    if (!Number.isNaN(createdMs)) {
      const key = toDayKey(createdMs);
      const bucket = dayBuckets.get(key);
      if (bucket && !isCancelled) {
        bucket.orders += 1;
        bucket.grossRevenueBdt += amount;
        if (isVerified) {
          bucket.verifiedRevenueBdt += amount;
          periodVerifiedRevenueBdt += amount;
        }
        periodOrders += 1;
      }
    }

    // Top-selling projects aggregation (all non-cancelled orders)
    if (!isCancelled) {
      const proj = projectMap.get(dep.project_id);
      const fullName = proj?.name || dep.project_name || dep.project_id || 'App';
      const shortName = fullName.length > 18 ? `${fullName.slice(0, 16).trimEnd()}…` : fullName;
      const existing = projectSalesMap.get(dep.project_id) ?? {
        projectId: dep.project_id,
        name: fullName,
        shortName,
        orders: 0,
        verifiedRevenueBdt: 0,
        grossRevenueBdt: 0,
      };
      existing.orders += 1;
      existing.grossRevenueBdt += amount;
      if (isVerified) {
        existing.verifiedRevenueBdt += amount;
      }
      projectSalesMap.set(dep.project_id, existing);
    }
  }

  const dailySeries = dayKeysOrder.map((k) => dayBuckets.get(k)!);
  const topProjects = Array.from(projectSalesMap.values())
    .sort((a, b) => {
      if (b.verifiedRevenueBdt !== a.verifiedRevenueBdt) {
        return b.verifiedRevenueBdt - a.verifiedRevenueBdt;
      }
      if (b.orders !== a.orders) return b.orders - a.orders;
      return b.grossRevenueBdt - a.grossRevenueBdt;
    })
    .slice(0, 6);

  const avgOrderValueBdt =
    periodOrders > 0 ? Math.round(periodVerifiedRevenueBdt / periodOrders) : 0;

  return {
    dailySeries,
    topProjects,
    periodOrders,
    periodVerifiedRevenueBdt,
    avgOrderValueBdt,
  };
}

// ---------------------------------------------------------------------------
// Custom Introduction & Telegram Bot Branding Helpers
// ---------------------------------------------------------------------------

const PRIVATE_OR_LOCAL_HOST_REGEX =
  /^(localhost|127(?:\.\d{1,3}){3}|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|169\.254(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[0-1])(?:\.\d{1,3}){2}|0\.0\.0\.0|\[::1\])$/i;

export function normalizeBotIdSlug(raw: string | null | undefined): string {
  const cleaned = (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  return cleaned || 'default';
}

export function isSafeIntroBannerUrl(raw: string | null | undefined): boolean {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return true; // optional field
  if (trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (PRIVATE_OR_LOCAL_HOST_REGEX.test(parsed.hostname)) return false;
    return Boolean(parsed.hostname && parsed.hostname.includes('.'));
  } catch {
    return false;
  }
}

export function isSafeTelegramButtonUrl(raw: string | null | undefined): boolean {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || trimmed.length > 2048) return false;
  if (trimmed.toLowerCase().startsWith('tg://')) {
    return /^tg:\/\/[a-z0-9_/?=&.%+-]{2,200}$/i.test(trimmed);
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (PRIVATE_OR_LOCAL_HOST_REGEX.test(parsed.hostname)) return false;
    return Boolean(parsed.hostname && parsed.hostname.includes('.'));
  } catch {
    return false;
  }
}

function escapeTelegramHtmlValue(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeTelegramMarkdownValue(val: string): string {
  return val.replace(/([_*`[\]])/g, '\\$1');
}

export function formatBotIntroMessage(
  template: string,
  vars: { user: string; group: string; bot_name: string },
  parseMode: BotIntroParseMode = 'HTML'
): string {
  const safeVal = (v: string) => {
    if (parseMode === 'HTML') return escapeTelegramHtmlValue(v);
    if (parseMode === 'Markdown') return escapeTelegramMarkdownValue(v);
    return v;
  };
  return (template || '')
    .replace(/\{user\}/gi, safeVal(vars.user || 'there'))
    .replace(/\{group\}/gi, safeVal(vars.group || vars.bot_name || 'Community'))
    .replace(/\{bot_name\}/gi, safeVal(vars.bot_name || 'Bot'));
}

// ---------------------------------------------------------------------------
// Automated Master Domain Subdomain Routing Helpers
// ---------------------------------------------------------------------------

export function getSubdomainStatusBadge(
  status?: SubdomainDnsStatus | string | null
): SubdomainStatusBadge {
  if (status === 'live_ssl_active') return 'Live & SSL Active';
  if (status === 'dns_error') return 'DNS Error';
  return 'Propagating';
}

export function normalizeCnameTargetHost(raw: string | null | undefined): {
  valid: boolean;
  host: string;
  error?: string;
} {
  const trimmed = (raw ?? '').trim().toLowerCase();
  if (!trimmed) return { valid: true, host: '' };
  const check = normalizeDomain(trimmed);
  if (!check.valid) {
    return {
      valid: false,
      host: '',
      error: 'CNAME target must be a valid public hostname (for example: app.workers.dev).',
    };
  }
  if (PRIVATE_OR_LOCAL_HOST_REGEX.test(check.normalized)) {
    return { valid: false, host: '', error: 'Private or loopback hostnames are not allowed.' };
  }
  return { valid: true, host: check.normalized };
}

export function generateSubdomainLabel(rawPrefix?: string | null, randomSuffix?: string): string {
  const cleanPrefix = (rawPrefix ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 28);

  const suffix = (
    randomSuffix ??
    Array.from(crypto.getRandomValues(new Uint8Array(4)))
      .map((b) => (b % 36).toString(36))
      .join('')
      .slice(0, 5)
  )
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8) || 'x1a2b';

  const base = cleanPrefix || 'store';
  const combined = `${base}-${suffix}`
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);

  return combined.replace(/-$/, '') || `store-${suffix}`;
}

// ---------------------------------------------------------------------------
// Strict Root Domain Protection (Subdomain-Only Enforcement)
// ---------------------------------------------------------------------------

export const PROTECTED_ROOT_DOMAINS = ['jahid.host', 'jahid.one'] as const;

export const ROOT_DOMAIN_BLOCKED_ERROR =
  'Root domain cannot be used directly. Only subdomains are allowed.';

function normalizeRootList(extraManagedRoots?: Iterable<string | null | undefined>): Set<string> {
  const roots = new Set<string>(PROTECTED_ROOT_DOMAINS);
  if (extraManagedRoots) {
    for (const raw of extraManagedRoots) {
      if (!raw || typeof raw !== 'string') continue;
      const cleaned = raw
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/\/.*$/, '')
        .replace(/^www\./, '')
        .replace(/\.+$/, '');
      if (cleaned) roots.add(cleaned);
    }
  }
  return roots;
}

export function isProtectedRootDomain(
  rawHost: string | null | undefined,
  managedDomainNames?: Iterable<string | null | undefined>
): boolean {
  if (!rawHost || typeof rawHost !== 'string') return false;
  const cleaned = rawHost
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    ?.split('?')[0]
    ?.split('#')[0]
    ?.split(':')[0]
    ?.replace(/^www\./, '')
    .replace(/\.+$/, '');
  if (!cleaned) return false;
  const protectedRoots = normalizeRootList(managedDomainNames);
  return protectedRoots.has(cleaned);
}

export function validateHostAgainstProtectedRoots(
  rawHost: string,
  managedDomainNames?: Iterable<string | null | undefined>
): {
  valid: boolean;
  normalized: string;
  matchedManagedRoot: string | null;
  subdomainLabel: string | null;
  error?: string;
} {
  const domCheck = normalizeDomain(rawHost);
  if (!domCheck.valid) {
    return {
      valid: false,
      normalized: '',
      matchedManagedRoot: null,
      subdomainLabel: null,
      error: domCheck.error,
    };
  }

  const protectedRoots = normalizeRootList(managedDomainNames);
  const host = domCheck.normalized;

  if (protectedRoots.has(host)) {
    return {
      valid: false,
      normalized: host,
      matchedManagedRoot: host,
      subdomainLabel: null,
      error: ROOT_DOMAIN_BLOCKED_ERROR,
    };
  }

  for (const root of protectedRoots) {
    if (host.endsWith(`.${root}`)) {
      const prefix = host.slice(0, -(root.length + 1));
      if (!prefix || prefix.startsWith('.') || prefix.endsWith('.')) {
        return {
          valid: false,
          normalized: host,
          matchedManagedRoot: root,
          subdomainLabel: null,
          error: ROOT_DOMAIN_BLOCKED_ERROR,
        };
      }
      return {
        valid: true,
        normalized: host,
        matchedManagedRoot: root,
        subdomainLabel: prefix,
      };
    }
  }

  return {
    valid: true,
    normalized: host,
    matchedManagedRoot: null,
    subdomainLabel: null,
  };
}

export function normalizeCustomSubdomainLabel(rawLabel: string): {
  valid: boolean;
  label: string;
  error?: string;
} {
  const cleaned = (rawLabel ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (!cleaned) {
    return {
      valid: false,
      label: '',
      error: 'Enter a valid subdomain label (letters, numbers, and hyphens).',
    };
  }
  if (cleaned.length < 2 || cleaned.length > 48) {
    return {
      valid: false,
      label: '',
      error: 'Subdomain prefix must be between 2 and 48 characters.',
    };
  }
  if (cleaned === 'www') {
    return {
      valid: false,
      label: '',
      error: ROOT_DOMAIN_BLOCKED_ERROR,
    };
  }
  return { valid: true, label: cleaned };
}

// ---------------------------------------------------------------------------
// Auto-Fill Product Details & Description Generator
// ---------------------------------------------------------------------------

export const LEGACY_GENERIC_PRODUCT_DESCRIPTION =
  'Pre-built bundle deployed with isolated site data and automatic HTTPS protection.';

export interface AutoProductDetailsResult {
  tagline: string;
  description: string;
  features: string[];
  who_its_for: string[];
  whats_included: string[];
}

function humanizeProductTitle(rawName?: string | null, rawRepo?: string | null): string {
  const repoLeaf = (rawRepo ?? '').split('/').pop()?.trim() ?? '';
  const candidate = (rawName ?? '').trim() || repoLeaf || 'Ready App';
  return candidate
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildAutoProductDetails(input: {
  name?: string | null;
  slug?: string | null;
  github_repo?: string | null;
  domain_mode?: DomainMode;
  root_domain?: string | null;
}): AutoProductDetailsResult {
  const root = normalizeDomain(input.root_domain ?? '').normalized || DEFAULT_MANAGED_ROOT_DOMAIN;
  const repoLeaf = (input.github_repo ?? '').split('/').pop() ?? '';
  const haystack = `${input.name ?? ''} ${input.slug ?? ''} ${repoLeaf}`.toLowerCase();
  const displayName = humanizeProductTitle(input.name, input.github_repo);
  const linkFeature =
    input.domain_mode === 'free_subdomain'
      ? `Free instant *.${root} web link included`
      : `Works with your own domain or free *.${root} link`;

  const baseIncluded = [
    'Ready-to-use website or bot — hosted and managed for you',
    input.domain_mode === 'free_subdomain'
      ? `Free instant *.${root} web link (no extra domain cost)`
      : `Free *.${root} link or easy connection for your own domain`,
    'Private data storage & automatic security lock (HTTPS)',
    'Automatic updates & zero server maintenance',
  ];

  if (/tele[-_\s]?group|group[-_\s]?bot|tg[-_\s]?group/.test(haystack)) {
    return {
      tagline: 'Manage Telegram groups automatically with welcome messages & spam protection.',
      description:
        `${displayName} helps you run busy Telegram groups effortlessly from a simple web dashboard. Greet new members automatically, block spam links and floods, schedule group announcements, and keep track of member activity in one private place.`,
      features: [
        'Custom welcome cards, group rules & clickable buttons',
        'Automatic spam, link blocking & flood protection',
        'Scheduled group announcements & admin controls',
        linkFeature,
      ],
      who_its_for: [
        'Telegram community owners & group moderators',
        'Online course, crypto, or gaming communities',
        'Businesses running customer support groups',
      ],
      whats_included: baseIncluded,
    };
  }

  if (/topup[-_\s]?buzz|topup|recharge/.test(haystack)) {
    return {
      tagline: 'Sell game top-ups, diamonds & gift cards online with automated checkout.',
      description:
        `${displayName} gives you a complete ready-made store to sell game credits, diamonds, vouchers, and mobile top-ups. Customers can browse packages, pay easily with bKash, Nagad, Rocket, or USDT, and track their orders live while you manage prices and profits from your dashboard.`,
      features: [
        'Clean game credit, diamond & digital voucher storefront',
        'Built-in bKash, Nagad, Rocket & USDT checkout',
        'Live order queue, reseller pricing & profit summary',
        linkFeature,
      ],
      who_its_for: [
        'Game top-up & diamond shop owners',
        'Digital voucher & gift card sellers',
        'Entrepreneurs launching a fast recharge business',
      ],
      whats_included: baseIncluded,
    };
  }

  if (/telesync|sync[-_\s]?cloud/.test(haystack)) {
    return {
      tagline: 'Turn Telegram channels into a fast personal cloud drive & media library.',
      description:
        `${displayName} turns your Telegram bots and private channels into an organized online drive and media player. Upload, organize into folders, search files in seconds, and share clean download or streaming links with expiry controls.`,
      features: [
        'Organize files from Telegram channels into neat folders',
        'Fast online video & audio streaming with share links',
        'Instant search & private access controls',
        linkFeature,
      ],
      who_its_for: [
        'Content creators & media communities',
        'Teams sharing large videos, files & archives',
        'Anyone wanting a simple personal file portal',
      ],
      whats_included: baseIncluded,
    };
  }

  if (/televault|vault|passdesk/.test(haystack)) {
    return {
      tagline: 'Store and deliver license keys, digital files & private accounts safely.',
      description:
        `${displayName} is a private digital locker and automated delivery system. Safely store software license keys, digital downloads, and VIP access items, then deliver them automatically via one-time links with instant Telegram alerts.`,
      features: [
        'Safe storage for license keys, accounts & digital files',
        'One-time unlock links that protect against sharing',
        'Instant Telegram notifications & low-stock alerts',
        linkFeature,
      ],
      who_its_for: [
        'Software, script & license key sellers',
        'Digital product creators selling private downloads',
        'Shops needing safe, instant digital delivery',
      ],
      whats_included: baseIncluded,
    };
  }

  if (/teleshop|tele[-_\s]?shop/.test(haystack)) {
    return {
      tagline: 'Sell digital products & subscriptions inside Telegram and on the web.',
      description:
        `${displayName} gives you both a Telegram Mini App and a full web shop for selling digital products, subscriptions, and services. Manage your product catalog, accept mobile wallet or crypto payments, and send instant order receipts automatically.`,
      features: [
        'Works inside Telegram Mini App and any web browser',
        'Automatic digital product & subscription delivery',
        'Easy bKash, Nagad, Rocket & crypto checkout',
        linkFeature,
      ],
      who_its_for: [
        'Digital store owners selling directly to Telegram users',
        'Subscription & membership sellers',
        'Small online shops wanting instant checkout',
      ],
      whats_included: baseIncluded,
    };
  }

  if (/tg[-_\s]?task|task[-_\s]?bot/.test(haystack)) {
    return {
      tagline: 'Run Telegram micro-tasks, referral rewards & community growth campaigns.',
      description:
        `${displayName} automates simple user tasks, verifies Telegram channel or group joins, tracks friend referrals, and manages user reward balances from one easy admin dashboard.`,
      features: [
        'Automatic Telegram channel & group join verification',
        'Built-in referral tracking & user reward wallet',
        'Simple payout approval queue & anti-cheat checks',
        linkFeature,
      ],
      who_its_for: [
        'Marketers growing Telegram channels & groups',
        'Airdrop, giveaway & referral campaign organizers',
        'Community builders rewarding active members',
      ],
      whats_included: baseIncluded,
    };
  }

  if (/takapulse|pay|gateway|wallet|checkout/.test(haystack)) {
    return {
      tagline: 'Accept mobile wallet & crypto payments with automatic verification.',
      description:
        `${displayName} is your own branded payment collection and checkout hub supporting bKash, Nagad, Rocket, and crypto. Create payment links, automatically verify transactions, and view every payment in a clean live dashboard.`,
      features: [
        'Clean branded checkout pages for your customers',
        'Automatic mobile wallet & Transaction ID verification',
        'Live payment history & duplicate-payment protection',
        linkFeature,
      ],
      who_its_for: [
        'Online merchants & digital shop owners',
        'Freelancers & service agencies collecting payments',
        'Multi-store brands needing one central checkout',
      ],
      whats_included: baseIncluded,
    };
  }

  if (/smm|boost/.test(haystack)) {
    return {
      tagline: 'Launch your own automated social media marketing & follower service panel.',
      description:
        `${displayName} is a complete social media growth storefront with automatic order syncing, custom profit margins, client wallet deposits, and live order tracking for your customers.`,
      features: [
        'Automatic service syncing & live order status updates',
        'Set your own profit margins & service categories',
        'Customer wallet balance & instant order history',
        linkFeature,
      ],
      who_its_for: [
        'Social media marketing agencies & resellers',
        'Digital service freelancers selling growth packages',
        'Entrepreneurs starting an automated SMM business',
      ],
      whats_included: baseIncluded,
    };
  }

  if (/\bbot\b|\btg\b|telegram/.test(haystack)) {
    return {
      tagline: 'Always-online Telegram bot with an easy web control panel.',
      description:
        `${displayName} gives you an always-online Telegram bot paired with a private web dashboard. Manage bot replies, subscribers, broadcasts, and settings anytime from your browser without touching servers or code.`,
      features: [
        'Fast, always-online Telegram bot with custom commands',
        'Easy web dashboard for users, broadcasts & settings',
        'Private data storage for your bot & members',
        linkFeature,
      ],
      who_its_for: [
        'Business owners automating customer chats & alerts',
        'Channel & community managers on Telegram',
        'Creators launching a custom Telegram service',
      ],
      whats_included: baseIncluded,
    };
  }

  return {
    tagline: `Ready-to-launch ${displayName} website hosted for you with automatic SSL.`,
    description:
      `${displayName} is a complete, ready-to-run website or web app set up on your own private link. Everything is hosted, secured with HTTPS, and kept updated automatically so you can focus on your customers.`,
    features: [
      'Private website & admin dashboard ready in minutes',
      'Fast global loading with automatic security lock (SSL)',
      'Automatic future updates that keep your data safe',
      linkFeature,
    ],
    who_its_for: [
      'Business owners launching quickly without hiring developers',
      'Creators & sellers wanting a reliable online storefront',
      'Anyone looking for a hassle-free ready website',
    ],
    whats_included: baseIncluded,
  };
}

export function resolveProductDetails(
  project: Pick<CatalogProject, 'name' | 'slug' | 'github_repo' | 'tagline' | 'description' | 'features' | 'domain_mode'>,
  rootDomain: string = DEFAULT_MANAGED_ROOT_DOMAIN
): {
  tagline: string;
  description: string;
  features: string[];
  who_its_for: string[];
  whats_included: string[];
} {
  const auto = buildAutoProductDetails({
    name: project.name,
    slug: project.slug,
    github_repo: project.github_repo,
    domain_mode: project.domain_mode,
    root_domain: rootDomain,
  });

  const cleanTagline = (project.tagline ?? '').trim();
  const cleanDesc = (project.description ?? '').trim();
  const isGenericBoilerplate =
    !cleanDesc ||
    cleanDesc === LEGACY_GENERIC_PRODUCT_DESCRIPTION ||
    cleanTagline === 'Managed edge web deployment';

  const features =
    Array.isArray(project.features) && project.features.length > 0
      ? project.features
      : auto.features;

  return {
    tagline: cleanTagline && cleanTagline !== 'Managed edge web deployment' ? cleanTagline : auto.tagline,
    description: !isGenericBoilerplate && cleanDesc ? cleanDesc : auto.description,
    features,
    who_its_for: auto.who_its_for,
    whats_included: auto.whats_included,
  };
}

// ============================================================================
// External Admin & Automation API + Remote Plugin (.install) Types
// ============================================================================

export type AdminApiScope =
  | 'users:read'
  | 'users:write'
  | 'products:read'
  | 'products:write'
  | 'orders:read'
  | 'orders:write'
  | 'stats:read'
  | 'coupons:read'
  | 'coupons:write'
  | 'demos:read'
  | 'demos:write'
  | 'plugins:read'
  | 'plugins:write';

export const ALL_ADMIN_API_SCOPES: readonly AdminApiScope[] = [
  'users:read',
  'users:write',
  'products:read',
  'products:write',
  'orders:read',
  'orders:write',
  'stats:read',
  'coupons:read',
  'coupons:write',
  'demos:read',
  'demos:write',
  'plugins:read',
  'plugins:write',
] as const;

export type PurchaseForUserBillingMode = 'deduct_wallet' | 'admin_comp' | 'mark_paid';

export interface PurchaseForUserRequest {
  user_id: string;
  product_id: string;
  subdomain?: string;
  custom_domain?: string;
  billing_mode: PurchaseForUserBillingMode;
  note?: string;
  auto_deploy?: boolean;
}

export type ExternalOrderActionType =
  | 'suspend'
  | 'resume'
  | 'renew'
  | 'delete'
  | 'update_domain'
  | 'redeploy';

export interface ExternalOrderActionRequest {
  action: ExternalOrderActionType;
  days?: number;
  custom_domain?: string;
  ref?: string;
  release_tag?: string;
}

export interface ExternalOrderSummary {
  id: string;
  user_id: string;
  product_id: string;
  subdomain: string | null;
  custom_domain: string | null;
  status: DeploymentStatus;
  expires_at: string | null;
  created_at: string;
}

export interface ExternalAdminStats {
  total_users: number;
  active_orders: number;
  pending_orders: number;
  today_revenue: number;
  active_demos: number;
}

export type ExternalUserStatus = 'active' | 'banned';
export type ExternalUserRole = 'user' | 'reseller' | 'admin';

export interface ExternalUserPatchRequest {
  status?: ExternalUserStatus;
  role?: ExternalUserRole;
  new_password?: string;
}

export type CouponDiscountType = 'percent' | 'fixed';

export interface CouponRecord {
  id: string;
  code: string;
  discount_type: CouponDiscountType;
  discount_value: number;
  max_uses: number | null;
  used_count: number;
  is_active: boolean;
  expires_at: string | null;
  created_at: string;
  updated_at?: string;
}

export interface ExternalProductPatchRequest {
  price?: number;
  is_active?: boolean;
  maintenance_mode?: boolean;
}

export interface OutgoingWebhookConfig {
  enabled: boolean;
  telegram_webhook_url: string;
  telegram_bot_token_configured: boolean;
  telegram_bot_token_hint: string | null;
  admin_chat_id: string;
}

export interface AdminApiKeyRecord {
  id: string;
  name: string;
  key_prefix: string;
  scopes: AdminApiScope[];
  is_active: boolean;
  last_used_at: string | null;
  created_at: string;
}

export interface WalletTransactionRecord {
  id: string;
  user_id: string;
  type: 'credit' | 'debit';
  amount: number;
  balance_after: number;
  reason: string;
  actor: string;
  created_at: string;
}

export type ExternalDemoBuildStatus = 'queued' | 'building' | 'live' | 'failed';

export interface ExternalDemoSummary {
  id: string;
  project_id: string;
  project_slug: string;
  project_name: string;
  subdomain: string | null;
  demo_url: string | null;
  status: ExternalDemoBuildStatus;
  dns_status: string | null;
  github_run_url: string | null;
  last_error: string | null;
  last_deployed_at: string;
}

export interface PluginManifestSchema {
  name: string;
  version: string;
  description?: string;
  author?: string;
  category?: string;
  homepage?: string;
  template_repo?: string;
  commands?: string[];
  permissions?: string[];
  tags?: string[];
}

export interface InstalledPluginRecord {
  id: string;
  name: string;
  version: string;
  source_url: string;
  manifest: PluginManifestSchema;
  is_enabled: boolean;
  installed_at: string;
}

export interface CatalogPluginManifestItem extends PluginManifestSchema {
  id: string;
  slug: string;
  source_type: 'd1_catalog' | 'builtin_config';
  manifest_url: string;
  installed?: boolean;
}
