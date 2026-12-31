import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Edit3,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Link2,
  Loader2,
  Plus,
  Power,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  normalizeCnameTargetHost,
  normalizeDomain,
  type ManagedDomainRecord,
} from '../../../lib/types';
import type {
  ActionResult,
  CreateManagedDomainInput,
  MasterDomainTestResult,
  TestManagedDomainInput,
  UpdateManagedDomainInput,
} from '../../lib/controlStore';

interface ManagedDomainsPoolCardProps {
  managedDomains: ManagedDomainRecord[];
  onFetchManagedDomains?: () => Promise<{
    ok: boolean;
    domains?: ManagedDomainRecord[];
    error?: string;
  }>;
  onCreateManagedDomain?: (
    input: CreateManagedDomainInput
  ) => Promise<ActionResult & { domain?: ManagedDomainRecord }>;
  onUpdateManagedDomain?: (
    id: string,
    input: UpdateManagedDomainInput
  ) => Promise<ActionResult & { domain?: ManagedDomainRecord }>;
  onDeleteManagedDomain?: (id: string) => Promise<ActionResult>;
  onTestManagedDomain?: (input: TestManagedDomainInput) => Promise<MasterDomainTestResult>;
}

const ZONE_ID_REGEX = /^[a-fA-F0-9]{16,64}$/;

