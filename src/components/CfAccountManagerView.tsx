import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  KeyRound,
  Loader2,
  Lock,
  Pencil,
  PlugZap,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import {
  selectBestFitAccount,
  type CfAccountPurpose,
  type CfAccountRecord,
  type CfAccountStatus,
  type DeploymentRecord,
} from '../../lib/types';
import type { ActionResult, CfAccountTestResult } from '../lib/controlStore';
import { ScrollReveal } from './ScrollReveal';
import { AccountStatusText, DeploymentStatusText, formatRelativeDate } from './StatusText';

interface CfAccountManagerViewProps {
  accounts: CfAccountRecord[];
  deployments: DeploymentRecord[];
  onAddAccount: (input: {
    label: string;
    cf_email: string;
    cf_account_id: string;
    api_token: string;
    purpose?: CfAccountPurpose;
    notes?: string;
  }) => Promise<ActionResult>;
  onUpdateAccount: (
    accountId: string,
    input: {
      label?: string;
      cf_email?: string;
      cf_account_id?: string;
      api_token?: string;
      status?: CfAccountStatus;
      purpose?: CfAccountPurpose;
      notes?: string;
    }
  ) => Promise<ActionResult>;
  onRotateToken: (accountId: string, newRawToken: string) => Promise<ActionResult>;
  onTestConnection: (accountId: string) => Promise<CfAccountTestResult>;
  onTestCredentials: (input: {
    account_id?: string;
    cf_account_id: string;
    api_token: string;
  }) => Promise<CfAccountTestResult>;
  onUpdateStatus: (accountId: string, status: CfAccountStatus) => void;
  onDeleteAccount: (accountId: string, force?: boolean) => Promise<ActionResult>;
  embedded?: boolean;
}

type StatusFilter = 'all' | 'demo' | CfAccountStatus;

const CAPACITY_SLOTS = [20, 40, 60, 80, 100];

