import {
  CheckCircle2,
  FlaskConical,
  Globe,
  History,
  Plus,
  Rocket,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  UserCheck,
  UserX,
  Webhook,
  X,
} from 'lucide-react';
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import {
  isDemoAccount,
  isProductionEnabledDemo,
  normalizeAccountMode,
  normalizeFlag,
  type AccountMode,
  type Buyer,
  type BuyerPermissionPatch,
  type DeploymentLog,
  type DeploymentRecord,
} from '../../../lib/types';
import type { ActionResult } from '../../lib/controlStore';
import { formatBdt, formatRelativeDate } from '../StatusText';

interface AdminBuyersPanelProps {
  buyers: Buyer[];
  deployments: DeploymentRecord[];
  logs?: DeploymentLog[];
  onAddBuyer: (input: {
    full_name: string;
    email: string;
    phone: string;
    account_mode?: AccountMode;
    allow_production_build?: boolean;
    allow_custom_domain?: boolean;
    allow_live_api?: boolean;
  }) => Promise<ActionResult> | ActionResult;
  onUpdateBuyerPermissions?: (
    buyerId: string,
    patch: BuyerPermissionPatch
  ) => Promise<ActionResult> | ActionResult;
  onToggleBuyerActive: (buyerId: string) => void;
}

type AccountFilter = 'all' | 'demo' | 'demo_prod' | 'production';

function PermissionSwitch({
  id,
  checked,
  disabled = false,
  onChange,
  title,
  description,
  icon,
  accentClass = 'bg-emerald-500',
}: {
  id: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  title: string;
  description: string;
  icon: ReactNode;
  accentClass?: string;
}) {
  return (
    <div
      className={`flex items-start justify-between gap-4 rounded-xl border px-3.5 py-3 transition-colors ${
        checked && !disabled
          ? 'border-emerald-500/30 bg-emerald-500/[0.06]'
          : 'border-white/[0.08] bg-white/[0.02]'
      } ${disabled ? 'opacity-65' : ''}`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <div className="mt-0.5 text-slate-300 shrink-0">{icon}</div>
        <div className="min-w-0">
          <label
            htmlFor={id}
            className="block text-xs font-semibold text-white cursor-pointer select-none"
          >
            {title}
          </label>
          <p className="text-[11px] text-slate-400 leading-relaxed mt-0.5">{description}</p>
        </div>
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
          checked ? accentClass : 'bg-slate-700/80'
        } ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </button>
    </div>
  );
}

