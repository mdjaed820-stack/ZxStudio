import {
  AlertTriangle,
  ExternalLink,
  Loader2,
  RefreshCw,
  Rss,
  Sparkles,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  safeHttpsUrl,
  type CatalogProject,
  type ExternalReleaseFeedData,
  type ExternalReleaseFeedItem,
} from '../../lib/types';
import { useI18n } from '../lib/i18n';
import { HighlightText } from './MotionPrimitives';
import { formatRelativeDate } from './StatusText';

const FEED_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

interface CachedFeedEntry {
  data: ExternalReleaseFeedData;
  cachedAt: number;
}

const releaseFeedCache = new Map<string, CachedFeedEntry>();

function normalizeClientFeedPayload(raw: unknown, feedUrl: string): ExternalReleaseFeedData {
  const now = new Date().toISOString();
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawList = Array.isArray(raw)
    ? raw
    : Array.isArray(obj.releases)
      ? obj.releases
      : Array.isArray(obj.items)
        ? obj.items
        : [];

  const releases: ExternalReleaseFeedItem[] = [];
  for (const entry of rawList) {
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
          ? e.date
          : typeof e.released_at === 'string'
            ? e.released_at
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

  return {
    configured: true,
    ok: true,
    feed_url: feedUrl,
    latest_version: latestRaw ? latestRaw.replace(/^v/i, '') : null,
    updated_at: updatedRaw,
    releases,
    fetched_at: now,
  };
}

function formatFeedTimestamp(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return trimmed;
  return formatRelativeDate(trimmed);
}

interface ReleaseFeedReaderProps {
  project: CatalogProject;
  searchQuery?: string;
  compact?: boolean;
  onFeedLoaded?: (data: ExternalReleaseFeedData) => void;
}

export function ReleaseFeedReader({
  project,
  searchQuery = '',
  compact = false,
  onFeedLoaded,
}: ReleaseFeedReaderProps) {
  const { t } = useI18n();
  const safeFeedHref = safeHttpsUrl(project.release_feed_url);
  const cacheKey = `${project.id}|${safeFeedHref ?? ''}`;

  const [feedData, setFeedData] = useState<ExternalReleaseFeedData | null>(() => {
    if (!safeFeedHref) return null;
    const hit = releaseFeedCache.get(cacheKey);
    if (hit && Date.now() - hit.cachedAt < FEED_CACHE_TTL_MS) {
      return hit.data;
    }
    return null;
  });
  const [loading, setLoading] = useState<boolean>(() => {
    if (!safeFeedHref) return false;
    const hit = releaseFeedCache.get(cacheKey);
    return !(hit && Date.now() - hit.cachedAt < FEED_CACHE_TTL_MS);
  });
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const loadFeed = useCallback(
    async (bypassCache = false) => {
      if (!safeFeedHref) {
        setLoading(false);
        setRefreshing(false);
        setFeedData(null);
        setError(null);
        return;
      }

      if (!bypassCache) {
        const hit = releaseFeedCache.get(cacheKey);
        if (hit && Date.now() - hit.cachedAt < FEED_CACHE_TTL_MS) {
          setFeedData(hit.data);
          setError(null);
          setLoading(false);
          onFeedLoaded?.(hit.data);
          return;
        }
      }

      if (bypassCache) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const proxyUrl = `/api/public/release-feed/${encodeURIComponent(project.id)}${
          bypassCache ? '?refresh=1' : ''
        }`;
        const res = await fetch(proxyUrl, { credentials: 'include' });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();

        if (ct.includes('application/json')) {
          const payload = (await res.json()) as Partial<ExternalReleaseFeedData> & {
            error?: string;
          };
          if (!res.ok || payload.ok === false) {
            throw new Error(
              payload.error || 'Live release feed is temporarily unreachable.'
            );
          }
          const normalized: ExternalReleaseFeedData = {
            configured: payload.configured !== false,
            ok: true,
            feed_url: payload.feed_url ?? safeFeedHref,
            latest_version: payload.latest_version ?? null,
            updated_at: payload.updated_at ?? null,
            releases: Array.isArray(payload.releases) ? payload.releases : [],
            fetched_at: payload.fetched_at ?? new Date().toISOString(),
          };
          releaseFeedCache.set(cacheKey, { data: normalized, cachedAt: Date.now() });
          setFeedData(normalized);
          onFeedLoaded?.(normalized);
          return;
        }

        // Static preview fallback when Worker API is not mounted on current origin
        const directRes = await fetch(safeFeedHref, {
          headers: { Accept: 'application/json' },
        });
        if (!directRes.ok) {
          throw new Error(`Feed responded with HTTP ${directRes.status}.`);
        }
        const rawJson = (await directRes.json()) as unknown;
        const normalized = normalizeClientFeedPayload(rawJson, safeFeedHref);
        releaseFeedCache.set(cacheKey, { data: normalized, cachedAt: Date.now() });
        setFeedData(normalized);
        onFeedLoaded?.(normalized);
      } catch (err) {
        setError(
          err instanceof Error && err.message
            ? err.message
            : 'Unable to reach the live release feed right now.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [cacheKey, onFeedLoaded, project.id, safeFeedHref]
  );

  useEffect(() => {
    void loadFeed(false);
  }, [loadFeed]);

  // Graceful fallback when no release_feed_url is configured
  if (!safeFeedHref) {
    return (
      <div className="rounded-xl bg-[#0b0c12] border border-white/[0.08] p-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Rss className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
          <p className="text-xs text-slate-400">
            {t('releases.noFeedConfigured', 'No live release feed URL configured for this product yet.')}
          </p>
        </div>
        <span className="font-mono text-[11px] text-slate-500 shrink-0">
          v{project.bundle_version}
        </span>
      </div>
    );
  }

  const queryClean = searchQuery.trim().toLowerCase();
  const visibleItems = (feedData?.releases ?? []).filter((item) => {
    if (!queryClean) return true;
    return (
      item.version.toLowerCase().includes(queryClean) ||
      item.title.toLowerCase().includes(queryClean) ||
      (item.summary ?? '').toLowerCase().includes(queryClean) ||
      (item.badge ?? '').toLowerCase().includes(queryClean) ||
      item.changes.some((c) => c.toLowerCase().includes(queryClean))
    );
  });

  return (
    <div className="rounded-2xl bg-[#0b0c12] border border-white/[0.09] p-4 sm:p-5 space-y-4">
      {/* Live Feed Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-white/[0.08]">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-indigo-300">
            <Rss className="h-3.5 w-3.5 text-indigo-400 shrink-0" aria-hidden="true" />
            Live Release Feed
          </span>
          {feedData?.latest_version && (
            <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
              <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
              Latest v{feedData.latest_version}
            </span>
          )}
          {feedData?.updated_at && (
            <span className="text-[11px] text-slate-400 tabular-nums">
              Updated {formatFeedTimestamp(feedData.updated_at)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loading || refreshing}
            onClick={() => void loadFeed(true)}
            className="h-7 px-2.5 rounded-md border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.09] text-[11px] font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
          >
            {loading || refreshing ? (
              <Loader2 className="h-3 w-3 animate-spin text-indigo-400" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-3 w-3 text-slate-300" aria-hidden="true" />
            )}
            {loading || refreshing ? 'Syncing…' : 'Refresh'}
          </button>
          <a
            href={safeFeedHref}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open raw release JSON feed for ${project.name}`}
            className="h-7 px-2 rounded-md border border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.08] text-[11px] font-mono text-slate-400 hover:text-indigo-200 inline-flex items-center gap-1 transition-colors"
          >
            JSON
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        </div>
      </div>

      {/* Loading Skeleton State */}
      {loading ? (
        <div
          aria-busy="true"
          aria-label="Loading live release notes"
          className="space-y-4 py-1"
        >
          <div className="inline-flex items-center gap-2 text-xs text-slate-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" aria-hidden="true" />
            Fetching live changelog from product feed…
          </div>
          <div className="ml-2 border-l border-white/[0.08] space-y-4 pl-5 animate-pulse">
            {[0, 1].map((row) => (
              <div key={row} className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="h-4 w-44 rounded bg-white/[0.08]" />
                  <div className="h-3 w-20 rounded bg-white/[0.06]" />
                </div>
                <div className="h-3 w-4/5 rounded bg-white/[0.05]" />
                <div className="h-3 w-2/3 rounded bg-white/[0.05]" />
              </div>
            ))}
          </div>
        </div>
      ) : error ? (
        /* Graceful Unreachable Fallback */
        <div className="rounded-xl bg-amber-950/20 border border-amber-500/25 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5 text-xs">
              <p className="font-medium text-amber-200">
                Live release feed is temporarily unreachable
              </p>
              <p className="text-slate-400 break-words">{error}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadFeed(true)}
            className="h-8 px-3 rounded-lg border border-amber-400/35 bg-amber-500/15 hover:bg-amber-500/25 text-xs font-medium text-amber-100 inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto transition-colors disabled:opacity-60"
          >
            {refreshing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Retry Feed
          </button>
        </div>
      ) : visibleItems.length === 0 ? (
        <p className="text-xs text-slate-400 py-2">
          {queryClean
            ? `No live release entries match "${searchQuery}".`
            : 'The connected release feed returned no changelog entries yet.'}
        </p>
      ) : (
        /* Architectural Vertical Live Release Timeline */
        <ol className={`relative ml-2 border-l border-white/[0.1] ${compact ? 'space-y-4' : 'space-y-6'}`}>
          {visibleItems.map((rel, rIdx) => (
            <li key={`${project.id}-feed-${rel.version}-${rIdx}`} className="relative pl-6">
              <span
                aria-hidden="true"
                className={`absolute -left-[5.5px] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-[#0b0c12] ${
                  rIdx === 0
                    ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.75)]'
                    : 'bg-slate-600'
                }`}
              />

              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-white">
                    v<HighlightText text={rel.version} query={searchQuery} />
                  </span>
                  <span className="text-sm font-medium text-slate-200">
                    <HighlightText text={rel.title} query={searchQuery} />
                  </span>
                  {rel.badge && (
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-400/30 text-indigo-200">
                      {rel.badge}
                    </span>
                  )}
                  {rel.theme_version && (
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.08] text-slate-300">
                      Theme {rel.theme_version}
                    </span>
                  )}
                </div>
                {rel.date && (
                  <span className="text-xs text-slate-500 tabular-nums">
                    {rIdx === 0 ? 'Latest · ' : ''}
                    {formatFeedTimestamp(rel.date)}
                  </span>
                )}
              </div>

              {rel.summary && (
                <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                  <HighlightText text={rel.summary} query={searchQuery} />
                </p>
              )}

              {rel.changes.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs text-slate-300 leading-relaxed list-disc pl-4 marker:text-indigo-400">
                  {rel.changes.map((line, cIdx) => (
                    <li key={`${rel.version}-chg-${cIdx}`}>
                      <HighlightText text={line} query={searchQuery} />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