export function CfAccountManagerView({
  accounts,
  deployments,
  onAddAccount,
  onUpdateAccount,
  onRotateToken,
  onTestConnection,
  onTestCredentials,
  onUpdateStatus,
  onDeleteAccount,
  embedded = false,
}: CfAccountManagerViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  // Live Cloudflare API connection test results per account ID
  const [testResults, setTestResults] = useState<Record<string, CfAccountTestResult>>({});
  const [testingId, setTestingId] = useState<string | null>(null);

  // Unified Add / Edit account modal
  const [accountModalMode, setAccountModalMode] = useState<'add' | 'edit' | null>(null);
  const [editingAccount, setEditingAccount] = useState<CfAccountRecord | null>(null);
  const [label, setLabel] = useState('');
  const [email, setEmail] = useState('');
  const [cfId, setCfId] = useState('');
  const [apiToken, setApiToken] = useState('');
  const [purpose, setPurpose] = useState<CfAccountPurpose>('production');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const [modalTestBusy, setModalTestBusy] = useState(false);
  const [modalTestResult, setModalTestResult] = useState<CfAccountTestResult | null>(null);

  // Rotate token modal
  const [rotatingAccount, setRotatingAccount] = useState<CfAccountRecord | null>(null);
  const [newToken, setNewToken] = useState('');
  const [rotateError, setRotateError] = useState<string | null>(null);
  const [rotateBusy, setRotateBusy] = useState(false);

  // Delete account modal
  const [deletingAccount, setDeletingAccount] = useState<CfAccountRecord | null>(null);
  const [forceDeleteConfirmed, setForceDeleteConfirmed] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Buyer pool metrics strictly exclude Dedicated Demo accounts
  const productionAccounts = accounts.filter((a) => (a.purpose ?? 'production') !== 'demo');
  const demoAccounts = accounts.filter((a) => a.purpose === 'demo');

  const totalMax = productionAccounts.reduce((s, a) => s + a.max_capacity, 0);
  const totalUsed = productionAccounts.reduce((s, a) => s + a.used_capacity, 0);
  const activeFree = productionAccounts
    .filter((a) => a.status === 'active')
    .reduce((s, a) => s + (a.max_capacity - a.used_capacity), 0);

  const nextFor100 = selectBestFitAccount(accounts, 100);
  const nextFor50 = selectBestFitAccount(accounts, 50);
  const nextFor20 = selectBestFitAccount(accounts, 20);

  const filteredAccounts = accounts.filter((a) => {
    if (statusFilter === 'demo') {
      if (a.purpose !== 'demo') return false;
    } else if (statusFilter !== 'all' && a.status !== statusFilter) {
      return false;
    }
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      a.label.toLowerCase().includes(q) ||
      a.cf_email.toLowerCase().includes(q) ||
      a.cf_account_id.toLowerCase().includes(q)
    );
  });

  const openAddModal = () => {
    setEditingAccount(null);
    setLabel('');
    setEmail('');
    setCfId('');
    setApiToken('');
    setPurpose('production');
    setNotes('');
    setFormError(null);
    setModalTestResult(null);
    setAccountModalMode('add');
  };

  const openEditModal = (acct: CfAccountRecord) => {
    setEditingAccount(acct);
    setLabel(acct.label);
    setEmail(acct.cf_email);
    setCfId(acct.cf_account_id);
    setApiToken('');
    setPurpose(acct.purpose === 'demo' ? 'demo' : 'production');
    setNotes(acct.notes ?? '');
    setFormError(null);
    setModalTestResult(null);
    setAccountModalMode('edit');
  };

  const handleRowTestConnection = async (acct: CfAccountRecord) => {
    setTestingId(acct.id);
    try {
      const res = await onTestConnection(acct.id);
      setTestResults((prev) => ({ ...prev, [acct.id]: res }));
    } finally {
      setTestingId((prev) => (prev === acct.id ? null : prev));
    }
  };

  const handleModalTestConnection = async () => {
    setFormError(null);
    setModalTestResult(null);
    if (!cfId.trim()) {
      setModalTestResult({ ok: false, error: 'Enter the Cloudflare Account ID before testing.' });
      return;
    }
    if (accountModalMode === 'add' && !apiToken.trim()) {
      setModalTestResult({ ok: false, error: 'Enter the Scoped Cloudflare API token before testing.' });
      return;
    }
    setModalTestBusy(true);
    try {
      const res = await onTestCredentials({
        account_id: accountModalMode === 'edit' ? editingAccount?.id : undefined,
        cf_account_id: cfId.trim(),
        api_token: apiToken.trim(),
      });
      setModalTestResult(res);
    } finally {
      setModalTestBusy(false);
    }
  };

  const handleAccountSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormBusy(true);
    try {
      if (accountModalMode === 'edit' && editingAccount) {
        const res = await onUpdateAccount(editingAccount.id, {
          label,
          cf_email: email,
          cf_account_id: cfId,
          api_token: apiToken.trim() || undefined,
          purpose,
          notes,
        });
        if (!res.ok) {
          setFormError(res.message);
          return;
        }
      } else {
        const res = await onAddAccount({
          label,
          cf_email: email,
          cf_account_id: cfId,
          api_token: apiToken,
          purpose,
          notes,
        });
        if (!res.ok) {
          setFormError(res.message);
          return;
        }
      }
      setAccountModalMode(null);
      setEditingAccount(null);
      setModalTestResult(null);
    } finally {
      setFormBusy(false);
    }
  };

  const handleRotateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!rotatingAccount) return;
    setRotateError(null);
    setRotateBusy(true);
    try {
      const res = await onRotateToken(rotatingAccount.id, newToken);
      if (!res.ok) {
        setRotateError(res.message);
        return;
      }
      setRotatingAccount(null);
      setNewToken('');
    } finally {
      setRotateBusy(false);
    }
  };

  const deletingMappedSites = deletingAccount
    ? deployments.filter(
        (d) => d.cf_account_id === deletingAccount.id && d.status !== 'cancelled_ns_expired'
      )
    : [];

  const handleConfirmDeleteAccount = async () => {
    if (!deletingAccount) return;
    if (deletingMappedSites.length > 0 && !forceDeleteConfirmed) {
      setDeleteError('Confirm the force-remove checkbox before deleting an account with active deployments.');
      return;
    }
    setDeleteError(null);
    setDeleteBusy(true);
    try {
      const res = await onDeleteAccount(deletingAccount.id, deletingMappedSites.length > 0);
      if (!res.ok) {
        setDeleteError(res.message);
        return;
      }
      setDeletingAccount(null);
      setForceDeleteConfirmed(false);
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="space-y-7">
      {/* Header */}
      {!embedded ? (
        <ScrollReveal immediate>
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-white/[0.08]">
            <div>
              <p className="font-mono text-xs uppercase tracking-[0.16em] text-indigo-300/90">
                Zero-Billing Pool · Best-Fit Bin Packing
              </p>
              <h1 className="mt-2 text-2xl sm:text-4xl font-bold tracking-tight [text-wrap:balance] bg-gradient-to-b from-white via-slate-100 to-slate-400 bg-clip-text text-transparent">
                Cloudflare Account Manager
              </h1>
              <p className="mt-2 text-sm text-slate-400 max-w-2xl">
                Manage your Cloudflare buyer pool and Dedicated Demo account with AES-256-GCM encrypted API tokens, live connection tests, and 5-slot visual capacity packing.
              </p>
            </div>

            <button
              type="button"
              onClick={openAddModal}
              className="awd-btn-primary h-11 px-4 rounded-lg text-sm font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap self-start lg:self-auto"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add Pool Account
            </button>
          </div>
        </ScrollReveal>
      ) : (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-sm text-slate-400">
            Encrypted Cloudflare pool accounts for buyer Best-Fit packing plus Dedicated Demo Account support for 1-click Live Demos.
          </p>
          <button
            type="button"
            onClick={openAddModal}
            className="awd-btn-primary h-10 px-4 rounded-lg text-xs sm:text-sm font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Pool Account
          </button>
        </div>
      )}

      {/* Pool Metrics */}
      <ScrollReveal immediate delayMs={60}>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="awd-surface rounded-2xl p-4 sm:p-5">
            <div className="text-xs text-slate-400">Buyer Pool Accounts</div>
            <div className="mt-1.5 text-2xl font-bold font-display text-white tabular-nums">
              {productionAccounts.length}
            </div>
            <div className="mt-1 text-xs text-slate-400 tabular-nums">
              {productionAccounts.filter((a) => a.status === 'active').length} active ·{' '}
              <span className={demoAccounts.length > 0 ? 'text-violet-300' : 'text-slate-500'}>
                {demoAccounts.length} demo
              </span>
            </div>
          </div>
          <div className="awd-surface rounded-2xl p-4 sm:p-5">
            <div className="text-xs text-slate-400">Available Headroom</div>
            <div className="mt-1.5 text-2xl font-bold font-display text-emerald-400 tabular-nums">
              {activeFree}
            </div>
            <div className="mt-1 text-xs text-slate-400 tabular-nums">
              out of {totalMax} buyer pool units
            </div>
          </div>
          <div className="awd-surface rounded-2xl p-4 sm:p-5">
            <div className="text-xs text-slate-400">Allocated Capacity</div>
            <div className="mt-1.5 text-2xl font-bold font-display text-indigo-300 tabular-nums">
              {totalUsed} / {totalMax}
            </div>
            <div className="mt-1 text-xs text-slate-400 tabular-nums">
              {totalMax > 0 ? Math.round((totalUsed / totalMax) * 100) : 0}% pool utilization
            </div>
          </div>
          <div className="awd-surface rounded-2xl p-4 sm:p-5">
            <div className="text-xs text-slate-400">Best-Fit Next Targets</div>
            <div className="mt-2 space-y-1 text-xs tabular-nums">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-slate-400">100w</span>
                <strong className="text-white truncate">{nextFor100?.label ?? 'None'}</strong>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-slate-400">50w</span>
                <strong className="text-white truncate">{nextFor50?.label ?? 'None'}</strong>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-slate-400">20w</span>
                <strong className="text-white truncate">{nextFor20?.label ?? 'None'}</strong>
              </div>
            </div>
          </div>
        </div>
      </ScrollReveal>

      {/* Search & Status Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative w-full sm:max-w-xs">
          <Search
            className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search label, email, or account ID"
            aria-label="Search Cloudflare pool accounts"
            className="w-full h-10 pl-10 pr-3 rounded-xl bg-[#0B0E17] border border-white/[0.1] text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div
          role="group"
          aria-label="Filter pool accounts by status"
          className="inline-flex flex-nowrap items-center gap-1 p-1 bg-white/[0.04] border border-white/[0.08] rounded-xl max-w-full overflow-x-auto self-start"
        >
          {(['all', 'active', 'demo', 'full', 'flagged', 'disabled'] as StatusFilter[]).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium capitalize rounded-lg transition-colors whitespace-nowrap ${
                statusFilter === st
                  ? 'awd-btn-primary text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {st === 'demo' ? 'Demo Only' : st}
            </button>
          ))}
        </div>
      </div>

      {/* Pool Accounts Grid */}
      {filteredAccounts.length === 0 ? (
        <div className="awd-surface rounded-2xl p-10 text-center space-y-2">
          <p className="text-sm text-slate-400">
            {accounts.length === 0
              ? 'No Cloudflare accounts added yet. Add a buyer pool account or a Dedicated Demo Account to get started.'
              : 'No Cloudflare accounts match your search or filter.'}
          </p>
          {accounts.length === 0 ? (
            <button
              type="button"
              onClick={openAddModal}
              className="awd-btn-primary mt-2 h-9 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add First Cloudflare Account
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setStatusFilter('all');
              }}
              className="mt-2 text-sm font-medium text-indigo-400 hover:text-indigo-300"
            >
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
          {filteredAccounts.map((acct, idx) => {
            const isDemoAccount = acct.purpose === 'demo';
            const remaining = acct.max_capacity - acct.used_capacity;
            const packedSites = deployments.filter(
              (d) =>
                d.cf_account_id === acct.id &&
                d.status !== 'cancelled_ns_expired'
            );
            const liveTest = testResults[acct.id];
            const isTesting = testingId === acct.id;

            return (
              <ScrollReveal key={acct.id} immediate={idx < 2} delayMs={Math.min(idx * 60, 240)}>
                <article
                  className={`h-full awd-surface-interactive rounded-2xl p-5 sm:p-6 flex flex-col justify-between gap-4 ${
                    isDemoAccount ? 'border border-violet-500/35' : ''
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-lg font-bold text-white truncate">{acct.label}</h2>
                          {isDemoAccount ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-violet-500/15 border border-violet-400/35 text-violet-200 whitespace-nowrap">
                              <FlaskConical className="h-3 w-3 shrink-0" aria-hidden="true" />
                              Dedicated Demo Account
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono bg-white/[0.04] border border-white/[0.08] text-slate-400 whitespace-nowrap">
                              Production Pool
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-400 mt-0.5 truncate">{acct.cf_email}</p>
                        <p className="font-mono text-[11px] text-slate-500 mt-0.5 truncate">
                          ID: {acct.cf_account_id}
                          {acct.account_subdomain ? ` · *.${acct.account_subdomain}.workers.dev` : ''}
                        </p>
                      </div>
                      <AccountStatusText status={acct.status} />
                    </div>

                    {/* Live Connection Test Result Banner */}
                    {liveTest && (
                      <div
                        role="status"
                        className={`mt-3.5 rounded-xl px-3 py-2 border text-xs flex items-start gap-2 ${
                          liveTest.ok
                            ? 'bg-emerald-950/50 border-emerald-500/35 text-emerald-200'
                            : 'bg-rose-950/55 border-rose-500/35 text-rose-200'
                        }`}
                      >
                        {liveTest.ok ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                        ) : (
                          <XCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                        )}
                        <div className="min-w-0">
                          {liveTest.ok ? (
                            <>
                              <span className="font-semibold text-emerald-300">Connected</span>
                              {liveTest.account_name ? (
                                <span className="text-emerald-100/90"> · {liveTest.account_name}</span>
                              ) : null}
                              {liveTest.subdomain ? (
                                <span className="block font-mono text-[11px] text-emerald-300/80 mt-0.5">
                                  workers.dev subdomain: {liveTest.subdomain}.workers.dev
                                </span>
                              ) : null}
                            </>
                          ) : (
                            <>
                              <span className="font-semibold text-rose-300">Failed</span>
                              <span className="text-rose-200/90">
                                {' '}
                                · {liveTest.error ?? 'Could not verify Cloudflare credentials.'}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Dedicated Demo Notice OR 5-Slot Buyer Capacity Meter */}
                    {isDemoAccount ? (
                      <div className="mt-4 rounded-xl bg-violet-950/30 border border-violet-500/25 p-3.5 text-xs text-violet-200/90 leading-relaxed space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-violet-100">Unlimited Demo Web Builds</span>
                          <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-violet-500/20 border border-violet-400/35 text-violet-100">
                            Limit: Unlimited
                          </span>
                        </div>
                        <p>
                          Demo accounts bypass all build count and capacity limits. Best-Fit buyer packing never assigns paid customer deployments here — used exclusively by 1-click{' '}
                          <span className="font-medium text-white">Deploy / Refresh Live Demo</span> in Packages &amp; Demos.
                        </p>
                      </div>
                    ) : (
                      <div className="mt-5">
                        <div className="flex items-baseline justify-between text-xs mb-2 tabular-nums">
                          <span className="font-medium text-slate-200">
                            {acct.used_capacity} / {acct.max_capacity} capacity packed
                          </span>
                          <span className="text-slate-400">{remaining} free</span>
                        </div>
                        <div
                          className="grid grid-cols-5 gap-1.5"
                          role="progressbar"
                          aria-valuenow={acct.used_capacity}
                          aria-valuemin={0}
                          aria-valuemax={acct.max_capacity}
                          aria-label={`${acct.label} capacity usage`}
                        >
                          {CAPACITY_SLOTS.map((threshold, slotIdx) => {
                            const slotStart = slotIdx * 20;
                            const slotFill = Math.max(
                              0,
                              Math.min(100, ((acct.used_capacity - slotStart) / 20) * 100)
                            );
                            const barTone =
                              acct.used_capacity >= 100
                                ? 'bg-gradient-to-r from-indigo-500 to-violet-500'
                                : acct.used_capacity >= 50
                                  ? 'bg-gradient-to-r from-violet-500 to-indigo-400'
                                  : 'bg-gradient-to-r from-emerald-500 to-teal-400';

                            return (
                              <div
                                key={threshold}
                                className="h-2.5 rounded-full bg-white/[0.06] border border-white/[0.06] overflow-hidden"
                                title={`Slot ${slotIdx + 1} (${slotStart + 1}–${threshold}w)`}
                              >
                                <div
                                  className={`h-full rounded-full transition-all duration-300 ${barTone}`}
                                  style={{ width: `${slotFill}%` }}
                                />
                              </div>
                            );
                          })}
                        </div>
                        <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-slate-500 tabular-nums">
                          <span>5 × 20w slots</span>
                          <span>
                            {remaining >= 100
                              ? 'Fits Dedicated (100)'
                              : remaining >= 50
                                ? 'Fits Medium (50) or Light (20)'
                                : remaining >= 20
                                  ? `Fits ${Math.floor(remaining / 20)}× Light (20)`
                                  : 'Account full'}
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Packed Sites on this Account */}
                    {!isDemoAccount && (
                      <div className="mt-4 pt-4 border-t border-white/[0.07]">
                        <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
                          <span>Hosted client sites ({packedSites.length})</span>
                          <span>Master R2 only · 0 local R2</span>
                        </div>
                        {packedSites.length === 0 ? (
                          <p className="text-xs text-slate-500">
                            Empty reserve slot ready for a Dedicated (100), Medium (50), or Light (20) order.
                          </p>
                        ) : (
                          <ul className="divide-y divide-white/[0.06]">
                            {packedSites.map((site) => (
                              <li
                                key={site.id}
                                className="py-2 flex items-center justify-between gap-2 text-xs"
                              >
                                <div className="min-w-0 flex items-center gap-2">
                                  <span className="font-mono text-slate-100 truncate">
                                    {site.domain}
                                  </span>
                                  <span className="text-slate-500 font-mono tabular-nums shrink-0">
                                    ({site.capacity_weight}w)
                                  </span>
                                </div>
                                <DeploymentStatusText status={site.status} />
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}

                    {/* Encrypted Token Metadata */}
                    <div className="mt-3 pt-3.5 border-t border-white/[0.07] space-y-1 text-xs text-slate-400">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 min-w-0">
                          <Lock className="h-3.5 w-3.5 text-indigo-400 shrink-0" aria-hidden="true" />
                          <span className="font-mono truncate text-slate-300">
                            AES-GCM {acct.token_hint}
                          </span>
                        </span>
                        <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                          Checked {formatRelativeDate(acct.last_checked_at)}
                        </span>
                      </div>
                      {acct.notes && <p className="text-slate-500">{acct.notes}</p>}
                    </div>
                  </div>

                  {/* Operator Actions */}
                  <div className="flex flex-wrap items-center gap-2 pt-3.5 border-t border-white/[0.07]">
                    <button
                      type="button"
                      disabled={isTesting}
                      onClick={() => void handleRowTestConnection(acct)}
                      className="h-9 px-3 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/35 text-xs font-medium text-indigo-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-60"
                    >
                      {isTesting ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-300" aria-hidden="true" />
                      ) : (
                        <PlugZap className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
                      )}
                      {isTesting ? 'Testing…' : 'Test Connection'}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(acct)}
                      className="h-9 px-3 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.09] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <Pencil className="h-3.5 w-3.5 text-slate-300" aria-hidden="true" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRotateError(null);
                        setNewToken('');
                        setRotatingAccount(acct);
                      }}
                      className="h-9 px-3 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.09] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <KeyRound className="h-3.5 w-3.5 text-violet-400" aria-hidden="true" />
                      Rotate Token
                    </button>
                    {acct.status !== 'active' && (isDemoAccount || remaining > 0) && (
                      <button
                        type="button"
                        onClick={() => onUpdateStatus(acct.id, 'active')}
                        className="h-9 px-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-medium text-emerald-300 whitespace-nowrap"
                      >
                        Activate
                      </button>
                    )}
                    {acct.status !== 'flagged' && (
                      <button
                        type="button"
                        onClick={() => onUpdateStatus(acct.id, 'flagged')}
                        className="h-9 px-3 rounded-lg border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-xs font-medium text-amber-300 inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                        Flag
                      </button>
                    )}
                    {acct.status !== 'disabled' && (
                      <button
                        type="button"
                        onClick={() => onUpdateStatus(acct.id, 'disabled')}
                        className="h-9 px-3 rounded-lg border border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.08] text-xs font-medium text-slate-400 hover:text-slate-200 whitespace-nowrap"
                      >
                        Disable
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteError(null);
                        setForceDeleteConfirmed(false);
                        setDeletingAccount(acct);
                      }}
                      aria-label={`Delete Cloudflare account ${acct.label}`}
                      className="h-9 px-3 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-medium text-rose-300 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ml-auto"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Delete
                    </button>
                  </div>
                </article>
              </ScrollReveal>
            );
          })}
        </div>
      )}

      {/* Modal: Add / Edit Cloudflare Account */}
      {accountModalMode && (
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cf-account-modal-title"
        >
          <div className="w-full sm:max-w-md awd-surface rounded-t-2xl sm:rounded-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
              <h2 id="cf-account-modal-title" className="text-base font-semibold text-white">
                {accountModalMode === 'edit'
                  ? `Edit Cloudflare Account · ${editingAccount?.label}`
                  : 'Add Cloudflare Pool Account'}
              </h2>
              <button
                type="button"
                onClick={() => setAccountModalMode(null)}
                aria-label="Close account dialog"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleAccountSubmit} className="p-5 space-y-4">
              <p className="text-xs text-slate-400 leading-relaxed">
                Scoped Cloudflare API tokens are encrypted immediately with Web Crypto{' '}
                <strong className="text-slate-200">AES-256-GCM</strong> before storage in D1.
              </p>

              <div>
                <label htmlFor="cf-mgr-label" className="block text-xs font-medium text-slate-300 mb-1">
                  Account label
                </label>
                <input
                  id="cf-mgr-label"
                  required
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder={purpose === 'demo' ? 'Demo-Showcase-CF' : 'Pool-Alpha-01'}
                  className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label htmlFor="cf-mgr-email" className="block text-xs font-medium text-slate-300 mb-1">
                  Cloudflare email
                </label>
                <input
                  id="cf-mgr-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="cf-account@yourdomain.com"
                  className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label htmlFor="cf-mgr-id" className="block text-xs font-medium text-slate-300 mb-1">
                  Cloudflare Account ID
                </label>
                <input
                  id="cf-mgr-id"
                  required
                  value={cfId}
                  onChange={(e) => {
                    setCfId(e.target.value);
                    if (modalTestResult) setModalTestResult(null);
                  }}
                  placeholder="32-char Cloudflare account ID"
                  className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label htmlFor="cf-mgr-token" className="block text-xs font-medium text-slate-300 mb-1">
                  Scoped Cloudflare API token{' '}
                  {accountModalMode === 'edit' && (
                    <span className="text-slate-500 font-normal">(leave blank to keep saved token)</span>
                  )}
                </label>
                <input
                  id="cf-mgr-token"
                  type="password"
                  required={accountModalMode === 'add'}
                  value={apiToken}
                  onChange={(e) => {
                    setApiToken(e.target.value);
                    if (modalTestResult) setModalTestResult(null);
                  }}
                  placeholder={
                    accountModalMode === 'edit'
                      ? `Configured (${editingAccount?.token_hint ?? '••••••'})`
                      : 'Encrypted via AES-GCM'
                  }
                  className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {/* Dedicated Demo Account Toggle */}
              <div className="rounded-xl bg-[#06080f] border border-violet-500/25 p-3.5 space-y-1.5">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={purpose === 'demo'}
                    onChange={(e) => setPurpose(e.target.checked ? 'demo' : 'production')}
                    className="mt-0.5 h-4 w-4 rounded border-violet-400/40 bg-[#0B0E17] text-violet-600 focus:ring-violet-500"
                  />
                  <div className="space-y-0.5">
                    <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <FlaskConical className="h-3.5 w-3.5 text-violet-400" aria-hidden="true" />
                      Use as Dedicated Demo Account
                    </span>
                    <span className="block text-[11px] text-slate-400 leading-relaxed">
                      Excludes this account from regular buyer Best-Fit orders and dedicates it to 1-click{' '}
                      <strong className="text-slate-200">Deploy / Refresh Live Demo</strong> previews.
                    </span>
                  </div>
                </label>
              </div>

              <div>
                <label htmlFor="cf-mgr-notes" className="block text-xs font-medium text-slate-300 mb-1">
                  Notes (optional)
                </label>
                <input
                  id="cf-mgr-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional internal note"
                  className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {/* Inline Test Connection Button + Live Badge inside Modal */}
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  disabled={modalTestBusy}
                  onClick={() => void handleModalTestConnection()}
                  className="w-full h-9 px-3 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/35 text-xs font-medium text-indigo-200 inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
                >
                  {modalTestBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <PlugZap className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {modalTestBusy ? 'Testing Cloudflare API…' : 'Test Connection'}
                </button>

                {modalTestResult && (
                  <div
                    role="status"
                    className={`rounded-xl px-3 py-2 border text-xs flex items-start gap-2 ${
                      modalTestResult.ok
                        ? 'bg-emerald-950/55 border-emerald-500/35 text-emerald-200'
                        : 'bg-rose-950/60 border-rose-500/35 text-rose-200'
                    }`}
                  >
                    {modalTestResult.ok ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                    ) : (
                      <XCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                    )}
                    <div className="min-w-0">
                      {modalTestResult.ok ? (
                        <>
                          <span className="font-semibold text-emerald-300">Connected</span>
                          {modalTestResult.account_name ? ` · ${modalTestResult.account_name}` : ''}
                        </>
                      ) : (
                        <>
                          <span className="font-semibold text-rose-300">Failed</span>
                          {' · '}
                          {modalTestResult.error ?? 'Cloudflare rejected these credentials.'}
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {formError && (
                <p role="alert" className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/30 rounded-lg px-3 py-2">
                  {formError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAccountModalMode(null)}
                  className="h-10 px-4 rounded-lg border border-white/[0.12] text-xs font-medium text-slate-300 hover:bg-white/[0.06]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={formBusy}
                  className="awd-btn-primary h-10 px-4 rounded-lg disabled:opacity-60 text-xs font-medium text-white inline-flex items-center gap-1.5"
                >
                  {formBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  {formBusy
                    ? 'Saving…'
                    : accountModalMode === 'edit'
                      ? 'Save Changes'
                      : 'Encrypt & Add Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Rotate API Token */}
      {rotatingAccount && (
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cf-rotate-modal-title"
        >
          <div className="w-full sm:max-w-md awd-surface rounded-t-2xl sm:rounded-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
              <h2 id="cf-rotate-modal-title" className="text-base font-semibold text-white">
                Rotate token · {rotatingAccount.label}
              </h2>
              <button
                type="button"
                onClick={() => setRotatingAccount(null)}
                aria-label="Close rotate token dialog"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleRotateSubmit} className="p-5 space-y-4">
              <p className="text-xs text-slate-400 leading-relaxed">
                Generates a fresh 96-bit AES-GCM IV and replaces <span className="font-mono text-slate-200">{rotatingAccount.token_hint}</span> without interrupting live Workers.
              </p>
              <div>
                <label htmlFor="cf-rotate-token" className="block text-xs font-medium text-slate-300 mb-1">
                  New scoped Cloudflare API token
                </label>
                <input
                  id="cf-rotate-token"
                  type="password"
                  required
                  value={newToken}
                  onChange={(e) => setNewToken(e.target.value)}
                  placeholder="Paste replacement Cloudflare API token"
                  className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              {rotateError && (
                <p role="alert" className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/30 rounded-lg px-3 py-2">
                  {rotateError}
                </p>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRotatingAccount(null)}
                  className="h-10 px-4 rounded-lg border border-white/[0.12] text-xs font-medium text-slate-300 hover:bg-white/[0.06]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={rotateBusy}
                  className="awd-btn-primary h-10 px-4 rounded-lg disabled:opacity-60 text-xs font-medium text-white"
                >
                  {rotateBusy ? 'Re-encrypting…' : 'Save Encrypted Token'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Delete Cloudflare Pool Account Confirmation */}
      {deletingAccount && (
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cf-delete-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleteBusy) setDeletingAccount(null);
          }}
        >
          <div className="w-full sm:max-w-md awd-surface rounded-t-2xl sm:rounded-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
              <div>
                <h2 id="cf-delete-modal-title" className="text-base font-semibold text-white">
                  Delete Pool Account?
                </h2>
                <p className="text-xs text-slate-400 mt-0.5 font-mono">
                  {deletingAccount.label} · {deletingAccount.cf_email}
                </p>
              </div>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => setDeletingAccount(null)}
                aria-label="Close delete account dialog"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {deletingMappedSites.length > 0 ? (
                <div className="rounded-xl bg-amber-950/45 border border-amber-500/35 p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-start gap-2 text-amber-200 font-semibold">
                    <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      Safety Warning: {deletingMappedSites.length} active deployment
                      {deletingMappedSites.length === 1 ? ' is' : 's are'} mapped to this account.
                    </span>
                  </div>
                  <ul className="space-y-1 pl-6 list-disc text-amber-100/90 font-mono text-[11px]">
                    {deletingMappedSites.slice(0, 5).map((site) => (
                      <li key={site.id} className="truncate">
                        {site.domain} ({site.status})
                      </li>
                    ))}
                    {deletingMappedSites.length > 5 && (
                      <li>+{deletingMappedSites.length - 5} more deployments</li>
                    )}
                  </ul>
                  <label className="flex items-start gap-2 pt-1 text-amber-100 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={forceDeleteConfirmed}
                      onChange={(e) => {
                        setForceDeleteConfirmed(e.target.checked);
                        if (deleteError) setDeleteError(null);
                      }}
                      className="mt-0.5 h-4 w-4 rounded border-amber-400/40 bg-[#06080f] text-rose-600 focus:ring-rose-500"
                    />
                    <span>
                      Force-remove <strong className="text-white">{deletingAccount.label}</strong> and detach these {deletingMappedSites.length} mapped deployment{deletingMappedSites.length === 1 ? '' : 's'}.
                    </span>
                  </label>
                </div>
              ) : (
                <p className="text-xs text-slate-300 leading-relaxed">
                  No active deployments are mapped to <strong className="text-white">{deletingAccount.label}</strong>. Removing it will permanently delete its encrypted API token and pool entry from the database.
                </p>
              )}

              {deleteError && (
                <p role="alert" className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/30 rounded-lg px-3 py-2">
                  {deleteError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={deleteBusy}
                  onClick={() => setDeletingAccount(null)}
                  className="h-10 px-4 rounded-lg border border-white/[0.12] text-xs font-medium text-slate-300 hover:bg-white/[0.06]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleteBusy || (deletingMappedSites.length > 0 && !forceDeleteConfirmed)}
                  onClick={handleConfirmDeleteAccount}
                  className="h-10 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {deleteBusy
                    ? 'Removing…'
                    : deletingMappedSites.length > 0
                      ? 'Force Remove Account'
                      : 'Delete Account'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
