import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Globe,
  Infinity as InfinityIcon,
  Loader2,
  Rocket,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import {
  DEFAULT_MANAGED_ROOT_DOMAIN,
  getSubdomainStatusBadge,
  isNativeCustomDomainHost,
  normalizeCustomSubdomainLabel,
  PROTECTED_ROOT_DOMAINS,
  ROOT_DOMAIN_BLOCKED_ERROR,
  safeHttpsUrl,
  validateHostAgainstProtectedRoots,
  type CatalogProject,
  type CfAccountRecord,
  type ManagedDomainRecord,
} from '../../../lib/types';
import type { DeployDemoOptions, DeployDemoResult } from '../../lib/controlStore';

const NATIVE_JAHID_HOST_ID = '__native_jahid_host__';

interface DemoBuildModalProps {
  project: CatalogProject;
  managedDomains: ManagedDomainRecord[];
  protectedRootDomains: string[];
  dedicatedDemoAccount: CfAccountRecord | null;
  onDeploy: (projectId: string, options: DeployDemoOptions) => Promise<DeployDemoResult>;
  onClose: () => void;
}

const TTL_OPTIONS: Array<{ label: string; hours: number | undefined }> = [
  { label: 'No Expiry (Persistent Demo)', hours: undefined },
  { label: '24 Hours (Auto-cleanup DNS)', hours: 24 },
  { label: '48 Hours (Auto-cleanup DNS)', hours: 48 },
  { label: '7 Days (Auto-cleanup DNS)', hours: 168 },
  { label: '30 Days (Auto-cleanup DNS)', hours: 720 },
];

