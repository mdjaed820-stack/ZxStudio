import {
  Activity,
  AlertTriangle,
  ArrowUpCircle,
  BarChart3,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  Info,
  KeyRound,
  LifeBuoy,
  Loader2,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  estimateUsdtFromBdt,
  formatPaymentMethodLabel,
  getRenewalCountdown,
  getSubdomainStatusBadge,
  isUpgradeAvailable,
  normalizeDomain,
  PROTECTED_ROOT_DOMAINS,
  resolveActiveManagedRootDomain,
  ROOT_DOMAIN_BLOCKED_ERROR,
  safeHttpsUrl,
  validateHostAgainstProtectedRoots,
  type Buyer,
  type CatalogProject,
  type DeploymentRecord,
  type DomainHealthResult,
  type DomainSslBadge,
  type PaymentMethod,
  type PublicManagedDomainOption,
  type ResellerDeploymentUsage,
  type ResellerUsageBucket,
  type SupportTicketRecord,
  type SystemSettings,
} from '../../lib/types';
import type { ActionResult, ForceSyncKvActionResult } from '../lib/controlStore';
import { formatRelativeDateForLocale, toBanglaDigits } from '../lib/banglaTranslator';
import { useI18n } from '../lib/i18n';
import { shouldShowOrdersSkeleton } from '../lib/skeletonConfig';
import {
  AnimatedCounter,
  EmptyStateIllustration,
  HighlightText,
  MicroBadge,
} from './MotionPrimitives';
import { ProjectDetailsModal } from './ProjectDetailsModal';
import { ScrollReveal } from './ScrollReveal';
import { OrderCardSkeletonList, ShimmerBlock } from './ShimmerSkeleton';
import { DeploymentStatusText, formatBdt } from './StatusText';

interface DashboardViewProps {
  currentUser: Buyer;
  loading?: boolean;
  projects: CatalogProject[];
  deployments: DeploymentRecord[];
  tickets: SupportTicketRecord[];
  settings: SystemSettings;
  protectedRootDomains?: string[];
  publicManagedDomains?: PublicManagedDomainOption[];
  usageByDeployment?: Record<string, ResellerDeploymentUsage>;
  usageLoading?: boolean;
  onRefreshUsage?: () => Promise<void> | void;
  onSubmitTrxId: (
    deploymentId: string,
    method: PaymentMethod,
    sender: string,
    trxId: string
  ) => ActionResult;
  onCompleteTakaPulse: (deploymentId: string, method?: PaymentMethod) => ActionResult;
  onAttachCustomDomain: (deploymentId: string, customDomain: string) => ActionResult;
  onRemoveCustomDomain: (deploymentId: string) => ActionResult;
  onCompleteRenewal: (deploymentId: string, method?: PaymentMethod) => ActionResult;
  onCheckDomainHealth: (deploymentId: string) => Promise<DomainHealthResult> | DomainHealthResult;
  onForceSyncKv?: (deploymentId: string) => Promise<ForceSyncKvActionResult>;
  onRequestSiteUpdate?: (deploymentId: string) => Promise<ActionResult>;
  onCreateSupportTicket: (input: {
    deploymentId: string;
    subject: string;
    message: string;
  }) => ActionResult;
  onNotifyCopy?: (label: string) => void;
  onGoCatalog: () => void;
}

type OrderFilter = 'all' | 'live' | 'attention' | 'preview';

const PROGRESS_STEP_KEYS = [
  { key: 'dash.stepPlaced' as const, fallback: 'Order placed' },
  { key: 'dash.stepVerified' as const, fallback: 'Payment verified' },
  { key: 'dash.stepConnected' as const, fallback: 'Domain connected' },
  { key: 'dash.stepLive' as const, fallback: 'Live site' },
];

function getProgressIndex(status: DeploymentRecord['status']): number {
  switch (status) {
    case 'awaiting_payment':
    case 'payment_submitted':
      return 0;
    case 'awaiting_ns':
      return 1;
    case 'provisioning':
      return 2;
    case 'updating':
    case 'live':
    case 'suspended':
    case 'suspended_expired':
      return 3;
    default:
      return 0;
  }
}

function buildFallbackUsageBucket(
  dep: DeploymentRecord,
  periodType: 'daily' | 'monthly'
): ResellerUsageBucket {
  const iso = new Date().toISOString();
  const periodKey = periodType === 'daily' ? iso.slice(0, 10) : iso.slice(0, 7);
  const w = dep.capacity_weight || 20;
  const isDed = w >= 100;
  const isMed = w >= 50 && w < 100;
  const quotaRequests = periodType === 'daily' ? (isDed ? 25000 : isMed ? 10000 : 5000) : isDed ? 500000 : isMed ? 200000 : 100000;
  const quotaBandwidthMb = periodType === 'daily' ? (isDed ? 1024 : isMed ? 512 : 256) : isDed ? 25600 : isMed ? 10240 : 5120;
  const quotaTopups = periodType === 'daily' ? (isDed ? 500 : isMed ? 200 : 100) : isDed ? 10000 : isMed ? 4000 : 2000;

  return {
    period_key: periodKey,
    period_type: periodType,
    api_requests: 0,
    quota_requests: quotaRequests,
    api_requests_pct: 0,
    bandwidth_mb: 0,
    quota_bandwidth_mb: quotaBandwidthMb,
    bandwidth_pct: 0,
    topup_count: 0,
    quota_topups: quotaTopups,
    topups_pct: 0,
    overall_pct: 0,
    alert_level: 'normal',
    updated_at: dep.updated_at || iso,
  };
}

