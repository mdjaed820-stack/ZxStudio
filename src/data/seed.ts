import type { CatalogProject, SystemSettings } from '../../lib/types';

/**
 * Clean production defaults (blank UI fallbacks only).
 * ZERO mock orders, ZERO fake deployments, ZERO fake buyers, ZERO fake pool accounts,
 * ZERO hardcoded catalog projects, and ZERO demo releases exist anywhere in the bundle.
 * All catalog packages, releases, orders, accounts, and settings are loaded exclusively from Cloudflare D1.
 */
export const DEFAULT_SYSTEM_SETTINGS: SystemSettings = {
  site_name: 'Auto Web Delivery',
  site_tagline: 'Managed Web Apps & Instant Custom Domains',
  site_url: '',
  logo_url: null,
  favicon_url: null,
  google_login_enabled: false,
  google_client_id: '',
  google_client_secret_enc: null,
  google_client_secret_hint: null,
  google_client_secret_configured: false,
  support_telegram: '',
  support_whatsapp: '',
  support_email: '',
  bkash_number: '',
  nagad_number: '',
  rocket_number: '',
  takapulse_gateway_url: '',
  takapulse_enabled: false,
  takapulse_brand_key_configured: false,
  ns_deadline_hours: 72,
  default_billing_days: 30,
  master_r2_bucket: 'zxstudio-assets',
  master_panel_url: '',
  github_org: '',
  github_default_workflow: 'provision.yml',
  github_token_configured: false,
  github_token_hint: null,
  auto_suspend_expired: true,
  bot_id: 'default',
  bot_name: '',
  bot_tagline: '',
  bot_welcome_message:
    'Welcome, <b>{user}</b>!\n\nYou are connected to <b>{bot_name}</b>. Use the buttons below to explore our channel, storefront, or reach support.',
  bot_parse_mode: 'HTML',
  bot_intro_banner_url: '',
  bot_intro_buttons: [],
  bot_token_configured: false,
  bot_token_hint: null,
  bot_webhook_secret_configured: false,
  bot_webhook_secret_hint: null,
  master_domain: '',
  cloudflare_zone_id: '',
  default_cname_target: '',
  cloudflare_dns_token_configured: false,
  cloudflare_dns_token_hint: null,
};

export const DEFAULT_CATALOG_PROJECTS: CatalogProject[] = [];

