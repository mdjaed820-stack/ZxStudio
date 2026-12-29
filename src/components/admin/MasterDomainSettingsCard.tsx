import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Link2,
  Loader2,
  Save,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  normalizeCnameTargetHost,
  normalizeDomain,
  type MasterDomainConfig,
  type SystemSettings,
} from '../../../lib/types';
import type {
  ActionResult,
  MasterDomainTestResult,
  SaveMasterDomainInput,
} from '../../lib/controlStore';

interface MasterDomainSettingsCardProps {
  settings: SystemSettings;
  onFetchMasterDomain?: () => Promise<{
    ok: boolean;
    config?: MasterDomainConfig;
    error?: string;
  }>;
  onSaveMasterDomain?: (
    input: SaveMasterDomainInput
  ) => Promise<ActionResult & { config?: MasterDomainConfig }>;
  onTestMasterDomain?: (input?: {
    master_domain?: string;
    cloudflare_zone_id?: string;
    cloudflare_dns_api_token?: string;
  }) => Promise<MasterDomainTestResult>;
}

const ZONE_ID_REGEX = /^[a-fA-F0-9]{16,64}$/;

export function MasterDomainSettingsCard({
  settings,
  onFetchMasterDomain,
  onSaveMasterDomain,
  onTestMasterDomain,
}: MasterDomainSettingsCardProps) {
  const [masterDomain, setMasterDomain] = useState<string>(settings.master_domain || '');
  const [zoneId, setZoneId] = useState<string>(settings.cloudflare_zone_id || '');
  const [defaultCnameTarget, setDefaultCnameTarget] = useState<string>(
    settings.default_cname_target || ''
  );

  // Encrypted DNS API token (never prefilled from server)
  const [dnsTokenInput, setDnsTokenInput] = useState<string>('');
  const [showDnsToken, setShowDnsToken] = useState<boolean>(false);
  const [clearDnsToken, setClearDnsToken] = useState<boolean>(false);
  const [hasDnsToken, setHasDnsToken] = useState<boolean>(
    Boolean(settings.cloudflare_dns_token_configured)
  );
  const [dnsTokenHint, setDnsTokenHint] = useState<string | null>(
    settings.cloudflare_dns_token_hint ?? null
  );

  const [loading, setLoading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [testing, setTesting] = useState<boolean>(false);

  const [feedback, setFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  const [testFeedback, setTestFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
    detail?: string;
  } | null>(null);

  useEffect(() => {
    setMasterDomain(settings.master_domain || '');
    setZoneId(settings.cloudflare_zone_id || '');
    setDefaultCnameTarget(settings.default_cname_target || '');
    setHasDnsToken(Boolean(settings.cloudflare_dns_token_configured));
    setDnsTokenHint(settings.cloudflare_dns_token_hint ?? null);
  }, [
    settings.master_domain,
    settings.cloudflare_zone_id,
    settings.default_cname_target,
    settings.cloudflare_dns_token_configured,
    settings.cloudflare_dns_token_hint,
  ]);

  useEffect(() => {
    if (!onFetchMasterDomain) return;
    let active = true;
    setLoading(true);
    void onFetchMasterDomain()
      .then((res) => {
        if (!active || !res.ok || !res.config) return;
        setMasterDomain(res.config.master_domain || '');
        setZoneId(res.config.cloudflare_zone_id || '');
        setDefaultCnameTarget(res.config.default_cname_target || '');
        setHasDnsToken(Boolean(res.config.has_dns_api_token));
        setDnsTokenHint(res.config.dns_api_token_hint ?? null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [onFetchMasterDomain]);

  const isConfigured =
    Boolean(masterDomain.trim()) &&
    Boolean(zoneId.trim()) &&
    (!clearDnsToken && (hasDnsToken || dnsTokenInput.trim().length >= 8));

  const previewHost = masterDomain.trim()
    ? `store-a1b2c.${masterDomain.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase()}`
    : 'store-a1b2c.yourdomain.com';

  const handleTestConnection = async () => {
    setTestFeedback(null);
    setFeedback(null);

    const cleanDomain = masterDomain.trim();
    const cleanZone = zoneId.trim();
    const rawToken = dnsTokenInput.trim();

    if (cleanDomain) {
      const domCheck = normalizeDomain(cleanDomain);
      if (!domCheck.valid) {
        setTestFeedback({
          kind: 'error',
          text: domCheck.error ?? 'Enter a valid root Master Domain (e.g., yourdomain.com).',
        });
        return;
      }
    }

    if (!cleanZone) {
      setTestFeedback({
        kind: 'error',
        text: 'Cloudflare Zone ID is required to test the DNS connection.',
      });
      return;
    }

    if (!ZONE_ID_REGEX.test(cleanZone)) {
      setTestFeedback({
        kind: 'error',
        text: 'Cloudflare Zone ID must be a 32-character hexadecimal identifier.',
      });
      return;
    }

    if (!rawToken && (!hasDnsToken || clearDnsToken)) {
      setTestFeedback({
        kind: 'error',
        text: 'Paste a Cloudflare DNS API Token with "Edit zone DNS" permission before testing.',
      });
      return;
    }

    if (!onTestMasterDomain) {
      setTestFeedback({
        kind: 'error',
        text: 'DNS connection test handler is unavailable.',
      });
      return;
    }

    setTesting(true);
    try {
      const res = await onTestMasterDomain({
        master_domain: cleanDomain || undefined,
        cloudflare_zone_id: cleanZone,
        cloudflare_dns_api_token: rawToken || undefined,
      });

      if (res.ok) {
        const zoneLabel = res.zone_name ? `${res.zone_name}` : cleanZone;
        const statusLabel = res.zone_status ? ` · Zone ${res.zone_status}` : '';
        setTestFeedback({
          kind: 'success',
          text: `DNS Connection Verified (${zoneLabel}${statusLabel})`,
          detail: res.dns_permission_verified
            ? 'Zone lookup & DNS Edit scope confirmed via Cloudflare API. Proxied CNAME auto-SSL is ready.'
            : 'Zone verified via Cloudflare API.',
        });
      } else {
        setTestFeedback({
          kind: 'error',
          text: res.error ?? 'Cloudflare DNS connection test failed.',
        });
      }
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setTestFeedback(null);

    const cleanDomain = masterDomain.trim();
    const cleanZone = zoneId.trim();
    const cleanTarget = defaultCnameTarget.trim();
    const rawToken = dnsTokenInput.trim();

    let normalizedMaster = '';
    if (cleanDomain) {
      const domCheck = normalizeDomain(cleanDomain);
      if (!domCheck.valid) {
        setFeedback({
          kind: 'error',
          text: domCheck.error ?? 'Enter a valid Master Domain (e.g., yourdomain.com).',
        });
        return;
      }
      normalizedMaster = domCheck.normalized;
    }

    if (cleanZone && !ZONE_ID_REGEX.test(cleanZone)) {
      setFeedback({
        kind: 'error',
        text: 'Cloudflare Zone ID must be a valid hexadecimal ID.',
      });
      return;
    }

    const cnameCheck = normalizeCnameTargetHost(cleanTarget);
    if (!cnameCheck.valid) {
      setFeedback({
        kind: 'error',
        text: cnameCheck.error ?? 'Default CNAME Target must be a valid public hostname.',
      });
      return;
    }

    if (rawToken && rawToken.length < 8) {
      setFeedback({
        kind: 'error',
        text: 'Cloudflare DNS API Token looks too short.',
      });
      return;
    }

    if (!onSaveMasterDomain) {
      setFeedback({ kind: 'error', text: 'Master Domain save handler is unavailable.' });
      return;
    }

    setSaving(true);
    try {
      const res = await onSaveMasterDomain({
        master_domain: normalizedMaster,
        cloudflare_zone_id: cleanZone,
        default_cname_target: cnameCheck.host,
        cloudflare_dns_api_token: rawToken || undefined,
        clear_dns_api_token: clearDnsToken,
      });

      if (!res.ok) {
        setFeedback({ kind: 'error', text: res.message });
        return;
      }

      if (res.config) {
        setMasterDomain(res.config.master_domain);
        setZoneId(res.config.cloudflare_zone_id);
        setDefaultCnameTarget(res.config.default_cname_target);
        setHasDnsToken(res.config.has_dns_api_token);
        setDnsTokenHint(res.config.dns_api_token_hint);
      }

      setDnsTokenInput('');
      setShowDnsToken(false);
      setClearDnsToken(false);
      setFeedback({
        kind: 'success',
        text: res.message || 'Master Domain Configuration saved securely.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      id="master-domain-settings"
      onSubmit={handleSubmit}
      className="rounded-2xl bg-[#0b0c12] border border-white/[0.1] p-5 sm:p-6 space-y-5 shadow-[0_12px_40px_rgba(0,0,0,0.45)]"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Globe className="h-4 w-4 text-indigo-400 shrink-0" aria-hidden="true" />
              Master Domain Configuration (Auto Subdomain &amp; SSL)
            </h2>
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                isConfigured
                  ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300'
                  : 'border-white/10 bg-white/[0.04] text-slate-400'
              }`}
            >
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              {isConfigured ? 'Auto-SSL Active' : 'Not Configured'}
            </span>
            {loading && (
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                Syncing…
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Automatically assign proxied Cloudflare CNAME subdomains (e.g.,{' '}
            <code className="font-mono text-indigo-300">{previewHost}</code>) with instant Edge SSL
            whenever reseller or demo hosts are provisioned — and auto-delete DNS records on cleanup.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            disabled={testing || saving}
            onClick={() => void handleTestConnection()}
            className="h-10 px-3.5 rounded-lg border border-indigo-400/35 bg-indigo-500/15 hover:bg-indigo-500/25 disabled:opacity-60 text-xs font-medium text-indigo-200 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            {testing ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Testing DNS…
              </>
            ) : (
              <>
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Test DNS Connection
              </>
            )}
          </button>

          <button
            type="submit"
            disabled={saving || testing}
            className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
          >
            {saving ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Saving…
              </>
            ) : (
              <>
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                Save Master Domain
              </>
            )}
          </button>
        </div>
      </div>

      {/* Form Fields */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label
            htmlFor="md-master-domain"
            className="block text-xs font-medium text-slate-300 mb-1"
          >
            Master Domain (<code className="font-mono text-indigo-300">master_domain</code>)
          </label>
          <input
            id="md-master-domain"
            value={masterDomain}
            onChange={(e) => {
              setMasterDomain(e.target.value);
              setFeedback(null);
              setTestFeedback(null);
            }}
            placeholder="yourdomain.com"
            autoComplete="off"
            className="w-full h-10 px-3 rounded-lg bg-[#06070c] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <p className="text-[11px] text-slate-500 mt-1">
            Root domain on Cloudflare used to mint branded subdomains like{' '}
            <code className="font-mono text-slate-400">client1.yourdomain.com</code>.
          </p>
        </div>

        <div>
          <label
            htmlFor="md-cf-zone-id"
            className="block text-xs font-medium text-slate-300 mb-1"
          >
            Cloudflare Zone ID (<code className="font-mono text-indigo-300">cloudflare_zone_id</code>)
          </label>
          <input
            id="md-cf-zone-id"
            value={zoneId}
            onChange={(e) => {
              setZoneId(e.target.value);
              setFeedback(null);
              setTestFeedback(null);
            }}
            placeholder="32-char Zone ID from Cloudflare Overview"
            autoComplete="off"
            className="w-full h-10 px-3 rounded-lg bg-[#06070c] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <p className="text-[11px] text-slate-500 mt-1">
            Found under your domain&apos;s Cloudflare Dashboard → Overview → API section.
          </p>
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label
              htmlFor="md-cf-dns-token"
              className="text-xs font-medium text-slate-300 inline-flex items-center gap-1.5"
            >
              <KeyRound className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
              Cloudflare DNS API Token (Encrypted)
            </label>
            {!clearDnsToken && hasDnsToken && (
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-300">
                  <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                  Configured {dnsTokenHint ?? '••••'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setClearDnsToken(true);
                    setDnsTokenInput('');
                    setFeedback(null);
                    setTestFeedback(null);
                  }}
                  className="text-[11px] text-rose-300 hover:text-rose-200 underline"
                >
                  Clear
                </button>
              </div>
            )}
          </div>
          <div className="relative">
            <input
              id="md-cf-dns-token"
              type={showDnsToken ? 'text' : 'password'}
              value={dnsTokenInput}
              onChange={(e) => {
                setDnsTokenInput(e.target.value);
                if (clearDnsToken) setClearDnsToken(false);
                setFeedback(null);
                setTestFeedback(null);
              }}
              placeholder={
                !clearDnsToken && hasDnsToken
                  ? 'Leave blank to keep saved token, or paste new token'
                  : 'Scoped API Token with Zone → DNS → Edit permission'
              }
              autoComplete="new-password"
              className="w-full h-10 pl-3 pr-10 rounded-lg bg-[#06070c] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <button
              type="button"
              onClick={() => setShowDnsToken((prev) => !prev)}
              aria-label={showDnsToken ? 'Hide Cloudflare DNS API Token' : 'Show Cloudflare DNS API Token'}
              className="absolute right-2 top-1/2 -translate-y-1/2 h-7 w-7 rounded-md flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.06]"
            >
              {showDnsToken ? (
                <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            AES-256-GCM encrypted in D1 <code className="font-mono text-slate-400">settings</code>.
            Requires <code className="font-mono text-indigo-300">Zone:DNS:Edit</code> permission.
            {clearDnsToken && (
              <span className="text-amber-300 ml-1">Will be cleared on Save.</span>
            )}
          </p>
        </div>

        <div>
          <label
            htmlFor="md-default-cname"
            className="text-xs font-medium text-slate-300 inline-flex items-center gap-1.5 mb-1"
          >
            <Link2 className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
            Default CNAME Target (Optional Fallback)
          </label>
          <input
            id="md-default-cname"
            value={defaultCnameTarget}
            onChange={(e) => {
              setDefaultCnameTarget(e.target.value);
              setFeedback(null);
            }}
            placeholder="router.youraccount.workers.dev"
            autoComplete="off"
            className="w-full h-10 px-3 rounded-lg bg-[#06070c] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <p className="text-[11px] text-slate-500 mt-1">
            Used when a deployed host has no dedicated <code className="font-mono text-slate-400">.workers.dev</code> target hostname.
          </p>
        </div>
      </div>

      {/* Live Routing Behavior Summary */}
      <div className="rounded-xl bg-[#06070c] border border-white/[0.08] p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3 text-[11px] text-slate-400">
        <div>
          <div className="font-semibold text-slate-200 mb-0.5">1. Provisioning</div>
          Auto-creates a unique proxied (<code className="font-mono text-indigo-300">proxied: true</code>) CNAME under{' '}
          <code className="font-mono text-slate-300">*.{masterDomain.trim() || 'yourdomain.com'}</code>.
        </div>
        <div>
          <div className="font-semibold text-slate-200 mb-0.5">2. Auto Edge SSL</div>
          Cloudflare orange-cloud proxy provisions universal TLS automatically — live badges track SSL readiness.
        </div>
        <div>
          <div className="font-semibold text-slate-200 mb-0.5">3. Auto Cleanup</div>
          Deleting a reseller host or expiring a demo automatically removes the Cloudflare DNS record via API.
        </div>
      </div>

      {/* Test DNS Connection Live Result */}
      {testFeedback && (
        <div
          role={testFeedback.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-start gap-2.5 ${
            testFeedback.kind === 'success'
              ? 'bg-emerald-950/50 border-emerald-500/35 text-emerald-200'
              : 'bg-rose-950/50 border-rose-500/35 text-rose-200'
          }`}
        >
          {testFeedback.kind === 'success' ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <div className="min-w-0">
            <div className="font-medium">{testFeedback.text}</div>
            {testFeedback.detail && (
              <p className="text-[11px] text-emerald-300/80 mt-0.5">{testFeedback.detail}</p>
            )}
          </div>
        </div>
      )}

      {/* Save Feedback */}
      {feedback && (
        <div
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-center gap-2 ${
            feedback.kind === 'success'
              ? 'bg-emerald-950/50 border-emerald-500/35 text-emerald-200'
              : 'bg-rose-950/50 border-rose-500/35 text-rose-200'
          }`}
        >
          {feedback.kind === 'success' ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" aria-hidden="true" />
          )}
          <span className="font-medium">{feedback.text}</span>
        </div>
      )}
    </form>
  );
}
