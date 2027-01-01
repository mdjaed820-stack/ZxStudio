import { ArrowRight, Check, ExternalLink, Globe, Info, Loader2, Lock, ShieldCheck, Tag } from 'lucide-react';
import { useState } from 'react';
import {
  getActiveProductReleases,
  getDefaultProductRelease,
  getPublicPlanLabel,
  resolveActiveManagedRootDomain,
  resolveProductDetails,
  safeHttpsUrl,
  type CatalogProject,
  type DeploymentRecord,
  type PublicManagedDomainOption,
  type TierName,
} from '../../lib/types';
import {
  formatPlanLabelForLocale,
  toBanglaDigits,
} from '../lib/banglaTranslator';
import { useI18n } from '../lib/i18n';
import { MicroBadge } from './MotionPrimitives';
import { PackagePreview } from './PackagePreview';
import { ProjectDetailsModal } from './ProjectDetailsModal';
import { ScrollReveal } from './ScrollReveal';
import { formatBdt } from './StatusText';

interface CatalogViewProps {
  projects: CatalogProject[];
  deployments: DeploymentRecord[];
  publicManagedDomains?: PublicManagedDomainOption[];
  isLoading?: boolean;
  onOrderProject: (project: CatalogProject, selectedReleaseId?: string | null) => void;
  onGoDashboard: () => void;
  onGoReleases: () => void;
}

type TierFilter = 'all' | TierName;

