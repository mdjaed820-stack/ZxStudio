import {
  AlertTriangle,
  ArrowUpCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Loader2,
  Pencil,
  Plus,
  Rocket,
  Search,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import {
  getPublicPlanLabel,
  isUpgradeAvailable,
  resolveRuntimeOrigin,
  safeHttpsUrl,
  type CatalogProject,
  type DeploymentRecord,
  type FleetRolloutSiteState,
  type SystemSettings,
  type TrackedReleaseRecord,
} from '../../lib/types';
import type { ActionResult } from '../lib/controlStore';
import { formatPlanLabelForLocale, formatRelativeDateForLocale } from '../lib/banglaTranslator';
import { useI18n } from '../lib/i18n';
import {
  AnimatedCounter,
  EmptyStateIllustration,
  HighlightText,
  MicroBadge,
} from './MotionPrimitives';
import { PackagePreview } from './PackagePreview';
import { ReleaseFeedReader } from './ReleaseFeedReader';
import { ScrollReveal } from './ScrollReveal';
import { DeploymentStatusText, formatRelativeDate } from './StatusText';

interface ReleasesViewProps {
  projects: CatalogProject[];
  trackedReleases?: TrackedReleaseRecord[];
  deployments: DeploymentRecord[];
  settings?: SystemSettings;
  fleetRollout?: FleetRolloutSiteState[];
  isFleetUpdating?: boolean;
  onUpgradeDeployment: (deploymentId: string) => Promise<ActionResult>;
  onUpgradeAllOutdated?: (projectId?: string) => Promise<ActionResult>;
  onPublishRelease: (input: {
    projectId: string;
    version: string;
    title: string;
    highlights: string[];
    d1MigrationRequired: boolean;
    breaking: boolean;
  }) => Promise<ActionResult> | ActionResult;
  onUpdateRelease?: (
    releaseId: string,
    input: {
      version: string;
      title: string;
      release_notes: string;
      d1_migration_required: boolean;
      breaking: boolean;
    }
  ) => Promise<ActionResult>;
  onDeleteRelease?: (releaseId: string) => Promise<ActionResult>;
  onOpenLogs: (deployment: DeploymentRecord) => void;
  embedded?: boolean;
}

export function ReleasesView({
  projects,
  trackedReleases,
  deployments,
  settings,
  fleetRollout = [],
  isFleetUpdating = false,
  onUpgradeDeployment,
  onUpgradeAllOutdated,
  onPublishRelease,
  onUpdateRelease,
  onDeleteRelease,
  onOpenLogs,
  embedded = false,
}: ReleasesViewProps) {
  const { locale, t, td } = useI18n();
  const [selectedProjectId, setSelectedProjectId] = useState<string>('all');
  const [releaseSearch, setReleaseSearch] = useState('');
  const [showPublishModal, setShowPublishModal] = useState(false);

  // Publish release modal fields (Admin embedded only)
  const [relProjectId, setRelProjectId] = useState(projects[0]?.id ?? '');
  const [relVersion, setRelVersion] = useState('');
  const [relTitle, setRelTitle] = useState('');
  const [relHighlights, setRelHighlights] = useState('');
  const [relMigration, setRelMigration] = useState(true);
  const [relBreaking, setRelBreaking] = useState(false);
  const [relError, setRelError] = useState<string | null>(null);
  const [relPublishing, setRelPublishing] = useState(false);

  // Edit release modal state (Admin embedded only)
  const [editingRelease, setEditingRelease] = useState<TrackedReleaseRecord | null>(null);
  const [editVersion, setEditVersion] = useState('');
  const [editTitle, setEditTitle] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editMigration, setEditMigration] = useState(false);
  const [editBreaking, setEditBreaking] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);

  // Delete release confirmation modal state (Admin embedded only)
  const [deleteReleaseTarget, setDeleteReleaseTarget] = useState<TrackedReleaseRecord | null>(null);
  const [deleteReleaseBusy, setDeleteReleaseBusy] = useState(false);
  const [deleteReleaseError, setDeleteReleaseError] = useState<string | null>(null);

  const [copiedApiKey, setCopiedApiKey] = useState<string | null>(null);

  const copyApiSnippet = (key: string, text: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedApiKey(key);
    window.setTimeout(() => setCopiedApiKey((prev) => (prev === key ? null : prev)), 1600);
  };

  const runtimeOrigin = resolveRuntimeOrigin(settings?.site_url || settings?.master_panel_url);
  const sampleSlug = projects[0]?.slug ?? 'topup-buzz';
  const versionCurlSnippet = `curl -s "${runtimeOrigin}/api/public/version?slug=${sampleSlug}&current=1.0.0"`;
  const updateCurlSnippet = `curl -X POST "${runtimeOrigin}/api/client/request-update" -H "Content-Type: application/json" -d '{"deployment_id":"dep_xxx","update_token":"YOUR_TOKEN"}'`;

  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const rolloutMap = new Map(fleetRollout.map((item) => [item.deploymentId, item]));

  const deployedSites = deployments.filter(
    (d) =>
      d.deployed_version !== null ||
      d.status === 'live' ||
      d.status === 'provisioning' ||
      d.status === 'updating' ||
      d.status === 'suspended' ||
      d.status === 'suspended_expired'
  );

  const outdatedCount = deployedSites.filter((d) => {
    const proj = projectMap.get(d.project_id);
    return proj
      ? Boolean(d.update_available) || isUpgradeAvailable(d.deployed_version, proj.bundle_version)
      : false;
  }).length;

  const flattenedFallback: TrackedReleaseRecord[] = projects.flatMap((p) =>
    p.releases.map((r) => ({
      ...r,
      id: r.id ?? `${p.id}-${r.version}`,
      project_id: r.project_id ?? p.id,
      project_slug: r.project_slug ?? p.slug,
      project_name: r.project_name ?? p.name,
      release_notes: r.release_notes ?? r.highlights.join('\n'),
    }))
  );

  const allTrackedReleases: TrackedReleaseRecord[] =
    trackedReleases && trackedReleases.length > 0 ? trackedReleases : flattenedFallback;

  const totalReleaseCount = embedded
    ? allTrackedReleases.length
    : projects.reduce((sum, p) => sum + p.releases.length, 0);
  const queryClean = releaseSearch.trim().toLowerCase();

  const visibleTrackedReleases = allTrackedReleases.filter((r) => {
    if (selectedProjectId !== 'all' && r.project_id !== selectedProjectId) return false;
    if (!queryClean) return true;
    const pName = (r.project_name ?? projectMap.get(r.project_id)?.name ?? '').toLowerCase();
    return (
      pName.includes(queryClean) ||
      r.version.toLowerCase().includes(queryClean) ||
      r.title.toLowerCase().includes(queryClean) ||
      (r.release_notes ?? '').toLowerCase().includes(queryClean) ||
      r.highlights.some((h) => h.toLowerCase().includes(queryClean))
    );
  });

  const visibleProjects = (
    selectedProjectId === 'all'
      ? projects
      : projects.filter((p) => p.id === selectedProjectId)
  ).filter((p) => {
    if (!queryClean) return true;
    return (
      p.name.toLowerCase().includes(queryClean) ||
      p.bundle_version.toLowerCase().includes(queryClean) ||
      Boolean(safeHttpsUrl(p.release_feed_url)) ||
      p.releases.some(
        (r) =>
          r.version.toLowerCase().includes(queryClean) ||
          r.title.toLowerCase().includes(queryClean) ||
          r.highlights.some((h) => h.toLowerCase().includes(queryClean))
      )
    );
  });

  const openEditReleaseModal = (rel: TrackedReleaseRecord) => {
    setEditError(null);
    setEditingRelease(rel);
    setEditVersion(rel.version);
    setEditTitle(rel.title);
    setEditNotes(
      rel.release_notes && rel.release_notes.trim().length > 0
        ? rel.release_notes
        : rel.highlights.join('\n')
    );
    setEditMigration(Boolean(rel.d1_migration_required));
    setEditBreaking(Boolean(rel.breaking));
  };

  const handleSaveEditRelease = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingRelease || !onUpdateRelease) return;
    setEditError(null);
    setEditSaving(true);
    try {
      const res = await onUpdateRelease(editingRelease.id, {
        version: editVersion,
        title: editTitle,
        release_notes: editNotes,
        d1_migration_required: editMigration,
        breaking: editBreaking,
      });
      if (!res.ok) {
        setEditError(res.message);
        return;
      }
      setEditingRelease(null);
    } finally {
      setEditSaving(false);
    }
  };

  const handleConfirmDeleteRelease = async () => {
    if (!deleteReleaseTarget || !onDeleteRelease) return;
    setDeleteReleaseError(null);
    setDeleteReleaseBusy(true);
    try {
      const res = await onDeleteRelease(deleteReleaseTarget.id);
      if (!res.ok) {
        setDeleteReleaseError(res.message);
        return;
      }
      setDeleteReleaseTarget(null);
    } finally {
      setDeleteReleaseBusy(false);
    }
  };

  const handlePublish = async (e: FormEvent) => {
    e.preventDefault();
    setRelError(null);
    const highlights = relHighlights
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    setRelPublishing(true);
    try {
      const res = await onPublishRelease({
        projectId: relProjectId,
        version: relVersion,
        title: relTitle,
        highlights,
        d1MigrationRequired: relMigration,
        breaking: relBreaking,
      });

      if (!res.ok) {
        setRelError(res.message);
        return;
      }

      setShowPublishModal(false);
      setRelVersion('');
      setRelTitle('');
      setRelHighlights('');
    } finally {
      setRelPublishing(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header: Public Customer Changelog vs Admin Release Manager */}
      {!embedded ? (
        <ScrollReveal immediate>
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-white/[0.08]">
            <div>
              <p className="font-mono text-xs uppercase tracking-[0.16em] text-indigo-300/90">
                {t('releases.eyebrow', 'Managed Product Updates · Seamless Rollouts')}
              </p>
              <h1 className="mt-2 text-2xl sm:text-4xl font-bold tracking-tight [text-wrap:balance] bg-gradient-to-b from-white via-slate-100 to-slate-400 bg-clip-text text-transparent">
                {t('releases.title', 'Product Release Notes')}
              </h1>
              <p className="mt-2 text-sm text-slate-400 max-w-2xl">
                {t(
                  'releases.subtitle',
                  'Explore the latest improvements, feature upgrades, and live demos across every Auto Web Delivery platform. All active sites receive managed updates with zero downtime.'
                )}
              </p>
            </div>
          </div>
        </ScrollReveal>
      ) : (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-sm text-slate-400">
            Publish new bundle versions and safely queue rolling fleet updates across all outdated active deployments.
          </p>
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            {onUpgradeAllOutdated && (
              <button
                type="button"
                disabled={isFleetUpdating || outdatedCount === 0}
                onClick={() => onUpgradeAllOutdated(selectedProjectId === 'all' ? undefined : selectedProjectId)}
                className={`h-10 px-4 rounded-lg border text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  outdatedCount > 0 && !isFleetUpdating
                    ? 'border-amber-400/45 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200'
                    : 'border-white/[0.08] bg-white/[0.02] text-slate-500 cursor-not-allowed'
                }`}
              >
                {isFleetUpdating ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    Pushing Fleet Updates…
                  </>
                ) : (
                  <>
                    <Rocket className="h-3.5 w-3.5" aria-hidden="true" />
                    Push Update to All Outdated Sites ({outdatedCount})
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setRelError(null);
                setRelProjectId(projects[0]?.id ?? '');
                setShowPublishModal(true);
              }}
              className="awd-btn-primary h-10 px-4 rounded-lg text-xs sm:text-sm font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Publish Release
            </button>
          </div>
        </div>
      )}

      {/* Metrics Strip */}
      <ScrollReveal immediate delayMs={50}>
        {embedded ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="awd-surface rounded-2xl p-4 sm:p-5">
              <div className="text-xs text-slate-400">Sites Ready for Upgrade</div>
              <div className="mt-1.5 text-2xl font-bold font-display text-amber-400">
                <AnimatedCounter value={outdatedCount} />
              </div>
              <div className="mt-1 text-xs text-slate-400">
                Behind latest catalog bundle version
              </div>
            </div>
            <div className="awd-surface rounded-2xl p-4 sm:p-5">
              <div className="text-xs text-slate-400">Managed Templates</div>
              <div className="mt-1.5 text-2xl font-bold font-display text-white">
                <AnimatedCounter value={projects.length} />
              </div>
              <div className="mt-1 text-xs text-slate-400">
                All pre-built for zero-leak dispatch
              </div>
            </div>
            <div className="awd-surface rounded-2xl p-4 sm:p-5">
              <div className="text-xs text-slate-400">Tracked Releases</div>
              <div className="mt-1.5 text-2xl font-bold font-display text-indigo-300">
                <AnimatedCounter value={totalReleaseCount} />
              </div>
              <div className="mt-1 text-xs text-slate-400">
                Versioned changelogs &amp; migration flags
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="awd-surface rounded-2xl p-4 sm:p-5">
              <div className="text-xs text-slate-400">
                {t('releases.managedPlatforms', 'Managed Platforms')}
              </div>
              <div className="mt-1.5 text-2xl font-bold font-display text-white">
                <AnimatedCounter value={projects.length} />
              </div>
              <div className="mt-1 text-xs text-slate-400">
                {t('releases.managedPlatformsSub', 'Continuously maintained with live demos')}
              </div>
            </div>
            <div className="awd-surface rounded-2xl p-4 sm:p-5">
              <div className="text-xs text-slate-400">
                {t('releases.publishedUpdates', 'Published Updates')}
              </div>
              <div className="mt-1.5 text-2xl font-bold font-display text-indigo-300">
                <AnimatedCounter value={totalReleaseCount} />
              </div>
              <div className="mt-1 text-xs text-slate-400">
                {t('releases.publishedUpdatesSub', 'Feature improvements & security releases')}
              </div>
            </div>
            <div className="awd-surface rounded-2xl p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-slate-400">
                  {t('releases.rolloutExp', 'Rollout Experience')}
                </span>
                <MicroBadge variant="live" label={t('status.live', 'Live')} />
              </div>
              <div className="mt-1.5 text-2xl font-bold font-display text-emerald-400">
                {t('releases.zeroDowntime', 'Zero Downtime')}
              </div>
              <div className="mt-1 text-xs text-slate-400">
                {t('releases.rolloutSub', 'Managed upgrades included on active plans')}
              </div>
            </div>
          </div>
        )}
      </ScrollReveal>

      {/* Admin-Only Rolling Fleet Rollout Progress Panel */}
      {embedded && fleetRollout.length > 0 && (
        <section className="awd-surface rounded-2xl p-5 space-y-4 border border-indigo-500/30">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.08]">
            <div>
              <h2 className="text-sm font-bold text-white">
                Rolling Fleet Update Progress
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Sequential zero-leak rollouts with per-site verification and isolated D1 migrations.
              </p>
            </div>
            <span className="font-mono text-xs text-indigo-300 tabular-nums">
              {fleetRollout.filter((f) => f.state === 'completed').length} / {fleetRollout.length} updated
            </span>
          </div>

          <ul className="divide-y divide-white/[0.06]">
            {fleetRollout.map((item) => (
              <li
                key={item.deploymentId}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-mono font-medium text-white">{item.domain}</span>
                  <span className="text-slate-400">
                    {' '}· {item.projectName} (v{item.fromVersion} → v{item.toVersion})
                  </span>
                </div>
                <div className="inline-flex items-center gap-1.5 shrink-0 font-medium">
                  {item.state === 'completed' ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                      <span className="text-emerald-400">{item.message ?? 'Updated'}</span>
                    </>
                  ) : item.state === 'updating' ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 text-sky-300 animate-spin" aria-hidden="true" />
                      <span className="text-sky-300">{item.message ?? 'Updating'}</span>
                    </>
                  ) : item.state === 'failed' ? (
                    <>
                      <AlertTriangle className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
                      <span className="text-rose-400">{item.message ?? 'Failed'}</span>
                    </>
                  ) : (
                    <>
                      <Clock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                      <span className="text-slate-400">{item.message ?? 'Queued'}</span>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Admin-Only Client Upgrade Matrix */}
      {embedded && (
        <ScrollReveal immediate delayMs={90}>
          <section className="space-y-3">
            <div className="flex items-baseline justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-white">Client Upgrade Matrix</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Upgrading dispatches <code className="font-mono text-indigo-300">provision.yml</code> with a 1-time SHA-256 job token, applies remote D1 migrations, and deploys the latest bundle without exposing source code.
                </p>
              </div>
            </div>

            <div className="awd-surface rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/[0.08] bg-white/[0.02] text-xs font-medium text-slate-400">
                      <th className="py-3.5 px-4 whitespace-nowrap">Domain &amp; Package</th>
                      <th className="py-3.5 px-4 whitespace-nowrap">Status</th>
                      <th className="py-3.5 px-4 whitespace-nowrap">Current Version</th>
                      <th className="py-3.5 px-4 whitespace-nowrap">Latest Release</th>
                      <th className="py-3.5 px-4 whitespace-nowrap">Upgrade State</th>
                      <th className="py-3.5 px-4 whitespace-nowrap text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-sm">
                    {deployedSites.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 px-4 text-center text-sm text-slate-400">
                          No deployed sites yet. Approve and provision an order to manage upgrades here.
                        </td>
                      </tr>
                    ) : (
                      deployedSites.map((dep) => {
                        const proj = projectMap.get(dep.project_id);
                        const latestVersion = proj?.bundle_version ?? '1.0.0';
                        const canUpgrade =
                          Boolean(dep.update_available) ||
                          isUpgradeAvailable(dep.deployed_version, latestVersion);
                        const rollout = rolloutMap.get(dep.id);
                        const isBusy = dep.status === 'provisioning' || dep.status === 'updating';

                        return (
                          <tr key={dep.id} className="hover:bg-white/[0.025] transition-colors">
                            <td className="py-3.5 px-4">
                              <div className="font-mono text-sm font-medium text-white whitespace-nowrap">
                                {dep.domain}
                              </div>
                              <div className="text-xs text-slate-400 whitespace-nowrap">
                                {dep.project_name} · {dep.cf_account_label ?? 'Unallocated'}
                                {dep.client_d1_id && (
                                  <span className="font-mono text-[10px] text-slate-500 ml-1.5">
                                    D1:{dep.client_d1_id.slice(0, 10)}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-3.5 px-4">
                              <DeploymentStatusText status={dep.status} />
                            </td>
                            <td className="py-3.5 px-4 font-mono text-xs text-slate-300 tabular-nums whitespace-nowrap">
                              v{dep.deployed_version ?? '—'}
                            </td>
                            <td className="py-3.5 px-4 font-mono text-xs text-indigo-300 tabular-nums whitespace-nowrap">
                              v{latestVersion}
                            </td>
                            <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                              {dep.status === 'updating' || rollout?.state === 'updating' ? (
                                <span className="inline-flex items-center gap-1.5 text-sky-300 font-medium">
                                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                                  Updating
                                </span>
                              ) : rollout?.state === 'queued' ? (
                                <span className="inline-flex items-center gap-1.5 text-slate-300 font-medium">
                                  <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                  Queued
                                </span>
                              ) : dep.status === 'provisioning' ? (
                                <span className="text-indigo-400 font-medium">Provisioning…</span>
                              ) : canUpgrade ? (
                                <span className="inline-flex items-center gap-1.5 text-amber-300 font-medium">
                                  <ArrowUpCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                  Update Available
                                </span>
                              ) : rollout?.state === 'completed' ? (
                                <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                  Updated
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                  Up to date
                                </span>
                              )}
                            </td>
                            <td className="py-3.5 px-4 text-right">
                              <div className="inline-flex items-center gap-2">
                                {canUpgrade && !isBusy && (
                                  <button
                                    type="button"
                                    onClick={() => onUpgradeDeployment(dep.id)}
                                    aria-label={`Push update v${latestVersion} to ${dep.domain}`}
                                    className="awd-btn-primary h-8 px-3 rounded-lg text-xs font-medium text-white whitespace-nowrap inline-flex items-center gap-1.5"
                                  >
                                    <Rocket className="h-3 w-3" aria-hidden="true" />
                                    Push Update
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => onOpenLogs(dep)}
                                  aria-label={`View upgrade logs for ${dep.domain}`}
                                  className="h-8 px-2.5 rounded-lg border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] text-xs font-medium text-slate-300 inline-flex items-center gap-1 whitespace-nowrap"
                                >
                                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                                  Logs
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Admin-Only Live Version Check & Client Update API Quick Reference (Auto-Detected Origin) */}
            <div className="awd-surface rounded-2xl p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                    <Terminal className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                    Public Version Check API (cURL)
                  </span>
                  <button
                    type="button"
                    onClick={() => copyApiSnippet('version-api', versionCurlSnippet)}
                    className="h-7 px-2 rounded-md border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] text-[11px] font-medium text-slate-300 inline-flex items-center gap-1"
                  >
                    {copiedApiKey === 'version-api' ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        Copy cURL
                      </>
                    )}
                  </button>
                </div>
                <code className="block rounded-lg bg-[#06080f] border border-white/[0.08] px-3 py-2 font-mono text-[11px] text-indigo-200 overflow-x-auto whitespace-nowrap">
                  {versionCurlSnippet}
                </code>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Zero secrets leaked. Auto-detected origin returns <span className="font-mono text-slate-300">latest_version</span>, <span className="font-mono text-slate-300">update_available</span>, <span className="font-mono text-slate-300">release_notes</span>, and <span className="font-mono text-slate-300">released_at</span>.
                </p>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                    <Rocket className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    Client 1-Click Update API (cURL)
                  </span>
                  <button
                    type="button"
                    onClick={() => copyApiSnippet('update-api', updateCurlSnippet)}
                    className="h-7 px-2 rounded-md border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] text-[11px] font-medium text-slate-300 inline-flex items-center gap-1"
                  >
                    {copiedApiKey === 'update-api' ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        Copy cURL
                      </>
                    )}
                  </button>
                </div>
                <code className="block rounded-lg bg-[#06080f] border border-white/[0.08] px-3 py-2 font-mono text-[11px] text-emerald-200 overflow-x-auto whitespace-nowrap">
                  {updateCurlSnippet}
                </code>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Verifies active subscription &amp; SHA-256 token hash, dispatches <span className="font-mono text-slate-300">provision.yml</span> with existing <span className="font-mono text-slate-300">d1_database_id</span>, and keeps all client data intact.
                </p>
              </div>
            </div>
          </section>
        </ScrollReveal>
      )}

      {/* Admin-Only Tracked Releases Management Table (Saved in D1) */}
      {embedded && (
        <ScrollReveal immediate delayMs={110}>
          <section className="space-y-3" aria-labelledby="tracked-releases-heading">
            <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2">
              <div>
                <h2 id="tracked-releases-heading" className="text-lg font-bold text-white">
                  Tracked Releases ({allTrackedReleases.length})
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  All saved package releases stored in D1. Edit version metadata or permanently delete outdated entries.
                </p>
              </div>
              {selectedProjectId !== 'all' && (
                <button
                  type="button"
                  onClick={() => setSelectedProjectId('all')}
                  className="text-xs text-indigo-300 hover:text-indigo-200 self-start sm:self-auto"
                >
                  Show all packages ({allTrackedReleases.length})
                </button>
              )}
            </div>

            <div className="awd-surface rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/[0.08] bg-white/[0.02] text-xs font-medium text-slate-400">
                      <th className="py-3.5 px-4 whitespace-nowrap">Package</th>
                      <th className="py-3.5 px-4 whitespace-nowrap">Version</th>
                      <th className="py-3.5 px-4">Title &amp; Release Notes</th>
                      <th className="py-3.5 px-4 whitespace-nowrap">Migration / Flags</th>
                      <th className="py-3.5 px-4 whitespace-nowrap">Released</th>
                      <th className="py-3.5 px-4 whitespace-nowrap text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-sm">
                    {visibleTrackedReleases.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 px-4 text-center text-sm text-slate-400">
                          {allTrackedReleases.length === 0
                            ? 'No tracked releases saved yet. Click "Publish Release" to create your first release.'
                            : 'No tracked releases match the current filter.'}
                        </td>
                      </tr>
                    ) : (
                      visibleTrackedReleases.map((rel) => {
                        const proj = projectMap.get(rel.project_id);
                        const packageLabel = rel.project_name ?? proj?.name ?? rel.project_id;
                        const summaryNotes =
                          rel.release_notes?.trim() || rel.highlights.join(' · ');
                        return (
                          <tr key={rel.id} className="hover:bg-white/[0.025] transition-colors">
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="font-medium text-white text-xs sm:text-sm">
                                {packageLabel}
                              </div>
                              <div className="font-mono text-[11px] text-slate-500">
                                {rel.project_slug ?? proj?.slug ?? rel.project_id}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <span className="font-mono text-xs font-semibold text-indigo-300 bg-indigo-500/12 border border-indigo-500/25 rounded-md px-2 py-0.5">
                                v{rel.version}
                              </span>
                            </td>
                            <td className="py-3.5 px-4 max-w-md">
                              <div className="text-xs sm:text-sm font-medium text-slate-100 truncate">
                                {rel.title}
                              </div>
                              {summaryNotes && (
                                <div className="text-xs text-slate-400 line-clamp-2 mt-0.5 leading-relaxed">
                                  {summaryNotes}
                                </div>
                              )}
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap text-xs">
                              <div className="flex flex-col gap-1">
                                <span
                                  className={
                                    rel.d1_migration_required ? 'text-amber-300' : 'text-emerald-400'
                                  }
                                >
                                  {rel.d1_migration_required ? 'D1 Migration' : 'Bundle Only'}
                                </span>
                                {rel.breaking && (
                                  <span className="text-rose-400 font-medium">Breaking</span>
                                )}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap text-xs text-slate-400 tabular-nums">
                              {formatRelativeDate(rel.released_at)}
                            </td>
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                {onUpdateRelease && (
                                  <button
                                    type="button"
                                    onClick={() => openEditReleaseModal(rel)}
                                    aria-label={`Edit release ${packageLabel} v${rel.version}`}
                                    className="h-8 px-2.5 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.09] text-xs font-medium text-slate-200 inline-flex items-center gap-1 transition-colors"
                                  >
                                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                                    Edit
                                  </button>
                                )}
                                {onDeleteRelease && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDeleteReleaseError(null);
                                      setDeleteReleaseTarget(rel);
                                    }}
                                    aria-label={`Delete release ${packageLabel} v${rel.version}`}
                                    className="h-8 px-2.5 rounded-lg border border-white/[0.1] bg-white/[0.03] hover:bg-rose-500/15 hover:border-rose-500/35 hover:text-rose-300 text-xs font-medium text-slate-400 inline-flex items-center gap-1 transition-colors"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                    Delete
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </ScrollReveal>
      )}

      {/* Release Notes & Changelogs by Package with Architectural Timeline */}
      <section className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <h2 className="text-lg font-bold text-white whitespace-nowrap">
              {embedded ? 'Package Release Notes' : t('releases.packageNotes', 'Package Release Notes')}
            </h2>
            <div className="relative w-full sm:w-64">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500"
                aria-hidden="true"
              />
              <input
                type="search"
                value={releaseSearch}
                onChange={(e) => setReleaseSearch(e.target.value)}
                placeholder={
                  embedded
                    ? 'Search versions or highlights…'
                    : t('releases.searchPlaceholder', 'Search versions or highlights…')
                }
                aria-label={embedded ? 'Search release notes' : t('releases.searchAria', 'Search release notes')}
                className="w-full h-9 pl-8 pr-7 rounded-xl bg-white/[0.04] border border-white/[0.09] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/70"
              />
              {releaseSearch && (
                <button
                  type="button"
                  onClick={() => setReleaseSearch('')}
                  aria-label={embedded ? 'Clear release search' : t('releases.clearSearch', 'Clear release search')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <div
            role="group"
            aria-label="Filter release notes by package"
            className="inline-flex flex-wrap items-center gap-1 p-1 bg-white/[0.04] border border-white/[0.08] rounded-xl max-w-full self-start"
          >
            <button
              type="button"
              onClick={() => setSelectedProjectId('all')}
              className={`awd-press px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                selectedProjectId === 'all'
                  ? 'awd-btn-primary text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {embedded ? 'All Packages' : t('releases.allPackages', 'All Packages')}
            </button>
            {projects.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedProjectId(p.id)}
                className={`awd-press px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  selectedProjectId === p.id
                    ? 'awd-btn-primary text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {p.name}
              </button>
            ))}
          </div>
        </div>

        {visibleProjects.length === 0 ? (
          <EmptyStateIllustration
            title={
              embedded
                ? 'No release notes match your search'
                : t('releases.noMatchTitle', 'No release notes match your search')
            }
            description={
              embedded
                ? 'Try searching a different version number or reset the package filter.'
                : t(
                    'releases.noMatchDesc',
                    'Try searching a different version number or reset the package filter.'
                  )
            }
            actionLabel={
              embedded ? 'Reset Release Filters' : t('releases.resetFilters', 'Reset Release Filters')
            }
            onAction={() => {
              setSelectedProjectId('all');
              setReleaseSearch('');
            }}
          />
        ) : (
        <div className="space-y-5">
          {visibleProjects.map((project, idx) => {
            const demoHref = safeHttpsUrl(project.demo_url);
            return (
              <ScrollReveal key={project.id} delayMs={Math.min(idx * 60, 140)}>
                <article className="awd-surface-interactive rounded-2xl p-5 sm:p-6 space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-white/[0.07]">
                    <div className="flex items-center gap-4 min-w-0">
                      <div className="w-24 sm:w-32 shrink-0 rounded-lg overflow-hidden border border-white/[0.1]">
                        <PackagePreview
                          projectId={project.id}
                          slug={project.slug}
                          name={project.name}
                          version={project.bundle_version}
                          thumbnailUrl={project.thumbnail_url}
                          variant="thumb"
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base sm:text-lg font-bold text-white">
                            <HighlightText text={project.name} query={releaseSearch} />
                          </h3>
                          <MicroBadge variant="verified" label={`v${project.bundle_version}`} />
                        </div>
                        {embedded ? (
                          <p className="text-xs text-slate-400 mt-1 font-mono truncate">
                            {project.github_repo} · {project.github_workflow} · Weight {project.capacity_weight}/100
                          </p>
                        ) : (
                          <p className="text-xs text-slate-400 mt-1 truncate">
                            {locale === 'bn'
                              ? formatPlanLabelForLocale(project.tier_name, 'bn')
                              : getPublicPlanLabel(project.tier_name)}{' '}
                            · {td(project.tagline)}
                          </p>
                        )}
                      </div>
                    </div>

                    {demoHref && (
                      <a
                        href={demoHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-9 px-3.5 rounded-lg border border-white/[0.14] bg-white/[0.04] hover:bg-white/[0.1] text-xs font-medium text-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto transition-colors shrink-0"
                      >
                        {embedded ? 'Live Demo' : t('catalog.liveDemo', 'Live Demo')}
                        <ExternalLink className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
                      </a>
                    )}
                  </div>

                  {/* Live External Release Notes Feed Reader (5-min cached) */}
                  {safeHttpsUrl(project.release_feed_url) && (
                    <ReleaseFeedReader project={project} searchQuery={releaseSearch} />
                  )}

                  {/* Architectural Vertical Release Timeline (Local Tracked Releases) */}
                  {project.releases.length > 0 ? (
                    <ol className="relative ml-2 border-l border-white/[0.1] space-y-6">
                      {project.releases.map((rel, rIdx) => (
                        <li key={`${project.id}-${rel.version}`} className="relative pl-6">
                          <span
                            aria-hidden="true"
                            className={`absolute -left-[5.5px] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-[#0b0e18] ${
                              rIdx === 0
                                ? 'bg-indigo-400 shadow-[0_0_10px_rgba(129,140,248,0.85)]'
                                : 'bg-slate-600'
                            }`}
                          />

                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                            <span className="font-mono text-sm font-semibold text-white">
                              v<HighlightText text={rel.version} query={releaseSearch} />
                            </span>
                            <span className="text-sm font-medium text-slate-200">
                              <HighlightText text={rel.title} query={releaseSearch} />
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-slate-500 tabular-nums">
                              {rIdx === 0
                                ? embedded
                                  ? 'Current · '
                                  : t('releases.currentPrefix', 'Current · ')
                                : ''}
                              {embedded
                                ? formatRelativeDate(rel.released_at)
                                : formatRelativeDateForLocale(rel.released_at, locale)}
                            </span>
                            {embedded && rel.id && onUpdateRelease && (
                              <button
                                type="button"
                                onClick={() =>
                                  openEditReleaseModal({
                                    ...rel,
                                    id: rel.id!,
                                    project_id: rel.project_id ?? project.id,
                                    project_slug: rel.project_slug ?? project.slug,
                                    project_name: rel.project_name ?? project.name,
                                    release_notes: rel.release_notes ?? rel.highlights.join('\n'),
                                  })
                                }
                                aria-label={`Edit v${rel.version}`}
                                className="h-7 px-2 rounded-md border border-white/[0.1] bg-white/[0.03] hover:bg-white/[0.08] text-[11px] text-slate-300 inline-flex items-center gap-1"
                              >
                                <Pencil className="h-3 w-3" aria-hidden="true" />
                                Edit
                              </button>
                            )}
                            {embedded && rel.id && onDeleteRelease && (
                              <button
                                type="button"
                                onClick={() => {
                                  setDeleteReleaseError(null);
                                  setDeleteReleaseTarget({
                                    ...rel,
                                    id: rel.id!,
                                    project_id: rel.project_id ?? project.id,
                                    project_slug: rel.project_slug ?? project.slug,
                                    project_name: rel.project_name ?? project.name,
                                    release_notes: rel.release_notes ?? rel.highlights.join('\n'),
                                  });
                                }}
                                aria-label={`Delete v${rel.version}`}
                                className="h-7 px-2 rounded-md border border-white/[0.1] bg-white/[0.03] hover:bg-rose-500/15 hover:border-rose-500/35 hover:text-rose-300 text-[11px] text-slate-400 inline-flex items-center gap-1"
                              >
                                <Trash2 className="h-3 w-3" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </div>

                        {embedded ? (
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                            <span className={rel.d1_migration_required ? 'text-amber-300' : 'text-emerald-400'}>
                              {rel.d1_migration_required
                                ? 'Applies remote D1 migration automatically'
                                : 'Zero-downtime Worker bundle update (no D1 schema change)'}
                            </span>
                            {rel.breaking && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-rose-400 font-medium">Breaking config review required</span>
                              </>
                            )}
                          </div>
                        ) : (
                          <div className="mt-1.5 text-xs text-emerald-400/90">
                            {t('releases.autoZeroDowntime', 'Automatic zero-downtime update included')}
                          </div>
                        )}

                        <ul className="mt-2.5 space-y-1.5 text-xs text-slate-300 leading-relaxed list-disc pl-4 marker:text-indigo-400">
                          {rel.highlights.map((item) => (
                            <li key={item}>
                              <HighlightText text={item} query={releaseSearch} />
                            </li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ol>
                  ) : !safeHttpsUrl(project.release_feed_url) ? (
                    <ReleaseFeedReader project={project} searchQuery={releaseSearch} />
                  ) : null}
                </article>
              </ScrollReveal>
            );
          })}
        </div>
        )}
      </section>

      {/* Admin-Only Modal: Publish New Release */}
      {embedded && showPublishModal && (
        <div
          className="awd-backdrop-enter fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="publish-release-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowPublishModal(false);
          }}
        >
          <div className="awd-modal-enter w-full sm:max-w-lg awd-surface rounded-t-2xl sm:rounded-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
              <h2 id="publish-release-title" className="text-base font-semibold text-white">
                Publish new package release
              </h2>
              <button
                type="button"
                onClick={() => setShowPublishModal(false)}
                aria-label="Close publish release dialog"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handlePublish} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="rel-project" className="block text-xs font-medium text-slate-300 mb-1">
                    Catalog package
                  </label>
                  <select
                    id="rel-project"
                    value={relProjectId}
                    onChange={(e) => setRelProjectId(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} (v{p.bundle_version})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="rel-version" className="block text-xs font-medium text-slate-300 mb-1">
                    New version (semver)
                  </label>
                  <input
                    id="rel-version"
                    required
                    value={relVersion}
                    onChange={(e) => setRelVersion(e.target.value)}
                    placeholder="e.g. 2.5.0"
                    className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="rel-title" className="block text-xs font-medium text-slate-300 mb-1">
                  Release summary title
                </label>
                <input
                  id="rel-title"
                  required
                  value={relTitle}
                  onChange={(e) => setRelTitle(e.target.value)}
                  placeholder="Faster checkout speed & instant voucher retries"
                  className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label htmlFor="rel-highlights" className="block text-xs font-medium text-slate-300 mb-1">
                  Changelog highlights (one bullet per line)
                </label>
                <textarea
                  id="rel-highlights"
                  rows={4}
                  value={relHighlights}
                  onChange={(e) => setRelHighlights(e.target.value)}
                  placeholder={'Added instant invoice PDF export\nImproved mobile checkout speed'}
                  className="w-full p-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-4 text-xs text-slate-300">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={relMigration}
                    onChange={(e) => setRelMigration(e.target.checked)}
                    className="h-4 w-4 rounded border-white/20 bg-[#06080f] text-indigo-600 focus:ring-indigo-500"
                  />
                  Includes remote D1 migration
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={relBreaking}
                    onChange={(e) => setRelBreaking(e.target.checked)}
                    className="h-4 w-4 rounded border-white/20 bg-[#06080f] text-indigo-600 focus:ring-indigo-500"
                  />
                  Breaking change notice
                </label>
              </div>

              {relError && (
                <p role="alert" className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/30 rounded-lg px-3 py-2">
                  {relError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPublishModal(false)}
                  className="h-10 px-4 rounded-lg border border-white/[0.12] text-xs font-medium text-slate-300 hover:bg-white/[0.06]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={relPublishing}
                  className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  {relPublishing && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  {relPublishing ? 'Publishing…' : 'Publish Release'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Admin-Only Modal: Edit Release */}
      {embedded && editingRelease && (
        <div
          className="awd-backdrop-enter fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-release-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !editSaving) setEditingRelease(null);
          }}
        >
          <div className="awd-modal-enter w-full sm:max-w-lg awd-surface rounded-t-2xl sm:rounded-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
              <div>
                <h2 id="edit-release-title" className="text-base font-semibold text-white">
                  Edit Release
                </h2>
                <p className="text-xs text-slate-400 mt-0.5 font-mono">
                  {editingRelease.project_name ?? editingRelease.project_id} · {editingRelease.id}
                </p>
              </div>
              <button
                type="button"
                disabled={editSaving}
                onClick={() => setEditingRelease(null)}
                aria-label="Close edit release dialog"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEditRelease} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="edit-rel-version" className="block text-xs font-medium text-slate-300 mb-1">
                    Version (semver)
                  </label>
                  <input
                    id="edit-rel-version"
                    required
                    value={editVersion}
                    onChange={(e) => setEditVersion(e.target.value)}
                    placeholder="e.g. 2.5.0"
                    className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label htmlFor="edit-rel-title" className="block text-xs font-medium text-slate-300 mb-1">
                    Release title
                  </label>
                  <input
                    id="edit-rel-title"
                    required
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="edit-rel-notes" className="block text-xs font-medium text-slate-300 mb-1">
                  Release notes &amp; highlights (one bullet per line)
                </label>
                <textarea
                  id="edit-rel-notes"
                  rows={5}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full p-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-4 text-xs text-slate-300">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editMigration}
                    onChange={(e) => setEditMigration(e.target.checked)}
                    className="h-4 w-4 rounded border-white/20 bg-[#06080f] text-indigo-600 focus:ring-indigo-500"
                  />
                  Includes remote D1 migration
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editBreaking}
                    onChange={(e) => setEditBreaking(e.target.checked)}
                    className="h-4 w-4 rounded border-white/20 bg-[#06080f] text-indigo-600 focus:ring-indigo-500"
                  />
                  Breaking change notice
                </label>
              </div>

              {editError && (
                <p role="alert" className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/30 rounded-lg px-3 py-2">
                  {editError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={editSaving}
                  onClick={() => setEditingRelease(null)}
                  className="h-10 px-4 rounded-lg border border-white/[0.12] text-xs font-medium text-slate-300 hover:bg-white/[0.06]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  {editSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  {editSaving ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Admin-Only Modal: Delete Release Confirmation */}
      {embedded && deleteReleaseTarget && (
        <div
          className="awd-backdrop-enter fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-release-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleteReleaseBusy) setDeleteReleaseTarget(null);
          }}
        >
          <div className="awd-modal-enter w-full sm:max-w-md awd-surface rounded-t-2xl sm:rounded-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
              <div>
                <h2 id="delete-release-title" className="text-base font-semibold text-white">
                  Delete Release?
                </h2>
                <p className="text-xs text-slate-400 mt-0.5 font-mono">
                  {deleteReleaseTarget.project_name ?? deleteReleaseTarget.project_id} · v{deleteReleaseTarget.version}
                </p>
              </div>
              <button
                type="button"
                disabled={deleteReleaseBusy}
                onClick={() => setDeleteReleaseTarget(null)}
                aria-label="Close delete release dialog"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="rounded-xl bg-[#06080f] border border-white/[0.1] p-3.5 space-y-1.5 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Package</span>
                  <span className="font-medium text-white">
                    {deleteReleaseTarget.project_name ?? deleteReleaseTarget.project_id}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Version</span>
                  <span className="font-mono text-indigo-300">v{deleteReleaseTarget.version}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Title</span>
                  <span className="text-slate-200 truncate max-w-[220px]">{deleteReleaseTarget.title}</span>
                </div>
              </div>

              <p className="text-xs text-slate-300 leading-relaxed">
                This permanently removes this release entry from D1 and refreshes the catalog&apos;s latest version metadata. Existing live client sites will not be modified.
              </p>

              {deleteReleaseError && (
                <p role="alert" className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/30 rounded-lg px-3 py-2">
                  {deleteReleaseError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={deleteReleaseBusy}
                  onClick={() => setDeleteReleaseTarget(null)}
                  className="h-10 px-4 rounded-lg border border-white/[0.12] text-xs font-medium text-slate-300 hover:bg-white/[0.06]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleteReleaseBusy}
                  onClick={handleConfirmDeleteRelease}
                  className="h-10 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-xs font-medium text-white inline-flex items-center gap-1.5"
                >
                  {deleteReleaseBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {deleteReleaseBusy ? 'Deleting…' : 'Delete Release'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