function formatBandwidth(mb: number): string {
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2)} GB`;
  }
  return `${mb.toFixed(mb >= 10 ? 0 : 1)} MB`;
}

function resolveHostSslBadge(
  dep: DeploymentRecord,
  isChecking: boolean,
  liveHealth?: DomainHealthResult
): DomainSslBadge {
  if (isChecking) return 'Checking...';
  if (liveHealth?.badge) return liveHealth.badge;
  if (dep.ssl_status === 'active_ssl_ready') return 'Active & SSL Ready';
  if (dep.ssl_status === 'cname_ns_error') return 'CNAME/NS Error';
  if (dep.ssl_status === 'checking') return 'Checking...';
  if (dep.status === 'live') return 'Active & SSL Ready';
  if (dep.status === 'awaiting_ns' || dep.status === 'provisioning' || dep.status === 'updating') {
    return 'Checking...';
  }
  if (dep.status === 'cancelled_ns_expired' || dep.status === 'failed') {
    return 'CNAME/NS Error';
  }
  return 'Checking...';
}

export function DashboardView({
  currentUser,
  loading = false,
  projects,
  deployments,
  tickets,
  settings,
  protectedRootDomains = [...PROTECTED_ROOT_DOMAINS],
  publicManagedDomains = [],
  usageByDeployment = {},
  usageLoading = false,
  onRefreshUsage,
  onSubmitTrxId,
  onCompleteTakaPulse,
  onAttachCustomDomain,
  onRemoveCustomDomain,
  onCompleteRenewal,
  onCheckDomainHealth,
  onForceSyncKv,
  onRequestSiteUpdate,
  onCreateSupportTicket,
  onNotifyCopy,
  onGoCatalog,
}: DashboardViewProps) {
  const { locale, t } = useI18n();
  const activeManagedRoot = resolveActiveManagedRootDomain(publicManagedDomains, 'reseller');
  const [searchQuery, setSearchQuery] = useState('');
  const [orderFilter, setOrderFilter] = useState<OrderFilter>('all');
  const [usagePeriod, setUsagePeriod] = useState<'monthly' | 'daily'>('monthly');

  const [copiedValue, setCopiedValue] = useState<string | null>(null);
  const [payingId, setPayingId] = useState<string | null>(null);
  const [payMethod, setPayMethod] = useState<PaymentMethod>('bkash');
  const [paySender, setPaySender] = useState('');
  const [payTrxId, setPayTrxId] = useState('');
  const [payError, setPayError] = useState<string | null>(null);

  // Free Subdomain / Custom Domain Add & Remove state
  const [attachingId, setAttachingId] = useState<string | null>(null);
  const [attachDomainInput, setAttachDomainInput] = useState('');
  const [attachError, setAttachError] = useState<string | null>(null);
  const [removeDomainTargetId, setRemoveDomainTargetId] = useState<string | null>(null);

  // 1-Click TakaPulse Renewal checkout modal state
  const [renewTargetId, setRenewTargetId] = useState<string | null>(null);
  const [renewMethod, setRenewMethod] = useState<PaymentMethod>('bkash');

  // Automated Custom Domain & SSL Checker state per host
  const [healthResults, setHealthResults] = useState<Record<string, DomainHealthResult>>({});
  const [checkingDnsIds, setCheckingDnsIds] = useState<Record<string, boolean>>({});
  const [syncingKvId, setSyncingKvId] = useState<string | null>(null);
  const checkFnRef = useRef(onCheckDomainHealth);
  checkFnRef.current = onCheckDomainHealth;

  // Order-linked Support Ticket composer & Project Details modal state
  const [supportOrderId, setSupportOrderId] = useState<string | null>(null);
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMessage, setTicketMessage] = useState('');
  const [ticketError, setTicketError] = useState<string | null>(null);
  const [detailsTarget, setDetailsTarget] = useState<{
    project: CatalogProject | null;
    deployment: DeploymentRecord;
  } | null>(null);

  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const buyerOrders = deployments.filter((d) => d.buyer_id === currentUser.id);
  const pendingSslIdsKey = buyerOrders
    .filter(
      (d) =>
        Boolean(d.cf_zone_id) &&
        (d.status === 'awaiting_ns' || d.status === 'provisioning' || d.ssl_status === 'checking')
    )
    .map((d) => d.id)
    .join(',');

  // Periodically verify custom domains in "Checking..." / awaiting_ns state via Cloudflare API (every 45s)
  useEffect(() => {
    if (!pendingSslIdsKey) return;
    const ids = pendingSslIdsKey.split(',').filter(Boolean);
    const runSweep = async () => {
      for (const id of ids) {
        setCheckingDnsIds((prev) => ({ ...prev, [id]: true }));
        try {
          const res = await checkFnRef.current(id);
          setHealthResults((prev) => ({ ...prev, [id]: res }));
        } finally {
          setCheckingDnsIds((prev) => ({ ...prev, [id]: false }));
        }
      }
    };
    const timer = window.setInterval(() => {
      void runSweep();
    }, 45000);
    return () => window.clearInterval(timer);
  }, [pendingSslIdsKey]);

  const liveCount = buyerOrders.filter((d) => d.status === 'live').length;
  const attentionCount = buyerOrders.filter((d) => {
    const r = getRenewalCountdown(d.expires_at, d.status);
    return (
      r.state === 'expiring_soon' ||
      r.state === 'expired' ||
      d.status === 'awaiting_payment' ||
      d.status === 'awaiting_ns' ||
      d.status === 'suspended' ||
      d.status === 'suspended_expired'
    );
  }).length;

  const queryClean = searchQuery.trim().toLowerCase();
  const filteredOrders = buyerOrders.filter((dep) => {
    if (orderFilter === 'live' && dep.status !== 'live') return false;
    if (orderFilter === 'preview' && !dep.is_preview_subdomain) return false;
    if (orderFilter === 'attention') {
      const r = getRenewalCountdown(dep.expires_at, dep.status);
      const needsCare =
        r.state === 'expiring_soon' ||
        r.state === 'expired' ||
        dep.status === 'awaiting_payment' ||
        dep.status === 'awaiting_ns' ||
        dep.status === 'suspended' ||
        dep.status === 'suspended_expired';
      if (!needsCare) return false;
    }
    if (!queryClean) return true;
    return (
      dep.domain.toLowerCase().includes(queryClean) ||
      (dep.project_name ?? '').toLowerCase().includes(queryClean) ||
      dep.id.toLowerCase().includes(queryClean) ||
      (dep.payment_trx_id?.toLowerCase().includes(queryClean) ?? false)
    );
  });

  const renewTarget = renewTargetId
    ? buyerOrders.find((d) => d.id === renewTargetId) ?? null
    : null;
  const removeDomainTarget = removeDomainTargetId
    ? buyerOrders.find((d) => d.id === removeDomainTargetId) ?? null
    : null;
  const renewProject = renewTarget ? projectMap.get(renewTarget.project_id) : undefined;
  const renewAmount = renewProject?.renewal_bdt ?? (renewTarget ? Math.round(renewTarget.amount_bdt * 0.25) : 0);
  const renewDays = renewProject?.billing_days ?? settings.default_billing_days ?? 30;
  const gatewayOrigin = (settings.takapulse_gateway_url || '').trim().replace(/\/+$/, '');
  const renewHostedUrl =
    renewTarget && gatewayOrigin
      ? safeHttpsUrl(
          `${gatewayOrigin}/checkout/renew_${renewTarget.id.slice(4)}?order=${encodeURIComponent(renewTarget.id)}&amount=${renewAmount}`
        )
      : null;

  const copyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedValue(value);
      onNotifyCopy?.(label);
      window.setTimeout(() => setCopiedValue((prev) => (prev === value ? null : prev)), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handlePaySubmit = (deploymentId: string) => {
    setPayError(null);
    const res = onSubmitTrxId(deploymentId, payMethod, paySender, payTrxId);
    if (!res.ok) {
      setPayError(res.message);
      return;
    }
    setPayingId(null);
    setPaySender('');
    setPayTrxId('');
  };

  const handleAttachDomain = (e: FormEvent, deploymentId: string) => {
    e.preventDefault();
    setAttachError(null);
    const rootGuard = validateHostAgainstProtectedRoots(attachDomainInput, protectedRootDomains);
    if (!rootGuard.valid) {
      setAttachError(rootGuard.error ?? ROOT_DOMAIN_BLOCKED_ERROR);
      return;
    }
    const res = onAttachCustomDomain(deploymentId, rootGuard.normalized);
    if (!res.ok) {
      setAttachError(res.message);
      return;
    }
    setAttachingId(null);
    setAttachDomainInput('');
    // Automatically trigger Cloudflare DNS & SSL verification right after connecting custom domain
    window.setTimeout(() => {
      void handleCheckDns(deploymentId);
    }, 600);
  };

  const handleCheckDns = async (deploymentId: string) => {
    setCheckingDnsIds((prev) => ({ ...prev, [deploymentId]: true }));
    try {
      const result = await onCheckDomainHealth(deploymentId);
      setHealthResults((prev) => ({ ...prev, [deploymentId]: result }));
    } finally {
      setCheckingDnsIds((prev) => ({ ...prev, [deploymentId]: false }));
    }
  };

  const handleTicketSubmit = (e: FormEvent, deploymentId: string) => {
    e.preventDefault();
    setTicketError(null);
    const res = onCreateSupportTicket({
      deploymentId,
      subject: ticketSubject,
      message: ticketMessage,
    });
    if (!res.ok) {
      setTicketError(res.message);
      return;
    }
    setSupportOrderId(null);
    setTicketSubject('');
    setTicketMessage('');
  };

  return (
    <div className="space-y-6">
      <ScrollReveal immediate>
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-white/[0.08]">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.16em] text-indigo-300/90">
              {t('dash.eyebrow', 'Client Launch Portal')}
            </p>
            <h1 className="mt-2 text-2xl sm:text-4xl font-bold tracking-tight bg-gradient-to-b from-white via-slate-100 to-slate-400 bg-clip-text text-transparent">
              {t('dash.title', 'My Orders & Sites')}
            </h1>
            <p className="mt-1.5 text-sm text-slate-400">
              {t(
                'dash.subtitle',
                'Manage renewals, verify domain health, connect custom domains from preview mode, or contact support for any order.'
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onGoCatalog}
            className="awd-btn-primary h-10 px-4 rounded-xl text-sm font-medium text-white whitespace-nowrap self-start sm:self-auto"
          >
            {t('dash.browsePackages', 'Browse Packages')}
          </button>
        </div>
      </ScrollReveal>

      {/* Buyer Summary Stat Strip with Animated Counters or Shimmer Skeleton */}
      {shouldShowOrdersSkeleton(loading, buyerOrders.length) ? (
        <div
          aria-hidden="true"
          data-testid="orders-kpi-skeleton"
          className="grid grid-cols-3 gap-3 sm:gap-4"
        >
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="awd-shimmer-surface rounded-2xl p-4 sm:p-5 space-y-2">
              <ShimmerBlock className="h-3 w-20 rounded-md" />
              <ShimmerBlock
                tone={idx === 1 ? 'emerald' : 'neutral'}
                className="h-7 w-12 rounded-lg"
              />
            </div>
          ))}
        </div>
      ) : (
        buyerOrders.length > 0 && (
          <ScrollReveal immediate delayMs={40}>
            <div className="grid grid-cols-3 gap-3 sm:gap-4">
              <div className="awd-surface rounded-2xl p-4 sm:p-5">
                <div className="text-[11px] sm:text-xs text-slate-400">
                  {t('dash.totalOrders', 'Total Orders')}
                </div>
                <div className="mt-1 text-xl sm:text-2xl font-bold font-display text-white">
                  <AnimatedCounter value={buyerOrders.length} />
                </div>
              </div>
              <div className="awd-surface rounded-2xl p-4 sm:p-5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] sm:text-xs text-slate-400">
                    {t('dash.liveOnline', 'Live & Online')}
                  </span>
                  <span
                    className="awd-pulse-dot h-2 w-2 rounded-full bg-emerald-400 text-emerald-400 shrink-0"
                    aria-hidden="true"
                  />
                </div>
                <div className="mt-1 text-xl sm:text-2xl font-bold font-display text-emerald-400">
                  <AnimatedCounter value={liveCount} />
                </div>
              </div>
              <div className="awd-surface rounded-2xl p-4 sm:p-5">
                <div className="text-[11px] sm:text-xs text-slate-400">
                  {t('dash.needsAction', 'Needs Action')}
                </div>
                <div
                  className={`mt-1 text-xl sm:text-2xl font-bold font-display ${
                    attentionCount > 0 ? 'text-amber-300' : 'text-slate-300'
                  }`}
                >
                  <AnimatedCounter value={attentionCount} />
                </div>
              </div>
            </div>
          </ScrollReveal>
        )
      )}

      {/* Quick Search & Filter Jump Toolbar */}
      {buyerOrders.length > 0 && (
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1 min-w-0">
            <div className="relative w-full sm:max-w-xs">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('dash.searchPlaceholder', 'Search domain, Order ID, or TrxID…')}
                aria-label={t('dash.searchPlaceholder', 'Search your orders')}
                className="w-full h-10 pl-9 pr-8 rounded-xl bg-white/[0.04] border border-white/[0.09] text-xs sm:text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/70 transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-white rounded"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div
              role="group"
              aria-label="Filter orders by status"
              className="inline-flex flex-nowrap items-center gap-1 p-1 bg-white/[0.04] border border-white/[0.08] rounded-xl max-w-full overflow-x-auto self-start"
            >
              {(
                [
                  {
                    id: 'all',
                    label: t('dash.filterAll', 'All ({n})', {
                      n: locale === 'bn' ? toBanglaDigits(buyerOrders.length) : buyerOrders.length,
                    }),
                  },
                  {
                    id: 'live',
                    label: t('dash.filterLive', 'Live ({n})', {
                      n: locale === 'bn' ? toBanglaDigits(liveCount) : liveCount,
                    }),
                  },
                  {
                    id: 'attention',
                    label: t('dash.filterAttention', 'Action Needed ({n})', {
                      n: locale === 'bn' ? toBanglaDigits(attentionCount) : attentionCount,
                    }),
                  },
                  { id: 'preview', label: t('dash.filterPreview', 'Preview') },
                ] as Array<{ id: OrderFilter; label: string }>
              ).map((tab) => {
                const active = orderFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setOrderFilter(tab.id)}
                    className={`awd-press px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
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
          </div>

          <p className="text-xs text-slate-400 tabular-nums shrink-0">
            {t('dash.showingOrders', 'Showing {shown} of {total} orders', {
              shown: locale === 'bn' ? toBanglaDigits(filteredOrders.length) : filteredOrders.length,
              total: locale === 'bn' ? toBanglaDigits(buyerOrders.length) : buyerOrders.length,
            })}
          </p>
        </div>
      )}

      {shouldShowOrdersSkeleton(loading, buyerOrders.length) ? (
        <OrderCardSkeletonList label={t('dash.loadingOrders', 'Loading your orders…')} />
      ) : buyerOrders.length === 0 ? (
        <EmptyStateIllustration
          title={t('dash.noOrdersTitle', 'No orders yet')}
          description={t(
            'dash.noOrdersDesc',
            'Order a web package from the catalog with your custom domain or a free preview subdomain to launch immediately.'
          )}
          actionLabel={t('auth.browseCatalog', 'Browse Catalog')}
          onAction={onGoCatalog}
        />
      ) : filteredOrders.length === 0 ? (
        <EmptyStateIllustration
          title={t('dash.noMatchTitle', 'No matching orders')}
          description={t(
            'dash.noMatchDesc',
            'No site orders match your current search or filter selection.'
          )}
          actionLabel={t('dash.resetFilters', 'Reset Search & Filters')}
          onAction={() => {
            setSearchQuery('');
            setOrderFilter('all');
          }}
        />
      ) : (
        <div className="space-y-5">
          {filteredOrders.map((dep, idx) => {
            const stepIndex = getProgressIndex(dep.status);
            const liveHref = safeHttpsUrl(dep.live_url);
            const adminHref = safeHttpsUrl(dep.admin_setup_url);
            const checkoutHref = safeHttpsUrl(dep.gateway_checkout_url);
            const renewal = getRenewalCountdown(dep.expires_at, dep.status);
            const proj = projectMap.get(dep.project_id);
            const canRenew =
              dep.status === 'live' ||
              dep.status === 'suspended' ||
              dep.status === 'suspended_expired';
            const urgentRenewal = renewal.state === 'expiring_soon' || renewal.state === 'expired';
            const dnsHealth = healthResults[dep.id];
            const isCheckingDns = Boolean(checkingDnsIds[dep.id]);
            const sslBadge = resolveHostSslBadge(dep, isCheckingDns, dnsHealth);
            const showSslBadge =
              dep.status !== 'awaiting_payment' &&
              dep.status !== 'payment_submitted' &&
              dep.status !== 'cancelled_ns_expired';
            const hostUsage = usageByDeployment[dep.id];
            const activeUsageBucket =
              usagePeriod === 'daily'
                ? hostUsage?.daily ?? buildFallbackUsageBucket(dep, 'daily')
                : hostUsage?.monthly ?? buildFallbackUsageBucket(dep, 'monthly');
            const showMetering =
              dep.status === 'live' ||
              dep.status === 'updating' ||
              dep.status === 'provisioning' ||
              dep.status === 'suspended' ||
              dep.status === 'suspended_expired';
            const orderTickets = tickets.filter((t) => t.deployment_id === dep.id);
            const attachPreview =
              attachingId === dep.id && attachDomainInput.trim()
                ? (() => {
                    const base = normalizeDomain(attachDomainInput);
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

            const hasCustomDomain = Boolean(
              dep.buyer_domain || (!dep.is_preview_subdomain && dep.cf_zone_id)
            );
            const isFreeInstantMode =
              dep.domain_mode === 'free_subdomain' && !hasCustomDomain;
            const brandedSubdomainHref = dep.branded_subdomain
              ? safeHttpsUrl(`https://${dep.branded_subdomain}`)
              : null;
            const brandedSubdomainBadge = dep.branded_subdomain
              ? getSubdomainStatusBadge(dep.subdomain_dns_status)
              : null;
            const canManageDomain =
              dep.status !== 'cancelled_ns_expired' &&
              dep.status !== 'awaiting_payment' &&
              dep.status !== 'payment_submitted';

            return (
              <ScrollReveal key={dep.id} immediate={idx === 0} delayMs={Math.min(idx * 55, 140)}>
                <article className="awd-surface-interactive rounded-2xl p-5 sm:p-6 space-y-5">
                  {/* Top Header Row: Domain + Status + Automated SSL Badge + Renewal Countdown */}
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-lg font-semibold text-white font-mono truncate">
                          <HighlightText text={dep.domain} query={searchQuery} />
                        </h2>
                        <DeploymentStatusText status={dep.status} />
                        {showSslBadge && (
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${
                              sslBadge === 'Active & SSL Ready'
                                ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300'
                                : sslBadge === 'CNAME/NS Error'
                                  ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                                  : 'border-amber-400/35 bg-amber-500/12 text-amber-200'
                            }`}
                          >
                            {sslBadge === 'Active & SSL Ready' ? (
                              <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
                            ) : sslBadge === 'CNAME/NS Error' ? (
                              <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                            ) : (
                              <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
                            )}
                            {sslBadge}
                          </span>
                        )}
                        {isFreeInstantMode && !dep.branded_subdomain && (
                          <MicroBadge variant="instant" label="Free Instant Address" />
                        )}
                        {dep.is_preview_subdomain && (
                          <MicroBadge variant="preview" label="Preview" />
                        )}
                        {dep.payment_verified_at && (
                          <MicroBadge variant="verified" label="Verified" />
                        )}
                      </div>
                      {brandedSubdomainHref && brandedSubdomainBadge && (
                        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-[#0b0c12] border border-indigo-400/20 px-3 py-2">
                          <Globe className="h-3.5 w-3.5 text-indigo-400 shrink-0" aria-hidden="true" />
                          <span className="text-[11px] text-slate-400">Branded URL:</span>
                          <a
                            href={brandedSubdomainHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-mono text-xs font-medium text-indigo-200 hover:text-white inline-flex items-center gap-1 transition-colors break-all"
                          >
                            <span>https://{dep.branded_subdomain}</span>
                            <ExternalLink className="h-3 w-3 shrink-0 opacity-80" aria-hidden="true" />
                          </a>
                          <span
                            title={dep.subdomain_dns_error ?? brandedSubdomainBadge}
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium whitespace-nowrap ${
                              brandedSubdomainBadge === 'Live & SSL Active'
                                ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300'
                                : brandedSubdomainBadge === 'DNS Error'
                                  ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                                  : 'border-amber-400/35 bg-amber-500/12 text-amber-200'
                            }`}
                          >
                            {brandedSubdomainBadge === 'Live & SSL Active' ? (
                              <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
                            ) : brandedSubdomainBadge === 'DNS Error' ? (
                              <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                            ) : (
                              <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
                            )}
                            {brandedSubdomainBadge}
                          </span>
                          <button
                            type="button"
                            onClick={() => copyText(brandedSubdomainHref, 'Branded Subdomain')}
                            aria-label={`Copy branded subdomain for ${dep.branded_subdomain}`}
                            className="ml-auto inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-white transition-colors"
                          >
                            {copiedValue === brandedSubdomainHref ? (
                              <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                            ) : (
                              <Copy className="h-3 w-3" aria-hidden="true" />
                            )}
                            Copy
                          </button>
                          {brandedSubdomainBadge === 'DNS Error' && dep.subdomain_dns_error ? (
                            <p className="w-full text-[11px] text-rose-300/90 mt-0.5">
                              {dep.subdomain_dns_error}
                            </p>
                          ) : dep.ssl_detail ? (
                            <p className="w-full text-[11px] font-mono text-emerald-300/90 mt-0.5">
                              {dep.ssl_detail}
                            </p>
                          ) : null}
                        </div>
                      )}
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400 tabular-nums">
                        <span className="text-slate-200 font-medium">
                          <HighlightText text={dep.project_name ?? ''} query={searchQuery} />
                        </span>
                        <span aria-hidden="true">·</span>
                        <button
                          type="button"
                          onClick={() => copyText(dep.id, 'Order ID')}
                          className="awd-press inline-flex items-center gap-1 font-mono text-slate-300 hover:text-white transition-colors"
                          title="Copy Order ID"
                        >
                          <HighlightText text={dep.id} query={searchQuery} />
                          {copiedValue === dep.id ? (
                            <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                          ) : (
                            <Copy className="h-3 w-3 opacity-60" aria-hidden="true" />
                          )}
                        </button>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-slate-200">{formatBdt(dep.amount_bdt)}</span>
                        {dep.payment_trx_id && (
                          <>
                            <span aria-hidden="true">·</span>
                            <button
                              type="button"
                              onClick={() => copyText(dep.payment_trx_id!, 'TrxID')}
                              className="awd-press inline-flex items-center gap-1 font-mono text-indigo-300 hover:text-indigo-200 transition-colors"
                              title="Copy TrxID"
                            >
                              {dep.payment_method?.toUpperCase()}{' '}
                              <HighlightText text={dep.payment_trx_id} query={searchQuery} />
                              {copiedValue === dep.payment_trx_id ? (
                                <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                              ) : (
                                <Copy className="h-3 w-3 opacity-70" aria-hidden="true" />
                              )}
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Color-coded Renewal Countdown + 1-click Renew Now */}
                    <div className="flex flex-wrap sm:flex-col sm:items-end items-center justify-between gap-2 shrink-0">
                      <div className="text-left sm:text-right text-xs tabular-nums">
                        <span className="text-slate-500 block">
                          {t('dash.renewalStatus', 'Renewal status')}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1.5 font-semibold mt-0.5 ${
                            renewal.state === 'expired'
                              ? 'text-rose-400'
                              : renewal.state === 'expiring_soon'
                                ? 'text-amber-300'
                                : renewal.state === 'active'
                                  ? 'text-emerald-400'
                                  : 'text-slate-300'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`h-2 w-2 rounded-full ${
                              renewal.state === 'expired'
                                ? 'bg-rose-400'
                                : renewal.state === 'expiring_soon'
                                  ? 'bg-amber-400'
                                  : renewal.state === 'active'
                                    ? 'bg-emerald-400'
                                    : 'bg-slate-500'
                            }`}
                          />
                          {renewal.label}
                        </span>
                      </div>

                      {canRenew && (
                        <button
                          type="button"
                          onClick={() => {
                            setRenewMethod('bkash');
                            setRenewTargetId(dep.id);
                          }}
                          className={`awd-press h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                            urgentRenewal
                              ? 'awd-btn-primary text-white'
                              : 'border border-white/[0.14] bg-white/[0.04] hover:bg-white/[0.1] text-slate-100'
                          }`}
                        >
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                          {t('dash.renewNow', 'Renew Now ({price})', {
                            price: formatBdt(proj?.renewal_bdt ?? Math.round(dep.amount_bdt * 0.25)),
                          })}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Lifecycle Progress Steps */}
                  {dep.status !== 'cancelled_ns_expired' && (
                    <ol className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-white/[0.06]">
                      {PROGRESS_STEP_KEYS.map((step, sIdx) => {
                        const done = sIdx <= stepIndex && dep.status !== 'awaiting_payment';
                        const active = sIdx === stepIndex && dep.status !== 'live';
                        return (
                          <li key={step.key} className="flex items-center gap-2">
                            <span
                              className={`h-6 w-6 rounded-full text-xs font-semibold flex items-center justify-center shrink-0 tabular-nums ${
                                done
                                  ? 'bg-indigo-600 text-white'
                                  : active
                                    ? 'bg-indigo-500/20 text-indigo-300'
                                    : 'bg-white/[0.06] text-slate-500'
                              }`}
                            >
                              {done && sIdx < stepIndex ? (
                                <Check className="h-3.5 w-3.5" />
                              ) : locale === 'bn' ? (
                                toBanglaDigits(sIdx + 1)
                              ) : (
                                sIdx + 1
                              )}
                            </span>
                            <span
                              className={`text-xs ${
                                done || active ? 'font-medium text-slate-100' : 'text-slate-500'
                              }`}
                            >
                              {t(step.key, step.fallback)}
                            </span>
                          </li>
                        );
                      })}
                    </ol>
                  )}

                  {/* Domain Connection Banner / Inline Add or Change Domain Form */}
                  {(dep.is_preview_subdomain || isFreeInstantMode || attachingId === dep.id) &&
                    dep.status !== 'cancelled_ns_expired' && (
                      <div className="pt-4 border-t border-white/[0.08]">
                        {attachingId === dep.id ? (
                          <form
                            onSubmit={(e) => handleAttachDomain(e, dep.id)}
                            className="space-y-3 max-w-xl"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <label
                                htmlFor={`attach-domain-${dep.id}`}
                                className="text-xs font-semibold text-white"
                              >
                                {hasCustomDomain
                                  ? 'Change connected custom domain'
                                  : 'Connect your custom domain'}
                              </label>
                              <button
                                type="button"
                                onClick={() => {
                                  setAttachingId(null);
                                  setAttachError(null);
                                }}
                                className="text-xs text-slate-400 hover:text-white"
                              >
                                Cancel
                              </button>
                            </div>
                            <div className="flex flex-col sm:flex-row gap-2">
                              <input
                                id={`attach-domain-${dep.id}`}
                                type="text"
                                value={attachDomainInput}
                                onChange={(e) => {
                                  setAttachDomainInput(e.target.value);
                                  if (attachError) setAttachError(null);
                                }}
                                placeholder="e.g. mybrand.com"
                                className="flex-1 h-10 px-3 rounded-lg bg-[#080A10] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                              />
                              <button
                                type="submit"
                                className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white whitespace-nowrap"
                              >
                                Connect Domain
                              </button>
                            </div>
                            {attachPreview && (
                              <p
                                className={`text-xs ${
                                  attachPreview.valid ? 'text-emerald-400' : 'text-rose-400'
                                }`}
                              >
                                {attachPreview.valid
                                  ? `Will connect: ${attachPreview.normalized}`
                                  : attachPreview.error}
                              </p>
                            )}
                            {attachError && (
                              <p role="alert" className="text-xs text-rose-300 font-medium">
                                {attachError}
                              </p>
                            )}
                          </form>
                        ) : (
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-indigo-950/25 border border-indigo-500/20 px-4 py-3">
                            <div className="text-xs text-slate-300">
                              <span className="font-medium text-indigo-200">
                                {isFreeInstantMode
                                  ? 'Running on your Free Instant Address.'
                                  : 'Running on Free Preview Subdomain.'}
                              </span>{' '}
                              {isFreeInstantMode
                                ? 'No custom domain required — optionally connect your own branded domain anytime with zero data loss.'
                                : 'Ready to switch to your own branded domain? Connect it anytime with zero data loss.'}
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setAttachingId(dep.id);
                                setAttachDomainInput('');
                                setAttachError(null);
                              }}
                              className="awd-press h-9 px-3.5 rounded-lg border border-indigo-400/35 bg-indigo-500/15 hover:bg-indigo-500/25 text-xs font-medium text-indigo-200 inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto transition-colors"
                            >
                              <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                              Add / Connect Domain
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                  {/* Pending Payment Actions */}
                  {dep.status === 'awaiting_payment' && (
                    <div className="pt-4 border-t border-white/[0.08]">
                      {payingId === dep.id ? (
                        <div className="space-y-3 max-w-xl">
                          <p className="text-xs text-slate-300">
                            Send <strong className="tabular-nums text-white">{formatBdt(dep.amount_bdt)}</strong> via{' '}
                            <span className="capitalize text-white">{payMethod}</span> to{' '}
                            <button
                              type="button"
                              onClick={() => {
                                const num =
                                  payMethod === 'bkash'
                                    ? settings.bkash_number
                                    : payMethod === 'nagad'
                                      ? settings.nagad_number
                                      : settings.rocket_number;
                                copyText(num, `${payMethod.toUpperCase()} number`);
                              }}
                              className="inline-flex items-center gap-1 font-mono text-indigo-300 hover:text-indigo-200"
                            >
                              {payMethod === 'bkash'
                                ? settings.bkash_number
                                : payMethod === 'nagad'
                                  ? settings.nagad_number
                                  : settings.rocket_number}
                              <Copy className="h-3 w-3" aria-hidden="true" />
                            </button>{' '}
                            and submit your transaction ID:
                          </p>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            {(['bkash', 'nagad', 'rocket', 'usdt_bep20'] as PaymentMethod[]).map((m) => (
                              <button
                                key={m}
                                type="button"
                                onClick={() => setPayMethod(m)}
                                className={`awd-press h-10 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap px-2 ${
                                  payMethod === m
                                    ? 'border-indigo-500 bg-indigo-500/20 text-indigo-200'
                                    : 'border-white/[0.1] bg-white/[0.03] text-slate-300'
                                }`}
                              >
                                {formatPaymentMethodLabel(m)}
                              </button>
                            ))}
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <input
                              type="tel"
                              value={paySender}
                              onChange={(e) => setPaySender(e.target.value)}
                              placeholder="Sender mobile (e.g. 017...)"
                              aria-label="Sender mobile number"
                              className="h-10 px-3 rounded-lg bg-[#080A10] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                            <input
                              type="text"
                              value={payTrxId}
                              onChange={(e) => setPayTrxId(e.target.value.toUpperCase())}
                              placeholder="TrxID (e.g. BKS84M21)"
                              aria-label="Transaction ID"
                              className="h-10 px-3 rounded-lg bg-[#080A10] border border-white/[0.12] text-sm font-mono uppercase text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                          </div>
                          {payError && (
                            <p role="alert" className="text-xs text-rose-300 font-medium">
                              {payError}
                            </p>
                          )}
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handlePaySubmit(dep.id)}
                              className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white"
                            >
                              {t('dash.submitTrxId', 'Submit TrxID')}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPayingId(null);
                                setPayError(null);
                              }}
                              className="awd-press h-10 px-3 rounded-lg border border-white/[0.12] text-xs font-medium text-slate-300 hover:bg-white/[0.06]"
                            >
                              {t('order.cancel', 'Cancel')}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <p className="text-sm text-slate-300">
                            {t(
                              'dash.pendingPayBanner',
                              'Payment pending. Complete instant checkout via TakaPulse or submit a manual TrxID to launch your site.'
                            )}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {settings.takapulse_enabled && (
                              <>
                                {checkoutHref && (
                                  <a
                                    href={checkoutHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="awd-press h-10 px-3.5 rounded-lg border border-indigo-400/35 bg-indigo-500/12 hover:bg-indigo-500/20 text-xs font-medium text-indigo-200 inline-flex items-center gap-1.5 whitespace-nowrap"
                                  >
                                    {t('dash.hostedCheckout', 'Hosted Checkout')}
                                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                                  </a>
                                )}
                                <button
                                  type="button"
                                  onClick={() => onCompleteTakaPulse(dep.id, 'bkash')}
                                  className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  {t('dash.payViaTakaPulse', 'Pay via TakaPulse')}
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => setPayingId(dep.id)}
                              className="awd-press h-10 px-3.5 rounded-lg border border-white/[0.14] bg-white/[0.04] hover:bg-white/[0.09] text-xs font-medium text-slate-200 whitespace-nowrap"
                            >
                              {t('order.manualTrx', 'Manual TrxID')}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {dep.status === 'payment_submitted' && (
                    <div className="pt-4 border-t border-white/[0.08] text-sm text-slate-300">
                      Your {dep.payment_method?.toUpperCase()} TrxID{' '}
                      <span className="font-mono font-medium text-white">{dep.payment_trx_id}</span> is awaiting verification. Once confirmed, your assigned Nameservers will appear here automatically.
                    </div>
                  )}

                  {/* Assigned Nameservers */}
                  {dep.status === 'awaiting_ns' && dep.cf_nameservers.length > 0 && (
                    <div className="pt-4 border-t border-white/[0.08] space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1">
                        <h3 className="text-sm font-semibold text-white">
                          Update your Assigned Nameservers
                        </h3>
                        {dep.ns_deadline_at && (
                          <span className="text-xs text-amber-400 font-medium tabular-nums">
                            Deadline {formatRelativeDateForLocale(dep.ns_deadline_at, locale)} (connect within 72 hours)
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        Open your domain registrar (Namecheap, GoDaddy, Hostinger, etc.) and replace the default Nameservers with both values below:
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {dep.cf_nameservers.map((ns, nsIdx) => {
                          const isCopied = copiedValue === ns;
                          return (
                            <div
                              key={ns}
                              className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[#080A10] border border-white/[0.09]"
                            >
                              <div className="min-w-0">
                                <span className="block text-[11px] text-slate-500">
                                  Nameserver {nsIdx + 1}
                                </span>
                                <span className="font-mono text-sm font-medium text-slate-100 truncate block">
                                  {ns}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => copyText(ns, `Nameserver ${nsIdx + 1}`)}
                                aria-label={`Copy ${ns}`}
                                className="awd-press h-9 px-2.5 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.1] text-xs font-medium text-slate-200 inline-flex items-center gap-1 shrink-0 transition-colors"
                              >
                                {isCopied ? (
                                  <>
                                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                                    Copied
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3.5 w-3.5" />
                                    Copy
                                  </>
                                )}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Live Site, Version Check & Owner Setup Link */}
                  {(dep.status === 'live' ||
                    dep.status === 'provisioning' ||
                    dep.status === 'updating' ||
                    (dep.status === 'failed' && Boolean(dep.branded_subdomain))) && (() => {
                    const latestVer = proj?.bundle_version ?? dep.deployed_version ?? '1.0.0';
                    const hasUpdate =
                      dep.status === 'live' &&
                      (Boolean(dep.update_available) ||
                        isUpgradeAvailable(dep.deployed_version, latestVer));
                    const isExpired =
                      dep.expires_at ? Date.now() > Date.parse(dep.expires_at) : false;
                    const canForceSyncKv = Boolean(
                      onForceSyncKv &&
                        (dep.branded_subdomain ||
                          dep.domain_mode === 'free_subdomain' ||
                          dep.cf_dns_record_id)
                    );
                    const isSyncingKv = syncingKvId === dep.id;

                    return (
                    <div className="pt-4 border-t border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1.5 text-xs text-slate-400">
                        <div className="flex flex-wrap items-center gap-2">
                          <span>
                            Version:{' '}
                            <span className="font-mono text-slate-100">
                              v{dep.deployed_version ?? 'launching…'}
                            </span>
                          </span>
                          {dep.status === 'updating' ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-sky-400/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-200">
                              <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                              Updating…
                            </span>
                          ) : hasUpdate ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-200">
                              <ArrowUpCircle className="h-2.5 w-2.5" aria-hidden="true" />
                              Update Available (v{latestVer})
                            </span>
                          ) : null}
                          {dep.status === 'live' && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span>
                                One-time owner setup link:{' '}
                                <span className="text-slate-200">
                                  {dep.admin_setup_used_at ? 'Claimed' : 'Ready to claim'}
                                </span>
                              </span>
                            </>
                          )}
                        </div>
                        {hasUpdate && (
                          <p className="text-[11px] text-amber-200/80">
                            A newer version is ready — updating keeps all your existing site data untouched.
                          </p>
                        )}
                        {adminHref && (
                          <div className="flex items-center gap-1.5 text-slate-300">
                            <KeyRound className="h-3.5 w-3.5 text-indigo-400 shrink-0" aria-hidden="true" />
                            <span className="font-mono truncate max-w-[220px] sm:max-w-sm">
                              {adminHref}
                            </span>
                            <button
                              type="button"
                              onClick={() => copyText(adminHref, 'Owner setup link')}
                              aria-label={`Copy owner setup link for ${dep.domain}`}
                              className="awd-press inline-flex items-center gap-1 text-indigo-300 hover:text-indigo-200 font-medium whitespace-nowrap ml-1"
                            >
                              {copiedValue === adminHref ? (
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
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                        {canForceSyncKv && onForceSyncKv && (
                          <button
                            type="button"
                            disabled={isSyncingKv}
                            onClick={() => {
                              setSyncingKvId(dep.id);
                              void onForceSyncKv(dep.id).finally(() =>
                                setSyncingKvId((cur) => (cur === dep.id ? null : cur))
                              );
                            }}
                            title="Refresh and reconnect your live web address"
                            className="awd-press h-10 px-3.5 rounded-xl border border-emerald-400/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-medium text-emerald-200 inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                          >
                            <RefreshCw
                              className={`h-3.5 w-3.5 ${isSyncingKv ? 'animate-spin' : ''}`}
                              aria-hidden="true"
                            />
                            {isSyncingKv
                              ? t('dash.syncingKv', 'Syncing KV…')
                              : t('dash.forceSyncKv', 'Force Sync KV')}
                          </button>
                        )}
                        {hasUpdate && !isExpired && onRequestSiteUpdate && (
                          <button
                            type="button"
                            onClick={() => onRequestSiteUpdate(dep.id)}
                            className="awd-press h-10 px-4 rounded-xl border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 text-xs font-semibold text-amber-200 inline-flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <ArrowUpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            {t('dash.updateNow', 'Update Now')}
                          </button>
                        )}
                        {liveHref && dep.status === 'live' && (
                          <a
                            href={liveHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="awd-btn-primary h-10 px-4 rounded-xl text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                          >
                            {t('dash.openLiveSite', 'Open Live Site')}
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    </div>
                    );
                  })()}

                  {/* Live Resource Metering (Daily / Monthly D1 Counters with Quota Alerts) */}
                  {showMetering && (
                    <div className="pt-4 border-t border-white/[0.08] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <BarChart3 className="h-4 w-4 text-indigo-400 shrink-0" aria-hidden="true" />
                          <span className="text-xs font-semibold text-white">Live Resource Metering</span>
                          <span className="font-mono text-[11px] text-slate-400">
                            ({activeUsageBucket.overall_pct}% of {usagePeriod} quota used)
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div
                            role="group"
                            aria-label="Resource metering period"
                            className="inline-flex items-center rounded-lg bg-[#080A10] border border-white/[0.09] p-0.5 text-[11px]"
                          >
                            {(['monthly', 'daily'] as const).map((period) => (
                              <button
                                key={period}
                                type="button"
                                onClick={() => setUsagePeriod(period)}
                                className={`px-2 py-0.5 rounded-md font-medium capitalize transition-colors ${
                                  usagePeriod === period
                                    ? 'bg-indigo-600 text-white'
                                    : 'text-slate-400 hover:text-white'
                                }`}
                              >
                                {period}
                              </button>
                            ))}
                          </div>
                          {onRefreshUsage && (
                            <button
                              type="button"
                              onClick={() => void onRefreshUsage()}
                              disabled={usageLoading}
                              aria-label="Refresh resource usage"
                              className="h-6 px-2 rounded-md border border-white/[0.1] bg-white/[0.03] hover:bg-white/[0.08] text-[11px] text-slate-300 inline-flex items-center gap-1 disabled:opacity-60"
                            >
                              <RefreshCw
                                className={`h-3 w-3 ${usageLoading ? 'animate-spin' : ''}`}
                                aria-hidden="true"
                              />
                              Sync
                            </button>
                          )}
                        </div>
                      </div>

                      {activeUsageBucket.alert_level !== 'normal' && (
                        <div
                          role="alert"
                          className={`rounded-xl px-3.5 py-2.5 border text-xs flex items-start gap-2 ${
                            activeUsageBucket.alert_level === 'limit_reached' ||
                            activeUsageBucket.alert_level === 'critical'
                              ? 'bg-rose-950/45 border-rose-500/35 text-rose-200'
                              : 'bg-amber-950/40 border-amber-500/35 text-amber-200'
                          }`}
                        >
                          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                          <div>
                            <span className="font-semibold">
                              {activeUsageBucket.alert_level === 'limit_reached'
                                ? `Quota Limit Reached (${activeUsageBucket.overall_pct}% of ${usagePeriod} quota used)`
                                : `High Resource Usage Alert (${activeUsageBucket.overall_pct}% of ${usagePeriod} quota used)`}
                            </span>
                            <span className="block opacity-90 mt-0.5">
                              {activeUsageBucket.alert_level === 'limit_reached'
                                ? 'Upgrade your plan tier or contact support to raise your host limits immediately.'
                                : 'You are approaching your allocated host quota. Monitor traffic or upgrade before hitting 100%.'}
                            </span>
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        {[
                          {
                            label: 'API Requests',
                            valueText: `${activeUsageBucket.api_requests.toLocaleString()} / ${activeUsageBucket.quota_requests.toLocaleString()}`,
                            pct: activeUsageBucket.api_requests_pct,
                          },
                          {
                            label: 'Bandwidth',
                            valueText: `${formatBandwidth(activeUsageBucket.bandwidth_mb)} / ${formatBandwidth(activeUsageBucket.quota_bandwidth_mb)}`,
                            pct: activeUsageBucket.bandwidth_pct,
                          },
                          {
                            label: 'Top-up Orders',
                            valueText: `${activeUsageBucket.topup_count.toLocaleString()} / ${activeUsageBucket.quota_topups.toLocaleString()}`,
                            pct: activeUsageBucket.topups_pct,
                          },
                        ].map((metric) => {
                          const barColor =
                            metric.pct >= 90
                              ? 'bg-gradient-to-r from-rose-500 to-red-400'
                              : metric.pct >= 75
                                ? 'bg-gradient-to-r from-amber-500 to-orange-400'
                                : 'bg-gradient-to-r from-indigo-500 to-emerald-400';
                          return (
                            <div
                              key={metric.label}
                              className="rounded-xl bg-[#080A10] border border-white/[0.08] p-3 space-y-2"
                            >
                              <div className="flex items-baseline justify-between gap-2 text-[11px]">
                                <span className="font-medium text-slate-300">{metric.label}</span>
                                <span
                                  className={`font-mono font-semibold tabular-nums ${
                                    metric.pct >= 90
                                      ? 'text-rose-300'
                                      : metric.pct >= 75
                                        ? 'text-amber-300'
                                        : 'text-indigo-300'
                                  }`}
                                >
                                  {metric.pct}%
                                </span>
                              </div>
                              <div
                                className="h-2 rounded-full bg-white/[0.06] overflow-hidden"
                                role="progressbar"
                                aria-valuenow={metric.pct}
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-label={`${metric.label} ${usagePeriod} usage`}
                              >
                                <div
                                  className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                                  style={{ width: `${Math.min(100, Math.max(metric.pct, metric.pct > 0 ? 3 : 0))}%` }}
                                />
                              </div>
                              <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400 font-mono tabular-nums">
                                <span className="truncate">{metric.valueText}</span>
                                <span className="shrink-0">{metric.pct}% of {usagePeriod}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Automated Domain & SSL Check Result Banner */}
                  {(dnsHealth || dep.ssl_detail) && (
                    <div
                      role="status"
                      className={`awd-toast-enter rounded-xl px-4 py-3 border text-xs flex items-start gap-2.5 ${
                        sslBadge === 'Active & SSL Ready'
                          ? 'bg-emerald-950/35 border-emerald-500/30 text-emerald-200'
                          : sslBadge === 'CNAME/NS Error'
                            ? 'bg-rose-950/40 border-rose-500/30 text-rose-200'
                            : 'bg-amber-950/35 border-amber-500/30 text-amber-200'
                      }`}
                    >
                      {sslBadge === 'Active & SSL Ready' ? (
                        <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                      ) : sslBadge === 'CNAME/NS Error' ? (
                        <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                      ) : (
                        <Loader2 className="h-4 w-4 text-amber-400 shrink-0 mt-0.5 animate-spin" aria-hidden="true" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold">{sslBadge}</span>
                          {(dnsHealth?.checkedAt || dep.ssl_last_checked_at) && (
                            <span className="font-mono text-[10px] opacity-75">
                              {formatRelativeDateForLocale((dnsHealth?.checkedAt || dep.ssl_last_checked_at)!, locale)}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 opacity-90 leading-relaxed">
                          {dnsHealth?.detail ?? dep.ssl_detail}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Order Utility Bar: Domain Controls + Check DNS & SSL + Order-Linked Support */}
                  <div className="pt-4 border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      {canManageDomain && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setAttachError(null);
                              setAttachDomainInput('');
                              setAttachingId((prev) => (prev === dep.id ? null : dep.id));
                            }}
                            className="awd-press h-9 px-3 rounded-lg border border-indigo-400/30 bg-indigo-500/10 hover:bg-indigo-500/20 text-xs font-medium text-indigo-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                          >
                            <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                            {hasCustomDomain
                              ? t('dash.changeDomain', 'Change Domain')
                              : t('dash.addConnectDomain', 'Add / Connect Domain')}
                          </button>
                          {hasCustomDomain && (
                            <button
                              type="button"
                              onClick={() => setRemoveDomainTargetId(dep.id)}
                              className="awd-press h-9 px-3 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-medium text-rose-300 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              {t('dash.removeDomain', 'Remove Domain')}
                            </button>
                          )}
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleCheckDns(dep.id)}
                        disabled={isCheckingDns}
                        className="awd-press h-9 px-3 rounded-lg border border-white/[0.12] bg-white/[0.03] hover:bg-white/[0.08] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-60"
                      >
                        {isCheckingDns ? (
                          <Loader2 className="h-3.5 w-3.5 text-amber-300 animate-spin" aria-hidden="true" />
                        ) : (
                          <Activity className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
                        )}
                        {isCheckingDns
                          ? t('dash.checking', 'Checking...')
                          : t('dash.checkDnsSsl', 'Check DNS & SSL')}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDetailsTarget({
                            project: proj ?? null,
                            deployment: dep,
                          })
                        }
                        className="awd-press h-9 px-3 rounded-lg border border-white/[0.12] bg-white/[0.03] hover:bg-white/[0.08] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Info className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
                        {t('dash.viewDetails', 'View Details')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTicketError(null);
                          setSupportOrderId((prev) => (prev === dep.id ? null : dep.id));
                        }}
                        className="awd-press h-9 px-3 rounded-lg border border-white/[0.12] bg-white/[0.03] hover:bg-white/[0.08] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <LifeBuoy className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
                        {t('dash.contactSupport', 'Contact Support')}
                        {orderTickets.length > 0 && (
                          <span className="font-mono text-[11px] text-slate-400">
                            ({orderTickets.length})
                          </span>
                        )}
                      </button>
                    </div>

                    {dep.expires_at && (
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        {t('dash.cycleEnds', 'Cycle ends {rel}', {
                          rel: formatRelativeDateForLocale(dep.expires_at, locale),
                        })}
                      </span>
                    )}
                  </div>

                  {/* Inline Order-Linked Support Ticket Composer & History */}
                  {supportOrderId === dep.id && (
                    <div className="rounded-xl bg-[#080A10] border border-white/[0.1] p-4 space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h3 className="text-xs font-semibold text-white">
                            Support for {dep.domain}
                          </h3>
                          <p className="text-[11px] text-slate-400 mt-0.5">
                            Linked automatically to Order {dep.id}.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSupportOrderId(null)}
                          aria-label="Close support panel"
                          className="p-1 text-slate-400 hover:text-white"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>

                      <form
                        onSubmit={(e) => handleTicketSubmit(e, dep.id)}
                        className="space-y-3"
                      >
                        <div>
                          <label
                            htmlFor={`ticket-subject-${dep.id}`}
                            className="block text-[11px] font-medium text-slate-300 mb-1"
                          >
                            Subject
                          </label>
                          <input
                            id={`ticket-subject-${dep.id}`}
                            type="text"
                            value={ticketSubject}
                            onChange={(e) => setTicketSubject(e.target.value)}
                            placeholder="e.g. Help connecting my domain or payment question"
                            className="w-full h-9 px-3 rounded-lg bg-[#05070d] border border-white/[0.12] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`ticket-msg-${dep.id}`}
                            className="block text-[11px] font-medium text-slate-300 mb-1"
                          >
                            Message
                          </label>
                          <textarea
                            id={`ticket-msg-${dep.id}`}
                            rows={3}
                            value={ticketMessage}
                            onChange={(e) => setTicketMessage(e.target.value)}
                            placeholder="Share details so our support team can assist you quickly."
                            className="w-full p-2.5 rounded-lg bg-[#05070d] border border-white/[0.12] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                        </div>
                        {ticketError && (
                          <p role="alert" className="text-xs text-rose-300 font-medium">
                            {ticketError}
                          </p>
                        )}
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setSupportOrderId(null)}
                            className="awd-press h-9 px-3 rounded-lg border border-white/[0.1] text-xs text-slate-300 hover:bg-white/[0.05]"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            className="awd-btn-primary h-9 px-3.5 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5"
                          >
                            <Send className="h-3.5 w-3.5" aria-hidden="true" />
                            Send Request
                          </button>
                        </div>
                      </form>

                      {orderTickets.length > 0 && (
                        <div className="pt-3 border-t border-white/[0.08] space-y-2">
                          <div className="text-[11px] font-medium text-slate-400">
                            Recent requests for this order
                          </div>
                          <ul className="space-y-2">
                            {orderTickets.map((t) => (
                              <li
                                key={t.id}
                                className="rounded-lg bg-white/[0.02] border border-white/[0.06] px-3 py-2 text-xs"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-medium text-slate-100">{t.subject}</span>
                                  <span
                                    className={`font-mono text-[10px] uppercase ${
                                      t.status === 'resolved'
                                        ? 'text-emerald-400'
                                        : 'text-indigo-300'
                                    }`}
                                  >
                                    {t.status} · {formatRelativeDateForLocale(t.created_at, locale)}
                                  </span>
                                </div>
                                <p className="mt-1 text-slate-400 leading-relaxed">{t.message}</p>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </article>
              </ScrollReveal>
            );
          })}
        </div>
      )}

      {/* Lightweight 1-Click TakaPulse Renewal Checkout Modal */}
      {renewTarget && (
        <div
          className="awd-backdrop-enter fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="renew-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setRenewTargetId(null);
          }}
        >
          <div className="awd-modal-enter w-full sm:max-w-md awd-surface rounded-t-2xl sm:rounded-2xl overflow-hidden">
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-white/[0.08]">
              <div>
                <h2 id="renew-modal-title" className="text-base font-semibold text-white">
                  Renew Site via TakaPulse
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Extends your active cycle by +{renewDays} days and lifts any expiry pause immediately.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRenewTargetId(null)}
                aria-label="Close renewal dialog"
                className="awd-press min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="rounded-xl bg-[#080A10] border border-white/[0.1] p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Site</span>
                  <span className="font-mono text-indigo-300">{renewTarget.domain}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Extension</span>
                  <span className="text-slate-200 font-medium">+{renewDays} days</span>
                </div>
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.07]">
                  <span className="text-slate-300 font-medium">Renewal fee</span>
                  <span className="text-base font-bold font-display text-white tabular-nums">
                    {formatBdt(renewAmount)}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(['bkash', 'nagad', 'rocket', 'usdt_bep20'] as PaymentMethod[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setRenewMethod(m)}
                    className={`awd-press h-10 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap px-2 ${
                      renewMethod === m
                        ? 'border-indigo-500 bg-indigo-500/20 text-indigo-200'
                        : 'border-white/[0.1] bg-white/[0.03] text-slate-300'
                    }`}
                  >
                    {formatPaymentMethodLabel(m)}
                  </button>
                ))}
              </div>
              {renewMethod === 'usdt_bep20' && (
                <p className="text-[11px] text-emerald-300/90 tabular-nums">
                  Approx. {estimateUsdtFromBdt(renewAmount)} USDT (BEP20) via TakaPulse checkout.
                </p>
              )}

              <div className="space-y-2">
                {renewHostedUrl && (
                  <a
                    href={renewHostedUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="awd-press w-full h-10 px-4 rounded-xl border border-indigo-400/35 bg-indigo-500/12 hover:bg-indigo-500/20 text-xs font-medium text-indigo-200 inline-flex items-center justify-center gap-1.5"
                  >
                    Open TakaPulse Checkout
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onCompleteRenewal(renewTarget.id, renewMethod);
                    setRenewTargetId(null);
                  }}
                  className="awd-btn-primary w-full h-11 px-4 rounded-xl text-sm font-medium text-white inline-flex items-center justify-center gap-2"
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  Confirm TakaPulse Renewal
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Remove Custom Domain Confirmation Modal (Zero Infra Jargon) */}
      {removeDomainTarget && (
        <div
          className="awd-backdrop-enter fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="remove-domain-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setRemoveDomainTargetId(null);
          }}
        >
          <div className="awd-modal-enter w-full sm:max-w-md awd-surface rounded-t-2xl sm:rounded-2xl overflow-hidden">
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-white/[0.08]">
              <div>
                <h2 id="remove-domain-modal-title" className="text-base font-semibold text-white">
                  Remove custom domain?
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Safe disconnect — your site data and files stay untouched.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRemoveDomainTargetId(null)}
                aria-label="Close remove domain dialog"
                className="awd-press min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="rounded-xl bg-[#080A10] border border-white/[0.1] p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Domain to disconnect</span>
                  <span className="font-mono text-rose-300 font-medium">
                    {removeDomainTarget.buyer_domain ?? removeDomainTarget.domain}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Package</span>
                  <span className="text-slate-200 font-medium">{removeDomainTarget.project_name}</span>
                </div>
              </div>

              <p className="text-xs text-slate-300 leading-relaxed">
                This will disconnect your custom domain and safely switch your site back to its free instant address. None of your saved data, settings, or uploaded files will be deleted. You can connect a new custom domain anytime.
              </p>

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setRemoveDomainTargetId(null)}
                  className="awd-press h-10 px-4 rounded-lg border border-white/[0.12] text-xs font-medium text-slate-300 hover:bg-white/[0.06]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onRemoveCustomDomain(removeDomainTarget.id);
                    setRemoveDomainTargetId(null);
                  }}
                  className="awd-press h-10 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Remove Domain
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {detailsTarget && (
        <ProjectDetailsModal
          project={detailsTarget.project}
          deployment={detailsTarget.deployment}
          activeManagedRoot={activeManagedRoot}
          onClose={() => setDetailsTarget(null)}
        />
      )}
    </div>
  );
}