export function AdminBuyersPanel({
  buyers,
  deployments,
  logs = [],
  onAddBuyer,
  onUpdateBuyerPermissions,
  onToggleBuyerActive,
}: AdminBuyersPanelProps) {
  const [search, setSearch] = useState('');
  const [accountFilter, setAccountFilter] = useState<AccountFilter>('all');

  // Add account modal state
  const [showAdd, setShowAdd] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [addMode, setAddMode] = useState<AccountMode>('production');
  const [addAllowProdBuild, setAddAllowProdBuild] = useState(false);
  const [addAllowLiveApi, setAddAllowLiveApi] = useState(false);
  const [addAllowCustomDomain, setAddAllowCustomDomain] = useState(false);
  const [addSaving, setAddSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Edit permissions modal state
  const [editingBuyer, setEditingBuyer] = useState<Buyer | null>(null);
  const [editMode, setEditMode] = useState<AccountMode>('production');
  const [editAllowProdBuild, setEditAllowProdBuild] = useState(false);
  const [editAllowLiveApi, setEditAllowLiveApi] = useState(false);
  const [editAllowCustomDomain, setEditAllowCustomDomain] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const counts = useMemo(() => {
    let demo = 0;
    let demoProd = 0;
    let prod = 0;
    for (const b of buyers) {
      if (isDemoAccount(b)) {
        demo += 1;
        if (isProductionEnabledDemo(b)) demoProd += 1;
      } else {
        prod += 1;
      }
    }
    return { all: buyers.length, demo, demoProd, prod };
  }, [buyers]);

  const filtered = useMemo(() => {
    return buyers.filter((b) => {
      if (accountFilter === 'demo' && !isDemoAccount(b)) return false;
      if (accountFilter === 'demo_prod' && !isProductionEnabledDemo(b)) return false;
      if (accountFilter === 'production' && isDemoAccount(b)) return false;
      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      return (
        b.full_name.toLowerCase().includes(q) ||
        b.email.toLowerCase().includes(q) ||
        (b.phone ?? '').toLowerCase().includes(q)
      );
    });
  }, [buyers, accountFilter, search]);

  const editingAuditLogs = useMemo(() => {
    if (!editingBuyer) return [];
    const targetEmail = editingBuyer.email.toLowerCase();
    return logs
      .filter(
        (entry) =>
          entry.stage === 'permissions' &&
          (entry.deployment_id.toLowerCase() === targetEmail ||
            entry.message.toLowerCase().includes(targetEmail))
      )
      .slice(0, 6);
  }, [editingBuyer, logs]);

  const openEditPermissions = (buyer: Buyer) => {
    const mode = normalizeAccountMode(buyer.account_mode);
    setEditingBuyer(buyer);
    setEditMode(mode);
    setEditAllowProdBuild(mode === 'production' ? true : normalizeFlag(buyer.allow_production_build));
    setEditAllowLiveApi(mode === 'production' ? true : normalizeFlag(buyer.allow_live_api));
    setEditAllowCustomDomain(mode === 'production' ? true : normalizeFlag(buyer.allow_custom_domain));
    setEditError(null);
  };

  const handleModeChangeInEdit = (nextMode: AccountMode) => {
    setEditMode(nextMode);
    if (nextMode === 'production') {
      setEditAllowProdBuild(true);
      setEditAllowLiveApi(true);
      setEditAllowCustomDomain(true);
    } else if (editingBuyer && !isDemoAccount(editingBuyer)) {
      // Switching production -> demo defaults to sandboxed until toggled on
      setEditAllowProdBuild(false);
      setEditAllowLiveApi(false);
      setEditAllowCustomDomain(false);
    }
  };

  const handleSavePermissions = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingBuyer || !onUpdateBuyerPermissions) return;
    setEditSaving(true);
    setEditError(null);
    try {
      const res = await onUpdateBuyerPermissions(editingBuyer.id, {
        account_mode: editMode,
        allow_production_build: editMode === 'production' ? true : editAllowProdBuild,
        allow_live_api: editMode === 'production' ? true : editAllowLiveApi,
        allow_custom_domain: editMode === 'production' ? true : editAllowCustomDomain,
      });
      if (!res.ok) {
        setEditError(res.message);
        return;
      }
      setEditingBuyer(null);
    } finally {
      setEditSaving(false);
    }
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setAddSaving(true);
    try {
      const res = await onAddBuyer({
        full_name: fullName,
        email,
        phone,
        account_mode: addMode,
        allow_production_build: addMode === 'production' ? true : addAllowProdBuild,
        allow_live_api: addMode === 'production' ? true : addAllowLiveApi,
        allow_custom_domain: addMode === 'production' ? true : addAllowCustomDomain,
      });
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setShowAdd(false);
      setFullName('');
      setEmail('');
      setPhone('');
      setAddMode('production');
      setAddAllowProdBuild(false);
      setAddAllowLiveApi(false);
      setAddAllowCustomDomain(false);
    } finally {
      setAddSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Toolbar: Search, Account Mode Filter, Add Account */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1">
          <div className="relative w-full sm:max-w-xs">
            <Search
              className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search buyer name, email, or phone"
              aria-label="Search buyers"
              className="w-full h-10 pl-10 pr-3 rounded-xl bg-[#0B0E17] border border-white/[0.1] text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="inline-flex items-center gap-1 p-1 bg-white/[0.04] border border-white/[0.08] rounded-xl overflow-x-auto max-w-full">
            {(
              [
                { id: 'all', label: `All (${counts.all})` },
                { id: 'demo', label: `Demo (${counts.demo})` },
                { id: 'demo_prod', label: `Demo · Prod Enabled (${counts.demoProd})` },
                { id: 'production', label: `Production (${counts.prod})` },
              ] as Array<{ id: AccountFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setAccountFilter(tab.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap transition-colors ${
                  accountFilter === tab.id
                    ? 'awd-btn-primary text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setError(null);
            setAddMode('production');
            setAddAllowProdBuild(false);
            setAddAllowLiveApi(false);
            setAddAllowCustomDomain(false);
            setShowAdd(true);
          }}
          className="awd-btn-primary h-10 px-4 rounded-lg text-xs sm:text-sm font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap self-start lg:self-auto"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add Buyer / Demo
        </button>
      </div>

      {/* Buyers & Demo Accounts Table */}
      <div className="awd-surface rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08] bg-white/[0.02] text-xs font-medium text-slate-400">
                <th className="py-3.5 px-4 whitespace-nowrap">Account</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Access &amp; Permissions</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Phone</th>
                <th className="py-3.5 px-4 whitespace-nowrap text-right">Sites</th>
                <th className="py-3.5 px-4 whitespace-nowrap text-right">Verified Spend</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Joined</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Status</th>
                <th className="py-3.5 px-4 whitespace-nowrap text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 px-4 text-center text-sm text-slate-400">
                    No buyer or demo accounts match your current filter.
                  </td>
                </tr>
              ) : (
                filtered.map((buyer) => {
                  const owned = deployments.filter((d) => d.buyer_id === buyer.id);
                  const liveOwned = owned.filter((d) => d.status === 'live').length;
                  const spend = owned
                    .filter((d) => d.payment_verified_at && d.status !== 'cancelled_ns_expired')
                    .reduce((sum, d) => sum + d.amount_bdt, 0);

                  const demoAccount = isDemoAccount(buyer);
                  const prodDemo = isProductionEnabledDemo(buyer);
                  const hasProdBuild = !demoAccount || normalizeFlag(buyer.allow_production_build);
                  const hasLiveApi = !demoAccount || normalizeFlag(buyer.allow_live_api);
                  const hasCustomDomain = !demoAccount || normalizeFlag(buyer.allow_custom_domain);

                  return (
                    <tr key={buyer.id} className="hover:bg-white/[0.025] transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-white whitespace-nowrap">
                            {buyer.full_name}
                          </span>
                          {demoAccount && prodDemo && (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold tracking-wide bg-emerald-500/15 text-emerald-300 border border-emerald-400/35 shadow-[0_0_12px_rgba(16,185,129,0.2)] whitespace-nowrap"
                              title="Demo account with production-level permissions granted"
                            >
                              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                              Demo · Prod Enabled
                            </span>
                          )}
                          {demoAccount && !prodDemo && (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold tracking-wide bg-amber-500/10 text-amber-300 border border-amber-400/30 whitespace-nowrap"
                              title="Standard sandboxed demo account"
                            >
                              <FlaskConical className="h-3 w-3" aria-hidden="true" />
                              Demo · Sandboxed
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-xs text-slate-400 whitespace-nowrap mt-0.5">
                          {buyer.email}
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        {demoAccount ? (
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span
                              className={`px-1.5 py-0.5 rounded border whitespace-nowrap ${
                                hasProdBuild
                                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                                  : 'border-white/[0.08] bg-white/[0.02] text-slate-500'
                              }`}
                            >
                              Prod Build {hasProdBuild ? 'ON' : 'OFF'}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded border whitespace-nowrap ${
                                hasLiveApi
                                  ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300'
                                  : 'border-white/[0.08] bg-white/[0.02] text-slate-500'
                              }`}
                            >
                              Live API {hasLiveApi ? 'ON' : 'OFF'}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded border whitespace-nowrap ${
                                hasCustomDomain
                                  ? 'border-indigo-500/30 bg-indigo-500/10 text-indigo-300'
                                  : 'border-white/[0.08] bg-white/[0.02] text-slate-500'
                              }`}
                            >
                              Domains {hasCustomDomain ? 'ON' : 'OFF'}
                            </span>
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs text-slate-300 whitespace-nowrap">
                            <CheckCircle2 className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                            Production · Full Access
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 font-mono text-xs text-slate-300 whitespace-nowrap">
                        {buyer.phone ?? '—'}
                      </td>
                      <td className="py-3.5 px-4 text-right text-xs tabular-nums whitespace-nowrap">
                        <span className="text-white font-medium">{liveOwned} live</span>
                        <span className="text-slate-500"> / {owned.length} total</span>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-xs font-medium text-emerald-300 tabular-nums whitespace-nowrap">
                        {formatBdt(spend)}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-400 tabular-nums whitespace-nowrap">
                        {formatRelativeDate(buyer.created_at)}
                      </td>
                      <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                        <span
                          className={
                            buyer.is_active
                              ? 'text-emerald-400 font-medium'
                              : 'text-rose-400 font-medium'
                          }
                        >
                          {buyer.is_active ? 'Active' : 'Suspended'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {onUpdateBuyerPermissions && (
                            <button
                              type="button"
                              onClick={() => openEditPermissions(buyer)}
                              className="h-8 px-2.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-200 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                            >
                              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                              Permissions
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onToggleBuyerActive(buyer.id)}
                            className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                              buyer.is_active
                                ? 'border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300'
                                : 'border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300'
                            }`}
                          >
                            {buyer.is_active ? (
                              <>
                                <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                                Suspend
                              </>
                            ) : (
                              <>
                                <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                Activate
                              </>
                            )}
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

      {/* Edit Account Permissions Modal */}
      {editingBuyer && (
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-buyer-permissions-title"
        >
          <div className="w-full sm:max-w-lg awd-surface rounded-t-2xl sm:rounded-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
              <div>
                <h2
                  id="edit-buyer-permissions-title"
                  className="text-base font-semibold text-white flex items-center gap-2"
                >
                  Account Permissions
                  {editMode === 'demo' &&
                    (editAllowProdBuild || editAllowLiveApi || editAllowCustomDomain) && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-400/35">
                        Demo · Prod Enabled
                      </span>
                    )}
                </h2>
                <p className="text-xs text-slate-400 font-mono mt-0.5">
                  {editingBuyer.full_name} · {editingBuyer.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingBuyer(null)}
                aria-label="Close permissions dialog"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSavePermissions} className="p-5 space-y-4">
              {/* Account Mode Selector */}
              <div>
                <span className="block text-xs font-medium text-slate-300 mb-2">Account Mode</span>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleModeChangeInEdit('demo')}
                    className={`px-3.5 py-2.5 rounded-xl border text-left transition-colors ${
                      editMode === 'demo'
                        ? 'border-amber-400/50 bg-amber-500/10 text-white'
                        : 'border-white/[0.08] bg-white/[0.02] text-slate-400 hover:text-white'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      <FlaskConical className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                      Demo / Trial
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Sandboxed by default; toggle production flags below
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleModeChangeInEdit('production')}
                    className={`px-3.5 py-2.5 rounded-xl border text-left transition-colors ${
                      editMode === 'production'
                        ? 'border-indigo-400/50 bg-indigo-500/15 text-white'
                        : 'border-white/[0.08] bg-white/[0.02] text-slate-400 hover:text-white'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      <ShieldCheck className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
                      Production
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Standard paid customer with full access
                    </p>
                  </button>
                </div>
              </div>

              {/* Granular Production Permission Switches */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-300">
                    Production-Level Demo Permissions
                  </span>
                  {editMode === 'production' && (
                    <span className="text-[11px] text-indigo-300">
                      Always enabled for Production accounts
                    </span>
                  )}
                </div>

                <PermissionSwitch
                  id="edit-allow-prod-build"
                  checked={editMode === 'production' ? true : editAllowProdBuild}
                  disabled={editMode === 'production'}
                  onChange={setEditAllowProdBuild}
                  title="Production Build Access"
                  description="Allow demo account to run real production builds, D1 database allocation & subdomain provisioning without requiring a paid plan switch."
                  icon={<Rocket className="h-4 w-4 text-emerald-400" aria-hidden="true" />}
                  accentClass="bg-emerald-500"
                />

                <PermissionSwitch
                  id="edit-allow-live-api"
                  checked={editMode === 'production' ? true : editAllowLiveApi}
                  disabled={editMode === 'production'}
                  onChange={setEditAllowLiveApi}
                  title="Live API & Bot Webhook Access"
                  description="Allow live Cloudflare route sync, SSL verification checks, bot webhooks, and provider API calls."
                  icon={<Webhook className="h-4 w-4 text-cyan-400" aria-hidden="true" />}
                  accentClass="bg-cyan-500"
                />

                <PermissionSwitch
                  id="edit-allow-custom-domain"
                  checked={editMode === 'production' ? true : editAllowCustomDomain}
                  disabled={editMode === 'production'}
                  onChange={setEditAllowCustomDomain}
                  title="Custom Domain / Subdomain Deployment"
                  description="Allow connecting custom domains and deploying live *.jahid.host subdomains."
                  icon={<Globe className="h-4 w-4 text-indigo-400" aria-hidden="true" />}
                  accentClass="bg-indigo-500"
                />
              </div>

              {/* Recent Permission Audit History for this Account */}
              <div className="rounded-xl border border-white/[0.08] bg-[#06080f]/80 p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-200 inline-flex items-center gap-1.5">
                    <History className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    Recent Permission Audit Trail
                  </span>
                  <span className="text-[11px] text-slate-500">Logged automatically</span>
                </div>
                {editingAuditLogs.length === 0 ? (
                  <p className="text-[11px] text-slate-500">
                    No permission upgrades or downgrades recorded for this account yet. Every change you save is recorded with a timestamp in Admin Audit Logs.
                  </p>
                ) : (
                  <ul className="space-y-1.5 max-h-28 overflow-y-auto pr-1">
                    {editingAuditLogs.map((item) => (
                      <li
                        key={item.id}
                        className="text-[11px] text-slate-300 flex items-start justify-between gap-2 border-t border-white/[0.05] pt-1.5 first:border-0 first:pt-0"
                      >
                        <span className="leading-snug">{item.message}</span>
                        <time className="text-[10px] text-slate-500 tabular-nums shrink-0">
                          {new Date(item.created_at).toLocaleString()}
                        </time>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {editError && (
                <p
                  role="alert"
                  className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/30 rounded-lg px-3 py-2"
                >
                  {editError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditingBuyer(null)}
                  className="h-10 px-4 rounded-lg border border-white/[0.12] text-xs font-medium text-slate-300 hover:bg-white/[0.06]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white disabled:opacity-60"
                >
                  {editSaving ? 'Saving…' : 'Save Permissions'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Buyer / Demo Account Modal */}
      {showAdd && (
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-buyer-title"
        >
          <div className="w-full sm:max-w-lg awd-surface rounded-t-2xl sm:rounded-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
              <h2 id="add-buyer-title" className="text-base font-semibold text-white">
                Add Buyer or Demo Account
              </h2>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                aria-label="Close add buyer dialog"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="p-5 space-y-4">
              <div>
                <label htmlFor="buyer-full-name" className="block text-xs font-medium text-slate-300 mb-1">
                  Full name
                </label>
                <input
                  id="buyer-full-name"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Sadia Rahman"
                  className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label htmlFor="buyer-email" className="block text-xs font-medium text-slate-300 mb-1">
                  Email address
                </label>
                <input
                  id="buyer-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="sadia@brandshop.bd"
                  className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label htmlFor="buyer-phone" className="block text-xs font-medium text-slate-300 mb-1">
                  Mobile number (bKash / Nagad / Rocket)
                </label>
                <input
                  id="buyer-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="017XXXXXXXX"
                  className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-300 mb-2">Account Mode</span>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setAddMode('production')}
                    className={`px-3 py-2 rounded-xl border text-left transition-colors ${
                      addMode === 'production'
                        ? 'border-indigo-400/50 bg-indigo-500/15 text-white'
                        : 'border-white/[0.08] bg-white/[0.02] text-slate-400 hover:text-white'
                    }`}
                  >
                    <div className="text-xs font-semibold">Production</div>
                    <div className="text-[11px] text-slate-400">Standard customer account</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddMode('demo')}
                    className={`px-3 py-2 rounded-xl border text-left transition-colors ${
                      addMode === 'demo'
                        ? 'border-amber-400/50 bg-amber-500/10 text-white'
                        : 'border-white/[0.08] bg-white/[0.02] text-slate-400 hover:text-white'
                    }`}
                  >
                    <div className="text-xs font-semibold">Demo / Trial</div>
                    <div className="text-[11px] text-slate-400">Sandboxed unless upgraded</div>
                  </button>
                </div>
              </div>

              {addMode === 'demo' && (
                <div className="space-y-2.5 pt-1">
                  <PermissionSwitch
                    id="add-allow-prod-build"
                    checked={addAllowProdBuild}
                    onChange={setAddAllowProdBuild}
                    title="Production Build Access"
                    description="Allow demo account to run real production builds without a paid plan switch."
                    icon={<Rocket className="h-4 w-4 text-emerald-400" aria-hidden="true" />}
                    accentClass="bg-emerald-500"
                  />
                  <PermissionSwitch
                    id="add-allow-live-api"
                    checked={addAllowLiveApi}
                    onChange={setAddAllowLiveApi}
                    title="Live API & Bot Webhook Access"
                    description="Allow live Cloudflare sync, SSL checks & webhook integrations."
                    icon={<Webhook className="h-4 w-4 text-cyan-400" aria-hidden="true" />}
                    accentClass="bg-cyan-500"
                  />
                  <PermissionSwitch
                    id="add-allow-custom-domain"
                    checked={addAllowCustomDomain}
                    onChange={setAddAllowCustomDomain}
                    title="Custom Domain / Subdomain Deployment"
                    description="Allow custom domains & *.jahid.host subdomain deployments."
                    icon={<Globe className="h-4 w-4 text-indigo-400" aria-hidden="true" />}
                    accentClass="bg-indigo-500"
                  />
                </div>
              )}

              {error && (
                <p role="alert" className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/30 rounded-lg px-3 py-2">
                  {error}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAdd(false)}
                  className="h-10 px-4 rounded-lg border border-white/[0.12] text-xs font-medium text-slate-300 hover:bg-white/[0.06]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addSaving}
                  className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white disabled:opacity-60"
                >
                  {addSaving ? 'Creating…' : addMode === 'demo' ? 'Create Demo Account' : 'Create Buyer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
