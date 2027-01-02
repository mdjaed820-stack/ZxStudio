import {
  ALL_ADMIN_API_SCOPES,
  type AdminApiScope,
  type ExternalDemoBuildStatus,
  type PluginManifestSchema,
} from './types';

const MAX_MANIFEST_BYTES = 131_072; // 128 KB hard cap
const VALID_SCOPE_SET = new Set<string>(ALL_ADMIN_API_SCOPES);

export function normalizeAdminApiScopes(raw: unknown): AdminApiScope[] {
  if (!Array.isArray(raw)) {
    return [...ALL_ADMIN_API_SCOPES];
  }
  const unique = new Set<AdminApiScope>();
  for (const item of raw) {
    if (typeof item === 'string' && VALID_SCOPE_SET.has(item.trim())) {
      unique.add(item.trim() as AdminApiScope);
    }
  }
  return unique.size > 0 ? Array.from(unique) : [...ALL_ADMIN_API_SCOPES];
}

export function parseStoredApiScopes(scopesJson: string | null | undefined): AdminApiScope[] {
  if (!scopesJson) return [...ALL_ADMIN_API_SCOPES];
  try {
    const parsed: unknown = JSON.parse(scopesJson);
    return normalizeAdminApiScopes(parsed);
  } catch {
    return [...ALL_ADMIN_API_SCOPES];
  }
}

export function hasRequiredApiScope(
  scopes: readonly AdminApiScope[],
  required: AdminApiScope
): boolean {
  return scopes.includes(required);
}

export function hasAnyRequiredApiScope(
  scopes: readonly AdminApiScope[],
  acceptable: readonly AdminApiScope[]
): boolean {
  return acceptable.some((scope) => scopes.includes(scope));
}

export function normalizeCouponCode(raw: string): {
  valid: boolean;
  code: string;
  error: string | null;
} {
  const cleaned = (raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  if (!/^[A-Z0-9_-]{2,32}$/.test(cleaned)) {
    return {
      valid: false,
      code: '',
      error: 'Coupon code must be 2–32 uppercase letters, digits, hyphens, or underscores.',
    };
  }
  return { valid: true, code: cleaned, error: null };
}

export function validateTelegramChatId(raw: string): {
  valid: boolean;
  chatId: string;
  error: string | null;
} {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    return { valid: true, chatId: '', error: null };
  }
  if (/^-?[0-9]{4,20}$/.test(trimmed) || /^@[a-zA-Z0-9_]{4,64}$/.test(trimmed)) {
    return { valid: true, chatId: trimmed, error: null };
  }
  return {
    valid: false,
    chatId: '',
    error: 'Admin chat ID must be a numeric Telegram chat/group ID or @channel username.',
  };
}

export function validateOutgoingWebhookUrl(rawUrl: string): RemoteUrlValidationResult {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) {
    return { valid: true, normalizedUrl: '', error: null };
  }
  return validateRemoteManifestUrl(trimmed);
}

/**
 * Generates a cryptographically strong API key prefixed with `zx_live_`.
 * Returns the raw key (shown once to Admin) and safe display prefix.
 */
export function generateExternalApiKey(): { rawKey: string; keyPrefix: string } {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const rawKey = `zx_live_${hex}`;
  const keyPrefix = `${rawKey.slice(0, 14)}…${rawKey.slice(-4)}`;
  return { rawKey, keyPrefix };
}

/**
 * Maps internal demo_deployments status to External API status vocabulary:
 * 'queued' | 'building' | 'live' | 'failed'.
 */