export function ManagedDomainsPoolCard({
  managedDomains,
  onFetchManagedDomains,
  onCreateManagedDomain,
  onUpdateManagedDomain,
  onDeleteManagedDomain,
  onTestManagedDomain,
}: ManagedDomainsPoolCardProps) {
  const [loading, setLoading] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  // Form fields
  const [domainName, setDomainName] = useState('');
  const [zoneId, setZoneId] = useState('');
  const [tokenMode, setTokenMode] = useState<'new' | 'reuse'>('new');
  const [dnsTokenInput, setDnsTokenInput] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [reuseFromDomainId, setReuseFromDomainId] = useState('');
  const [defaultCnameTarget, setDefaultCnameTarget] = useState('');
  const formRef = useRef<HTMLFormElement | null>(null);
  const [routerAccountId, setRouterAccountId] = useState('');
  const [routerKvNamespaceId, setRouterKvNamespaceId] = useState('');
  const [routerTokenMode, setRouterTokenMode] = useState<'new' | 'reuse'>('new');
  const [routerApiTokenInput, setRouterApiTokenInput] = useState('');
  const [clearRouterToken, setClearRouterToken] = useState(false);
  const [showRouterToken, setShowRouterToken] = useState(false);
  const [reuseRouterFromDomainId, setReuseRouterFromDomainId] = useState('');
  const [allowForDemo, setAllowForDemo] = useState(true);
  const [allowForReseller, setAllowForReseller] = useState(true);
  const [isActive, setIsActive] = useState(true);

  const [saving, setSaving] = useState(false);
  const [formTesting, setFormTesting] = useState(false);
  const [testingRowId, setTestingRowId] = useState<string | null>(null);
  const [togglingRowId, setTogglingRowId] = useState<string | null>(null);
  const [deletingRowId, setDeletingRowId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [formFeedback, setFormFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  const [rowTestResults, setRowTestResults] = useState<
    Record<string, { kind: 'success' | 'error'; text: string }>
  >({});

  useEffect(() => {
    if (!onFetchManagedDomains) return;
    let active = true;
    setLoading(true);
    void onFetchManagedDomains().finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [onFetchManagedDomains]);

  const domainsWithTokens = managedDomains.filter(
    (d) => d.has_dns_api_token && d.id !== editingId
  );
  const domainsWithRouterTokens = managedDomains.filter(
    (d) => d.has_router_api_token && d.id !== editingId
  );

  const activeCount = managedDomains.filter((d) => d.is_active).length;

  const editingDomain = editingId
    ? managedDomains.find((d) => d.id === editingId) ?? null
    : null;
  const hasSavedRouterToken = Boolean(editingDomain?.has_router_api_token && !clearRouterToken);

  const resetForm = () => {
    setEditingId(null);
    setDomainName('');
    setZoneId('');
    setTokenMode('new');
    setDnsTokenInput('');
    setShowToken(false);
    setReuseFromDomainId(domainsWithTokens[0]?.id ?? '');
    setDefaultCnameTarget('');
    setRouterAccountId('');
    setRouterKvNamespaceId('');
    setRouterTokenMode('new');
    setRouterApiTokenInput('');
    setClearRouterToken(false);
    setShowRouterToken(false);
    setReuseRouterFromDomainId(domainsWithRouterTokens[0]?.id ?? '');
    setAllowForDemo(true);
    setAllowForReseller(true);
    setIsActive(true);
    setFormFeedback(null);
  };

  const openAddForm = () => {
    resetForm();
    setShowForm(true);
    window.setTimeout(() => {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 50);
  };

  const openEditForm = (dom: ManagedDomainRecord) => {
    setEditingId(dom.id);
    setDomainName(dom.domain_name);
    setZoneId(dom.zone_id);
    setTokenMode('new');
    setDnsTokenInput('');
    setShowToken(false);
    setReuseFromDomainId('');
    setDefaultCnameTarget(dom.default_cname_target || '');
    setRouterAccountId(dom.router_account_id || '');
    setRouterKvNamespaceId(dom.router_kv_namespace_id || '');
    setRouterTokenMode('new');
    setRouterApiTokenInput('');
    setClearRouterToken(false);
    setShowRouterToken(false);
    setReuseRouterFromDomainId('');
    setAllowForDemo(dom.allow_for_demo);
    setAllowForReseller(dom.allow_for_reseller);
    setIsActive(dom.is_active);
    setFormFeedback(null);
    setShowForm(true);
    window.setTimeout(() => {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 50);
  };

  const handleTestFormConnection = async () => {
    if (!onTestManagedDomain) return;
    setFormFeedback(null);
    const cleanDomain = domainName.trim();
    const cleanZone = zoneId.trim();
    const rawToken = dnsTokenInput.trim();
    const cleanRouterAccount = routerAccountId.trim();
    const cleanRouterKv = routerKvNamespaceId.trim();
    const rawRouterToken = routerApiTokenInput.trim();

    if (cleanDomain) {
      const check = normalizeDomain(cleanDomain);
      if (!check.valid) {
        setFormFeedback({ kind: 'error', text: check.error ?? 'Enter a valid base domain.' });
        return;
      }
    }
    if (!cleanZone || !ZONE_ID_REGEX.test(cleanZone)) {
      setFormFeedback({
        kind: 'error',
        text: 'Enter a valid 32-character Cloudflare Zone ID before testing.',
      });
      return;
    }
    if (cleanRouterAccount && !ZONE_ID_REGEX.test(cleanRouterAccount)) {
      setFormFeedback({
        kind: 'error',
        text: 'Router Account ID must be a valid 32-character hexadecimal ID.',
      });
      return;
    }
    if (cleanRouterKv && !ZONE_ID_REGEX.test(cleanRouterKv)) {
      setFormFeedback({
        kind: 'error',
        text: 'Router KV Namespace ID must be a valid 32-character hexadecimal ID.',
      });
      return;
    }

    setFormTesting(true);
    try {
      const res = await onTestManagedDomain({
        id: editingId ?? undefined,
        domain_name: cleanDomain || undefined,
        zone_id: cleanZone,
        dns_api_token: tokenMode === 'new' && rawToken ? rawToken : undefined,
        copy_token_from_domain_id:
          tokenMode === 'reuse' && reuseFromDomainId ? reuseFromDomainId : undefined,
        router_account_id: cleanRouterAccount || undefined,
        router_kv_namespace_id: cleanRouterKv || undefined,
        router_api_token: routerTokenMode === 'new' && rawRouterToken ? rawRouterToken : undefined,
        copy_router_token_from_domain_id:
          routerTokenMode === 'reuse' && reuseRouterFromDomainId
            ? reuseRouterFromDomainId
            : undefined,
      });
      if (res.ok) {
        setFormFeedback({
          kind: 'success',
          text: `DNS Connection Verified (${res.zone_name ?? cleanZone}${res.zone_status ? ` · ${res.zone_status}` : ''})${
            res.router_kv_verified ? ' + ROUTES_KV Router Verified' : ''
          }. Auto-SSL ready.`,
        });
      } else {
        setFormFeedback({
          kind: 'error',
          text: res.error ?? 'Cloudflare DNS connection test failed.',
        });
      }
    } finally {
      setFormTesting(false);
    }
  };

  const handleSubmitForm = async (e: FormEvent) => {
    e.preventDefault();
    setFormFeedback(null);

    const domCheck = normalizeDomain(domainName);
    if (!domCheck.valid) {
      setFormFeedback({
        kind: 'error',
        text: domCheck.error ?? 'Enter a valid base domain (e.g. jahid.host).',
      });
      return;
    }

    const cleanZone = zoneId.trim();
    if (!cleanZone || !ZONE_ID_REGEX.test(cleanZone)) {
      setFormFeedback({
        kind: 'error',
        text: 'Cloudflare Zone ID must be a valid 32-character hexadecimal ID.',
      });
      return;
    }

    const cnameCheck = normalizeCnameTargetHost(defaultCnameTarget);
    if (!cnameCheck.valid) {
      setFormFeedback({
        kind: 'error',
        text: cnameCheck.error ?? 'Default CNAME Target must be a valid public hostname.',
      });
      return;
    }

    const cleanRouterAccount = routerAccountId.trim();
    if (cleanRouterAccount && !ZONE_ID_REGEX.test(cleanRouterAccount)) {
      setFormFeedback({
        kind: 'error',
        text: 'Router Account ID must be a valid 32-character hexadecimal ID.',
      });
      return;
    }

    const cleanRouterKv = routerKvNamespaceId.trim();
    if (cleanRouterKv && !ZONE_ID_REGEX.test(cleanRouterKv)) {
      setFormFeedback({
        kind: 'error',
        text: 'Router KV Namespace ID must be a valid 32-character hexadecimal ID.',
      });
      return;
    }

    const rawRouterToken = routerApiTokenInput.trim();
    if (routerTokenMode === 'new' && rawRouterToken && rawRouterToken.length < 8) {
      setFormFeedback({
        kind: 'error',
        text: 'Router API Token looks too short.',
      });
      return;
    }

    const rawToken = dnsTokenInput.trim();
    if (!editingId) {
      if (tokenMode === 'new' && rawToken.length < 8) {
        setFormFeedback({
          kind: 'error',
          text: 'Paste a Cloudflare DNS API Token (Edit zone DNS) or reuse an existing domain token.',
        });
        return;
      }
      if (tokenMode === 'reuse' && !reuseFromDomainId) {
        setFormFeedback({
          kind: 'error',
          text: 'Select an existing domain whose Cloudflare DNS API token should be reused.',
        });
        return;
      }
    } else if (tokenMode === 'new' && rawToken && rawToken.length < 8) {
      setFormFeedback({
        kind: 'error',
        text: 'Cloudflare DNS API Token looks too short.',
      });
      return;
    }

    setSaving(true);
    try {
      if (editingId) {
        if (!onUpdateManagedDomain) return;
        const res = await onUpdateManagedDomain(editingId, {
          domain_name: domCheck.normalized,
          zone_id: cleanZone,
          default_cname_target: cnameCheck.host,
          dns_api_token: tokenMode === 'new' && rawToken ? rawToken : undefined,
          copy_token_from_domain_id:
            tokenMode === 'reuse' && reuseFromDomainId ? reuseFromDomainId : undefined,
          router_account_id: cleanRouterAccount,
          router_kv_namespace_id: cleanRouterKv,
          router_api_token:
            routerTokenMode === 'new' && rawRouterToken ? rawRouterToken : undefined,
          copy_router_token_from_domain_id:
            routerTokenMode === 'reuse' && reuseRouterFromDomainId
              ? reuseRouterFromDomainId
              : undefined,
          clear_router_api_token: clearRouterToken || undefined,
          allow_for_demo: allowForDemo,
          allow_for_reseller: allowForReseller,
          is_active: isActive,
        });
        if (!res.ok) {
          setFormFeedback({ kind: 'error', text: res.message });
          return;
        }
        setShowForm(false);
        resetForm();
      } else {
        if (!onCreateManagedDomain) return;
        const res = await onCreateManagedDomain({
          domain_name: domCheck.normalized,
          zone_id: cleanZone,
          default_cname_target: cnameCheck.host,
          dns_api_token: tokenMode === 'new' ? rawToken : undefined,
          copy_token_from_domain_id:
            tokenMode === 'reuse' ? reuseFromDomainId : undefined,
          router_account_id: cleanRouterAccount || undefined,
          router_kv_namespace_id: cleanRouterKv || undefined,
          router_api_token:
            routerTokenMode === 'new' && rawRouterToken ? rawRouterToken : undefined,
          copy_router_token_from_domain_id:
            routerTokenMode === 'reuse' && reuseRouterFromDomainId
              ? reuseRouterFromDomainId
              : undefined,
          allow_for_demo: allowForDemo,
          allow_for_reseller: allowForReseller,
          is_active: isActive,
        });
        if (!res.ok) {
          setFormFeedback({ kind: 'error', text: res.message });
          return;
        }
        setShowForm(false);
        resetForm();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleRowTest = async (dom: ManagedDomainRecord) => {
    if (!onTestManagedDomain) return;
    setTestingRowId(dom.id);
    setRowTestResults((prev) => {
      const next = { ...prev };
      delete next[dom.id];
      return next;
    });
    try {
      const res = await onTestManagedDomain({ id: dom.id });
      setRowTestResults((prev) => ({
        ...prev,
        [dom.id]: res.ok
          ? {
              kind: 'success',
              text: `Verified (${res.zone_name ?? dom.domain_name}${res.zone_status ? ` · ${res.zone_status}` : ''}) — DNS Edit OK${
                res.router_kv_verified ? ' · ROUTES_KV Ready' : ''
              }`,
            }
          : {
              kind: 'error',
              text: res.error ?? 'DNS verification failed.',
            },
      }));
    } finally {
      setTestingRowId((cur) => (cur === dom.id ? null : cur));
    }
  };

  const handleQuickToggle = async (
    dom: ManagedDomainRecord,
    field: 'is_active' | 'allow_for_demo' | 'allow_for_reseller'
  ) => {
    if (!onUpdateManagedDomain) return;
    setTogglingRowId(`${dom.id}:${field}`);
    try {
      await onUpdateManagedDomain(dom.id, { [field]: !dom[field] });
    } finally {
      setTogglingRowId(null);
    }
  };

  const handleDeleteRow = async (dom: ManagedDomainRecord) => {
    if (!onDeleteManagedDomain) return;
    setDeletingRowId(dom.id);
    try {
      await onDeleteManagedDomain(dom.id);
      setConfirmDeleteId(null);
    } finally {
      setDeletingRowId(null);
    }
  };

  return (
    <section
      id="managed-domains-pool"
      className="rounded-2xl bg-[#0b0c12] border border-white/[0.1] p-5 sm:p-6 space-y-5 shadow-[0_12px_40px_rgba(0,0,0,0.45)]"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Globe className="h-4 w-4 text-indigo-400 shrink-0" aria-hidden="true" />
              Managed Domains Pool (Multi-Domain Auto Subdomain &amp; SSL)
            </h2>
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                activeCount > 0
                  ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300'
                  : 'border-white/10 bg-white/[0.04] text-slate-400'
              }`}
            >
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              {activeCount} Active / {managedDomains.length} Total
            </span>
            {loading && (
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                Syncing…
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Add one or more base domains (e.g., <code className="font-mono text-indigo-300">jahid.host</code>,{' '}
            <code className="font-mono text-indigo-300">domain2.com</code>) from the same or separate Cloudflare accounts.
            Bare root domains are strictly protected — only subdomains are provisioned.
          </p>
        </div>

        <button
          type="button"
          onClick={() => (showForm ? (setShowForm(false), resetForm()) : openAddForm())}
          className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto"
        >
          {showForm ? (
            <>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              Close Form
            </>
          ) : (
            <>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add Managed Domain
            </>
          )}
        </button>
      </div>

      {/* Add / Edit Managed Domain Form */}
      {showForm && (
        <form
          ref={formRef}
          onSubmit={handleSubmitForm}
          className="rounded-xl bg-[#06070c] border border-indigo-400/25 p-4 sm:p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
            <div>
              <h3 className="text-sm font-semibold text-white">
                {editingId ? 'Edit Managed Pool Domain' : 'Add Domain to Managed Pool'}
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Reuse an existing Cloudflare DNS API token for multiple domains in the same account, or enter a dedicated token.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={formTesting || saving}
                onClick={() => void handleTestFormConnection()}
                className="h-9 px-3 rounded-lg border border-indigo-400/35 bg-indigo-500/15 hover:bg-indigo-500/25 disabled:opacity-60 text-xs font-medium text-indigo-200 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                {formTesting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    Testing…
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
                disabled={saving || formTesting}
                className="awd-btn-primary h-9 px-3.5 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
              >
                {saving ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    Saving…
                  </>
                ) : editingId ? (
                  'Save Changes'
                ) : (
                  'Add Domain'
                )}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="pool-domain-name" className="block text-xs font-medium text-slate-300 mb-1">
                Base Domain Name (<code className="font-mono text-indigo-300">domain_name</code>)
              </label>
              <input
                id="pool-domain-name"
                required
                value={domainName}
                onChange={(e) => {
                  setDomainName(e.target.value);
                  setFormFeedback(null);
                }}
                placeholder="jahid.host"
                autoComplete="off"
                className="w-full h-10 px-3 rounded-lg bg-[#0b0c12] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Subdomains like <code className="font-mono text-slate-400">demo-abc.{domainName.trim() || 'jahid.host'}</code> will be minted. Root is strictly protected.
              </p>
            </div>

            <div>
              <label htmlFor="pool-zone-id" className="block text-xs font-medium text-slate-300 mb-1">
                Cloudflare Zone ID (<code className="font-mono text-indigo-300">zone_id</code>)
              </label>
              <input
                id="pool-zone-id"
                required
                value={zoneId}
                onChange={(e) => {
                  setZoneId(e.target.value);
                  setFormFeedback(null);
                }}
                placeholder="32-char Zone ID from Cloudflare Overview"
                autoComplete="off"
                className="w-full h-10 px-3 rounded-lg bg-[#0b0c12] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Each domain has its own unique Cloudflare Zone ID even when hosted in the same Cloudflare account.
              </p>
            </div>

            {/* DNS API Token (new or reuse from same account) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="pool-dns-token" className="text-xs font-medium text-slate-300 inline-flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                  Cloudflare DNS API Token (Encrypted)
                </label>
                {domainsWithTokens.length > 0 && (
                  <div className="inline-flex rounded-md border border-white/[0.1] bg-[#0b0c12] p-0.5 text-[10px]">
                    <button
                      type="button"
                      onClick={() => {
                        setTokenMode('new');
                        setFormFeedback(null);
                      }}
                      className={`px-2 py-0.5 rounded font-medium transition-colors ${
                        tokenMode === 'new'
                          ? 'bg-indigo-500/25 text-indigo-200'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Enter Token
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTokenMode('reuse');
                        if (!reuseFromDomainId && domainsWithTokens[0]) {
                          setReuseFromDomainId(domainsWithTokens[0].id);
                        }
                        setFormFeedback(null);
                      }}
                      className={`px-2 py-0.5 rounded font-medium transition-colors ${
                        tokenMode === 'reuse'
                          ? 'bg-indigo-500/25 text-indigo-200'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Reuse Account Token
                    </button>
                  </div>
                )}
              </div>

              {tokenMode === 'reuse' && domainsWithTokens.length > 0 ? (
                <select
                  id="pool-reuse-token"
                  value={reuseFromDomainId}
                  onChange={(e) => {
                    setReuseFromDomainId(e.target.value);
                    setFormFeedback(null);
                  }}
                  className="w-full h-10 px-3 rounded-lg bg-[#0b0c12] border border-white/[0.12] text-sm font-mono text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  {domainsWithTokens.map((d) => (
                    <option key={d.id} value={d.id}>
                      Reuse encrypted token from {d.domain_name} ({d.dns_api_token_hint ?? '••••'})
                    </option>
                  ))}
                </select>
              ) : (
                <div className="relative">
                  <input
                    id="pool-dns-token"
                    type={showToken ? 'text' : 'password'}
                    value={dnsTokenInput}
                    onChange={(e) => {
                      setDnsTokenInput(e.target.value);
                      setFormFeedback(null);
                    }}
                    placeholder={
                      editingId
                        ? 'Leave blank to keep saved encrypted token, or paste new token'
                        : 'Scoped token with Zone → DNS → Edit permission'
                    }
                    autoComplete="new-password"
                    className="w-full h-10 pl-3 pr-10 rounded-lg bg-[#0b0c12] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowToken((prev) => !prev)}
                    aria-label={showToken ? 'Hide DNS API Token' : 'Show DNS API Token'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 h-7 w-7 rounded-md flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.06]"
                  >
                    {showToken ? (
                      <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                </div>
              )}
              <p className="text-[11px] text-slate-500">
                Stored AES-256-GCM encrypted in D1. Reusing an account token copies it server-side without exposing secrets.
              </p>
            </div>

            <div>
              <label
                htmlFor="pool-default-cname"
                className="text-xs font-medium text-slate-300 inline-flex items-center gap-1.5 mb-1"
              >
                <Link2 className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                Default CNAME Target (Optional Fallback)
              </label>
              <input
                id="pool-default-cname"
                value={defaultCnameTarget}
                onChange={(e) => {
                  setDefaultCnameTarget(e.target.value);
                  setFormFeedback(null);
                }}
                placeholder="router.youraccount.workers.dev"
                autoComplete="off"
                className="w-full h-10 px-3 rounded-lg bg-[#0b0c12] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Optional fallback target if a deployment does not specify a dedicated worker hostname.
              </p>
            </div>
          </div>

          {/* Reverse Proxy Router Worker (ROUTES_KV) */}
          <div className="rounded-xl border border-cyan-500/25 bg-[#0b0c12]/90 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-cyan-400 shrink-0" aria-hidden="true" />
                <span className="text-xs font-semibold text-white">
                  Reverse Proxy Router (<code className="font-mono text-cyan-300">ROUTES_KV</code>)
                </span>
              </div>
              <span className="text-[11px] text-slate-400">
                Optional for legacy domains (bypassed automatically for native <code className="font-mono">*.jahid.host</code> Custom Domains)
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label htmlFor="pool-router-account-id" className="block text-xs font-medium text-slate-300 mb-1">
                  Router Account ID (Cloudflare)
                </label>
                <input
                  id="pool-router-account-id"
                  name="router_account_id"
                  type="text"
                  value={routerAccountId}
                  onChange={(e) => {
                    setRouterAccountId(e.target.value);
                    setFormFeedback(null);
                  }}
                  placeholder="32-char Cloudflare Account ID"
                  autoComplete="off"
                  className="w-full h-10 px-3 rounded-lg bg-[#06070c] border border-white/[0.12] text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-cyan-500"
                />
              </div>

              <div>
                <label htmlFor="pool-router-kv-id" className="block text-xs font-medium text-slate-300 mb-1">
                  Router KV Namespace ID (<code className="font-mono text-cyan-300">ROUTES_KV</code>)
                </label>
                <input
                  id="pool-router-kv-id"
                  name="router_kv_namespace_id"
                  type="text"
                  value={routerKvNamespaceId}
                  onChange={(e) => {
                    setRouterKvNamespaceId(e.target.value);
                    setFormFeedback(null);
                  }}
                  placeholder="32-char ROUTES_KV Namespace ID"
                  autoComplete="off"
                  className="w-full h-10 px-3 rounded-lg bg-[#06070c] border border-white/[0.12] text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-cyan-500"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="pool-router-token" className="text-xs font-medium text-slate-300">
                    Router API Token (KV Edit)
                  </label>
                  <div className="flex items-center gap-2">
                    {hasSavedRouterToken && (
                      <>
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono text-emerald-300">
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          Saved {editingDomain?.router_api_token_hint ?? '••••'}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setClearRouterToken(true);
                            setRouterApiTokenInput('');
                            setRouterTokenMode('new');
                          }}
                          className="text-[10px] text-rose-300 hover:text-rose-200 underline"
                        >
                          Clear
                        </button>
                      </>
                    )}
                    {domainsWithRouterTokens.length > 0 && (
                      <div className="inline-flex rounded-md border border-white/[0.1] bg-[#06070c] p-0.5 text-[10px]">
                        <button
                          type="button"
                          onClick={() => {
                            setRouterTokenMode('new');
                            setFormFeedback(null);
                          }}
                          className={`px-1.5 py-0.5 rounded font-medium ${
                            routerTokenMode === 'new'
                              ? 'bg-cyan-500/25 text-cyan-200'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          New
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRouterTokenMode('reuse');
                            setClearRouterToken(false);
                            if (!reuseRouterFromDomainId && domainsWithRouterTokens[0]) {
                              setReuseRouterFromDomainId(domainsWithRouterTokens[0].id);
                            }
                            setFormFeedback(null);
                          }}
                          className={`px-1.5 py-0.5 rounded font-medium ${
                            routerTokenMode === 'reuse'
                              ? 'bg-cyan-500/25 text-cyan-200'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          Reuse
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {routerTokenMode === 'reuse' && domainsWithRouterTokens.length > 0 ? (
                  <select
                    id="pool-reuse-router-token"
                    value={reuseRouterFromDomainId}
                    onChange={(e) => {
                      setReuseRouterFromDomainId(e.target.value);
                      setFormFeedback(null);
                    }}
                    className="w-full h-10 px-2.5 rounded-lg bg-[#06070c] border border-white/[0.12] text-xs font-mono text-white focus:outline-none focus:ring-2 focus:ring-cyan-500"
                  >
                    {domainsWithRouterTokens.map((d) => (
                      <option key={d.id} value={d.id}>
                        Reuse from {d.domain_name} ({d.router_api_token_hint ?? '••••'})
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="relative">
                    <input
                      id="pool-router-token"
                      name="router_api_token"
                      type={showRouterToken ? 'text' : 'password'}
                      value={routerApiTokenInput}
                      onChange={(e) => {
                        setRouterApiTokenInput(e.target.value);
                        if (clearRouterToken) setClearRouterToken(false);
                        setFormFeedback(null);
                      }}
                      placeholder={
                        hasSavedRouterToken
                          ? 'Saved •••••• (leave blank to keep, or paste new)'
                          : 'Workers KV Storage: Edit API token'
                      }
                      autoComplete="new-password"
                      className="w-full h-10 pl-3 pr-10 rounded-lg bg-[#06070c] border border-white/[0.12] text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-cyan-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowRouterToken((prev) => !prev)}
                      aria-label={showRouterToken ? 'Hide Router API Token' : 'Show Router API Token'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 h-7 w-7 rounded-md flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.06]"
                    >
                      {showRouterToken ? (
                        <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                )}
                {clearRouterToken && (
                  <p className="text-[10px] text-amber-300">
                    Saved Router API token will be cleared when you click Save Changes.
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Role & Active Flags */}
          <div className="flex flex-wrap items-center gap-5 pt-2 border-t border-white/[0.07]">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={allowForDemo}
                onChange={(e) => setAllowForDemo(e.target.checked)}
                className="h-4 w-4 rounded border-white/20 bg-[#0b0c12] text-indigo-600 focus:ring-indigo-500"
              />
              Allow for Demo Builds (<code className="font-mono text-[11px] text-slate-400">allow_for_demo</code>)
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={allowForReseller}
                onChange={(e) => setAllowForReseller(e.target.checked)}
                className="h-4 w-4 rounded border-white/20 bg-[#0b0c12] text-indigo-600 focus:ring-indigo-500"
              />
              Allow for Reseller Hosts (<code className="font-mono text-[11px] text-slate-400">allow_for_reseller</code>)
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="h-4 w-4 rounded border-white/20 bg-[#0b0c12] text-emerald-600 focus:ring-emerald-500"
              />
              Active in Pool (<code className="font-mono text-[11px] text-slate-400">is_active</code>)
            </label>
          </div>

          {formFeedback && (
            <div
              role={formFeedback.kind === 'error' ? 'alert' : 'status'}
              className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-center gap-2 ${
                formFeedback.kind === 'success'
                  ? 'bg-emerald-950/50 border-emerald-500/35 text-emerald-200'
                  : 'bg-rose-950/50 border-rose-500/35 text-rose-200'
              }`}
            >
              {formFeedback.kind === 'success' ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" aria-hidden="true" />
              )}
              <span className="font-medium">{formFeedback.text}</span>
            </div>
          )}
        </form>
      )}

      {/* Managed Domains List */}
      {managedDomains.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/[0.12] bg-[#06070c] px-5 py-8 text-center space-y-2">
          <Globe className="h-6 w-6 text-indigo-400/70 mx-auto" aria-hidden="true" />
          <div className="text-sm font-semibold text-white">No Managed Domains Configured Yet</div>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Add your first base domain (such as <code className="font-mono text-indigo-300">jahid.host</code>) to enable automatic Cloudflare Custom Domains with Edge SSL for Demo and Reseller builds.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {managedDomains.map((dom) => {
            const isTesting = testingRowId === dom.id;
            const testResult = rowTestResults[dom.id];
            const isConfirmingDelete = confirmDeleteId === dom.id;

            return (
              <div
                key={dom.id}
                className={`rounded-xl border p-4 transition-colors space-y-3 ${
                  dom.is_active
                    ? 'bg-[#06070c] border-white/[0.1]'
                    : 'bg-[#06070c]/60 border-white/[0.06] opacity-75'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  {/* Left: Domain info */}
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-white">
                        *.{dom.domain_name}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium ${
                          dom.is_active
                            ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300'
                            : 'border-white/10 bg-white/[0.04] text-slate-400'
                        }`}
                      >
                        {dom.is_active ? 'Active' : 'Inactive'}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md border border-amber-400/25 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-200">
                        <ShieldCheck className="h-2.5 w-2.5" aria-hidden="true" />
                        Root Protected
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400 font-mono">
                      <span>Zone: {dom.zone_id.slice(0, 12)}…{dom.zone_id.slice(-4)}</span>
                      <span>
                        DNS Token:{' '}
                        {dom.has_dns_api_token ? (
                          <span className="text-emerald-300">{dom.dns_api_token_hint ?? 'Encrypted'}</span>
                        ) : (
                          <span className="text-rose-300">Missing</span>
                        )}
                      </span>
                      <span>
                        ROUTES_KV:{' '}
                        {dom.router_account_id && dom.router_kv_namespace_id && dom.has_router_api_token ? (
                          <span className="text-cyan-300">
                            {dom.router_kv_namespace_id.slice(0, 8)}… ({dom.router_api_token_hint ?? 'Token Ready'})
                          </span>
                        ) : dom.router_account_id || dom.router_kv_namespace_id || dom.has_router_api_token ? (
                          <span className="text-amber-300">Incomplete (click Edit)</span>
                        ) : (
                          <span className="text-slate-500">Not configured</span>
                        )}
                      </span>
                      {dom.default_cname_target && (
                        <span>CNAME fallback: {dom.default_cname_target}</span>
                      )}
                    </div>
                  </div>

                  {/* Right: Toggles & Actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={togglingRowId === `${dom.id}:allow_for_demo`}
                      onClick={() => void handleQuickToggle(dom, 'allow_for_demo')}
                      className={`h-8 px-2.5 rounded-lg border text-[11px] font-medium transition-colors ${
                        dom.allow_for_demo
                          ? 'border-violet-400/35 bg-violet-500/15 text-violet-200 hover:bg-violet-500/25'
                          : 'border-white/[0.1] bg-white/[0.03] text-slate-500 hover:text-slate-300'
                      }`}
                    >
                      Demo: {dom.allow_for_demo ? 'On' : 'Off'}
                    </button>

                    <button
                      type="button"
                      disabled={togglingRowId === `${dom.id}:allow_for_reseller`}
                      onClick={() => void handleQuickToggle(dom, 'allow_for_reseller')}
                      className={`h-8 px-2.5 rounded-lg border text-[11px] font-medium transition-colors ${
                        dom.allow_for_reseller
                          ? 'border-sky-400/35 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25'
                          : 'border-white/[0.1] bg-white/[0.03] text-slate-500 hover:text-slate-300'
                      }`}
                    >
                      Reseller: {dom.allow_for_reseller ? 'On' : 'Off'}
                    </button>

                    <button
                      type="button"
                      disabled={togglingRowId === `${dom.id}:is_active`}
                      onClick={() => void handleQuickToggle(dom, 'is_active')}
                      title={dom.is_active ? 'Deactivate domain in pool' : 'Activate domain in pool'}
                      className={`h-8 px-2.5 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 transition-colors ${
                        dom.is_active
                          ? 'border-emerald-500/30 bg-emerald-500/12 text-emerald-200 hover:bg-emerald-500/20'
                          : 'border-white/[0.1] bg-white/[0.03] text-slate-400 hover:text-white'
                      }`}
                    >
                      <Power className="h-3 w-3" aria-hidden="true" />
                      {dom.is_active ? 'Active' : 'Paused'}
                    </button>

                    <button
                      type="button"
                      disabled={isTesting}
                      onClick={() => void handleRowTest(dom)}
                      className="h-8 px-3 rounded-lg border border-indigo-400/35 bg-indigo-500/15 hover:bg-indigo-500/25 disabled:opacity-60 text-[11px] font-medium text-indigo-200 inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      {isTesting ? (
                        <>
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                          Testing…
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          Test DNS Connection
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditForm(dom)}
                      aria-label={`Edit ${dom.domain_name}`}
                      className="h-8 px-2.5 rounded-lg border border-white/[0.12] bg-white/[0.05] hover:bg-white/[0.1] text-[11px] font-medium text-slate-200 hover:text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Edit3 className="h-3 w-3" aria-hidden="true" />
                      Edit
                    </button>

                    {isConfirmingDelete ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={deletingRowId === dom.id}
                          onClick={() => void handleDeleteRow(dom)}
                          className="h-8 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-[11px] font-medium text-white inline-flex items-center gap-1"
                        >
                          {deletingRowId === dom.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                          ) : (
                            'Confirm'
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="h-8 px-2 rounded-lg border border-white/[0.1] text-[11px] text-slate-300 hover:text-white"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(dom.id)}
                        aria-label={`Remove ${dom.domain_name}`}
                        className="h-8 w-8 rounded-lg border border-rose-500/25 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 inline-flex items-center justify-center"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                {testResult && (
                  <div
                    role={testResult.kind === 'error' ? 'alert' : 'status'}
                    className={`rounded-lg border px-3 py-2 text-[11px] flex items-center gap-2 ${
                      testResult.kind === 'success'
                        ? 'bg-emerald-950/50 border-emerald-500/35 text-emerald-200'
                        : 'bg-rose-950/50 border-rose-500/35 text-rose-200'
                    }`}
                  >
                    {testResult.kind === 'success' ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 text-rose-400 shrink-0" aria-hidden="true" />
                    )}
                    <span className="font-medium">{testResult.text}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Root Domain Protection Notice */}
      <div className="rounded-xl bg-[#06070c] border border-amber-400/20 px-4 py-3 text-[11px] text-slate-300 flex items-start gap-2.5">
        <ShieldCheck className="h-4 w-4 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
        <div>
          <span className="font-semibold text-amber-200">Strict Root Domain Protection Active:</span>{' '}
          <code className="font-mono text-white">jahid.host</code>, <code className="font-mono text-white">jahid.one</code>, and every domain in this Managed Domains Pool can never be assigned directly to a demo build or client/reseller host — only subdomains (e.g., <code className="font-mono text-indigo-300">&lt;slug&gt;.jahid.host</code>) are allowed.
        </div>
      </div>
    </section>
  );
}
