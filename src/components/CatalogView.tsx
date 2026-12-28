import { ArrowRight, Check, ExternalLink, FileText, Globe, Loader2, Lock, ShieldCheck, Tag, X } from 'lucide-react';
import { useState } from 'react';
import {
  getActiveProductReleases,
  getDefaultProductRelease,
  getPublicPlanLabel,
  safeHttpsUrl,
  type CatalogProject,
  type DeploymentRecord,
  type TierName,
} from '../../lib/types';
import { MicroBadge } from './MotionPrimitives';
import { PackagePreview } from './PackagePreview';
import { ReleaseFeedReader } from './ReleaseFeedReader';
import { ScrollReveal } from './ScrollReveal';
import { formatBdt } from './StatusText';

interface CatalogViewProps {
  projects: CatalogProject[];
  deployments: DeploymentRecord[];
  isLoading?: boolean;
  onOrderProject: (project: CatalogProject, selectedReleaseId?: string | null) => void;
  onGoDashboard: () => void;
  onGoReleases: () => void;
}

type TierFilter = 'all' | TierName;

export function CatalogView({
  projects,
  deployments,
  isLoading = false,
  onOrderProject,
  onGoDashboard,
  onGoReleases,
}: CatalogViewProps) {
  const [tierFilter, setTierFilter] = useState<TierFilter>('all');
  const [selectedReleases, setSelectedReleases] = useState<Record<string, string>>({});
  const [detailProject, setDetailProject] = useState<CatalogProject | null>(null);

  const activeProjects = projects.filter((p) => p.is_active);
  const filtered =
    tierFilter === 'all'
      ? activeProjects
      : activeProjects.filter((p) => p.tier_name === tierFilter);

  const liveSitesCount = deployments.filter((d) => d.status === 'live').length;

  return (
    <div className="space-y-8 sm:space-y-11">
      {/* Studio Asymmetric Hero: Editorial Value Prop + Managed Launch Pipeline */}
      <ScrollReveal immediate>
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch pb-7 sm:pb-9 border-b border-white/[0.08]">
          <div className="lg:col-span-7 flex flex-col justify-between gap-6">
            <div>
              <p className="font-mono text-xs uppercase tracking-[0.16em] text-indigo-300/90">
                Ultra-Fast Global Hosting · Dedicated Private Workspace · Auto SSL
              </p>
              <h1 className="mt-3 text-3xl sm:text-5xl font-extrabold tracking-tight leading-[1.08] [text-wrap:balance] bg-gradient-to-b from-white via-slate-100 to-slate-400 bg-clip-text text-transparent">
                Managed web platforms launched on your custom domain
              </h1>
              <p className="mt-4 text-sm sm:text-base text-slate-300/90 leading-relaxed max-w-xl">
                Preview every live demo before ordering. Complete instant bKash, Nagad, or Rocket checkout to launch your own dedicated site with automatic SSL, secure cloud media storage, and hands-free updates.
              </p>
            </div>

            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5 sm:gap-3">
                <button
                  type="button"
                  onClick={() => {
                    const featured = activeProjects[0];
                    if (featured) {
                      const featuredDefault =
                        getActiveProductReleases(featured).find(
                          (r) => r.id === selectedReleases[featured.id]
                        ) ?? getDefaultProductRelease(featured);
                      onOrderProject(featured, featuredDefault?.id ?? null);
                    }
                  }}
                  className="awd-btn-primary col-span-2 sm:col-span-1 h-11 px-5 rounded-lg text-sm font-medium text-white inline-flex items-center justify-center gap-2 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#040508]"
                >
                  Order a Package
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={onGoReleases}
                  className="h-11 px-4 rounded-lg border border-white/[0.12] bg-white/[0.03] hover:bg-white/[0.08] text-sm font-medium text-slate-200 transition-colors whitespace-nowrap text-center"
                >
                  Release Notes
                </button>
                <button
                  type="button"
                  onClick={onGoDashboard}
                  className="h-11 px-4 rounded-lg border border-white/[0.12] bg-white/[0.03] hover:bg-white/[0.08] text-sm font-medium text-slate-200 transition-colors whitespace-nowrap text-center"
                >
                  My Orders
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-400 pt-1">
                <span className="inline-flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5 text-indigo-400 shrink-0" aria-hidden="true" />
                  Enterprise-Grade Security
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Globe className="h-3.5 w-3.5 text-violet-400 shrink-0" aria-hidden="true" />
                  Instant 24/7 Cloud Performance
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                  Fully Managed Auto-Updates
                </span>
              </div>
            </div>
          </div>

          {/* Right Column: Managed Launch Pipeline Card (Zero Mobile Truncation) */}
          <aside className="lg:col-span-5 awd-surface rounded-2xl p-5 sm:p-6 flex flex-col justify-between gap-5">
            <div>
              <div className="flex items-center justify-between gap-3 pb-4 border-b border-white/[0.07]">
                <div>
                  <h2 className="text-sm font-semibold text-white">Managed Launch Pipeline</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Automated custom domain setup from checkout to live site
                  </p>
                </div>
                <span className="font-mono text-[11px] text-emerald-300 tabular-nums shrink-0">
                  99.9% SLA
                </span>
              </div>

              <div className="grid grid-cols-3 gap-3 py-4 border-b border-white/[0.07]">
                <div>
                  <div className="text-[11px] text-slate-400">Packages</div>
                  <div className="mt-1 text-xl font-bold text-white font-display tabular-nums">
                    {isLoading ? (
                      <span
                        aria-label="Loading package count"
                        className="inline-block h-6 w-8 rounded bg-white/[0.08] animate-pulse align-middle"
                      />
                    ) : (
                      activeProjects.length
                    )}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">Live Sites</div>
                  <div className="mt-1 text-xl font-bold text-emerald-400 font-display tabular-nums">
                    {liveSitesCount}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">SSL &amp; Updates</div>
                  <div className="mt-1 text-xl font-bold text-indigo-300 font-display">
                    Included
                  </div>
                </div>
              </div>
            </div>

            <ol className="space-y-2.5 text-xs">
              <li className="flex items-baseline justify-between gap-2">
                <span className="flex items-baseline gap-2 shrink-0">
                  <span className="font-mono text-indigo-400 font-semibold">01</span>
                  <span className="text-slate-200 font-medium whitespace-nowrap">Instant Checkout</span>
                </span>
                <span className="text-slate-400 font-mono text-[11px] whitespace-nowrap">
                  bKash · Nagad · Rocket
                </span>
              </li>
              <li className="flex items-baseline justify-between gap-2">
                <span className="flex items-baseline gap-2 shrink-0">
                  <span className="font-mono text-indigo-400 font-semibold">02</span>
                  <span className="text-slate-200 font-medium whitespace-nowrap">Private Workspace</span>
                </span>
                <span className="text-slate-400 font-mono text-[11px] whitespace-nowrap">
                  Isolated Site Data
                </span>
              </li>
              <li className="flex items-baseline justify-between gap-2">
                <span className="flex items-baseline gap-2 shrink-0">
                  <span className="font-mono text-indigo-400 font-semibold">03</span>
                  <span className="text-slate-200 font-medium whitespace-nowrap">Domain &amp; SSL</span>
                </span>
                <span className="text-slate-400 font-mono text-[11px] whitespace-nowrap">
                  2 Custom Nameservers
                </span>
              </li>
              <li className="flex items-baseline justify-between gap-2">
                <span className="flex items-baseline gap-2 shrink-0">
                  <span className="font-mono text-indigo-400 font-semibold">04</span>
                  <span className="text-slate-200 font-medium whitespace-nowrap">Live Site Launch</span>
                </span>
                <span className="text-slate-400 font-mono text-[11px] whitespace-nowrap">
                  Managed Updates
                </span>
              </li>
            </ol>
          </aside>
        </section>
      </ScrollReveal>

      {/* Interactive Plan Filter Toolbar (single-row on mobile and desktop) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Filter web packages by plan"
          className="inline-flex flex-nowrap items-center gap-1 p-1 bg-white/[0.04] border border-white/[0.08] rounded-xl max-w-full overflow-x-auto self-start"
        >
          {(
            [
              { id: 'all', label: 'All Plans' },
              { id: 'dedicated', label: 'Dedicated Plan' },
              { id: 'shared_medium', label: 'Standard Plan' },
              { id: 'shared_light', label: 'Starter Plan' },
            ] as Array<{ id: TierFilter; label: string }>
          ).map((tab) => {
            const active = tierFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTierFilter(tab.id)}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'awd-btn-primary text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {isLoading ? (
          <p className="text-xs text-slate-400 inline-flex items-center gap-2">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400 shrink-0" aria-hidden="true" />
            Loading web packages…
          </p>
        ) : (
          <p className="text-xs text-slate-400 tabular-nums">
            {filtered.length} web package{filtered.length === 1 ? '' : 's'} with live demo
          </p>
        )}
      </div>

      {/* Web Packages Showcase Grid with Bespoke 16:9 Preview & Live Demo on Every Card */}
      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="Loading web packages"
          className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch"
        >
          {[0, 1].map((skeletonIdx) => (
            <div
              key={skeletonIdx}
              className="rounded-2xl overflow-hidden border border-white/[0.08] bg-[#0b0c12] flex flex-col justify-between animate-pulse"
            >
              <div>
                <div className="aspect-video w-full bg-white/[0.05] border-b border-white/[0.07]" />
                <div className="p-6 pb-0 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="h-3.5 w-40 rounded bg-indigo-500/20" />
                    <div className="h-3.5 w-12 rounded bg-white/[0.07]" />
                  </div>
                  <div className="h-6 w-3/5 rounded bg-white/[0.1]" />
                  <div className="h-4 w-4/5 rounded bg-white/[0.07]" />
                  <div className="space-y-2 pt-1">
                    <div className="h-3 w-full rounded bg-white/[0.05]" />
                    <div className="h-3 w-5/6 rounded bg-white/[0.05]" />
                  </div>
                  <div className="pt-4 mt-4 border-t border-white/[0.07] space-y-2.5">
                    <div className="h-3 w-2/3 rounded bg-white/[0.06]" />
                    <div className="h-3 w-1/2 rounded bg-white/[0.06]" />
                    <div className="h-3 w-3/5 rounded bg-white/[0.06]" />
                  </div>
                </div>
              </div>
              <div className="p-6 mt-6 pt-5 border-t border-white/[0.08] flex items-end justify-between gap-4">
                <div className="space-y-2">
                  <div className="h-7 w-28 rounded bg-white/[0.1]" />
                  <div className="h-3 w-44 rounded bg-white/[0.06]" />
                </div>
                <div className="flex items-center gap-2.5">
                  <div className="h-11 w-24 rounded-lg bg-white/[0.06]" />
                  <div className="h-11 w-24 rounded-lg bg-indigo-500/25" />
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="awd-surface rounded-2xl p-10 text-center">
          <p className="text-sm text-slate-400">No active web packages match this plan filter.</p>
          <button
            type="button"
            onClick={() => setTierFilter('all')}
            className="mt-3 text-sm font-medium text-indigo-400 hover:text-indigo-300"
          >
            Show all plans
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
          {filtered.map((project, idx) => {
            const demoHref = safeHttpsUrl(project.demo_url);
            const planLabel = getPublicPlanLabel(project.tier_name);
            const activeVersions = getActiveProductReleases(project);
            const selectedVersion =
              activeVersions.find((r) => r.id === selectedReleases[project.id]) ??
              getDefaultProductRelease(project);
            const displayPrice = selectedVersion ? selectedVersion.price_bdt : project.price_bdt;
            const displayVersionTag = selectedVersion
              ? selectedVersion.release_tag
              : `v${project.bundle_version}`;
            return (
              <ScrollReveal
                key={project.id}
                immediate={idx < 2}
                delayMs={idx < 2 ? idx * 70 : (idx % 2) * 80}
              >
                <article className="group h-full awd-surface-interactive rounded-2xl overflow-hidden flex flex-col justify-between">
                  <div>
                    {/* 16:9 High-Craft Dark Interface Preview */}
                    <div className="border-b border-white/[0.07]">
                      <PackagePreview
                        projectId={project.id}
                        slug={project.slug}
                        name={project.name}
                        version={selectedVersion ? selectedVersion.release_tag.replace(/^v/i, '') : project.bundle_version}
                        thumbnailUrl={project.thumbnail_url}
                        variant="card"
                      />
                    </div>

                    <div className="p-6 pb-0">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-medium text-indigo-300">
                            {planLabel} · Managed Hosting
                          </span>
                          {project.domain_mode === 'free_subdomain' && (
                            <MicroBadge variant="instant" label="No Domain Needed" />
                          )}
                        </div>
                        <span className="font-mono text-slate-400 tabular-nums">
                          {displayVersionTag}
                        </span>
                      </div>

                      <h2 className="mt-2.5 text-xl sm:text-2xl font-bold tracking-tight text-white">
                        {project.name}
                      </h2>
                      <p className="mt-1 text-sm font-medium text-slate-200">{project.tagline}</p>
                      <p className="mt-2 text-sm text-slate-400 leading-relaxed">
                        {project.description}
                      </p>

                      {activeVersions.length > 0 && selectedVersion && (
                        <div className="mt-4 rounded-xl bg-[#06080f] border border-indigo-500/20 p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <label
                              htmlFor={`catalog-ver-${project.id}`}
                              className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-indigo-300"
                            >
                              <Tag className="h-3 w-3 shrink-0" aria-hidden="true" />
                              Release Version
                            </label>
                            {selectedVersion.is_latest && (
                              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                                Latest
                              </span>
                            )}
                          </div>
                          {activeVersions.length <= 3 ? (
                            <div
                              id={`catalog-ver-${project.id}`}
                              role="radiogroup"
                              aria-label={`Select release version for ${project.name}`}
                              className="grid grid-cols-1 sm:grid-cols-2 gap-1.5"
                            >
                              {activeVersions.map((ver) => {
                                const isSel = ver.id === selectedVersion.id;
                                return (
                                  <button
                                    key={ver.id}
                                    type="button"
                                    role="radio"
                                    aria-checked={isSel}
                                    onClick={() =>
                                      setSelectedReleases((prev) => ({ ...prev, [project.id]: ver.id }))
                                    }
                                    className={`px-2.5 py-2 rounded-lg border text-left transition-colors flex items-center justify-between gap-2 ${
                                      isSel
                                        ? 'border-indigo-400/70 bg-indigo-500/20 text-white'
                                        : 'border-white/[0.08] bg-white/[0.02] text-slate-300 hover:bg-white/[0.06]'
                                    }`}
                                  >
                                    <span className="min-w-0">
                                      <span className="block text-xs font-medium truncate">
                                        {ver.version_label}
                                      </span>
                                      <span className="block font-mono text-[10px] text-slate-400 truncate">
                                        {ver.release_tag}
                                      </span>
                                    </span>
                                    <span className="font-mono text-xs font-semibold text-indigo-200 tabular-nums shrink-0">
                                      {formatBdt(ver.price_bdt)}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            <select
                              id={`catalog-ver-${project.id}`}
                              value={selectedVersion.id}
                              onChange={(e) =>
                                setSelectedReleases((prev) => ({
                                  ...prev,
                                  [project.id]: e.target.value,
                                }))
                              }
                              className="w-full h-9 px-2.5 rounded-lg bg-[#0b0c12] border border-white/[0.12] text-xs text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                            >
                              {activeVersions.map((ver) => (
                                <option key={ver.id} value={ver.id}>
                                  {ver.version_label} ({ver.release_tag}) — {formatBdt(ver.price_bdt)}
                                  {ver.is_latest ? ' · Latest' : ''}
                                </option>
                              ))}
                            </select>
                          )}
                          {selectedVersion.changelog_short && (
                            <p className="text-[11px] text-slate-400 leading-snug">
                              {selectedVersion.changelog_short}
                            </p>
                          )}
                        </div>
                      )}

                      <ul className="mt-5 pt-4 border-t border-white/[0.07] space-y-2">
                        {project.features.map((feat) => (
                          <li key={feat} className="flex items-start gap-2.5 text-xs text-slate-300">
                            <Check
                              className="h-3.5 w-3.5 text-indigo-400 shrink-0 mt-0.5"
                              aria-hidden="true"
                            />
                            <span>{feat}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="p-6 mt-6 pt-5 border-t border-white/[0.08] flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                    <div>
                      <div className="text-2xl font-bold font-display text-white tabular-nums">
                        {formatBdt(displayPrice)}
                      </div>
                      <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
                        Renew {formatBdt(project.renewal_bdt)} / {project.billing_days} days · {planLabel}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setDetailProject(project)}
                        aria-label={`View release updates for ${project.name}`}
                        className="h-11 px-3 rounded-lg border border-white/[0.12] bg-white/[0.03] hover:bg-white/[0.09] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                      >
                        <FileText className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
                        Updates
                      </button>
                      {demoHref && (
                        <a
                          href={demoHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open live demo for ${project.name}`}
                          className="h-11 px-3.5 rounded-lg border border-white/[0.14] bg-white/[0.04] hover:bg-white/[0.1] hover:border-white/[0.22] text-sm font-medium text-slate-100 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                        >
                          Live Demo
                          <ExternalLink className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => onOrderProject(project, selectedVersion?.id ?? null)}
                        aria-label={`Order ${project.name}`}
                        className="awd-btn-primary h-11 px-4 rounded-lg text-sm font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0a0c14]"
                      >
                        Order
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </article>
              </ScrollReveal>
            );
          })}
        </div>
      )}

      {/* Scroll-Revealed Delivery Steps */}
      <ScrollReveal>
        <section className="awd-surface rounded-2xl p-6 sm:p-7">
          <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 pb-5 border-b border-white/[0.07]">
            <h2 className="text-lg font-bold text-white">How auto-delivery works</h2>
            <p className="text-xs text-slate-400">
              Fully managed hosting · Automatic feature updates
            </p>
          </div>
          <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            <div>
              <div className="font-mono text-xs font-semibold text-indigo-400">01</div>
              <h3 className="mt-2 text-sm font-semibold text-white">Preview demo &amp; pick domain</h3>
              <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                Explore the live demo first, select your plan, and enter the custom domain you want to launch on.
              </p>
            </div>
            <div>
              <div className="font-mono text-xs font-semibold text-indigo-400">02</div>
              <h3 className="mt-2 text-sm font-semibold text-white">Complete TakaPulse checkout</h3>
              <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                Pay securely via bKash, Nagad, or Rocket with instant verification and zero manual waiting.
              </p>
            </div>
            <div>
              <div className="font-mono text-xs font-semibold text-indigo-400">03</div>
              <h3 className="mt-2 text-sm font-semibold text-white">Connect your Nameservers</h3>
              <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                Copy the two assigned Nameservers from your dashboard into your domain registrar within 72 hours.
              </p>
            </div>
            <div>
              <div className="font-mono text-xs font-semibold text-indigo-400">04</div>
              <h3 className="mt-2 text-sm font-semibold text-white">Go live with automatic updates</h3>
              <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                Receive your live HTTPS storefront and one-time owner setup link, kept fresh with every release.
              </p>
            </div>
          </div>
        </section>
      </ScrollReveal>

      {/* Product Details & Live Updates Modal */}
      {detailProject && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="product-updates-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDetailProject(null);
          }}
        >
          <div className="w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl bg-[#0b0c12] border border-white/[0.1] max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-white/[0.08] sticky top-0 bg-[#0b0c12]/95 backdrop-blur-md z-10">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 id="product-updates-modal-title" className="text-base sm:text-lg font-bold text-white">
                    {detailProject.name}
                  </h2>
                  <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-400/30 text-indigo-200">
                    v{detailProject.bundle_version}
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">{detailProject.tagline}</p>
              </div>
              <button
                type="button"
                onClick={() => setDetailProject(null)}
                aria-label="Close product updates dialog"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                {detailProject.description}
              </p>

              <ReleaseFeedReader project={detailProject} compact />

              {!safeHttpsUrl(detailProject.release_feed_url) && detailProject.releases.length > 0 && (
                <div className="rounded-xl bg-[#06080f] border border-white/[0.08] p-4 space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Tracked Releases
                  </h3>
                  <ol className="relative ml-2 border-l border-white/[0.1] space-y-4">
                    {detailProject.releases.map((rel, idx) => (
                      <li key={`${detailProject.id}-modal-rel-${rel.version}`} className="relative pl-5">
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

              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => {
                    setDetailProject(null);
                    onGoReleases();
                  }}
                  className="text-xs font-medium text-indigo-300 hover:text-indigo-200 transition-colors"
                >
                  Open full Release Notes page →
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setDetailProject(null)}
                    className="h-9 px-3.5 rounded-lg border border-white/[0.12] text-xs font-medium text-slate-300 hover:bg-white/[0.06]"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailProject;
                      const selVer =
                        getActiveProductReleases(target).find(
                          (r) => r.id === selectedReleases[target.id]
                        ) ?? getDefaultProductRelease(target);
                      setDetailProject(null);
                      onOrderProject(target, selVer?.id ?? null);
                    }}
                    className="awd-btn-primary h-9 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5"
                  >
                    Order Package
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