export function DemoBuildModal({
  project,
  managedDomains,
  protectedRootDomains,
  dedicatedDemoAccount,
  onDeploy,
  onClose,
}: DemoBuildModalProps) {
  const demoPoolDomains = useMemo(() => {
    const filtered = managedDomains.filter(
      (d) =>
        d.is_active &&
        d.allow_for_demo &&
        (d.has_dns_api_token || isNativeCustomDomainHost(d.domain_name))
    );

    const hasNativeJahidHost = filtered.some(
      (d) => d.domain_name.trim().toLowerCase() === DEFAULT_MANAGED_ROOT_DOMAIN
    );

    const list: ManagedDomainRecord[] = hasNativeJahidHost
      ? [...filtered]
      : [
          {
            id: NATIVE_JAHID_HOST_ID,
            domain_name: DEFAULT_MANAGED_ROOT_DOMAIN,
            zone_id: '',
            default_cname_target: '',
            has_dns_api_token: true,
            dns_api_token_hint: 'native',
            router_account_id: '',
            router_kv_namespace_id: '',
            has_router_api_token: false,
            router_api_token_hint: null,
            allow_for_demo: true,
            allow_for_reseller: true,
            is_active: true,
            created_at: '',
            updated_at: '',
          },
          ...filtered,
        ];

    return list.sort((a, b) => {
      const rank = (name: string) => {
        const lower = name.trim().toLowerCase();
        if (isNativeCustomDomainHost(lower)) return 0;
        if (lower === 'jahid.one') return 2;
        return 1;
      };
      return rank(a.domain_name) - rank(b.domain_name);
    });
  }, [managedDomains]);

  const allProtectedRoots = useMemo(() => {
    const set = new Set<string>(PROTECTED_ROOT_DOMAINS);
    for (const r of protectedRootDomains) {
      if (r && r.trim()) set.add(r.trim().toLowerCase());
    }
    for (const d of managedDomains) {
      if (d?.domain_name) set.add(d.domain_name.trim().toLowerCase());
    }
    return Array.from(set);
  }, [managedDomains, protectedRootDomains]);

  const [domainMode, setDomainMode] = useState<'auto_subdomain' | 'custom_domain'>('auto_subdomain');
  const [selectedManagedDomainId, setSelectedManagedDomainId] = useState<string>(() => {
    const savedDomain = demoPoolDomains.find((d) => d.id === project.demo_managed_domain_id);
    if (savedDomain && isNativeCustomDomainHost(savedDomain.domain_name)) {
      return savedDomain.id;
    }
    const nativeDefault = demoPoolDomains.find((d) => isNativeCustomDomainHost(d.domain_name));
    return nativeDefault?.id ?? demoPoolDomains[0]?.id ?? '';
  });
  const [customDomainInput, setCustomDomainInput] = useState<string>('');
  const [ttlHours, setTtlHours] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DeployDemoResult | null>(null);

  const activePoolDomain =
    demoPoolDomains.find((d) => d.id === selectedManagedDomainId) ?? demoPoolDomains[0] ?? null;

  const safeSlug = useMemo(
    () =>
      (project.slug || project.id || 'demo')
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 18) || 'app',
    [project.id, project.slug]
  );

  // Live evaluation of Custom Subdomain / Custom Domain input
  const customEvaluation = useMemo(() => {
    const trimmed = customDomainInput.trim();
    if (!trimmed) {
      return {
        empty: true,
        valid: false,
        resolvedHost: null as string | null,
        kind: null as 'managed_subdomain' | 'external_custom' | null,
        matchedRoot: null as string | null,
        error: null as string | null,
      };
    }

    // If user typed a single subdomain prefix without a dot (e.g. "myshop") and an active pool domain exists,
    // combine into "<prefix>.<selectedPoolDomain>" so Cloudflare DNS CNAME is provisioned automatically.
    const stripped = trimmed
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '')
      .trim();

    if (!stripped.includes('.') && activePoolDomain) {
      const labelCheck = normalizeCustomSubdomainLabel(stripped);
      if (!labelCheck.valid) {
        return {
          empty: false,
          valid: false,
          resolvedHost: null,
          kind: null,
          matchedRoot: null,
          error: labelCheck.error ?? 'Enter a valid subdomain prefix.',
        };
      }
      const candidateFqdn = `${labelCheck.label}.${activePoolDomain.domain_name}`;
      const guard = validateHostAgainstProtectedRoots(candidateFqdn, allProtectedRoots);
      if (!guard.valid) {
        return {
          empty: false,
          valid: false,
          resolvedHost: null,
          kind: null,
          matchedRoot: null,
          error: guard.error ?? ROOT_DOMAIN_BLOCKED_ERROR,
        };
      }
      return {
        empty: false,
        valid: true,
        resolvedHost: guard.normalized,
        kind: 'managed_subdomain' as const,
        matchedRoot: activePoolDomain.domain_name,
        error: null,
      };
    }

    const guard = validateHostAgainstProtectedRoots(trimmed, allProtectedRoots);
    if (!guard.valid) {
      return {
        empty: false,
        valid: false,
        resolvedHost: null,
        kind: null,
        matchedRoot: null,
        error: guard.error ?? ROOT_DOMAIN_BLOCKED_ERROR,
      };
    }

    return {
      empty: false,
      valid: true,
      resolvedHost: guard.normalized,
      kind: guard.matchedManagedRoot ? ('managed_subdomain' as const) : ('external_custom' as const),
      matchedRoot: guard.matchedManagedRoot,
      error: null,
    };
  }, [activePoolDomain, allProtectedRoots, customDomainInput]);

  const existingDemoHref = safeHttpsUrl(project.demo_url);
  const existingBadge = project.demo_branded_subdomain
    ? getSubdomainStatusBadge(project.demo_dns_status)
    : null;

  const isCustomBlocked =
    domainMode === 'custom_domain' && !customEvaluation.empty && !customEvaluation.valid;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setResult(null);

    const parsedTtl = ttlHours ? Number(ttlHours) : undefined;
    const demo_ttl_hours =
      parsedTtl && Number.isFinite(parsedTtl) && parsedTtl > 0 ? parsedTtl : undefined;

    if (domainMode === 'custom_domain') {
      if (customEvaluation.empty || !customEvaluation.resolvedHost) {
        setError(customEvaluation.error ?? 'Enter a custom subdomain or custom domain.');
        return;
      }
      if (!customEvaluation.valid) {
        setError(customEvaluation.error ?? ROOT_DOMAIN_BLOCKED_ERROR);
        return;
      }

      // Final strict Root Domain Protection double-check before dispatch
      const finalGuard = validateHostAgainstProtectedRoots(
        customEvaluation.resolvedHost,
        allProtectedRoots
      );
      if (!finalGuard.valid) {
        setError(finalGuard.error ?? ROOT_DOMAIN_BLOCKED_ERROR);
        return;
      }

      setSubmitting(true);
      try {
        const res = await onDeploy(project.id, {
          domain_mode: 'custom_domain',
          managed_domain_id:
            customEvaluation.kind === 'managed_subdomain'
              ? (demoPoolDomains.find((d) => d.domain_name === customEvaluation.matchedRoot)?.id ??
                activePoolDomain?.id ??
                undefined)
              : undefined,
          custom_domain: finalGuard.normalized,
          demo_ttl_hours,
        });
        if (!res.ok) {
          setError(res.message);
          return;
        }
        setResult(res);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Auto Subdomain mode (default)
    setSubmitting(true);
    try {
      const res = await onDeploy(project.id, {
        domain_mode: 'auto_subdomain',
        managed_domain_id: activePoolDomain?.id ?? undefined,
        demo_ttl_hours,
      });
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setResult(res);
    } finally {
      setSubmitting(false);
    }
  };

  const deployedHref = safeHttpsUrl(result?.demo_url);
  const deployedBadge = result?.branded_subdomain
    ? getSubdomainStatusBadge(result.subdomain_dns_status)
    : null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="demo-build-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="relative z-[110] w-full max-w-lg rounded-2xl bg-[#0b0c12] border border-white/[0.12] shadow-2xl overflow-hidden max-h-[90dvh] flex flex-col">
        {/* Sticky Header */}
        <div className="shrink-0 sticky top-0 z-10 bg-[#0b0c12]/95 backdrop-blur-md px-4 sm:px-5 py-3.5 sm:py-4 border-b border-white/[0.08] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2
                id="demo-build-modal-title"
                className="text-sm sm:text-base font-bold text-white flex items-center gap-2"
              >
                <Rocket className="h-4 w-4 text-violet-400 shrink-0" aria-hidden="true" />
                Deploy Demo Web Build
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300 whitespace-nowrap">
                <InfinityIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
                Unlimited Demo Builds
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5 truncate">
              {project.name} · <span className="font-mono text-slate-300">{project.github_repo}</span>
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close demo build modal"
            className="h-8 w-8 shrink-0 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.08] disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
          <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-4 pb-6 space-y-4">
          {/* Dedicated Demo Account Info */}
          <div className="rounded-xl bg-[#070910] border border-white/[0.08] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-400">Demo Worker Account</span>
            {dedicatedDemoAccount ? (
              <span className="inline-flex items-center gap-1.5 font-mono text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {dedicatedDemoAccount.label}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                No Dedicated Demo Account configured
              </span>
            )}
          </div>

          {existingDemoHref && !result && (
            <div className="rounded-xl bg-white/[0.02] border border-white/[0.08] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className="text-[11px] text-slate-400">Current Live Demo</div>
                <a
                  href={existingDemoHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-indigo-300 hover:text-indigo-200 inline-flex items-center gap-1 truncate max-w-full"
                >
                  {existingDemoHref.replace(/^https?:\/\//, '')}
                  <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                </a>
              </div>
              {existingBadge && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                    existingBadge === 'Live & SSL Active'
                      ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                      : existingBadge === 'DNS Error'
                        ? 'border-rose-500/35 bg-rose-500/15 text-rose-300'
                        : 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {existingBadge}
                </span>
              )}
            </div>
          )}

          {/* Domain Mode Selector */}
          <div className="space-y-2.5">
            <label className="block text-xs font-semibold text-slate-200">
              Demo Domain Mode
            </label>
            <div
              role="radiogroup"
              aria-label="Demo Domain Mode"
              className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#070910] border border-white/[0.08]"
            >
              <button
                type="button"
                role="radio"
                aria-checked={domainMode === 'auto_subdomain'}
                onClick={() => {
                  setDomainMode('auto_subdomain');
                  setError(null);
                }}
                className={`h-9 sm:h-10 px-2.5 sm:px-3 rounded-lg text-xs font-medium whitespace-nowrap inline-flex items-center justify-center gap-1.5 transition-colors ${
                  domainMode === 'auto_subdomain'
                    ? 'bg-indigo-600 text-white shadow'
                    : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Auto</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={domainMode === 'custom_domain'}
                onClick={() => {
                  setDomainMode('custom_domain');
                  setError(null);
                }}
                className={`h-9 sm:h-10 px-2.5 sm:px-3 rounded-lg text-xs font-medium whitespace-nowrap inline-flex items-center justify-center gap-1.5 transition-colors ${
                  domainMode === 'custom_domain'
                    ? 'bg-indigo-600 text-white shadow'
                    : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Custom Domain</span>
              </button>
            </div>
          </div>

          {/* MODE A: AUTO SUBDOMAIN */}
          {domainMode === 'auto_subdomain' ? (
            <div className="space-y-3 rounded-xl bg-[#070910] border border-white/[0.08] p-4">
              {demoPoolDomains.length > 0 ? (
                <>
                  <div>
                    <label
                      htmlFor="demo-pool-domain-select"
                      className="block text-xs font-medium text-slate-300 mb-1"
                    >
                      Managed Pool Base Domain
                    </label>
                    <select
                      id="demo-pool-domain-select"
                      value={activePoolDomain?.id ?? ''}
                      onChange={(e) => setSelectedManagedDomainId(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg bg-[#0b0c12] border border-white/[0.12] text-sm font-mono text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      {demoPoolDomains.map((d) => (
                        <option key={d.id} value={d.id}>
                          *.{d.domain_name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="rounded-lg bg-indigo-950/30 border border-indigo-400/20 px-3 py-2.5 space-y-1">
                    <div className="text-[11px] text-slate-400">
                      Auto-generated branded demo URL (Native Cloudflare Custom Domain + Auto SSL):
                    </div>
                    <div className="font-mono text-xs text-indigo-200 break-all">
                      https://demo-{safeSlug}-xxxxx.{activePoolDomain?.domain_name}
                    </div>
                  </div>
                </>
              ) : (
                <div className="text-xs text-slate-400 leading-relaxed space-y-1">
                  <p className="font-medium text-slate-200">
                    No active Managed Pool Domain enabled for demos yet
                  </p>
                  <p>
                    This demo will deploy to the Dedicated Demo Account&apos;s{' '}
                    <code className="font-mono text-indigo-300">*.workers.dev</code> URL. Add a domain with{' '}
                    <strong className="text-slate-200">Allow for Demo</strong> in{' '}
                    <span className="text-indigo-300">Settings → Managed Domains Pool</span> to auto-provision branded subdomains.
                  </p>
                </div>
              )}
            </div>
          ) : (
            /* MODE B: CUSTOM SUBDOMAIN / CUSTOM DOMAIN */
            <div className="space-y-3 rounded-xl bg-[#070910] border border-white/[0.08] p-4">
              {demoPoolDomains.length > 0 && (
                <div>
                  <label
                    htmlFor="demo-custom-pool-domain"
                    className="block text-xs font-medium text-slate-300 mb-1"
                  >
                    Managed Pool Domain (used if you enter a prefix like <code className="font-mono text-indigo-300">myshop</code>)
                  </label>
                  <select
                    id="demo-custom-pool-domain"
                    value={activePoolDomain?.id ?? ''}
                    onChange={(e) => setSelectedManagedDomainId(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg bg-[#0b0c12] border border-white/[0.12] text-xs font-mono text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    {demoPoolDomains.map((d) => (
                      <option key={d.id} value={d.id}>
                        .{d.domain_name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label
                  htmlFor="demo-custom-domain-input"
                  className="block text-xs font-medium text-slate-300 mb-1"
                >
                  Custom Subdomain Prefix or Full Custom Domain
                </label>
                <input
                  id="demo-custom-domain-input"
                  type="text"
                  value={customDomainInput}
                  onChange={(e) => {
                    setCustomDomainInput(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder={
                    activePoolDomain
                      ? `e.g. myshop, shop1.${activePoolDomain.domain_name}, or demo.mybrand.com`
                      : 'e.g. shop1.jahid.host or demo.mybrand.com'
                  }
                  autoComplete="off"
                  className={`w-full h-10 px-3 rounded-lg bg-[#0b0c12] border text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 ${
                    isCustomBlocked
                      ? 'border-rose-500/60 focus:ring-rose-500'
                      : 'border-white/[0.12] focus:ring-indigo-500'
                  }`}
                />
                <p className="text-[11px] text-slate-400 mt-1.5">
                  Subdomains under a managed pool domain automatically attach as Cloudflare Custom Domains or DNS records. Bare root domains ({allProtectedRoots.slice(0, 3).join(', ')}) are strictly blocked.
                </p>
              </div>

              {/* Live Validation / Preview */}
              {!customEvaluation.empty && (
                customEvaluation.valid && customEvaluation.resolvedHost ? (
                  <div className="rounded-lg bg-emerald-950/35 border border-emerald-500/30 px-3 py-2 text-xs space-y-0.5">
                    <div className="flex items-center gap-1.5 text-emerald-300 font-medium">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {customEvaluation.kind === 'managed_subdomain'
                        ? `Native Custom Domain via Managed Pool (${customEvaluation.matchedRoot})`
                        : 'External Custom Domain ready'}
                    </div>
                    <div className="font-mono text-emerald-200 break-all">
                      https://{customEvaluation.resolvedHost}
                    </div>
                  </div>
                ) : (
                  <div
                    role="alert"
                    className="rounded-lg bg-rose-950/55 border border-rose-500/40 px-3 py-2 text-xs text-rose-200 flex items-start gap-2"
                  >
                    <ShieldAlert className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <span className="font-medium">{customEvaluation.error}</span>
                  </div>
                )
              )}
            </div>
          )}

          {/* Optional Demo Expiry TTL */}
          <div>
            <label
              htmlFor="demo-ttl-select"
              className="flex items-center gap-1.5 text-xs font-medium text-slate-300 mb-1"
            >
              <Clock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              Auto-Expiry &amp; DNS Cleanup (Optional)
            </label>
            <select
              id="demo-ttl-select"
              value={ttlHours}
              onChange={(e) => setTtlHours(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-[#070910] border border-white/[0.12] text-xs text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              {TTL_OPTIONS.map((opt) => (
                <option key={opt.label} value={opt.hours ?? ''}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Inline Error */}
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/40 bg-rose-950/55 px-3.5 py-2.5 text-xs text-rose-200 flex items-start gap-2"
            >
              <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span className="font-medium">{error}</span>
            </div>
          )}

          {/* Inline Success Result */}
          {result?.ok && (
            <div
              role="status"
              className="rounded-xl border border-emerald-500/35 bg-emerald-950/45 px-3.5 py-3 text-xs space-y-2"
            >
              <div className="flex items-start gap-2 text-emerald-200">
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span className="font-medium">{result.message}</span>
              </div>
              {deployedHref && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-emerald-500/20">
                  <a
                    href={deployedHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono text-emerald-300 hover:text-emerald-200 inline-flex items-center gap-1 break-all"
                  >
                    {deployedHref}
                    <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                  </a>
                  {deployedBadge && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                        deployedBadge === 'Live & SSL Active'
                          ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                          : deployedBadge === 'DNS Error'
                            ? 'border-rose-500/35 bg-rose-500/15 text-rose-300'
                            : 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {deployedBadge}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          </div>

          {/* Sticky Footer Actions */}
          <div className="shrink-0 sticky bottom-0 z-10 bg-[#0b0c12]/95 backdrop-blur-md px-4 sm:px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] border-t border-white/[0.08] flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="h-10 px-4 rounded-lg border border-white/[0.12] text-xs font-medium text-slate-300 hover:bg-white/[0.06] disabled:opacity-50 whitespace-nowrap"
            >
              {result?.ok ? 'Done' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={submitting || isCustomBlocked}
              className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Deploying Demo…
                </>
              ) : (
                <>
                  <Rocket className="h-3.5 w-3.5" aria-hidden="true" />
                  {existingDemoHref ? 'Deploy / Refresh Demo' : 'Launch Demo Build'}
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