export function mapExternalDemoStatus(input: {
  status: string | null | undefined;
  github_run_url?: string | null;
  updated_at?: string | null;
}): ExternalDemoBuildStatus {
  const s = (input.status ?? '').toLowerCase().trim();
  if (s === 'live') return 'live';
  if (s === 'failed') return 'failed';
  if (s === 'queued') return 'queued';
  if (s === 'building') return 'building';
  if (s === 'provisioning' || s === 'updating') {
    if (input.github_run_url && input.github_run_url.trim()) {
      return 'building';
    }
    const updatedMs = input.updated_at ? Date.parse(input.updated_at) : NaN;
    if (Number.isFinite(updatedMs) && Date.now() - updatedMs < 8000) {
      return 'queued';
    }
    return 'building';
  }
  return 'queued';
}

function isPrivateOrBlockedIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false;
    // Reject leading-zero octal ambiguity (e.g., 0177.0.0.1)
    if (part.length > 1 && part.startsWith('0')) return true;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return true;
    nums.push(n);
  }
  const [a, b] = nums;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateOrBlockedHost(rawHostname: string): boolean {
  const host = rawHostname.trim().toLowerCase().replace(/\.$/, '');
  if (!host) return true;

  // Strip IPv6 brackets
  const unbracketed = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;

  // Block any IPv6 literal (loopback ::1, ULA fc00::/7, link-local fe80::/10, IPv4-mapped ::ffff:...)
  if (unbracketed.includes(':')) return true;

  // Block localhost / internal / metadata hostnames
  if (
    unbracketed === 'localhost' ||
    unbracketed === 'metadata' ||
    unbracketed === 'metadata.google.internal' ||
    unbracketed === 'instance-data' ||
    unbracketed.endsWith('.localhost') ||
    unbracketed.endsWith('.local') ||
    unbracketed.endsWith('.internal') ||
    unbracketed.endsWith('.home.arpa') ||
    unbracketed.endsWith('.lan')
  ) {
    return true;
  }

  // Block single-integer / hex / octal IP representations (e.g. 2130706433, 0x7f000001)
  if (/^(0x[0-9a-f]+|\d+)$/i.test(unbracketed)) return true;

  // Block private/loopback/link-local IPv4 literals
  if (/^[\d.]+$/.test(unbracketed)) {
    return true;
  }
  if (isPrivateOrBlockedIpv4(unbracketed)) return true;

  // Must be a public domain with a valid TLD
  if (!unbracketed.includes('.')) return true;
  const labels = unbracketed.split('.');
  const tld = labels[labels.length - 1] ?? '';
  if (!/^[a-z]{2,24}$/.test(tld)) return true;
  if (labels.some((lbl) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(lbl))) {
    return true;
  }

  return false;
}

export interface RemoteUrlValidationResult {
  valid: boolean;
  normalizedUrl: string | null;
  error: string | null;
}

/**
 * Strictly validates a remote plugin/template manifest URL:
 * - https:// only
 * - no embedded credentials or non-443 ports
 * - blocks localhost, private IPs, metadata hosts, and malformed domains
 */
export function validateRemoteManifestUrl(rawUrl: string): RemoteUrlValidationResult {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed || trimmed.length > 512) {
    return { valid: false, normalizedUrl: null, error: 'Provide a valid HTTPS manifest URL (max 512 chars).' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, normalizedUrl: null, error: 'Malformed URL format.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, normalizedUrl: null, error: 'Only https:// manifest URLs are permitted.' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, normalizedUrl: null, error: 'Credentials inside manifest URLs are not allowed.' };
  }

  if (parsed.port && parsed.port !== '443') {
    return { valid: false, normalizedUrl: null, error: 'Custom ports are not permitted on manifest URLs.' };
  }

  if (isPrivateOrBlockedHost(parsed.hostname)) {
    return {
      valid: false,
      normalizedUrl: null,
      error: 'Blocked host: localhost, private IPs, and internal hosts are not allowed.',
    };
  }

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    error: null,
  };
}

export function normalizePluginSlug(raw: string): string {
  return (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\.json$/i, '')
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
}

const TRUSTED_SELF_PLUGIN_HOSTS = new Set<string>([
  'jahid.one',
  'www.jahid.one',
  'jahid.host',
  'www.jahid.host',
]);

