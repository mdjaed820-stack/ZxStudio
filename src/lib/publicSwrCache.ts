import type { CatalogProject, PublicManagedDomainOption, SystemSettings } from '../../lib/types';

export type PublicSwrKey = 'catalog' | 'categories' | 'branding' | 'managed_domains';

export const DEFAULT_SWR_TTL_MS = 3 * 60 * 1000; // 3 minutes fresh window (2–5 min TTL)
export const MAX_SWR_STALE_MS = 24 * 60 * 60 * 1000; // Serve stale instantly for up to 24h while revalidating

const STORAGE_PREFIX = 'zxstudio_swr_v1:';

interface SwrEnvelope<T> {
  data: T;
  savedAt: number;
}

export interface SwrReadResult<T> {
  data: T;
  isFresh: boolean;
  savedAt: number;
}

export interface CachedBrandingPayload {
  site_name?: string;
  site_tagline?: string;
  bot_id?: string;
  bot_name?: string;
  bot_tagline?: string;
  logo_url?: string | null;
  favicon_url?: string | null;
  google_login_enabled?: boolean;
  takapulse_enabled?: boolean;
  support_telegram?: string;
  support_whatsapp?: string;
  support_email?: string;
  origin?: string;
}

export interface CachedManagedDomainsPayload {
  domains: PublicManagedDomainOption[];
  protected_roots: string[];
}

export interface CachedCatalogPayload {
  projects: CatalogProject[];
}

// Fast in-memory L1 cache (0ms reads across SPA navigation)
const memoryCache = new Map<PublicSwrKey, SwrEnvelope<unknown>>();

function storageKey(key: PublicSwrKey): string {
  return `${STORAGE_PREFIX}${key}`;
}

export function readPublicSwrCache<T>(
  key: PublicSwrKey,
  ttlMs = DEFAULT_SWR_TTL_MS,
  now = Date.now()
): SwrReadResult<T> | null {
  let envelope = memoryCache.get(key) as SwrEnvelope<T> | undefined;

  if (!envelope && typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(storageKey(key));
      if (raw) {
        const parsed = JSON.parse(raw) as SwrEnvelope<T>;
        if (parsed && typeof parsed.savedAt === 'number' && parsed.data !== undefined) {
          envelope = parsed;
          memoryCache.set(key, parsed);
        }
      }
    } catch {
      // Ignore storage access / corrupt JSON errors
    }
  }

  if (!envelope) return null;

  const age = now - envelope.savedAt;
  if (age < 0 || age > MAX_SWR_STALE_MS) {
    memoryCache.delete(key);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(storageKey(key));
      } catch {
        // Ignore storage errors
      }
    }
    return null;
  }

  return {
    data: envelope.data,
    isFresh: age <= ttlMs,
    savedAt: envelope.savedAt,
  };
}

export function writePublicSwrCache<T>(key: PublicSwrKey, data: T, now = Date.now()): void {
  const envelope: SwrEnvelope<T> = { data, savedAt: now };
  memoryCache.set(key, envelope);

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(storageKey(key), JSON.stringify(envelope));
    } catch {
      // Ignore storage quota / private-mode errors
    }
  }
}

export function invalidatePublicSwrCache(keys?: PublicSwrKey[]): void {
  const targets: PublicSwrKey[] = keys ?? ['catalog', 'categories', 'branding', 'managed_domains'];
  for (const key of targets) {
    memoryCache.delete(key);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(storageKey(key));
      } catch {
        // Ignore storage errors
      }
    }
  }
}

export function mergeCachedBrandingIntoSettings(
  base: SystemSettings,
  data: CachedBrandingPayload | null | undefined
): SystemSettings {
  if (!data) return base;
  return {
    ...base,
    site_name: data.site_name || base.site_name,
    site_tagline: data.site_tagline ?? base.site_tagline,
    bot_id: data.bot_id ?? base.bot_id,
    bot_name: data.bot_name ?? base.bot_name,
    bot_tagline: data.bot_tagline ?? base.bot_tagline,
    logo_url: data.logo_url ?? base.logo_url,
    favicon_url: data.favicon_url ?? base.favicon_url,
    google_login_enabled:
      typeof data.google_login_enabled === 'boolean'
        ? data.google_login_enabled
        : base.google_login_enabled,
    support_telegram: data.support_telegram ?? base.support_telegram,
    support_whatsapp: data.support_whatsapp ?? base.support_whatsapp,
    support_email: data.support_email ?? base.support_email,
    takapulse_enabled:
      typeof data.takapulse_enabled === 'boolean'
        ? data.takapulse_enabled
        : base.takapulse_enabled,
  };
}