export function CatalogView({
  projects,
  deployments,
  publicManagedDomains = [],
  isLoading = false,
  onOrderProject,
  onGoDashboard,
  onGoReleases,
}: CatalogViewProps) {
  const { locale, t, td } = useI18n();
  const [tierFilter, setTierFilter] = useState<TierFilter>('all');
  const [selectedReleases, setSelectedReleases] = useState<Record<string, string>>({});
  const [detailProject, setDetailProject] = useState<CatalogProject | null>(null);
  const activeManagedRoot = resolveActiveManagedRootDomain(publicManagedDomains, 'reseller');

  const activeProjects = projects.filter((p) => p.is_active);
  const filtered =
    tierFilter === 'all'
      ? activeProjects
      : activeProjects.filter((p) => p.tier_name === tierFilter);

  const liveSitesCount = deployments.filter((d) => d.status === 'live').length;

  return (
    <div className="space-y-8 sm:space-y-10">
      {/* Friendly Hero */}
      <ScrollReveal immediate>
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch pb-7 sm:pb-9 border-b border-white/[0.08]">
          <div className="lg:col-span-7 flex flex-col justify-between gap-6">
            <div>
              <p className="font-mono text-xs uppercase tracking-[0.14em] text-indigo-300/90 awd-fade-in-up">
                {t('catalog.eyebrow', 'Ready Websites · Online Shops · Telegram Bots')}
              </p>
              <h1
                className={`mt-3 text-3xl sm:text-5xl font-extrabold tracking-tight ${
                  locale === 'bn' ? 'leading-[1.22]' : 'leading-[1.1]'
                } [text-wrap:balance] bg-gradient-to-b from-white via-slate-100 to-slate-400 bg-clip-text text-transparent awd-fade-in-up awd-delay-1`}
              >
                {t(
                  'catalog.heroTitle',
                  'Launch Your Own Website, Shop, or Telegram Bot in 2 Minutes — No Coding Needed.'
                )}
              </h1>
              <p className="mt-4 text-sm sm:text-base text-slate-300/90 leading-relaxed max-w-xl awd-fade-in-up awd-delay-2">
                {locale === 'bn' ? (
                  t(
                    'catalog.heroSubtitle',
                    'Try any live demo first, pick a free *.{root} link or your own domain, and pay with bKash, Nagad, or Rocket. We set up everything for you automatically.',
                    { root: activeManagedRoot }
                  )
                ) : (
                  <>
                    Try any live demo first, pick a free{' '}
                    <span className="font-mono text-indigo-300">*.{activeManagedRoot}</span> link or your
                    own domain, and pay with bKash, Nagad, or Rocket. We set up everything for you automatically.
                  </>
                )}
              </p>
            </div>

            <div className="space-y-4 awd-fade-in-up awd-delay-3">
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
                  {t('catalog.launchApp', 'Launch an App')}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={onGoDashboard}
                  className="h-11 px-4 rounded-lg border border-white/[0.12] bg-white/[0.03] hover:bg-white/[0.08] text-sm font-medium text-slate-200 transition-colors whitespace-nowrap text-center"
                >
                  {t('catalog.myOrders', 'My Orders')}
                </button>
                <button
                  type="button"
                  onClick={onGoReleases}
                  className="h-11 px-4 rounded-lg border border-white/[0.12] bg-white/[0.03] hover:bg-white/[0.08] text-sm font-medium text-slate-200 transition-colors whitespace-nowrap text-center"
                >
                  {t('catalog.whatsNew', "What's New")}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-400 pt-1">
                <span className="inline-flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5 text-indigo-400 shrink-0" aria-hidden="true" />
                  {t('catalog.trustPrivate', 'Safe & Private Data')}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Globe className="h-3.5 w-3.5 text-violet-400 shrink-0" aria-hidden="true" />
                  {t('catalog.trustFreeLink', 'Free *.{root} Link', { root: activeManagedRoot })}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                  {t('catalog.trustHosting', 'Hosting & Updates Included')}
                </span>
              </div>
            </div>
          </div>

          {/* Right Column: Simple Overview Card */}
          <aside className="lg:col-span-5 awd-surface rounded-2xl p-5 sm:p-6 flex flex-col justify-between gap-5 awd-fade-in-up awd-delay-2">
            <div>
              <div className="flex items-center justify-between gap-3 pb-4 border-b border-white/[0.07]">
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    {t('catalog.overviewTitle', 'Everything Handled For You')}
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {t('catalog.overviewSubtitle', 'No coding, no servers, and no complicated setup')}
                  </p>
                </div>
                <span className="font-mono text-[11px] text-emerald-300 shrink-0">
                  {t('catalog.twoMinSetup', '2-Min Setup')}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-3 py-4 border-b border-white/[0.07]">
                <div>
                  <div className="text-[11px] text-slate-400">
                    {t('catalog.readyApps', 'Ready Apps')}
                  </div>
                  <div className="mt-1 text-xl font-bold text-white font-display tabular-nums">
                    {isLoading ? (
                      <span
                        aria-label="Loading app count"
                        className="inline-block h-6 w-8 rounded bg-white/[0.08] animate-pulse align-middle"
                      />
                    ) : locale === 'bn' ? (
                      toBanglaDigits(activeProjects.length)
                    ) : (
                      activeProjects.length
                    )}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">
                    {t('catalog.liveSites', 'Live Sites')}
                  </div>
                  <div className="mt-1 text-xl font-bold text-emerald-400 font-display tabular-nums">
                    {locale === 'bn' ? toBanglaDigits(liveSitesCount) : liveSitesCount}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">
                    {t('catalog.hostingSsl', 'Hosting & SSL')}
                  </div>
                  <div className="mt-1 text-xl font-bold text-indigo-300 font-display">
                    {t('catalog.included', 'Included')}
                  </div>
                </div>
              </div>
            </div>

            <ul className="space-y-2.5 text-xs">
              <li className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-slate-200 font-medium">
                  <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                  {t('catalog.easyCheckout', 'Easy Checkout')}
                </span>
                <span className="text-slate-400 text-[11px] whitespace-nowrap">
                  {t('catalog.checkoutMethods', 'bKash · Nagad · Rocket')}
                </span>
              </li>
              <li className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-slate-200 font-medium">
                  <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                  {t('catalog.freeWebLink', 'Free Web Link')}
                </span>
                <span className="text-slate-400 font-mono text-[11px] whitespace-nowrap">
                  *.{activeManagedRoot}
                </span>
              </li>
              <li className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-slate-200 font-medium">
                  <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                  {t('catalog.privateAdmin', 'Your Own Private Admin')}
                </span>
                <span className="text-slate-400 text-[11px] whitespace-nowrap">
                  {t('catalog.manageAnytime', 'Manage Anytime')}
                </span>
              </li>
              <li className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-slate-200 font-medium">
                  <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                  {t('catalog.securityLock', 'Security Lock & Updates')}
                </span>
                <span className="text-slate-400 text-[11px] whitespace-nowrap">
                  {t('catalog.autoPercent', '100% Automatic')}
                </span>
              </li>
            </ul>
          </aside>
        </section>
      </ScrollReveal>

      {/* 3-Step "How It Works" Strip */}
      <ScrollReveal immediate>
        <section
          aria-label={t('catalog.howItWorks', 'How it works')}
          className="awd-surface rounded-2xl p-4 sm:p-5 awd-fade-in-up awd-delay-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3.5">
            <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-indigo-300">
              {t('catalog.howItWorks', 'How It Works')}
            </h2>
            <span className="text-xs text-slate-400">
              {t('catalog.howItWorksSub', 'From choosing an app to going live in 3 simple steps')}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
            <div className="rounded-xl bg-[#070910] border border-white/[0.07] p-4 flex items-start gap-3">
              <span className="h-7 w-7 rounded-lg bg-indigo-500/20 border border-indigo-400/30 text-indigo-300 font-mono text-xs font-bold flex items-center justify-center shrink-0">
                {locale === 'bn' ? toBanglaDigits(1) : '1'}
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-white">
                  {t('catalog.step1Title', 'Choose a Ready App')}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                  {t('catalog.step1Desc', 'Check Live Demo & Details')}
                </p>
              </div>
            </div>
            <div className="rounded-xl bg-[#070910] border border-white/[0.07] p-4 flex items-start gap-3">
              <span className="h-7 w-7 rounded-lg bg-indigo-500/20 border border-indigo-400/30 text-indigo-300 font-mono text-xs font-bold flex items-center justify-center shrink-0">
                {locale === 'bn' ? toBanglaDigits(2) : '2'}
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-white">
                  {t('catalog.step2Title', 'Pick Your Link')}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                  {t('catalog.step2DescPrefix', 'Free')}{' '}
                  <span className="font-mono text-indigo-300">*.{activeManagedRoot}</span>{' '}
                  {t('catalog.step2DescSuffix', 'subdomain or your own domain')}
                </p>
              </div>
            </div>
            <div className="rounded-xl bg-[#070910] border border-white/[0.07] p-4 flex items-start gap-3">
              <span className="h-7 w-7 rounded-lg bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 font-mono text-xs font-bold flex items-center justify-center shrink-0">
                {locale === 'bn' ? toBanglaDigits(3) : '3'}
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-white">
                  {t('catalog.step3Title', 'Auto-Launch')}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                  {t('catalog.step3Desc', 'Instant setup after order')}
                </p>
              </div>
            </div>
          </div>
        </section>
      </ScrollReveal>

      {/* Simple Plan Filter Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 awd-fade-in-up awd-delay-3">
        <div
          role="group"
          aria-label="Filter ready apps by plan"
          className="inline-flex flex-nowrap items-center gap-1 p-1 bg-white/[0.04] border border-white/[0.08] rounded-xl max-w-full overflow-x-auto self-start"
        >
          {(
            [
              { id: 'all', label: t('catalog.filterAll', 'All Apps') },
              { id: 'dedicated', label: t('catalog.filterDedicated', 'Dedicated Plan') },
              { id: 'shared_medium', label: t('catalog.filterStandard', 'Standard Plan') },
              { id: 'shared_light', label: t('catalog.filterStarter', 'Starter Plan') },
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
            {t('catalog.loadingApps', 'Loading ready apps…')}
          </p>
        ) : (
          <p className="text-xs text-slate-400 tabular-nums">
            {locale === 'bn'
              ? `${toBanglaDigits(filtered.length)}${t('catalog.readyCountPlural', 'টি লাইভ ডেমোসহ রেডি অ্যাপ')}`
              : `${filtered.length} ready app${filtered.length === 1 ? '' : 's'} with live demo`}
          </p>
        )}
      </div>

      {/* Ready Apps Grid (Clean, Zero Jargon) */}
      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="Loading ready apps"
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
                  <div className="h-3.5 w-36 rounded bg-indigo-500/20" />
                  <div className="h-6 w-3/5 rounded bg-white/[0.1]" />
                  <div className="h-4 w-5/6 rounded bg-white/[0.07]" />
                </div>
              </div>
              <div className="p-6 mt-6 pt-5 border-t border-white/[0.08] flex items-end justify-between gap-4">
                <div className="space-y-2">
                  <div className="h-7 w-28 rounded bg-white/[0.1]" />
                  <div className="h-3 w-40 rounded bg-white/[0.06]" />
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
          <p className="text-sm text-slate-400">
            {t('catalog.noMatch', 'No active apps match this plan filter.')}
          </p>
          <button
            type="button"
            onClick={() => setTierFilter('all')}
            className="mt-3 text-sm font-medium text-indigo-400 hover:text-indigo-300"
          >
            {t('catalog.showAllApps', 'Show all apps')}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
          {filtered.map((project, idx) => {
            const demoHref = safeHttpsUrl(project.demo_url);
            const planLabel =
              locale === 'bn'
                ? formatPlanLabelForLocale(project.tier_name, 'bn')
                : getPublicPlanLabel(project.tier_name);
            const resolvedDetails = resolveProductDetails(project, activeManagedRoot);
            const activeVersions = getActiveProductReleases(project);
            const selectedVersion =
              activeVersions.find((r) => r.id === selectedReleases[project.id]) ??
              getDefaultProductRelease(project);
            const displayPrice = selectedVersion ? selectedVersion.price_bdt : project.price_bdt;
            const staggerClass =
              idx < 2
                ? `awd-fade-in-up ${idx === 0 ? 'awd-delay-3' : 'awd-delay-4'}`
                : '';
            return (
              <ScrollReveal
                key={project.id}
                immediate={idx < 2}
                delayMs={idx < 2 ? 0 : (idx % 2) * 80}
                className={staggerClass}
              >
                <article className="group h-full awd-surface-interactive rounded-2xl overflow-hidden flex flex-col justify-between">
                  <div>
                    {/* 16:9 App Preview */}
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
                        <span className="font-medium text-indigo-300">
                          {planLabel} · {t('catalog.readyIn2Min', 'Ready in 2 Min')}
                        </span>
                        {project.domain_mode === 'free_subdomain' ? (
                          <MicroBadge
                            variant="instant"
                            label={t('catalog.trustFreeLink', 'Free *.{root} Link', {
                              root: activeManagedRoot,
                            })}
                          />
                        ) : (
                          <span className="text-[11px] text-slate-400">
                            {t('catalog.freeOrOwnDomain', 'Free *.{root} or Own Domain', {
                              root: activeManagedRoot,
                            })}
                          </span>
                        )}
                      </div>

                      <h2 className="mt-2.5 text-xl sm:text-2xl font-bold tracking-tight text-white">
                        {project.name}
                      </h2>
                      <p className="mt-1.5 text-sm text-slate-300 leading-relaxed line-clamp-2">
                        {td(resolvedDetails.tagline)}
                      </p>

                      {activeVersions.length > 1 && selectedVersion && (
                        <div className="mt-4 rounded-xl bg-[#06080f] border border-indigo-500/20 p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <label
                              htmlFor={`catalog-ver-${project.id}`}
                              className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-indigo-300"
                            >
                              <Tag className="h-3 w-3 shrink-0" aria-hidden="true" />
                              {t('catalog.chooseOption', 'Choose Option')}
                            </label>
                            {selectedVersion.is_latest && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-medium">
                                {t('catalog.recommended', 'Recommended')}
                              </span>
                            )}
                          </div>
                          {activeVersions.length <= 3 ? (
                            <div
                              id={`catalog-ver-${project.id}`}
                              role="radiogroup"
                              aria-label={`Select option for ${project.name}`}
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
                                    <span className="text-xs font-medium truncate">
                                      {ver.version_label}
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
                                  {ver.version_label} — {formatBdt(ver.price_bdt)}
                                  {ver.is_latest ? ' · Recommended' : ''}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="p-6 mt-6 pt-5 border-t border-white/[0.08] flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                    <div>
                      <div className="text-2xl font-bold font-display text-white tabular-nums">
                        {formatBdt(displayPrice)}
                      </div>
                      <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
                        {t('catalog.renewLabel', 'Renew {price} / {days} days', {
                          price: formatBdt(project.renewal_bdt),
                          days: locale === 'bn' ? toBanglaDigits(project.billing_days) : project.billing_days,
                        })}{' '}
                        · {planLabel}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setDetailProject(project)}
                        aria-label={`View details for ${project.name}`}
                        className="h-11 px-3.5 rounded-lg border border-white/[0.12] bg-white/[0.03] hover:bg-white/[0.09] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                      >
                        <Info className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
                        {t('catalog.viewDetails', 'View Details')}
                      </button>
                      {demoHref && (
                        <a
                          href={demoHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open live demo for ${project.name}`}
                          className="h-11 px-3.5 rounded-lg border border-white/[0.14] bg-white/[0.04] hover:bg-white/[0.1] hover:border-white/[0.22] text-sm font-medium text-slate-100 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                        >
                          {t('catalog.liveDemo', 'Live Demo')}
                          <ExternalLink className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => onOrderProject(project, selectedVersion?.id ?? null)}
                        aria-label={`Order ${project.name}`}
                        className="awd-btn-primary h-11 px-4 rounded-lg text-sm font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0a0c14]"
                      >
                        {t('catalog.orderBtn', 'Order')}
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

      {/* Simple Peace-of-Mind Footer Strip */}
      <ScrollReveal>
        <section className="awd-surface rounded-2xl p-6 sm:p-7">
          <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 pb-5 border-b border-white/[0.07]">
            <h2 className="text-lg font-bold text-white">
              {t('catalog.whyTitle', 'Why launch with {root}?', { root: activeManagedRoot })}
            </h2>
            <p className="text-xs text-slate-400">
              {t('catalog.whySubtitle', 'Built for business owners — zero technical knowledge needed')}
            </p>
          </div>
          <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            <div>
              <div className="font-mono text-xs font-semibold text-indigo-400">
                {locale === 'bn' ? '০১' : '01'}
              </div>
              <h3 className="mt-2 text-sm font-semibold text-white">
                {t('catalog.why1Title', 'Try Before You Buy')}
              </h3>
              <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                {t(
                  'catalog.why1Desc',
                  'Click Live Demo on any app to test how it works on your phone or computer before ordering.'
                )}
              </p>
            </div>
            <div>
              <div className="font-mono text-xs font-semibold text-indigo-400">
                {locale === 'bn' ? '০২' : '02'}
              </div>
              <h3 className="mt-2 text-sm font-semibold text-white">
                {t('catalog.why2Title', 'Fast Local Payments')}
              </h3>
              <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                {t(
                  'catalog.why2Desc',
                  'Pay securely with bKash, Nagad, Rocket, or USDT and get automatic order confirmation.'
                )}
              </p>
            </div>
            <div>
              <div className="font-mono text-xs font-semibold text-indigo-400">
                {locale === 'bn' ? '০৩' : '03'}
              </div>
              <h3 className="mt-2 text-sm font-semibold text-white">
                {t('catalog.why3Title', 'Free Link Included')}
              </h3>
              <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                {t('catalog.why3DescPrefix', 'Start immediately on a free')}{' '}
                <span className="font-mono text-indigo-300">*.{activeManagedRoot}</span>{' '}
                {t('catalog.why3DescSuffix', 'link or connect your own custom domain anytime.')}
              </p>
            </div>
            <div>
              <div className="font-mono text-xs font-semibold text-indigo-400">
                {locale === 'bn' ? '০৪' : '04'}
              </div>
              <h3 className="mt-2 text-sm font-semibold text-white">
                {t('catalog.why4Title', 'Automatic Updates')}
              </h3>
              <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                {t(
                  'catalog.why4Desc',
                  'Your site stays fast, protected with HTTPS security, and updated with new features automatically.'
                )}
              </p>
            </div>
          </div>
        </section>
      </ScrollReveal>

      {/* Product Details Modal */}
      {detailProject && (
        <ProjectDetailsModal
          project={detailProject}
          activeManagedRoot={activeManagedRoot}
          onClose={() => setDetailProject(null)}
          onGoReleases={onGoReleases}
          onOrder={(target, defaultRelId) => {
            const selVer =
              getActiveProductReleases(target).find(
                (r) => r.id === selectedReleases[target.id]
              ) ?? getDefaultProductRelease(target);
            onOrderProject(target, selVer?.id ?? defaultRelId ?? null);
          }}
        />
      )}
    </div>
  );
}