export function matchSameOriginPluginUrl(
  rawUrl: string,
  extraAllowedHosts: readonly string[] = []
): {
  isSameOrigin: boolean;
  parsed: URL | null;
  candidateSlug: string | null;
} {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed || trimmed.length > 512) {
    return { isSameOrigin: false, parsed: null, candidateSlug: null };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { isSameOrigin: false, parsed: null, candidateSlug: null };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { isSameOrigin: false, parsed: null, candidateSlug: null };
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  const extraSet = new Set(extraAllowedHosts.map((h) => h.trim().toLowerCase()).filter(Boolean));
  const isTrustedHost = TRUSTED_SELF_PLUGIN_HOSTS.has(host) || extraSet.has(host);

  if (!isTrustedHost) {
    return { isSameOrigin: false, parsed, candidateSlug: null };
  }

  const path = parsed.pathname.replace(/\/+$/, '');
  const querySlug = parsed.searchParams.get('slug') ?? parsed.searchParams.get('id');
  if (querySlug) {
    const clean = normalizePluginSlug(querySlug);
    if (clean) {
      return { isSameOrigin: true, parsed, candidateSlug: clean };
    }
  }

  const catalogMatch = path.match(/^\/api\/v1\/plugins\/catalog\/([^/]+)(?:\/manifest(?:\.json)?)?$/i);
  if (catalogMatch?.[1]) {
    return {
      isSameOrigin: true,
      parsed,
      candidateSlug: normalizePluginSlug(catalogMatch[1]),
    };
  }

  const pluginPathMatch = path.match(/^\/(?:plugins|manifests)\/([^/]+?)(?:\.json)?$/i);
  if (pluginPathMatch?.[1]) {
    return {
      isSameOrigin: true,
      parsed,
      candidateSlug: normalizePluginSlug(pluginPathMatch[1]),
    };
  }

  const singleSegmentMatch = path.match(/^\/([a-z0-9_-]{2,64})(?:\.json)?$/i);
  if (singleSegmentMatch?.[1]) {
    return {
      isSameOrigin: true,
      parsed,
      candidateSlug: normalizePluginSlug(singleSegmentMatch[1]),
    };
  }

  return { isSameOrigin: true, parsed, candidateSlug: null };
}

export interface ManifestValidationResult {
  valid: boolean;
  manifest: PluginManifestSchema | null;
  error: string | null;
}

function sanitizeOptionalString(val: unknown, maxLen: number): string | undefined {
  if (typeof val !== 'string') return undefined;
  const cleaned = val.trim().slice(0, maxLen);
  return cleaned.length > 0 ? cleaned : undefined;
}

function sanitizeStringArray(val: unknown, maxItems: number, maxLen: number): string[] | undefined {
  if (!Array.isArray(val)) return undefined;
  const out: string[] = [];
  for (const item of val) {
    if (typeof item === 'string') {
      const cleaned = item.trim().slice(0, maxLen);
      if (cleaned) out.push(cleaned);
    }
    if (out.length >= maxItems) break;
  }
  return out.length > 0 ? out : undefined;
}

/**
 * Validates and sanitizes a parsed plugin/template JSON manifest.
 * Strictly data-only (no executable code fields are evaluated or retained).
 */
