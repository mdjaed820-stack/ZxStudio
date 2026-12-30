import {
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  Globe,
  Info,
  Layers,
  Server,
  ShieldCheck,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import { useState } from 'react';
import {
  buildAutoProductDetails,
  DEFAULT_MANAGED_ROOT_DOMAIN,
  getActiveProductReleases,
  getDefaultProductRelease,
  getPublicPlanLabel,
  getRenewalCountdown,
  getSubdomainStatusBadge,
  resolveProductDetails,
  safeHttpsUrl,
  type CatalogProject,
  type DeploymentRecord,
} from '../../lib/types';
import { ReleaseFeedReader } from './ReleaseFeedReader';
import { DeploymentStatusText, formatBdt, formatRelativeDate } from './StatusText';

interface ProjectDetailsModalProps {
  project?: CatalogProject | null;
  deployment?: DeploymentRecord | null;
  activeManagedRoot?: string;
  onClose: () => void;
  onOrder?: (project: CatalogProject, selectedReleaseId?: string | null) => void;
  onGoReleases?: () => void;
}

export function ProjectDetailsModal({
  project,
  deployment,
  activeManagedRoot = DEFAULT_MANAGED_ROOT_DOMAIN,
  onClose,
  onOrder,
  onGoReleases,
}: ProjectDetailsModalProps) {
  const [copiedUrl, setCopiedUrl] = useState(false);

  if (!project && !deployment) return null;

  const rootDomain = activeManagedRoot || DEFAULT_MANAGED_ROOT_DOMAIN;
  const details = project
    ? resolveProductDetails(project, rootDomain)
    : buildAutoProductDetails({
        name: deployment?.project_name || deployment?.domain || 'Managed App',
        slug: deployment?.domain,
        domain_mode: deployment?.domain_mode,
        root_domain: rootDomain,
      });

  const displayTitle = project?.name || deployment?.project_name || deployment?.domain || 'Project Details';
  const displayVersion = deployment?.deployed_version || project?.bundle_version || '1.0.0';
  const activeReleases = project ? getActiveProductReleases(project) : [];
  const defaultRelease = project ? getDefaultProductRelease(project) : null;
  const displayPrice = defaultRelease ? defaultRelease.price_bdt : project?.price_bdt;

  const previewUrl = (() => {
    if (deployment) {
      if (deployment.branded_subdomain) {
        return safeHttpsUrl(`https://${deployment.branded_subdomain}`);
      }
      return safeHttpsUrl(deployment.live_url) ?? safeHttpsUrl(deployment.workers_dev_url);
    }
    if (project?.demo_branded_subdomain) {
      return safeHttpsUrl(`https://${project.demo_branded_subdomain}`);
    }
    return safeHttpsUrl(project?.demo_url);
  })();

  const expectedSubdomainExample = project
    ? `https://${project.slug || 'mybrand'}.${rootDomain}`
    : deployment?.branded_subdomain
      ? `https://${deployment.branded_subdomain}`
      : `https://mybrand.${rootDomain}`;

  const renewal = deployment ? getRenewalCountdown(deployment.expires_at, deployment.status) : null;
  const subdomainBadge = deployment?.branded_subdomain
    ? getSubdomainStatusBadge(deployment.subdomain_dns_status)
    : null;

  const copyPreviewUrl = async (val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div
      className="awd-backdrop-enter fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-details-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="awd-modal-enter w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl bg-[#0b0c12] border border-white/[0.1] max-h-[90vh] overflow-y-auto shadow-2xl">
        {/* Sticky Modal Header */}
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-white/[0.08] sticky top-0 bg-[#0b0c12]/95 backdrop-blur-md z-10">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Info className="h-4 w-4 text-indigo-400 shrink-0" aria-hidden="true" />
              <h2 id="project-details-modal-title" className="text-base sm:text-lg font-bold text-white">
                {displayTitle}
              </h2>
              <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-400/30 text-indigo-200">
                v{displayVersion}
              </span>
              {deployment && <DeploymentStatusText status={deployment.status} />}
            </div>
            <p className="text-xs text-slate-300 mt-1">{details.tagline}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close project details dialog"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* What This Project Does */}
          <section className="rounded-xl bg-[#06080f] border border-white/[0.08] p-4 space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
              What This Project Does
            </h3>
            <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
              {details.description}
            </p>
          </section>

          {/* Key Features */}
          {details.features.length > 0 && (
            <section className="rounded-xl bg-[#06080f] border border-white/[0.08] p-4 space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                Key Features
              </h3>
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {details.features.map((feat) => (
                  <li key={feat} className="flex items-start gap-2 text-xs text-slate-200">
                    <Check
                      className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Live Preview & Managed Domain (*.jahid.one) */}
          <section className="rounded-xl bg-indigo-950/20 border border-indigo-500/25 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-indigo-200 flex items-center gap-1.5">
                <Globe className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                {deployment ? 'Live Site & Preview URL' : 'Live Preview & Subdomain'}
              </h3>
              {subdomainBadge && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                    subdomainBadge === 'Live & SSL Active'
                      ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300'
                      : subdomainBadge === 'DNS Error'
                        ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                        : 'border-amber-400/35 bg-amber-500/12 text-amber-200'
                  }`}
                >
                  {subdomainBadge}
                </span>
              )}
            </div>

            {previewUrl ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#06080f] border border-white/[0.08] px-3 py-2.5">
                <span className="font-mono text-xs text-indigo-200 break-all">
                  {previewUrl}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void copyPreviewUrl(previewUrl)}
                    className="h-8 px-2.5 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.09] text-xs font-medium text-slate-200 inline-flex items-center gap-1"
                  >
                    {copiedUrl ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        Copy
                      </>
                    )}
                  </button>
                  <a
                    href={previewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="awd-btn-primary h-8 px-3 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5"
                  >
                    Open Live Preview
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                </div>
              </div>
            ) : (
              <div className="rounded-lg bg-[#06080f] border border-white/[0.08] px-3 py-2.5 text-xs text-slate-300 space-y-1">
                <div>
                  Free managed subdomain format:{' '}
                  <span className="font-mono text-indigo-300">{expectedSubdomainExample}</span>
                </div>
                <p className="text-[11px] text-slate-400">
                  Deploys automatically under <span className="font-mono text-slate-200">*.{rootDomain}</span> with Auto SSL immediately after payment confirmation.
                </p>
              </div>
            )}

            {deployment?.ssl_detail && (
              <p className="text-[11px] font-mono text-slate-300">
                Route Status: {deployment.ssl_detail}
              </p>
            )}
            {deployment?.subdomain_dns_error && (
              <p className="text-[11px] text-rose-300">
                Sync Error: {deployment.subdomain_dns_error}
              </p>
            )}
          </section>

          {/* Setup & Hosting Info */}
          <section className="rounded-xl bg-[#06080f] border border-white/[0.08] p-4 space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
              <Server className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
              Setup &amp; Hosting Info
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {project && (
                <>
                  <div className="rounded-lg bg-white/[0.02] border border-white/[0.06] px-3 py-2">
                    <div className="text-[11px] text-slate-400">Hosting Tier</div>
                    <div className="mt-0.5 font-medium text-white">
                      {getPublicPlanLabel(project.tier_name)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-white/[0.02] border border-white/[0.06] px-3 py-2">
                    <div className="text-[11px] text-slate-400">Setup &amp; Renewal</div>
                    <div className="mt-0.5 font-medium text-white tabular-nums">
                      {formatBdt(displayPrice ?? project.price_bdt)} · Renew {formatBdt(project.renewal_bdt)} / {project.billing_days}d
                    </div>
                  </div>
                  <div className="rounded-lg bg-white/[0.02] border border-white/[0.06] px-3 py-2">
                    <div className="text-[11px] text-slate-400">Domain Support</div>
                    <div className="mt-0.5 font-medium text-slate-200">
                      {project.domain_mode === 'free_subdomain'
                        ? `Instant *.${rootDomain} subdomain`
                        : `Custom Domain or *.${rootDomain}`}
                    </div>
                  </div>
                  <div className="rounded-lg bg-white/[0.02] border border-white/[0.06] px-3 py-2">
                    <div className="text-[11px] text-slate-400">Database &amp; Security</div>
                    <div className="mt-0.5 font-medium text-emerald-300 inline-flex items-center gap-1">
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      Isolated D1 &amp; Automatic SSL
                    </div>
                  </div>
                </>
              )}

              {deployment && (
                <>
                  <div className="rounded-lg bg-white/[0.02] border border-white/[0.06] px-3 py-2">
                    <div className="text-[11px] text-slate-400">Order ID</div>
                    <div className="mt-0.5 font-mono text-white">{deployment.id}</div>
                  </div>
                  <div className="rounded-lg bg-white/[0.02] border border-white/[0.06] px-3 py-2">
                    <div className="text-[11px] text-slate-400">Assigned Host</div>
                    <div className="mt-0.5 font-mono text-indigo-200 break-all">
                      {deployment.branded_subdomain || deployment.domain}
                    </div>
                  </div>
                  {renewal && (
                    <div className="rounded-lg bg-white/[0.02] border border-white/[0.06] px-3 py-2">
                      <div className="text-[11px] text-slate-400">Billing Cycle</div>
                      <div className="mt-0.5 font-medium text-slate-200">
                        {renewal.label}
                        {deployment.expires_at ? ` · ends ${formatRelativeDate(deployment.expires_at)}` : ''}
                      </div>
                    </div>
                  )}
                  <div className="rounded-lg bg-white/[0.02] border border-white/[0.06] px-3 py-2">
                    <div className="text-[11px] text-slate-400">Payment</div>
                    <div className="mt-0.5 font-medium text-slate-200 tabular-nums">
                      {formatBdt(deployment.amount_bdt)}
                      {deployment.payment_trx_id ? ` · ${deployment.payment_trx_id}` : ''}
                    </div>
                  </div>
                </>
              )}
            </div>
          </section>

          {/* Release Versions List if configured */}
          {project && activeReleases.length > 0 && (
            <section className="rounded-xl bg-[#06080f] border border-white/[0.08] p-4 space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                <Tag className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                Available Release Editions
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {activeReleases.map((rel) => (
                  <div
                    key={rel.id}
                    className="rounded-lg bg-white/[0.02] border border-white/[0.07] px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-white truncate">{rel.version_label}</div>
                      <div className="font-mono text-[10px] text-slate-400 truncate">
                        {rel.release_tag}
                        {rel.changelog_short ? ` · ${rel.changelog_short}` : ''}
                      </div>
                    </div>
                    <span className="font-mono font-semibold text-indigo-200 shrink-0 tabular-nums">
                      {formatBdt(rel.price_bdt)}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Release Feed & Tracked Updates */}
          {project && (
            <>
              <ReleaseFeedReader project={project} compact />

              {!safeHttpsUrl(project.release_feed_url) && project.releases.length > 0 && (
                <div className="rounded-xl bg-[#06080f] border border-white/[0.08] p-4 space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                    <Layers className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                    Tracked Releases
                  </h3>
                  <ol className="relative ml-2 border-l border-white/[0.1] space-y-4">
                    {project.releases.map((rel, idx) => (
                      <li key={`${project.id}-details-rel-${rel.version}`} className="relative pl-5">
                        <span
                          aria-hidden="true"
                          className={`absolute -left-[5px] top-1.5 h-2 w-2 rounded-full ${
                            idx === 0 ? 'bg-indigo-400' : 'bg-slate-600'
                          }`}
                        />
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="font-mono text-xs font-semibold text-white">
                            v{rel.version} · {rel.title}
                          </span>
                        </div>
                        {rel.highlights.length > 0 && (
                          <ul className="mt-1.5 space-y-1 text-xs text-slate-400 list-disc pl-4">
                            {rel.highlights.map((h) => (
                              <li key={h}>{h}</li>
                            ))}
                          </ul>
                        )}
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </>
          )}

          {/* Modal Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/[0.08]">
            {onGoReleases ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onGoReleases();
                }}
                className="text-xs font-medium text-indigo-300 hover:text-indigo-200 transition-colors"
              >
                Open full Release Notes page →
              </button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-3.5 rounded-lg border border-white/[0.12] text-xs font-medium text-slate-300 hover:bg-white/[0.06]"
              >
                Close
              </button>
              {onOrder && project && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOrder(project, defaultRelease?.id ?? null);
                  }}
                  className="awd-btn-primary h-9 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5"
                >
                  Order Package
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
