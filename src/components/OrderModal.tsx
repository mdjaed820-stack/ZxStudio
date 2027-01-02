import { ArrowRight, Check, CheckCircle2, Copy, ExternalLink, Globe, ShieldCheck, Sparkles, Tag, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import {
  estimateUsdtFromBdt,
  formatPaymentMethodLabel,
  getActiveProductReleases,
  getDefaultProductRelease,
  getPublicPlanLabel,
  isSafeBrandAssetUrl,
  normalizeDomain,
  normalizePreviewSlug,
  PROTECTED_ROOT_DOMAINS,
  resolveActiveManagedRootDomain,
  ROOT_DOMAIN_BLOCKED_ERROR,
  safeHttpsUrl,
  validateHostAgainstProtectedRoots,
  type Buyer,
  type CatalogProject,
  type PaymentMethod,
  type PaymentProvider,
  type PublicManagedDomainOption,
  type SystemSettings,
} from '../../lib/types';
import type { ActionResult } from '../lib/controlStore';
import { formatPlanLabelForLocale, toBanglaDigits } from '../lib/banglaTranslator';
import { useI18n } from '../lib/i18n';
import { formatBdt } from './StatusText';

interface OrderModalProps {
  currentUser: Buyer | null;
  project: CatalogProject | null;
  initialReleaseId?: string | null;
  projects: CatalogProject[];
  settings: SystemSettings;
  protectedRootDomains?: string[];
  publicManagedDomains?: PublicManagedDomainOption[];
  onClose: () => void;
  onRequireSignIn?: () => void;
  onSubmitOrder: (input: {
    projectId: string;
    productReleaseId?: string | null;
    domain: string;
    usePreviewSubdomain?: boolean;
    previewSlug?: string;
    paymentProvider?: PaymentProvider;
    paymentMethod?: PaymentMethod;
    paymentSender?: string;
    paymentTrxId?: string;
  }) => ActionResult;
  onCompleteTakaPulse: (deploymentId: string, method?: PaymentMethod) => ActionResult;
  onNotifyCopy?: (label: string) => void;
  onOrderCreated: () => void;
}

type PaymentMode = 'takapulse' | 'manual' | 'later';
type DomainMode = 'custom' | 'preview';

export function OrderModal({
  currentUser,
  project,
  initialReleaseId,
  projects,
  settings,
  protectedRootDomains = [...PROTECTED_ROOT_DOMAINS],
  publicManagedDomains = [],
  onClose,
  onRequireSignIn,
  onSubmitOrder,
  onCompleteTakaPulse,
  onNotifyCopy,
  onOrderCreated,
}: OrderModalProps) {
  const { locale, t } = useI18n();
  const activeProjects = projects.filter((p) => p.is_active);
  const initialProject = project ?? activeProjects[0] ?? null;
  const [selectedId, setSelectedId] = useState(initialProject?.id ?? '');
  const [selectedReleaseId, setSelectedReleaseId] = useState<string>(() => {
    const initialList = getActiveProductReleases(initialProject);
    if (initialReleaseId && initialList.some((r) => r.id === initialReleaseId)) {
      return initialReleaseId;
    }
    return getDefaultProductRelease(initialProject)?.id ?? '';
  });
  const [domainMode, setDomainMode] = useState<DomainMode>('custom');
  const [domain, setDomain] = useState('');
  const [previewSlug, setPreviewSlug] = useState('');
  const [mode, setMode] = useState<PaymentMode>(settings.takapulse_enabled ? 'takapulse' : 'manual');
  const [method, setMethod] = useState<PaymentMethod>('bkash');
  const [sender, setSender] = useState('');
  const [trxId, setTrxId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyValue = async (key: string, label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      onNotifyCopy?.(label);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      // Clipboard unavailable
    }
  };
  const [pendingCheckout, setPendingCheckout] = useState<{
    deploymentId: string;
    invoiceId: string;
    checkoutUrl: string | null;
    domainNormalized: string;
    isPreviewSubdomain: boolean;
    isFreeInstantAddress: boolean;
    amountBdt: number;
    projectName: string;
    versionLabel: string | null;
    releaseTag: string | null;
  } | null>(null);

  const currentProject =
    activeProjects.find((p) => p.id === selectedId) ?? project ?? activeProjects[0];
  const activeReleases = getActiveProductReleases(currentProject);
  const selectedRelease =
    activeReleases.find((r) => r.id === selectedReleaseId) ?? getDefaultProductRelease(currentProject);
  const effectivePriceBdt = selectedRelease ? selectedRelease.price_bdt : (currentProject?.price_bdt ?? 0);
  const isFreeInstantAddress = currentProject?.domain_mode === 'free_subdomain';
  const domainPreview =
    !isFreeInstantAddress && domainMode === 'custom' && domain.trim()
      ? (() => {
          const base = normalizeDomain(domain);
          if (!base.valid) return base;
          const rootGuard = validateHostAgainstProtectedRoots(
            base.normalized,
            protectedRootDomains
          );
          if (!rootGuard.valid) {
            return { valid: false, normalized: base.normalized, error: rootGuard.error };
          }
          return base;
        })()
      : null;
  const activeManagedRoot = resolveActiveManagedRootDomain(publicManagedDomains, 'reseller');
  const slugPreview =
    !isFreeInstantAddress && domainMode === 'preview' && previewSlug.trim()
      ? normalizePreviewSlug(previewSlug, activeManagedRoot)
      : null;
  const demoHref = safeHttpsUrl(currentProject?.demo_url);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!currentUser) {
      setError('Please sign in to place an order.');
      onRequireSignIn?.();
      return;
    }

    if (!currentProject) {
      setError('Select a web package.');
      return;
    }

    const usePreview = !isFreeInstantAddress && domainMode === 'preview';
    if (!isFreeInstantAddress && !usePreview) {
      const rootGuard = validateHostAgainstProtectedRoots(domain, protectedRootDomains);
      if (!rootGuard.valid) {
        setError(rootGuard.error ?? ROOT_DOMAIN_BLOCKED_ERROR);
        return;
      }
    }
    const result = onSubmitOrder({
      projectId: currentProject.id,
      productReleaseId: selectedRelease?.id ?? null,
      domain: isFreeInstantAddress ? '' : usePreview ? previewSlug : domain,
      usePreviewSubdomain: usePreview,
      previewSlug: usePreview ? previewSlug : undefined,
      paymentProvider: mode === 'takapulse' ? 'takapulse' : 'manual',
      paymentMethod: mode === 'manual' ? method : undefined,
      paymentSender: mode === 'manual' ? sender : undefined,
      paymentTrxId: mode === 'manual' ? trxId : undefined,
    });

    if (!result.ok) {
      setError(result.message);
      return;
    }

    if (mode === 'takapulse' && result.deploymentId) {
      const resolvedDomain = isFreeInstantAddress
        ? t('order.autoAssigned', 'Assigned automatically on launch')
        : usePreview
          ? (slugPreview?.valid ? slugPreview.fullDomain : `${previewSlug.trim().toLowerCase()}.${activeManagedRoot}`)
          : (domainPreview?.valid ? domainPreview.normalized : domain.trim().toLowerCase());
      setPendingCheckout({
        deploymentId: result.deploymentId,
        invoiceId: result.invoiceId ?? `INV_${result.deploymentId}`,
        checkoutUrl: safeHttpsUrl(result.checkoutUrl),
        domainNormalized: resolvedDomain,
        isPreviewSubdomain: usePreview,
        isFreeInstantAddress,
        amountBdt: effectivePriceBdt,
        projectName: currentProject.name,
        versionLabel: selectedRelease?.version_label ?? null,
        releaseTag: selectedRelease?.release_tag ?? null,
      });
      return;
    }

    onOrderCreated();
    onClose();
  };

  const handleCompleteInstantCheckout = () => {
    if (!pendingCheckout) return;
    setError(null);
    const res = onCompleteTakaPulse(pendingCheckout.deploymentId, method);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    onOrderCreated();
    onClose();
  };

  if (!currentProject) return null;

  return (
    <div
      className="awd-backdrop-enter fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="order-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="awd-modal-enter w-full sm:max-w-lg awd-surface rounded-t-2xl sm:rounded-2xl max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-white/[0.08]">
          <div className="space-y-1.5 min-w-0">
            {(isSafeBrandAssetUrl(settings.logo_url) && settings.logo_url) ? (
              <div className="flex items-center gap-2">
                <img
                  src={settings.logo_url}
                  alt={settings.site_name || 'Brand'}
                  width={110}
                  height={20}
                  loading="lazy"
                  decoding="async"
                  className="h-5 max-w-[110px] object-contain"
                />
                <span className="text-[11px] font-medium text-indigo-300/90 truncate">
                  {settings.site_name || 'Auto Web Delivery'}
                </span>
              </div>
            ) : (
              <div className="text-[11px] font-semibold tracking-wide text-indigo-300/90">
                {settings.site_name || 'Auto Web Delivery'}
              </div>
            )}
            <h2 id="order-modal-title" className="text-lg font-semibold text-white">
              {pendingCheckout
                ? t('order.completePayment', 'Complete Your Payment')
                : t('order.launchYourApp', 'Launch Your App')}
            </h2>
            <p className="text-xs text-slate-400">
              {pendingCheckout
                ? pendingCheckout.isFreeInstantAddress
                  ? t('order.subFreeInstant', 'Your site goes live automatically right after payment.')
                  : pendingCheckout.isPreviewSubdomain
                    ? t(
                        'order.subPreview',
                        'Your free *.{root} link goes live immediately once payment finishes.',
                        { root: activeManagedRoot }
                      )
                    : t('order.subCustom', 'Your site starts launching immediately once payment finishes.')
                : isFreeInstantAddress
                  ? t(
                      'order.hintFreeInstant',
                      'No domain needed — launches directly on a free instant web link.'
                    )
                  : t(
                      'order.hintPickLink',
                      'Use your own domain or launch free on a *.{root} link.',
                      { root: activeManagedRoot }
                    )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('details.close', 'Close')}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {pendingCheckout ? (
          <div className="p-5 space-y-5">
            <div className="rounded-xl bg-[#080A10] border border-white/[0.1] p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">{t('order.appLabel', 'App')}</span>
                <span className="font-medium text-white">{pendingCheckout.projectName}</span>
              </div>
              {pendingCheckout.versionLabel && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">{t('order.editionLabel', 'Edition')}</span>
                  <span className="text-indigo-200 font-medium">
                    {pendingCheckout.versionLabel}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">
                  {pendingCheckout.isFreeInstantAddress
                    ? t('order.yourLink', 'Your link')
                    : pendingCheckout.isPreviewSubdomain
                      ? t('order.freeWebLink', 'Free web link')
                      : t('order.yourDomain', 'Your domain')}
                </span>
                <span className="font-mono text-indigo-300">{pendingCheckout.domainNormalized}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">{t('order.invoiceId', 'Invoice ID')}</span>
                <button
                  type="button"
                  onClick={() => copyValue('invoice', 'Invoice ID', pendingCheckout.invoiceId)}
                  className="awd-press inline-flex items-center gap-1.5 font-mono text-slate-200 hover:text-white transition-colors"
                >
                  {pendingCheckout.invoiceId}
                  {copiedKey === 'invoice' ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 opacity-70" aria-hidden="true" />
                  )}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.07]">
                <span className="text-slate-300 font-medium">
                  {t('order.totalPayable', 'Total payable')}
                </span>
                <span className="text-base font-bold font-display text-white tabular-nums">
                  {formatBdt(pendingCheckout.amountBdt)}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <span className="block text-xs font-medium text-slate-300">
                {t('order.selectPayMethod', 'Select payment method (BDT or USDT BEP20)')}
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(['bkash', 'nagad', 'rocket', 'usdt_bep20'] as PaymentMethod[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMethod(m)}
                    className={`h-10 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap px-2 ${
                      method === m
                        ? 'border-indigo-500 bg-indigo-500/20 text-indigo-200'
                        : 'border-white/[0.1] bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]'
                    }`}
                  >
                    {formatPaymentMethodLabel(m)}
                  </button>
                ))}
              </div>
              {method === 'usdt_bep20' && (
                <p className="text-[11px] text-emerald-300/90 tabular-nums">
                  {t(
                    'order.usdtApprox',
                    'Approx. {usdt} USDT on BNB Smart Chain (BEP20) via TakaPulse.',
                    { usdt: estimateUsdtFromBdt(pendingCheckout.amountBdt) }
                  )}
                </p>
              )}
            </div>

            {error && (
              <p role="alert" className="text-xs font-medium text-rose-300 bg-rose-950/60 border border-rose-500/30 rounded-lg px-3 py-2">
                {error}
              </p>
            )}

            <div className="space-y-2.5">
              {pendingCheckout.checkoutUrl && (
                <a
                  href={pendingCheckout.checkoutUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full h-11 px-4 rounded-lg border border-indigo-400/35 bg-indigo-500/12 hover:bg-indigo-500/20 text-sm font-medium text-indigo-200 inline-flex items-center justify-center gap-2 transition-colors"
                >
                  {t('order.openTakaPulse', 'Open TakaPulse Hosted Checkout')}
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </a>
              )}

              <button
                type="button"
                onClick={handleCompleteInstantCheckout}
                className="awd-btn-primary w-full h-11 px-4 rounded-lg text-sm font-medium text-white inline-flex items-center justify-center gap-2"
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                {pendingCheckout.isFreeInstantAddress
                  ? t('order.confirmAutoLaunch', 'Confirm Payment & Auto-Launch')
                  : pendingCheckout.isPreviewSubdomain
                    ? t('order.confirmLaunchLink', 'Confirm Payment & Launch Link')
                    : t('order.confirmContinue', 'Confirm Payment & Continue')}
              </button>

              <button
                type="button"
                onClick={() => {
                  onOrderCreated();
                  onClose();
                }}
                className="w-full h-10 px-4 rounded-lg border border-white/[0.1] text-xs font-medium text-slate-300 hover:bg-white/[0.05] transition-colors"
              >
                {t('order.viewDashboard', 'View Order in Orders Dashboard')}
              </button>
            </div>

            <p className="flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
              {t('order.safeCheckout', 'Safe, Verified Checkout · Automatic Setup After Payment')}
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-5 space-y-5">
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label htmlFor="order-project" className="block text-sm font-medium text-slate-200">
                  {t('order.selectedApp', 'Selected App')}
                </label>
                {demoHref && (
                  <a
                    href={demoHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs font-medium text-indigo-300 hover:text-indigo-200 inline-flex items-center gap-1"
                  >
                    {t('details.openLiveDemo', 'Open Live Demo')}
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                )}
              </div>
              <select
                id="order-project"
                value={currentProject.id}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedId(nextId);
                  const nextProj = activeProjects.find((p) => p.id === nextId) ?? null;
                  setSelectedReleaseId(getDefaultProductRelease(nextProj)?.id ?? '');
                }}
                className="w-full h-11 px-3 rounded-lg bg-[#080A10] border border-white/[0.12] text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {activeProjects.map((p) => {
                  const defRel = getDefaultProductRelease(p);
                  const optPrice = defRel ? defRel.price_bdt : p.price_bdt;
                  const pLabel =
                    locale === 'bn'
                      ? formatPlanLabelForLocale(p.tier_name, 'bn')
                      : getPublicPlanLabel(p.tier_name);
                  return (
                    <option key={p.id} value={p.id}>
                      {p.name} — {formatBdt(optPrice)} ({pLabel})
                    </option>
                  );
                })}
              </select>
              <p className="text-xs text-slate-400 mt-1.5 tabular-nums">
                {t(
                  'order.setupRenewalLine',
                  'Setup {setup} · Renewal {renewal} / {days} days · {plan}',
                  {
                    setup: formatBdt(effectivePriceBdt),
                    renewal: formatBdt(currentProject.renewal_bdt),
                    days:
                      locale === 'bn'
                        ? toBanglaDigits(currentProject.billing_days)
                        : currentProject.billing_days,
                    plan:
                      locale === 'bn'
                        ? formatPlanLabelForLocale(currentProject.tier_name, 'bn')
                        : getPublicPlanLabel(currentProject.tier_name),
                  }
                )}
              </p>
            </div>

            {activeReleases.length > 1 && selectedRelease && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="order-release-version" className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-200">
                    <Tag className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                    {t('order.chooseEdition', 'Choose Edition')}
                  </label>
                </div>
                <div
                  id="order-release-version"
                  role="radiogroup"
                  aria-label="Choose app edition"
                  className="grid grid-cols-1 gap-2"
                >
                  {activeReleases.map((rel) => {
                    const isSelected = rel.id === selectedRelease.id;
                    return (
                      <button
                        key={rel.id}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        onClick={() => {
                          setSelectedReleaseId(rel.id);
                          if (error) setError(null);
                        }}
                        className={`w-full rounded-xl border p-3 text-left transition-colors flex items-start justify-between gap-3 ${
                          isSelected
                            ? 'border-indigo-500 bg-indigo-500/15 text-white'
                            : 'border-white/[0.1] bg-[#080A10] text-slate-300 hover:bg-white/[0.04]'
                        }`}
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-semibold text-white">
                              {rel.version_label}
                            </span>
                            {rel.is_latest && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-medium">
                                {t('catalog.recommended', 'Recommended')}
                              </span>
                            )}
                          </div>
                          {rel.changelog_short && (
                            <p className="text-[11px] text-slate-400 leading-snug">
                              {rel.changelog_short}
                            </p>
                          )}
                        </div>
                        <span className="font-display text-sm font-bold text-white tabular-nums shrink-0">
                          {formatBdt(rel.price_bdt)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Domain Mode: Instant Free Link vs Own Domain / Free Subdomain */}
            {isFreeInstantAddress ? (
              <div className="rounded-xl bg-emerald-950/25 border border-emerald-500/25 p-4 flex items-start gap-3">
                <Sparkles className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1 text-xs leading-relaxed">
                  <p className="font-semibold text-emerald-200">
                    {t('order.freeInstantTitle', 'Free instant web link included — no domain needed')}
                  </p>
                  <p className="text-slate-300">
                    {t(
                      'order.freeInstantDesc',
                      'Your live HTTPS link is created automatically right after payment. You can still connect your own domain later anytime from My Orders.'
                    )}
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium text-slate-200">
                    {t('order.pickYourLink', 'Pick Your Link')}
                  </span>
                  <div className="flex items-center gap-1 p-0.5 bg-white/[0.05] rounded-lg">
                    <button
                      type="button"
                      onClick={() => {
                        setDomainMode('custom');
                        if (error) setError(null);
                      }}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                        domainMode === 'custom'
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('order.ownDomainBtn', 'Your Own Domain')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDomainMode('preview');
                        if (error) setError(null);
                      }}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                        domainMode === 'preview'
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('order.freeSubdomainBtn', 'Free Subdomain')}
                    </button>
                  </div>
                </div>

                {domainMode === 'custom' ? (
                  <div>
                    <label htmlFor="order-domain" className="sr-only">
                      Custom domain
                    </label>
                    <input
                      id="order-domain"
                      type="text"
                      value={domain}
                      onChange={(e) => {
                        setDomain(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="e.g. mytopupshop.com"
                      autoComplete="off"
                      className="w-full h-11 px-3 rounded-lg bg-[#080A10] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    {domainPreview && (
                      <p
                        className={`text-xs mt-1.5 ${
                          domainPreview.valid ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {domainPreview.valid
                          ? `${t('order.readyDomain', 'Ready domain:')} ${domainPreview.normalized}`
                          : domainPreview.error}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-stretch rounded-lg bg-[#080A10] border border-white/[0.12] focus-within:ring-2 focus-within:ring-indigo-500 overflow-hidden">
                      <label htmlFor="order-preview-slug" className="sr-only">
                        Free preview subdomain name
                      </label>
                      <input
                        id="order-preview-slug"
                        type="text"
                        value={previewSlug}
                        onChange={(e) => {
                          setPreviewSlug(e.target.value.toLowerCase());
                          if (error) setError(null);
                        }}
                        placeholder="mybrand"
                        autoComplete="off"
                        className="flex-1 min-w-0 h-11 px-3 bg-transparent text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none"
                      />
                      <span className="px-3 flex items-center bg-white/[0.04] border-l border-white/[0.08] font-mono text-xs text-indigo-300 shrink-0">
                        .{activeManagedRoot}
                      </span>
                    </div>
                    {slugPreview ? (
                      <p
                        className={`text-xs ${
                          slugPreview.valid ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {slugPreview.valid
                          ? `${t('order.yourFreeLink', 'Your free link:')} https://${slugPreview.fullDomain}`
                          : slugPreview.error}
                      </p>
                    ) : (
                      <p className="text-xs text-slate-400">
                        {t(
                          'order.noDomainTip',
                          "Don't have a domain yet? Launch right away on a free *.{root} link and connect your own domain later anytime.",
                          { root: activeManagedRoot }
                        )}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="pt-3 border-t border-white/[0.08] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-slate-200">
                  {t('order.paymentMethod', 'Payment method')}
                </span>
                <div className="flex items-center gap-1 p-0.5 bg-white/[0.05] rounded-lg">
                  {settings.takapulse_enabled && (
                    <button
                      type="button"
                      onClick={() => setMode('takapulse')}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        mode === 'takapulse' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {t('order.instantPay', 'Instant Pay')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setMode('manual')}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      mode === 'manual' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {t('order.manualTrx', 'Manual TrxID')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('later')}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      mode === 'later' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {t('order.payLater', 'Pay later')}
                  </button>
                </div>
              </div>

              {mode === 'takapulse' && (
                <div className="rounded-xl bg-indigo-950/30 border border-indigo-500/25 p-3.5 text-xs text-slate-300 leading-relaxed space-y-1">
                  <p className="font-medium text-indigo-200">
                    {t('order.fastCheckoutTitle', 'Fast Checkout with bKash, Nagad & Rocket')}
                  </p>
                  <p className="text-slate-400">
                    {isFreeInstantAddress
                      ? t(
                          'order.tkpInstantDesc',
                          'Complete payment to activate your free instant web link right away.'
                        )
                      : domainMode === 'preview'
                        ? t(
                            'order.tkpPreviewDesc',
                            'Complete payment to launch your free *.{root} link automatically.',
                            { root: activeManagedRoot }
                          )
                        : t(
                            'order.tkpCustomDesc',
                            'Complete payment to start automatic launch with simple domain connection instructions.'
                          )}
                  </p>
                </div>
              )}

              {mode === 'manual' && (
                <div className="space-y-3">
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {locale === 'bn' ? (
                      <>
                        {t('order.manualSendPrefix', 'নিচের নম্বরে {method} সেন্ড-মানি করে', {
                          method: formatPaymentMethodLabel(method),
                        })}{' '}
                        <strong className="tabular-nums text-white">{formatBdt(effectivePriceBdt)}</strong>{' '}
                        {t('order.manualSendMiddle', 'পাঠান:')}{' '}
                      </>
                    ) : (
                      <>
                        Send <strong className="tabular-nums text-white">{formatBdt(effectivePriceBdt)}</strong> via{' '}
                        <span className="capitalize text-slate-200">{method}</span> send-money to{' '}
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const num =
                          method === 'bkash'
                            ? settings.bkash_number
                            : method === 'nagad'
                              ? settings.nagad_number
                              : settings.rocket_number;
                        copyValue('wallet-num', `${method.toUpperCase()} number`, num);
                      }}
                      className="awd-press inline-flex items-center gap-1 font-mono text-indigo-300 hover:text-indigo-200"
                    >
                      {method === 'bkash'
                        ? settings.bkash_number
                        : method === 'nagad'
                          ? settings.nagad_number
                          : settings.rocket_number}
                      {copiedKey === 'wallet-num' ? (
                        <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3 w-3 opacity-75" aria-hidden="true" />
                      )}
                    </button>
                    {locale === 'bn' ? (
                      <> {t('order.manualSendSuffix', '— এরপর নিচে প্রেরকের নম্বর ও ট্রানজেকশন আইডি (TrxID) লিখুন।')}</>
                    ) : (
                      <>, then enter your Transaction ID below.</>
                    )}
                  </p>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(['bkash', 'nagad', 'rocket', 'usdt_bep20'] as PaymentMethod[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setMethod(m)}
                        className={`h-10 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap px-2 ${
                          method === m
                            ? 'border-indigo-500 bg-indigo-500/20 text-indigo-200'
                            : 'border-white/[0.1] bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]'
                        }`}
                      >
                        {formatPaymentMethodLabel(m)}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="order-sender" className="block text-xs font-medium text-slate-300 mb-1">
                        {t('order.senderNumber', 'Sender number')}
                      </label>
                      <input
                        id="order-sender"
                        type="tel"
                        value={sender}
                        onChange={(e) => setSender(e.target.value)}
                        placeholder="01711223344"
                        className="w-full h-10 px-3 rounded-lg bg-[#080A10] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                    <div>
                      <label htmlFor="order-trxid" className="block text-xs font-medium text-slate-300 mb-1">
                        {t('order.trxIdLabel', 'Transaction ID (TrxID)')}
                      </label>
                      <input
                        id="order-trxid"
                        type="text"
                        value={trxId}
                        onChange={(e) => setTrxId(e.target.value.toUpperCase())}
                        placeholder={t('order.trxIdPlaceholder', 'Enter Transaction ID')}
                        className="w-full h-10 px-3 rounded-lg bg-[#080A10] border border-white/[0.12] text-sm font-mono uppercase text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  </div>
                </div>
              )}

              {mode === 'later' && (
                <p className="text-xs text-slate-400">
                  {t(
                    'order.payLaterNote',
                    'Your order will be saved in Awaiting payment status on your orders dashboard so you can complete checkout whenever you are ready.'
                  )}
                </p>
              )}
            </div>

            {error && (
              <p role="alert" className="text-xs font-medium text-rose-300 bg-rose-950/60 border border-rose-500/30 rounded-lg px-3 py-2">
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="h-11 px-4 rounded-lg border border-white/[0.12] text-sm font-medium text-slate-300 hover:bg-white/[0.06] transition-colors"
              >
                {t('order.cancel', 'Cancel')}
              </button>
              <button
                type="submit"
                className="awd-btn-primary h-11 px-5 rounded-lg text-sm font-medium text-white inline-flex items-center gap-1.5"
              >
                {mode === 'takapulse'
                  ? t('order.continueTakaPulse', 'Continue to TakaPulse')
                  : mode === 'manual'
                    ? t('order.placeOrderTrx', 'Place Order & Submit TrxID')
                    : t('order.saveUnpaid', 'Save Unpaid Order')}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