export function validatePluginManifest(raw: unknown): ManifestValidationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, manifest: null, error: 'Manifest must be a valid JSON object.' };
  }
  const obj = raw as Record<string, unknown>;

  const name = sanitizeOptionalString(obj.name, 80);
  if (!name || name.length < 2) {
    return { valid: false, manifest: null, error: 'Manifest requires a "name" string (2–80 chars).' };
  }

  const version = sanitizeOptionalString(obj.version, 32);
  if (!version || !/^[0-9A-Za-z._+-]{1,32}$/.test(version)) {
    return {
      valid: false,
      manifest: null,
      error: 'Manifest requires a valid "version" string (e.g., "1.0.0").',
    };
  }

  const rawHomepage = sanitizeOptionalString(obj.homepage, 256);
  let safeHomepage: string | undefined;
  if (rawHomepage) {
    const check = validateRemoteManifestUrl(rawHomepage);
    if (check.valid && check.normalizedUrl) {
      safeHomepage = check.normalizedUrl;
    }
  }

  const rawRepo = sanitizeOptionalString(obj.template_repo ?? obj.repo, 120);
  const safeRepo =
    rawRepo && /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(rawRepo) ? rawRepo : undefined;

  const manifest: PluginManifestSchema = {
    name,
    version,
    description: sanitizeOptionalString(obj.description, 320),
    author: sanitizeOptionalString(obj.author, 80),
    category: sanitizeOptionalString(obj.category, 40),
    homepage: safeHomepage,
    template_repo: safeRepo,
    commands: sanitizeStringArray(obj.commands, 25, 48),
    permissions: sanitizeStringArray(obj.permissions, 20, 48),
    tags: sanitizeStringArray(obj.tags, 12, 32),
  };

  return { valid: true, manifest, error: null };
}

/**
 * Fetches and validates a remote HTTPS JSON plugin/template manifest with
 * strict SSRF protection (manual redirect rejection, timeout, size cap).
 */
export async function fetchAndValidateRemoteManifest(rawUrl: string): Promise<{
  ok: boolean;
  sourceUrl: string | null;
  manifest: PluginManifestSchema | null;
  error: string | null;
}> {
  const urlCheck = validateRemoteManifestUrl(rawUrl);
  if (!urlCheck.valid || !urlCheck.normalizedUrl) {
    return { ok: false, sourceUrl: null, manifest: null, error: urlCheck.error };
  }

  try {
    const res = await fetch(urlCheck.normalizedUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        Accept: 'application/json, text/plain;q=0.9',
        'User-Agent': 'ZxStudio-PluginInstaller/1.0',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (res.status >= 300 && res.status < 400) {
      return {
        ok: false,
        sourceUrl: urlCheck.normalizedUrl,
        manifest: null,
        error: 'Manifest URL returned a redirect; provide the final direct https:// raw JSON URL.',
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        sourceUrl: urlCheck.normalizedUrl,
        manifest: null,
        error: `Remote manifest returned HTTP ${res.status}.`,
      };
    }

    const contentLengthHeader = res.headers.get('content-length');
    if (contentLengthHeader && Number(contentLengthHeader) > MAX_MANIFEST_BYTES) {
      return {
        ok: false,
        sourceUrl: urlCheck.normalizedUrl,
        manifest: null,
        error: 'Manifest exceeds the 128 KB maximum size limit.',
      };
    }

    const bodyText = await res.text();
    if (bodyText.length > MAX_MANIFEST_BYTES) {
      return {
        ok: false,
        sourceUrl: urlCheck.normalizedUrl,
        manifest: null,
        error: 'Manifest payload exceeds the 128 KB maximum size limit.',
      };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      return {
        ok: false,
        sourceUrl: urlCheck.normalizedUrl,
        manifest: null,
        error: 'Remote URL did not return valid JSON.',
      };
    }

    const validation = validatePluginManifest(parsed);
    if (!validation.valid || !validation.manifest) {
      return {
        ok: false,
        sourceUrl: urlCheck.normalizedUrl,
        manifest: null,
        error: validation.error ?? 'Invalid plugin manifest schema.',
      };
    }

    return {
      ok: true,
      sourceUrl: urlCheck.normalizedUrl,
      manifest: validation.manifest,
      error: null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to fetch remote manifest.';
    return {
      ok: false,
      sourceUrl: urlCheck.normalizedUrl,
      manifest: null,
      error: `Manifest fetch failed: ${message}`,
    };
  }
}
