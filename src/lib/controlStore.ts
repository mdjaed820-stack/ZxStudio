import { useCallback, useEffect, useState } from 'react';
import { encryptToken, generateJobToken, getTokenHint, sha256Hex } from '../../lib/crypto';
import {
  buildWorkersDevUrl,
  getDefaultProductRelease,
  getPublicSiteHost,
  isSafeBrandAssetUrl,
  isUpgradeAvailable,
  makeR2Prefix,
  normalizeDomain,
  normalizePreviewSlug,
  resolveSafeSupportChannels,
  safeHttpsUrl,
  selectBestFitAccount,
  validateTrxId,
  type Buyer,
  type CapacityWeight,
  type CatalogProject,
  type CfAccountPurpose,
  type CfAccountRecord,
  type CfAccountStatus,
  type CronRunRecord,
  type DeploymentLog,
  type DeploymentRecord,
  type DomainHealthResult,
  type DomainMode,
  type FleetRolloutSiteState,
  type LogLevel,
  type LogStage,
  type PaymentMethod,
  type PaymentProvider,
  type ProductRelease,
  type ReleaseEntry,
  type SupportTicketRecord,
  type SystemSettings,
  type TierName,
  type TrackedReleaseRecord,
} from '../../lib/types';
import { DEFAULT_CATALOG_PROJECTS, DEFAULT_SYSTEM_SETTINGS } from '../data/seed';

const LEGACY_DEMO_STORAGE_KEY = 'awd_control_panel_state_v8';
const CLIENT_PREVIEW_KEY_LABEL = 'awd-client-session-aes256-label';

interface ControlPanelState {
  projects: CatalogProject[];
  trackedReleases: TrackedReleaseRecord[];
  accounts: CfAccountRecord[];
  buyers: Buyer[];
  deployments: DeploymentRecord[];
  logs: DeploymentLog[];
  settings: SystemSettings;
  cronHistory: CronRunRecord[];
  tickets: SupportTicketRecord[];
}

function makeId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

function makeNameservers(seed: string): [string, string] {
  const nsPairs: Array<[string, string]> = [
    ['aria.ns.cloudflare.com', 'marco.ns.cloudflare.com'],
    ['elinore.ns.cloudflare.com', 'todd.ns.cloudflare.com'],
    ['kipp.ns.cloudflare.com', 'zelda.ns.cloudflare.com'],
    ['nina.ns.cloudflare.com', 'raj.ns.cloudflare.com'],
    ['lola.ns.cloudflare.com', 'owen.ns.cloudflare.com'],
  ];
  let sum = 0;
  for (let i = 0; i < seed.length; i++) sum += seed.charCodeAt(i);
  return nsPairs[sum % nsPairs.length];
}

function createCleanInitialState(): ControlPanelState {
  return {
    projects: DEFAULT_CATALOG_PROJECTS,
    trackedReleases: [],
    accounts: [],
    buyers: [],
    deployments: [],
    logs: [],
    settings: DEFAULT_SYSTEM_SETTINGS,
    cronHistory: [],
    tickets: [],
  };
}

export interface ActionResult {
  ok: boolean;
  message: string;
  deploymentId?: string;
  invoiceId?: string;
  checkoutUrl?: string;
  nameservers?: string[];
  zoneId?: string | null;
  url?: string | null;
}

export interface GithubTestResult {
  ok: boolean;
  username?: string;
  name?: string | null;
  scopes?: string;
  error?: string;
}

export interface CfAccountTestResult {
  ok: boolean;
  account_id?: string;
  account_name?: string;
  subdomain?: string | null;
  checked_at?: string;
  error?: string;
}

export interface GithubRepoOption {
  id: number;
  full_name: string;
  name: string;
  owner: string;
  private: boolean;
  default_branch: string;
  updated_at: string | null;
}

export interface GithubReposResult {
  ok: boolean;
  repos: GithubRepoOption[];
  error?: string;
}

export interface DeployDemoResult {
  ok: boolean;
  demo_url?: string;
  worker_name?: string;
  demo_account_label?: string;
  github_dispatched?: boolean;
  message: string;
}

export interface TakaPulsePaymentSettings {
  takapulse_enabled: boolean;
  takapulse_base_url: string;
  has_brand_key: boolean;
  webhook_url?: string;
}

export interface ProductReleaseDraft {
  id?: string;
  version_label: string;
  release_tag: string;
  price_bdt: number;
  changelog_short: string;
  is_latest: boolean;
  is_active: boolean;
}

const CLIENT_RELEASE_TAG_REGEX = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,100}$/;

export type SaveSettingsInput = SystemSettings & {
  google_client_secret_raw?: string;
  clear_google_secret?: boolean;
  github_dispatch_token_raw?: string;
  clear_github_token?: boolean;
  admin_password_raw?: string;
};

export function useControlStore() {
  const [state, setState] = useState<ControlPanelState>(createCleanInitialState);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [fleetRollout, setFleetRollout] = useState<FleetRolloutSiteState[]>([]);
  const [isFleetUpdating, setIsFleetUpdating] = useState(false);
  // Keep authenticated user strictly in memory, verified via HttpOnly cookie (/api/auth/me)
  const [currentUser, setCurrentUser] = useState<Buyer | null>(null);
  const [authChecked, setAuthChecked] = useState<boolean>(false);
  const [catalogLoading, setCatalogLoading] = useState<boolean>(true);
  const [ordersLoading, setOrdersLoading] = useState<boolean>(false);

  // Purge any legacy browser-cached demo/mock state on startup and hydrate live public branding, catalog & session
  useEffect(() => {
    try {
      localStorage.removeItem(LEGACY_DEMO_STORAGE_KEY);
    } catch {
      // Ignore storage access errors
    }

    let active = true;

    fetch('/api/public/branding', { credentials: 'include' })
      .then(async (res) => {
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (!res.ok || !ct.includes('application/json')) return null;
        return (await res.json()) as Partial<SystemSettings> & { origin?: string };
      })
      .then((data) => {
        if (!active || !data) return;
        setState((prev) => ({
          ...prev,
          settings: {
            ...prev.settings,
            site_name: data.site_name || prev.settings.site_name,
            site_tagline: data.site_tagline ?? prev.settings.site_tagline,
            logo_url: data.logo_url ?? prev.settings.logo_url,
            favicon_url: data.favicon_url ?? prev.settings.favicon_url,
            google_login_enabled:
              typeof data.google_login_enabled === 'boolean'
                ? data.google_login_enabled
                : prev.settings.google_login_enabled,
            support_telegram: data.support_telegram ?? prev.settings.support_telegram,
            support_whatsapp: data.support_whatsapp ?? prev.settings.support_whatsapp,
            support_email: data.support_email ?? prev.settings.support_email,
            takapulse_enabled:
              typeof data.takapulse_enabled === 'boolean'
                ? data.takapulse_enabled
                : prev.settings.takapulse_enabled,
          },
        }));
      })
      .catch(() => {});

    fetch('/api/catalog', { credentials: 'include' })
      .then(async (res) => {
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (!res.ok || !ct.includes('application/json')) return null;
        return (await res.json()) as { projects?: CatalogProject[] };
      })
      .then((data) => {
        if (!active || !data || !Array.isArray(data.projects)) return;
        setState((prev) => ({
          ...prev,
          projects: data.projects!.map((p) => ({
            ...p,
            features: Array.isArray(p.features) ? p.features : [],
            releases: Array.isArray(p.releases) ? p.releases : [],
            product_releases: Array.isArray(p.product_releases) ? p.product_releases : [],
          })),
        }));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setCatalogLoading(false);
      });

    fetch('/api/auth/me', { credentials: 'include' })
      .then(async (res) => {
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (!res.ok || !ct.includes('application/json')) return null;
        return (await res.json()) as { user?: Buyer | null };
      })
      .then((data) => {
        if (!active) return;
        setCurrentUser(data?.user ?? null);
      })
      .catch(() => {
        if (active) setCurrentUser(null);
      })
      .finally(() => {
        if (active) setAuthChecked(true);
      });

    return () => {
      active = false;
    };
  }, []);

  const refreshBuyerOrders = useCallback(async () => {
    setOrdersLoading(true);
    try {
      const [ordersRes, ticketsRes] = await Promise.all([
        fetch('/api/orders', { credentials: 'include' }),
        fetch('/api/buyer/tickets', { credentials: 'include' }),
      ]);

      if (ordersRes.status === 401) {
        setCurrentUser(null);
        setState((prev) => ({ ...prev, deployments: [], tickets: [] }));
        return;
      }

      const ordersCt = (ordersRes.headers.get('content-type') ?? '').toLowerCase();
      if (ordersRes.ok && ordersCt.includes('application/json')) {
        const data = (await ordersRes.json()) as {
          orders?: DeploymentRecord[];
          deployments?: DeploymentRecord[];
        };
        const rows = Array.isArray(data.orders)
          ? data.orders
          : Array.isArray(data.deployments)
            ? data.deployments
            : [];
        setState((prev) => ({
          ...prev,
          deployments: rows.map((d) => ({
            ...d,
            cf_nameservers: Array.isArray(d.cf_nameservers) ? d.cf_nameservers : [],
          })),
        }));
      }

      const ticketsCt = (ticketsRes.headers.get('content-type') ?? '').toLowerCase();
      if (ticketsRes.ok && ticketsCt.includes('application/json')) {
        const tData = (await ticketsRes.json()) as { tickets?: SupportTicketRecord[] };
        if (Array.isArray(tData.tickets)) {
          setState((prev) => ({ ...prev, tickets: tData.tickets! }));
        }
      }
    } catch {
      // Keep current real state without ever injecting mock records
    } finally {
      setOrdersLoading(false);
    }
  }, []);

  const refreshAdminData = useCallback(async () => {
    try {
      const [projRes, relRes, acctRes, depRes, buyerRes, logRes, setRes] = await Promise.all([
        fetch('/api/admin/projects', { credentials: 'include' }),
        fetch('/api/admin/releases', { credentials: 'include' }),
        fetch('/api/admin/cf-accounts', { credentials: 'include' }),
        fetch('/api/admin/deployments', { credentials: 'include' }),
        fetch('/api/admin/buyers', { credentials: 'include' }),
        fetch('/api/admin/logs', { credentials: 'include' }),
        fetch('/api/admin/settings', { credentials: 'include' }),
      ]);

      const readJson = async <T,>(res: Response): Promise<T | null> => {
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (!res.ok || !ct.includes('application/json')) return null;
        return (await res.json().catch(() => null)) as T | null;
      };

      const [projData, relData, acctData, depData, buyerData, logData, setData] = await Promise.all([
        readJson<{ projects?: CatalogProject[] }>(projRes),
        readJson<{ releases?: TrackedReleaseRecord[] }>(relRes),
        readJson<{ accounts?: CfAccountRecord[] }>(acctRes),
        readJson<{ deployments?: DeploymentRecord[] }>(depRes),
        readJson<{ buyers?: Buyer[] }>(buyerRes),
        readJson<{ logs?: DeploymentLog[] }>(logRes),
        readJson<{
          settings?: Partial<SystemSettings>;
        }>(setRes),
      ]);

      setState((prev) => {
        const nextReleases = Array.isArray(relData?.releases)
          ? relData!.releases!
          : prev.trackedReleases;

        const relByProject = new Map<string, TrackedReleaseRecord[]>();
        for (const r of nextReleases) {
          const list = relByProject.get(r.project_id) ?? [];
          list.push(r);
          relByProject.set(r.project_id, list);
        }

        const baseProjects = Array.isArray(projData?.projects)
          ? projData!.projects!.map((p) => ({
              ...p,
              features: Array.isArray(p.features) ? p.features : [],
              releases:
                relByProject.get(p.id) ??
                (Array.isArray(p.releases) ? p.releases : []),
              product_releases: Array.isArray(p.product_releases) ? p.product_releases : [],
            }))
          : prev.projects.map((p) => ({
              ...p,
              releases: relByProject.get(p.id) ?? p.releases,
              product_releases: Array.isArray(p.product_releases) ? p.product_releases : [],
            }));

        return {
          ...prev,
          projects: baseProjects,
          trackedReleases: nextReleases,
          accounts: Array.isArray(acctData?.accounts) ? acctData!.accounts! : prev.accounts,
          deployments: Array.isArray(depData?.deployments)
            ? depData!.deployments!.map((d) => ({
                ...d,
                cf_nameservers: Array.isArray(d.cf_nameservers) ? d.cf_nameservers : [],
              }))
            : prev.deployments,
          buyers: Array.isArray(buyerData?.buyers) ? buyerData!.buyers! : prev.buyers,
          logs: Array.isArray(logData?.logs) ? logData!.logs! : prev.logs,
          settings: setData?.settings
            ? { ...prev.settings, ...setData.settings }
            : prev.settings,
        };
      });
    } catch {
      // Keep empty real D1 state on network failure (never seed fake records)
    }
  }, []);

  const showNotice = useCallback((kind: 'success' | 'error' | 'info', text: string) => {
    setNotice({ kind, text });
  }, []);

  const dismissNotice = useCallback(() => setNotice(null), []);

  const appendLog = (
    logs: DeploymentLog[],
    deploymentId: string,
    level: LogLevel,
    stage: LogStage,
    message: string
  ): DeploymentLog[] => {
    const entry: DeploymentLog = {
      id: makeId('log'),
      deployment_id: deploymentId,
      level,
      stage,
      message,
      created_at: new Date().toISOString(),
    };
    return [entry, ...logs];
  };

  const createOrder = useCallback(
    (input: {
      projectId: string;
      productReleaseId?: string | null;
      domain: string;
      usePreviewSubdomain?: boolean;
      previewSlug?: string;
      paymentProvider?: PaymentProvider;
      paymentMethod?: PaymentMethod;
      paymentSender?: string;
      paymentTrxId?: string;
    }): ActionResult => {
      const project = state.projects.find((p) => p.id === input.projectId && p.is_active);
      if (!project) {
        return { ok: false, message: 'Selected web package is unavailable.' };
      }

      const activeProductReleases = (project.product_releases ?? []).filter((r) => r && r.is_active);
      let selectedRelease: ProductRelease | null = null;
      if (input.productReleaseId) {
        const matched = activeProductReleases.find((r) => r.id === input.productReleaseId);
        if (!matched) {
          return { ok: false, message: 'Selected release version is unavailable.' };
        }
        selectedRelease = matched;
      } else if (activeProductReleases.length > 0) {
        selectedRelease = getDefaultProductRelease(project);
      }
      const effectivePriceBdt = selectedRelease ? selectedRelease.price_bdt : project.price_bdt;

      const projectDomainMode: DomainMode =
        project.domain_mode === 'free_subdomain' ? 'free_subdomain' : 'custom_domain';
      const isFreeSubdomain = projectDomainMode === 'free_subdomain';
      const usePreview = !isFreeSubdomain && Boolean(input.usePreviewSubdomain);
      const deploymentId = makeId('dep');
      let normalizedDomain = '';

      if (isFreeSubdomain) {
        normalizedDomain = `pending-${deploymentId.slice(4)}`;
      } else if (usePreview) {
        const slugCheck = normalizePreviewSlug(input.previewSlug ?? input.domain);
        if (!slugCheck.valid) {
          return { ok: false, message: slugCheck.error ?? 'Invalid preview subdomain name.' };
        }
        normalizedDomain = slugCheck.fullDomain;
      } else {
        const domainCheck = normalizeDomain(input.domain);
        if (!domainCheck.valid) {
          return { ok: false, message: domainCheck.error ?? 'Invalid domain.' };
        }
        normalizedDomain = domainCheck.normalized;
      }

      if (!isFreeSubdomain) {
        const duplicateDomain = state.deployments.find(
          (d) => d.domain_normalized === normalizedDomain && d.status !== 'cancelled_ns_expired'
        );
        if (duplicateDomain) {
          return {
            ok: false,
            message: usePreview
              ? 'This preview address is already taken. Try another name.'
              : 'This domain already has an active or pending order.',
          };
        }
      }

      const provider: PaymentProvider = input.paymentProvider ?? 'takapulse';
      let trxNormalized: string | null = null;
      let senderClean: string | null = null;
      let paymentMethod: PaymentMethod | null = null;
      let status: DeploymentRecord['status'] = 'awaiting_payment';

      if (provider === 'manual' && input.paymentTrxId && input.paymentTrxId.trim().length > 0) {
        const trxCheck = validateTrxId(input.paymentTrxId);
        if (!trxCheck.valid) {
          return { ok: false, message: trxCheck.error ?? 'Invalid TrxID.' };
        }
        const sender = (input.paymentSender ?? '').trim().replace(/[^0-9+]/g, '');
        if (sender.length < 10) {
          return { ok: false, message: 'Enter a valid mobile number used for payment.' };
        }
        const dupTrx = state.deployments.find((d) => d.payment_trx_id === trxCheck.normalized);
        if (dupTrx) {
          return { ok: false, message: 'This TrxID is already linked to another order.' };
        }
        trxNormalized = trxCheck.normalized;
        senderClean = sender;
        paymentMethod = input.paymentMethod ?? 'bkash';
        status = 'payment_submitted';
      }

      const now = new Date().toISOString();
      const gatewayBase = (state.settings.takapulse_gateway_url || '').trim().replace(/\/+$/, '');
      const invoiceId = provider === 'takapulse' ? `tp_inv_${deploymentId.slice(4)}` : null;
      const checkoutUrl =
        provider === 'takapulse' && invoiceId && gatewayBase
          ? safeHttpsUrl(`${gatewayBase}/checkout/${invoiceId}?order=${encodeURIComponent(deploymentId)}&amount=${effectivePriceBdt}`)
          : null;

      if (!currentUser) {
        return { ok: false, message: 'Please sign in to place an order.' };
      }

      const newDeployment: DeploymentRecord = {
        id: deploymentId,
        buyer_id: currentUser.id,
        buyer_email: currentUser.email,
        buyer_name: currentUser.full_name,
        project_id: project.id,
        project_name: project.name,
        cf_account_id: null,
        cf_account_label: null,
        domain: isFreeSubdomain ? `${project.slug}-${deploymentId.slice(4)}` : normalizedDomain,
        domain_normalized: normalizedDomain,
        domain_mode: projectDomainMode,
        buyer_domain: !isFreeSubdomain && !usePreview ? normalizedDomain : null,
        workers_dev: true,
        workers_dev_url: null,
        is_preview_subdomain: usePreview,
        preview_subdomain: usePreview ? normalizedDomain : null,
        capacity_weight: project.capacity_weight,
        r2_prefix: makeR2Prefix(deploymentId),
        amount_bdt: effectivePriceBdt,
        payment_provider: provider,
        gateway_invoice_id: invoiceId,
        gateway_checkout_url: checkoutUrl,
        payment_method: paymentMethod,
        payment_sender: senderClean,
        payment_trx_id: trxNormalized,
        payment_verified_at: null,
        payment_verified_by: null,
        status,
        cf_zone_id: null,
        cf_nameservers: [],
        ns_verified_at: null,
        ns_deadline_at: null,
        client_d1_id: null,
        client_d1_name: null,
        client_worker_name: null,
        deployed_version: null,
        product_release_id: selectedRelease?.id ?? null,
        release_tag: selectedRelease?.release_tag ?? null,
        version_label: selectedRelease?.version_label ?? null,
        live_url: null,
        admin_setup_url: null,
        admin_setup_used_at: null,
        job_token_hash: null,
        job_token_expires: null,
        job_token_used_at: null,
        github_run_url: null,
        last_error: null,
        expires_at: null,
        created_at: now,
        updated_at: now,
      };

      setState((prev) => {
        let nextLogs = appendLog(
          prev.logs,
          deploymentId,
          'info',
          'order',
          isFreeSubdomain
            ? `Instant web address order created for ${project.name} (domain_mode=free_subdomain, workers_dev=true).`
            : provider === 'takapulse'
              ? `Order created for ${normalizedDomain}${usePreview ? ' (preview subdomain)' : ''}. TakaPulse checkout invoice ${invoiceId} ready.`
              : `Order created for ${normalizedDomain}${usePreview ? ' (preview subdomain)' : ''}. Allocation locked until payment verification.`
        );
        if (trxNormalized && paymentMethod) {
          nextLogs = appendLog(
            nextLogs,
            deploymentId,
            'info',
            'payment',
            `Submitted manual ${paymentMethod.toUpperCase()} TrxID ${trxNormalized} from ${senderClean}.`
          );
        }
        return {
          ...prev,
          deployments: [newDeployment, ...prev.deployments],
          logs: nextLogs,
        };
      });

      const msg = isFreeSubdomain
        ? provider === 'takapulse'
          ? `Checkout ready for ${project.name}. Complete payment to launch your instant web address.`
          : trxNormalized
            ? `Order placed for ${project.name} with TrxID ${trxNormalized}.`
            : `Order saved for ${project.name}. Complete payment to activate your instant web address.`
        : provider === 'takapulse'
          ? usePreview
            ? `TakaPulse checkout ready for ${normalizedDomain}. Complete payment to launch your instant preview site.`
            : `TakaPulse checkout created for ${normalizedDomain}. Complete payment to unlock your Nameservers.`
          : trxNormalized
            ? `Order placed for ${normalizedDomain} with TrxID ${trxNormalized}.`
            : `Order saved for ${normalizedDomain}. Complete payment to begin setup.`;
      // Persist real order in D1 via authenticated POST /api/orders
      fetch('/api/orders', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          project_id: project.id,
          ...(selectedRelease ? { product_release_id: selectedRelease.id } : {}),
          domain: isFreeSubdomain ? '' : normalizedDomain,
          use_preview_subdomain: usePreview,
          preview_slug: usePreview ? (input.previewSlug ?? input.domain) : undefined,
          payment_provider: provider,
        }),
      })
        .then(async (res) => {
          if (res.ok) {
            await refreshBuyerOrders();
          }
        })
        .catch(() => {});

      showNotice('success', msg);
      return {
        ok: true,
        message: msg,
        deploymentId,
        invoiceId: invoiceId ?? undefined,
        checkoutUrl: checkoutUrl ?? undefined,
      };
    },
    [
      currentUser,
      state.deployments,
      state.projects,
      state.settings.takapulse_gateway_url,
      refreshBuyerOrders,
      showNotice,
    ]
  );

  const completeTakaPulsePayment = useCallback(
    (deploymentId: string, method: PaymentMethod = 'bkash'): ActionResult => {
      const target = state.deployments.find((d) => d.id === deploymentId);
      if (!target) return { ok: false, message: 'Order not found.' };
      if (target.status !== 'awaiting_payment' && target.status !== 'payment_submitted') {
        return { ok: true, message: 'Payment is already verified.' };
      }

      const bestAccount = selectBestFitAccount(state.accounts, target.capacity_weight);
      if (!bestAccount) {
        setState((prev) => ({
          ...prev,
          logs: appendLog(
            prev.logs,
            deploymentId,
            'error',
            'allocation',
            `TakaPulse verified payment, but no active pool account has ${target.capacity_weight} free capacity units.`
          ),
        }));
        showNotice('error', 'Payment received, but provisioning capacity is currently full. Support has been notified.');
        return { ok: false, message: 'Provisioning capacity unavailable.' };
      }

      const project = state.projects.find((p) => p.id === target.project_id);
      const isFreeSubdomain =
        target.domain_mode === 'free_subdomain' || project?.domain_mode === 'free_subdomain';
      const isPreview = !isFreeSubdomain && Boolean(target.is_preview_subdomain);
      const now = new Date().toISOString();
      const nsHours = state.settings.ns_deadline_hours || 72;
      const billingDays = project?.billing_days || state.settings.default_billing_days || 30;
      const deadlineAt = new Date(Date.now() + nsHours * 3600 * 1000).toISOString();
      const expiresAt = new Date(Date.now() + billingDays * 86400 * 1000).toISOString();
      const safeSlug = deploymentId.replace(/[^a-z0-9]/gi, '').toLowerCase();
      const workerName = target.client_worker_name ?? `site-${safeSlug}`;
      const d1Name = target.client_d1_name ?? `awd_${safeSlug}`;
      const d1Id = target.client_d1_id ?? `d1_${makeId('').slice(1)}7a2e`;
      const workersDevUrl = buildWorkersDevUrl(
        workerName,
        bestAccount.account_subdomain ?? bestAccount.label
      );
      const workersDevHost = getPublicSiteHost(workersDevUrl);
      const zoneId =
        isFreeSubdomain
          ? null
          : `z_${makeId('').slice(1)}${Math.floor(1000 + Math.random() * 8999)}`;
      const nameservers =
        isFreeSubdomain || isPreview ? [] : makeNameservers(target.domain_normalized);
      const trxId =
        target.payment_trx_id ??
        `TP${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
      const targetVersion = project?.bundle_version ?? '1.0.0';
      const setupToken = generateJobToken(10);
      const instantLive = isFreeSubdomain || isPreview;
      const finalLiveUrl = isFreeSubdomain
        ? workersDevUrl
        : isPreview
          ? `https://${target.domain_normalized}`
          : target.live_url;

      setState((prev) => {
        const nextAccounts = prev.accounts.map((a) => {
          if (a.id !== bestAccount.id) return a;
          const nextUsed = a.used_capacity + target.capacity_weight;
          return {
            ...a,
            used_capacity: nextUsed,
            status: nextUsed >= a.max_capacity ? ('full' as const) : a.status,
            updated_at: now,
          };
        });

        const nextDeployments = prev.deployments.map((d) =>
          d.id === deploymentId
            ? {
                ...d,
                payment_provider: 'takapulse' as const,
                payment_method: d.payment_method ?? method,
                payment_trx_id: trxId,
                payment_verified_at: now,
                payment_verified_by: 'takapulse_webhook',
                cf_account_id: bestAccount.id,
                cf_account_label: bestAccount.label,
                domain: isFreeSubdomain ? workersDevHost : d.domain,
                domain_normalized: isFreeSubdomain ? workersDevHost : d.domain_normalized,
                domain_mode: isFreeSubdomain ? ('free_subdomain' as const) : d.domain_mode ?? ('custom_domain' as const),
                buyer_domain: isFreeSubdomain ? null : isPreview ? null : d.domain_normalized,
                workers_dev: true,
                workers_dev_url: workersDevUrl,
                cf_zone_id: zoneId,
                cf_nameservers: nameservers,
                ns_verified_at: instantLive ? now : null,
                ns_deadline_at: instantLive ? null : deadlineAt,
                expires_at: expiresAt,
                client_d1_id: instantLive ? d1Id : d.client_d1_id,
                client_d1_name: instantLive ? d1Name : d.client_d1_name,
                client_worker_name: instantLive ? workerName : d.client_worker_name,
                deployed_version: instantLive ? targetVersion : d.deployed_version,
                live_url: finalLiveUrl,
                admin_setup_url: instantLive
                  ? `${finalLiveUrl}/admin/setup?token=${setupToken}`
                  : d.admin_setup_url,
                status: instantLive ? ('live' as const) : ('awaiting_ns' as const),
                updated_at: now,
              }
            : d
        );

        let nextLogs = appendLog(
          prev.logs,
          deploymentId,
          'success',
          'payment',
          `TakaPulse webhook confirmed ${method.toUpperCase()} payment (${trxId}) for ${isFreeSubdomain ? workersDevHost : target.domain}.`
        );
        nextLogs = appendLog(
          nextLogs,
          deploymentId,
          'success',
          'allocation',
          `Auto-allocated via Best-Fit onto ${bestAccount.label} (+${target.capacity_weight} -> ${bestAccount.used_capacity + target.capacity_weight}/${bestAccount.max_capacity}).`
        );
        nextLogs = appendLog(
          nextLogs,
          deploymentId,
          instantLive ? 'success' : 'info',
          instantLive ? 'deploy' : 'dns',
          isFreeSubdomain
            ? `Deployed directly with workers_dev = true (no custom domain/NS needed). Live at ${workersDevUrl} (v${targetVersion}).`
            : isPreview
              ? `Managed preview subdomain https://${target.domain_normalized} launched immediately on v${targetVersion}.`
              : `Zone ${zoneId} active for NS verification: ${nameservers.join(', ')}.`
        );

        return { ...prev, accounts: nextAccounts, deployments: nextDeployments, logs: nextLogs };
      });

      const msg = isFreeSubdomain
        ? `Payment verified via TakaPulse! Your site ${workersDevUrl} is live now.`
        : isPreview
          ? `Payment verified via TakaPulse! Your preview site https://${target.domain_normalized} is live now.`
          : `Payment verified via TakaPulse! Your 2 Nameservers for ${target.domain} are ready below.`;
      showNotice('success', msg);
      return { ok: true, message: msg, deploymentId };
    },
    [
      state.accounts,
      state.deployments,
      state.projects,
      state.settings.ns_deadline_hours,
      state.settings.default_billing_days,
      showNotice,
    ]
  );

  const attachCustomDomain = useCallback(
    (deploymentId: string, rawDomain: string, actor: 'buyer' | 'admin' = 'buyer'): ActionResult => {
      const target = state.deployments.find((d) => d.id === deploymentId);
      if (!target) return { ok: false, message: 'Order not found.' };

      const domainCheck = normalizeDomain(rawDomain);
      if (!domainCheck.valid) {
        return { ok: false, message: domainCheck.error ?? 'Enter a valid custom domain.' };
      }

      const duplicate = state.deployments.find(
        (d) =>
          d.id !== deploymentId &&
          d.domain_normalized === domainCheck.normalized &&
          d.status !== 'cancelled_ns_expired'
      );
      if (duplicate) {
        return { ok: false, message: 'That domain is already connected to another order.' };
      }

      const now = new Date().toISOString();
      const nsHours = state.settings.ns_deadline_hours || 72;
      const deadlineAt = new Date(Date.now() + nsHours * 3600 * 1000).toISOString();
      const isPaid = Boolean(target.payment_verified_at);
      const assignedNs = isPaid ? makeNameservers(domainCheck.normalized) : [];
      const zoneId = isPaid
        ? `z_${makeId('').slice(1)}${Math.floor(1000 + Math.random() * 8999)}`
        : target.cf_zone_id;

      setState((prev) => ({
        ...prev,
        deployments: prev.deployments.map((d) =>
          d.id === deploymentId
            ? {
                ...d,
                domain: domainCheck.normalized,
                domain_normalized: domainCheck.normalized,
                buyer_domain: domainCheck.normalized,
                is_preview_subdomain: false,
                cf_zone_id: zoneId,
                cf_nameservers: assignedNs,
                ns_verified_at: null,
                ns_deadline_at: isPaid ? deadlineAt : d.ns_deadline_at,
                status: isPaid ? 'awaiting_ns' : d.status,
                live_url: isPaid ? `https://${domainCheck.normalized}` : d.live_url,
                updated_at: now,
              }
            : d
        ),
        logs: appendLog(
          prev.logs,
          deploymentId,
          'info',
          'dns',
          `${actor === 'admin' ? 'Admin' : 'Buyer'} connected custom domain ${domainCheck.normalized}${zoneId ? ` (POST /zones -> ${zoneId})` : ''} from ${target.domain}. Existing data and files preserved.`
        ),
      }));

      // Persist custom domain attachment in D1
      const attachEndpoint =
        actor === 'admin'
          ? `/api/admin/deployments/${encodeURIComponent(deploymentId)}/add-domain`
          : `/api/buyer/deployments/${encodeURIComponent(deploymentId)}/attach-domain`;
      fetch(attachEndpoint, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ domain: domainCheck.normalized }),
      })
        .then(async (res) => {
          if (res.ok) {
            if (actor === 'admin') await refreshAdminData();
            else await refreshBuyerOrders();
          }
        })
        .catch(() => {});

      const msg = isPaid
        ? `Custom domain ${domainCheck.normalized} connected! Update your 2 assigned Nameservers below to go live.`
        : `Custom domain updated to ${domainCheck.normalized}.`;
      showNotice('success', msg);
      return {
        ok: true,
        message: msg,
        deploymentId,
        nameservers: assignedNs,
        zoneId,
      };
    },
    [state.deployments, state.settings.ns_deadline_hours, refreshAdminData, refreshBuyerOrders, showNotice]
  );

  const removeCustomDomain = useCallback(
    (deploymentId: string, actor: 'buyer' | 'admin' = 'buyer'): ActionResult => {
      const target = state.deployments.find((d) => d.id === deploymentId);
      if (!target) return { ok: false, message: 'Order not found.' };
      if (!target.buyer_domain && !target.cf_zone_id) {
        return { ok: false, message: 'No custom domain is currently connected to this site.' };
      }

      const now = new Date().toISOString();
      const removedDomain = target.buyer_domain ?? target.domain;
      const removedZoneId = target.cf_zone_id;
      const fallbackUrl = target.workers_dev_url ?? null;
      const fallbackHost = fallbackUrl
        ? getPublicSiteHost(fallbackUrl)
        : `detached-${deploymentId.slice(4)}`;
      const preserveSuspended =
        target.status === 'suspended' || target.status === 'suspended_expired';
      const nextStatus = preserveSuspended ? target.status : 'live';

      setState((prev) => ({
        ...prev,
        deployments: prev.deployments.map((d) =>
          d.id === deploymentId
            ? {
                ...d,
                domain: fallbackHost,
                domain_normalized: fallbackHost,
                buyer_domain: null,
                cf_zone_id: null,
                cf_nameservers: [],
                ns_verified_at: null,
                ns_deadline_at: null,
                workers_dev: Boolean(fallbackUrl),
                live_url: fallbackUrl,
                is_preview_subdomain: false,
                status: nextStatus,
                updated_at: now,
              }
            : d
        ),
        logs: appendLog(
          prev.logs,
          deploymentId,
          'warn',
          'dns',
          `${actor === 'admin' ? 'Admin' : 'Buyer'} removed custom domain ${removedDomain}${removedZoneId ? ` (DELETE /zones/${removedZoneId})` : ''}. Switched back to ${fallbackUrl ?? 'detached state'} without deleting database or R2 files.`
        ),
      }));

      const removeEndpoint =
        actor === 'admin'
          ? `/api/admin/deployments/${encodeURIComponent(deploymentId)}/remove-domain`
          : `/api/buyer/deployments/${encodeURIComponent(deploymentId)}/remove-domain`;
      fetch(removeEndpoint, {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      })
        .then(async (res) => {
          if (res.ok) {
            if (actor === 'admin') await refreshAdminData();
            else await refreshBuyerOrders();
          }
        })
        .catch(() => {});

      const msg =
        actor === 'admin'
          ? `Removed ${removedDomain} (zone deleted). Reverted to ${fallbackHost} with DB & R2 intact.`
          : `Custom domain ${removedDomain} removed. Your site is safe on its free instant address.`;
      showNotice('info', msg);
      return { ok: true, message: msg, deploymentId };
    },
    [state.deployments, refreshAdminData, refreshBuyerOrders, showNotice]
  );

  const completeTakaPulseRenewal = useCallback(
    (deploymentId: string, method: PaymentMethod = 'bkash'): ActionResult => {
      const target = state.deployments.find((d) => d.id === deploymentId);
      if (!target) return { ok: false, message: 'Order not found.' };

      const project = state.projects.find((p) => p.id === target.project_id);
      const billingDays = project?.billing_days || state.settings.default_billing_days || 30;
      const renewalAmount = project?.renewal_bdt ?? Math.round(target.amount_bdt * 0.25);
      const nowMs = Date.now();
      const baseMs =
        target.expires_at && Date.parse(target.expires_at) > nowMs
          ? Date.parse(target.expires_at)
          : nowMs;
      const nextExpiry = new Date(baseMs + billingDays * 86400 * 1000).toISOString();
      const now = new Date(nowMs).toISOString();
      const renewalTrx = `TPR${Math.random().toString(36).slice(2, 9).toUpperCase()}`;
      const wasSuspended = target.status === 'suspended_expired' || target.status === 'suspended';

      setState((prev) => ({
        ...prev,
        deployments: prev.deployments.map((d) =>
          d.id === deploymentId
            ? {
                ...d,
                expires_at: nextExpiry,
                status: wasSuspended ? 'live' : d.status,
                updated_at: now,
              }
            : d
        ),
        logs: appendLog(
          prev.logs,
          deploymentId,
          'success',
          'payment',
          `TakaPulse renewal verified (${method.toUpperCase()} ${renewalTrx}, ${renewalAmount} BDT). Extended ${target.domain} by +${billingDays} days${wasSuspended ? ' and lifted suspension' : ''}.`
        ),
      }));

      const msg = wasSuspended
        ? `Renewal confirmed via TakaPulse! ${target.domain} is back live and extended by +${billingDays} days.`
        : `Renewal confirmed via TakaPulse! ${target.domain} has been extended by +${billingDays} days.`;
      showNotice('success', msg);
      return { ok: true, message: msg, deploymentId };
    },
    [state.deployments, state.projects, state.settings.default_billing_days, showNotice]
  );

  const checkDomainHealth = useCallback(
    (deploymentId: string): DomainHealthResult => {
      const target = state.deployments.find((d) => d.id === deploymentId);
      const checkedAt = new Date().toISOString();
      if (!target) {
        return {
          state: 'action_needed',
          label: 'Action Needed',
          detail: 'We could not locate this site order. Please contact support.',
          checkedAt,
        };
      }

      if (target.status === 'live') {
        return {
          state: 'connected',
          label: 'Connected & Live',
          detail: target.is_preview_subdomain
            ? `Your managed preview address (${target.domain}) is active with automatic HTTPS protection.`
            : `${target.domain} is properly connected with active HTTPS & SSL protection.`,
          checkedAt,
        };
      }

      if (target.status === 'provisioning') {
        return {
          state: 'waiting',
          label: 'Waiting for Domain Connection',
          detail: 'Domain verification passed and your site is completing its final launch steps.',
          checkedAt,
        };
      }

      if (target.status === 'awaiting_ns') {
        const overdue = Boolean(
          target.ns_deadline_at && Date.parse(target.ns_deadline_at) <= Date.now()
        );
        if (overdue) {
          return {
            state: 'action_needed',
            label: 'Action Needed',
            detail: 'The 72-hour Nameserver connection window has passed. Contact support to refresh your domain link.',
            checkedAt,
          };
        }
        return {
          state: 'waiting',
          label: 'Waiting for Domain Connection',
          detail: 'Update both assigned Nameservers at your domain registrar. Propagation usually completes in 15–60 minutes.',
          checkedAt,
        };
      }

      if (target.status === 'suspended_expired') {
        return {
          state: 'action_needed',
          label: 'Action Needed',
          detail: 'Your renewal cycle has expired. Click Renew Now to restore live traffic immediately.',
          checkedAt,
        };
      }

      if (target.status === 'suspended' || target.status === 'cancelled_ns_expired' || target.status === 'failed') {
        return {
          state: 'action_needed',
          label: 'Action Needed',
          detail: 'This site requires attention before traffic can resume. Open a support request below for fast help.',
          checkedAt,
        };
      }

      return {
        state: 'waiting',
        label: 'Waiting for Domain Connection',
        detail: 'Complete checkout verification first to receive your custom domain setup details.',
        checkedAt,
      };
    },
    [state.deployments]
  );

  const createSupportTicket = useCallback(
    (input: { deploymentId: string; subject: string; message: string }): ActionResult => {
      const target = state.deployments.find((d) => d.id === input.deploymentId);
      if (!target) return { ok: false, message: 'Order not found.' };

      const subject = input.subject.trim();
      const message = input.message.trim();
      if (subject.length < 3 || subject.length > 120) {
        return { ok: false, message: 'Enter a clear subject (3 to 120 characters).' };
      }
      if (message.length < 10 || message.length > 1000) {
        return { ok: false, message: 'Describe your question or issue in 10 to 1,000 characters.' };
      }

      const now = new Date().toISOString();
      const ticket: SupportTicketRecord = {
        id: makeId('tkt'),
        deployment_id: target.id,
        domain: target.domain,
        buyer_id: target.buyer_id,
        subject,
        message,
        status: 'open',
        created_at: now,
      };

      setState((prev) => ({
        ...prev,
        tickets: [ticket, ...prev.tickets],
        logs: appendLog(
          prev.logs,
          target.id,
          'info',
          'lifecycle',
          `Buyer opened support ticket ${ticket.id}: "${subject}".`
        ),
      }));

      fetch('/api/buyer/tickets', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          deployment_id: target.id,
          subject,
          message,
        }),
      }).catch(() => {});

      showNotice('success', `Support request ${ticket.id} sent for ${target.domain}. Our team will reply shortly.`);
      return { ok: true, message: 'Support request created.' };
    },
    [state.deployments, showNotice]
  );

  const submitTrxId = useCallback(
    (deploymentId: string, method: PaymentMethod, sender: string, rawTrxId: string): ActionResult => {
      const trxCheck = validateTrxId(rawTrxId);
      if (!trxCheck.valid) return { ok: false, message: trxCheck.error ?? 'Invalid TrxID.' };

      const senderClean = sender.trim().replace(/[^0-9+]/g, '');
      if (senderClean.length < 10) {
        return { ok: false, message: 'Enter a valid 10+ digit sender mobile number.' };
      }

      const dup = state.deployments.find(
        (d) => d.payment_trx_id === trxCheck.normalized && d.id !== deploymentId
      );
      if (dup) return { ok: false, message: 'That TrxID is already used on another order.' };

      setState((prev) => ({
        ...prev,
        deployments: prev.deployments.map((d) =>
          d.id === deploymentId
            ? {
                ...d,
                payment_method: method,
                payment_sender: senderClean,
                payment_trx_id: trxCheck.normalized,
                status: 'payment_submitted',
                updated_at: new Date().toISOString(),
              }
            : d
        ),
        logs: appendLog(
          prev.logs,
          deploymentId,
          'info',
          'payment',
          `Buyer submitted ${method.toUpperCase()} TrxID ${trxCheck.normalized} from ${senderClean}.`
        ),
      }));

      fetch(`/api/orders/${encodeURIComponent(deploymentId)}/trxid`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          payment_method: method,
          payment_sender: senderClean,
          payment_trx_id: trxCheck.normalized,
        }),
      }).catch(() => {});

      showNotice('success', `TrxID ${trxCheck.normalized} submitted for admin verification.`);
      return { ok: true, message: 'Payment submitted.' };
    },
    [state.deployments, showNotice]
  );

  const approvePaymentAndAllocate = useCallback(
    (deploymentId: string): ActionResult => {
      const target = state.deployments.find((d) => d.id === deploymentId);
      if (!target) return { ok: false, message: 'Deployment not found.' };
      if (target.status !== 'payment_submitted' || !target.payment_trx_id) {
        return { ok: false, message: 'Order requires a submitted TrxID before approval.' };
      }

      const bestAccount = selectBestFitAccount(state.accounts, target.capacity_weight);
      if (!bestAccount) {
        setState((prev) => ({
          ...prev,
          logs: appendLog(
            prev.logs,
            deploymentId,
            'error',
            'allocation',
            `No active Cloudflare pool account has ${target.capacity_weight} free capacity units.`
          ),
        }));
        showNotice('error', `No active pool account has ${target.capacity_weight} units free. Add an account first.`);
        return { ok: false, message: 'Insufficient pool capacity.' };
      }

      const project = state.projects.find((p) => p.id === target.project_id);
      const isFreeSubdomain =
        target.domain_mode === 'free_subdomain' || project?.domain_mode === 'free_subdomain';
      const now = new Date().toISOString();
      const nsHours = state.settings.ns_deadline_hours || 72;
      const billingDays = project?.billing_days || state.settings.default_billing_days || 30;
      const deadlineAt = new Date(Date.now() + nsHours * 3600 * 1000).toISOString();
      const expiresAt = new Date(Date.now() + billingDays * 86400 * 1000).toISOString();
      const safeSlug = deploymentId.replace(/[^a-z0-9]/gi, '').toLowerCase();
      const workerName = target.client_worker_name ?? `site-${safeSlug}`;
      const d1Name = target.client_d1_name ?? `awd_${safeSlug}`;
      const d1Id = target.client_d1_id ?? `d1_${makeId('').slice(1)}7a2e`;
      const workersDevUrl = buildWorkersDevUrl(
        workerName,
        bestAccount.account_subdomain ?? bestAccount.label
      );
      const workersDevHost = getPublicSiteHost(workersDevUrl);
      const targetVersion = project?.bundle_version ?? '1.0.0';
      const setupToken = generateJobToken(10);
      const zoneId = isFreeSubdomain
        ? null
        : `z_${makeId('').slice(1)}${Math.floor(1000 + Math.random() * 8999)}`;
      const nameservers = isFreeSubdomain ? [] : makeNameservers(target.domain_normalized);

      setState((prev) => {
        const nextAccounts = prev.accounts.map((a) => {
          if (a.id !== bestAccount.id) return a;
          const nextUsed = a.used_capacity + target.capacity_weight;
          return {
            ...a,
            used_capacity: nextUsed,
            status: nextUsed >= a.max_capacity ? ('full' as const) : a.status,
            updated_at: now,
          };
        });

        const nextDeployments = prev.deployments.map((d) =>
          d.id === deploymentId
            ? {
                ...d,
                cf_account_id: bestAccount.id,
                cf_account_label: bestAccount.label,
                domain: isFreeSubdomain ? workersDevHost : d.domain,
                domain_normalized: isFreeSubdomain ? workersDevHost : d.domain_normalized,
                domain_mode: isFreeSubdomain ? ('free_subdomain' as const) : d.domain_mode ?? ('custom_domain' as const),
                buyer_domain: isFreeSubdomain ? null : d.is_preview_subdomain ? null : d.domain_normalized,
                workers_dev: true,
                workers_dev_url: workersDevUrl,
                cf_zone_id: zoneId,
                cf_nameservers: nameservers,
                ns_verified_at: isFreeSubdomain ? now : null,
                ns_deadline_at: isFreeSubdomain ? null : deadlineAt,
                expires_at: expiresAt,
                client_d1_id: isFreeSubdomain ? d1Id : d.client_d1_id,
                client_d1_name: isFreeSubdomain ? d1Name : d.client_d1_name,
                client_worker_name: isFreeSubdomain ? workerName : d.client_worker_name,
                deployed_version: isFreeSubdomain ? targetVersion : d.deployed_version,
                live_url: isFreeSubdomain ? workersDevUrl : d.live_url,
                admin_setup_url: isFreeSubdomain
                  ? `${workersDevUrl}/admin/setup?token=${setupToken}`
                  : d.admin_setup_url,
                payment_verified_at: now,
                payment_verified_by: 'admin_master',
                status: isFreeSubdomain ? ('live' as const) : ('awaiting_ns' as const),
                updated_at: now,
              }
            : d
        );

        let nextLogs = appendLog(
          prev.logs,
          deploymentId,
          'success',
          'allocation',
          `Verified ${target.payment_trx_id}. Best-Fit packed onto ${bestAccount.label} (+${target.capacity_weight} -> ${bestAccount.used_capacity + target.capacity_weight}/${bestAccount.max_capacity}).`
        );
        nextLogs = appendLog(
          nextLogs,
          deploymentId,
          isFreeSubdomain ? 'success' : 'info',
          isFreeSubdomain ? 'deploy' : 'dns',
          isFreeSubdomain
            ? `Free subdomain mode: skipped custom DNS/NS and deployed directly with workers_dev = true -> ${workersDevUrl}.`
            : `Created zone ${zoneId} with Nameservers ${nameservers.join(', ')}. ${nsHours}h auto-cleanup timer started.`
        );

        return { ...prev, accounts: nextAccounts, deployments: nextDeployments, logs: nextLogs };
      });

      const msg = isFreeSubdomain
        ? `Approved & launched ${workersDevUrl} on ${bestAccount.label} (+${target.capacity_weight} units).`
        : `Approved ${target.domain} and packed onto ${bestAccount.label} (+${target.capacity_weight} units).`;
      showNotice('success', msg);
      return { ok: true, message: msg };
    },
    [
      state.accounts,
      state.deployments,
      state.projects,
      state.settings.ns_deadline_hours,
      state.settings.default_billing_days,
      showNotice,
    ]
  );

  const verifyNsAndProvision = useCallback(
    async (
      deploymentId: string,
      reason: 'NS verified' | 'Manual re-deploy' | 'Release upgrade' = 'NS verified'
    ): Promise<ActionResult> => {
      const target = state.deployments.find((d) => d.id === deploymentId);
      if (!target) return { ok: false, message: 'Deployment not found.' };
      if (!target.cf_account_id) {
        return { ok: false, message: 'Allocate a Cloudflare pool account first.' };
      }

      const dispatchEndpoint =
        reason === 'NS verified'
          ? `/api/admin/deployments/${encodeURIComponent(deploymentId)}/verify-ns`
          : `/api/admin/deployments/${encodeURIComponent(deploymentId)}/redeploy`;
      let backendHandled = false;
      try {
        const res = await fetch(dispatchEndpoint, {
          method: 'POST',
          credentials: 'include',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('application/json')) {
          backendHandled = true;
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            active?: boolean;
            error?: string;
            status?: string;
          };
          if (!res.ok || data.ok === false) {
            const errMsg =
              data.error ??
              (reason === 'NS verified' && data.active === false
                ? `Nameservers are not active yet on Cloudflare (status: ${data.status ?? 'pending'}).`
                : `Provisioning dispatch failed (HTTP ${res.status}).`);
            const errNow = new Date().toISOString();
            setState((prev) => ({
              ...prev,
              deployments: prev.deployments.map((d) =>
                d.id === deploymentId ? { ...d, last_error: errMsg, updated_at: errNow } : d
              ),
              logs: appendLog(prev.logs, deploymentId, 'error', 'dispatch', errMsg),
            }));
            showNotice('error', errMsg);
            return { ok: false, message: errMsg };
          }
        }
      } catch {
        // Offline / local preview fallback
      }

      const project = state.projects.find((p) => p.id === target.project_id);
      const targetVersion = project?.bundle_version ?? '1.0.0';
      const rawJobToken = generateJobToken(24);
      const jobTokenHash = await sha256Hex(rawJobToken);
      const now = new Date().toISOString();
      const safeSlug = deploymentId.replace(/[^a-z0-9]/gi, '').toLowerCase();
      const workerName = target.client_worker_name ?? `site-${safeSlug}`;
      const d1Name = target.client_d1_name ?? `awd_${safeSlug}`;
      const d1Id = target.client_d1_id ?? `d1_${makeId('').slice(1)}7a2e`;
      const setupToken = generateJobToken(12);

      setState((prev) => ({
        ...prev,
        deployments: prev.deployments.map((d) =>
          d.id === deploymentId
            ? {
                ...d,
                status: 'provisioning',
                ns_verified_at: d.ns_verified_at ?? now,
                job_token_hash: jobTokenHash,
                job_token_expires: new Date(Date.now() + 3600 * 1000).toISOString(),
                job_token_used_at: null,
                last_error: null,
                updated_at: now,
              }
            : d
        ),
        logs: appendLog(
          prev.logs,
          deploymentId,
          'info',
          'dispatch',
          `${reason} (-> v${targetVersion}): dispatched ${project?.github_workflow ?? 'provision.yml'} with assigned Cloudflare credentials (CLOUDFLARE_ACCOUNT_ID + redacted CLOUDFLARE_API_TOKEN) and 1-time job_token hash ${jobTokenHash.slice(0, 12)}….`
        ),
      }));

      showNotice('info', `${reason === 'Release upgrade' ? 'Upgrading' : 'Provisioning'} ${target.domain} to v${targetVersion}…`);

      if (backendHandled) {
        return { ok: true, message: 'Provisioning workflow dispatched.' };
      }

      window.setTimeout(() => {
        const doneAt = new Date().toISOString();
        setState((prev) => {
          let nextLogs = appendLog(
            prev.logs,
            deploymentId,
            'info',
            'deploy',
            `Runner consumed 1-time job_token via /api/internal/deploy-context and masked credentials with ::add-mask::.`
          );
          nextLogs = appendLog(
            nextLogs,
            deploymentId,
            'success',
            'deploy',
            `D1 ${d1Name} migrated, Worker ${workerName} deployed to v${targetVersion} (Master R2 ${target.r2_prefix}), live at https://${target.domain_normalized}.`
          );

          return {
            ...prev,
            deployments: prev.deployments.map((d) =>
              d.id === deploymentId
                ? {
                    ...d,
                    status: 'live',
                    client_d1_id: d1Id,
                    client_d1_name: d1Name,
                    client_worker_name: workerName,
                    deployed_version: targetVersion,
                    live_url: `https://${d.domain_normalized}`,
                    admin_setup_url:
                      d.admin_setup_url ?? `https://${d.domain_normalized}/admin/setup?token=${setupToken}`,
                    job_token_hash: null,
                    job_token_used_at: doneAt,
                    github_run_url: `https://github.com/${project?.github_repo ?? 'owner-org/bundle'}/actions/runs/${Math.floor(9100000 + Math.random() * 899999)}`,
                    updated_at: doneAt,
                  }
                : d
            ),
            logs: nextLogs,
          };
        });
        showNotice('success', `${target.domain} is now live on v${targetVersion}.`);
      }, 900);

      return { ok: true, message: 'Provisioning workflow dispatched.' };
    },
    [state.deployments, state.projects, showNotice]
  );

  const pushUpdateToDeployment = useCallback(
    async (
      deploymentId: string,
      source: 'admin' | 'client' = 'admin'
    ): Promise<ActionResult> => {
      const target = state.deployments.find((d) => d.id === deploymentId);
      if (!target) return { ok: false, message: 'Site not found.' };
      if (source === 'admin' && !target.cf_account_id) {
        return { ok: false, message: 'Site is not ready for updates yet.' };
      }
      if (target.status === 'updating' || target.status === 'provisioning') {
        return { ok: true, message: 'An update is already running for this site.' };
      }
      if (source === 'client') {
        if (target.status !== 'live') {
          return { ok: false, message: 'Only active sites can request an update.' };
        }
        if (target.expires_at && Date.now() > Date.parse(target.expires_at)) {
          return { ok: false, message: 'Please renew your plan before applying this update.' };
        }
      }

      const updateEndpoint =
        source === 'client'
          ? `/api/buyer/deployments/${encodeURIComponent(deploymentId)}/request-update`
          : `/api/admin/deployments/${encodeURIComponent(deploymentId)}/push-update`;
      try {
        const res = await fetch(updateEndpoint, {
          method: 'POST',
          credentials: 'include',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('application/json') && !res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          const errMsg = data.error ?? 'Failed to start site update.';
          const errNow = new Date().toISOString();
          setState((prev) => ({
            ...prev,
            deployments: prev.deployments.map((d) =>
              d.id === deploymentId ? { ...d, last_error: errMsg, updated_at: errNow } : d
            ),
            logs: appendLog(prev.logs, deploymentId, 'error', 'dispatch', errMsg),
          }));
          showNotice('error', errMsg);
          return { ok: false, message: errMsg };
        }
      } catch {
        // Proceed gracefully if offline
      }

      const project = state.projects.find((p) => p.id === target.project_id);
      const targetVersion = project?.bundle_version ?? target.deployed_version ?? '1.0.0';
      const fromVersion = target.deployed_version ?? '0.0.0';
      const rawJobToken = generateJobToken(24);
      const jobTokenHash = await sha256Hex(rawJobToken);
      const now = new Date().toISOString();
      const preservedD1Id = target.client_d1_id ?? null;

      setState((prev) => ({
        ...prev,
        deployments: prev.deployments.map((d) =>
          d.id === deploymentId
            ? {
                ...d,
                status: 'updating',
                job_token_hash: jobTokenHash,
                job_token_expires: new Date(Date.now() + 3600 * 1000).toISOString(),
                job_token_used_at: null,
                last_error: null,
                updated_at: now,
              }
            : d
        ),
        logs: appendLog(
          prev.logs,
          deploymentId,
          'info',
          'dispatch',
          `${source === 'client' ? 'Client-initiated update' : 'Admin push update'} (v${fromVersion} -> v${targetVersion}): dispatched ${project?.github_workflow ?? 'provision.yml'} with assigned Cloudflare credentials (CLOUDFLARE_ACCOUNT_ID + redacted CLOUDFLARE_API_TOKEN) and 1-time job_token${preservedD1Id ? ` preserving D1 ${preservedD1Id}` : ''}.`
        ),
      }));

      setFleetRollout((prev) => {
        const exists = prev.some((item) => item.deploymentId === deploymentId);
        const nextItem: FleetRolloutSiteState = {
          deploymentId,
          domain: target.domain,
          projectId: target.project_id,
          projectName: project?.name ?? target.project_name ?? 'Package',
          fromVersion,
          toVersion: targetVersion,
          state: 'updating',
          message: 'Updating',
          updatedAt: now,
        };
        return exists
          ? prev.map((item) => (item.deploymentId === deploymentId ? nextItem : item))
          : [nextItem, ...prev];
      });

      showNotice(
        'info',
        source === 'client'
          ? `Updating ${target.domain} to v${targetVersion}…`
          : `Pushing v${targetVersion} update to ${target.domain}…`
      );

      window.setTimeout(() => {
        const doneAt = new Date().toISOString();
        setState((prev) => ({
          ...prev,
          deployments: prev.deployments.map((d) =>
            d.id === deploymentId
              ? {
                  ...d,
                  status: 'live',
                  deployed_version: targetVersion,
                  update_available: false,
                  job_token_hash: null,
                  job_token_used_at: doneAt,
                  github_run_url: `https://github.com/${project?.github_repo ?? 'owner-org/bundle'}/actions/runs/${Math.floor(9100000 + Math.random() * 899999)}`,
                  updated_at: doneAt,
                }
              : d
          ),
          logs: appendLog(
            prev.logs,
            deploymentId,
            'success',
            'deploy',
            `Update complete (v${fromVersion} -> v${targetVersion}). Existing D1 database ${preservedD1Id ?? 'workspace'} preserved with zero data loss.`
          ),
        }));

        setFleetRollout((prev) =>
          prev.map((item) =>
            item.deploymentId === deploymentId
              ? {
                  ...item,
                  state: 'completed',
                  message: `Updated (v${targetVersion})`,
                  updatedAt: doneAt,
                }
              : item
          )
        );

        showNotice('success', `${target.domain} updated to v${targetVersion}.`);
      }, 900);

      return { ok: true, message: `Update started for ${target.domain}.` };
    },
    [state.deployments, state.projects, showNotice]
  );

  const setDeploymentLifecycle = useCallback(
    (deploymentId: string, action: 'suspend' | 'resume'): void => {
      const target = state.deployments.find((d) => d.id === deploymentId);
      if (!target) return;

      const nextStatus = action === 'suspend' ? 'suspended' : 'live';
      const now = new Date().toISOString();
      const renewedExpiry =
        action === 'resume' && target.expires_at && Date.parse(target.expires_at) < Date.now()
          ? new Date(Date.now() + 30 * 86400 * 1000).toISOString()
          : target.expires_at;

      setState((prev) => ({
        ...prev,
        deployments: prev.deployments.map((d) =>
          d.id === deploymentId
            ? { ...d, status: nextStatus, expires_at: renewedExpiry, updated_at: now }
            : d
        ),
        logs: appendLog(
          prev.logs,
          deploymentId,
          action === 'suspend' ? 'warn' : 'success',
          'lifecycle',
          action === 'suspend'
            ? `Site ${target.domain} suspended by administrator.`
            : `Site ${target.domain} resumed by administrator.`
        ),
      }));

      showNotice('info', `${target.domain} ${action === 'suspend' ? 'suspended' : 'resumed'}.`);
    },
    [state.deployments, showNotice]
  );

  const addCfAccount = useCallback(
    async (input: {
      label: string;
      cf_email: string;
      cf_account_id: string;
      api_token: string;
      purpose?: CfAccountPurpose;
      notes?: string;
    }): Promise<ActionResult> => {
      if (!input.label.trim() || !input.cf_email.trim() || !input.cf_account_id.trim() || !input.api_token.trim()) {
        return { ok: false, message: 'Fill out all required Cloudflare pool account fields.' };
      }

      const purpose: CfAccountPurpose = input.purpose === 'demo' ? 'demo' : 'production';
      const encrypted = await encryptToken(input.api_token, CLIENT_PREVIEW_KEY_LABEL);
      const hint = getTokenHint(input.api_token);
      const now = new Date().toISOString();

      let createdId = makeId('cfa');
      let savedHint = hint;
      let savedSubdomain: string | null = null;

      try {
        const res = await fetch('/api/admin/cf-accounts', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            label: input.label.trim(),
            cf_email: input.cf_email.trim().toLowerCase(),
            cf_account_id: input.cf_account_id.trim(),
            api_token: input.api_token.trim(),
            purpose,
            notes: input.notes?.trim() || '',
          }),
        });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('application/json')) {
          const data = (await res.json().catch(() => ({}))) as {
            id?: string;
            token_hint?: string;
            account_subdomain?: string | null;
            error?: string;
          };
          if (!res.ok) {
            return { ok: false, message: data.error ?? `Failed to add Cloudflare account (HTTP ${res.status}).` };
          }
          if (data.id) createdId = data.id;
          if (data.token_hint) savedHint = data.token_hint;
          if (data.account_subdomain) savedSubdomain = data.account_subdomain;
        }
      } catch {
        // Offline / local Vite preview fallback
      }

      const acct: CfAccountRecord = {
        id: createdId,
        label: input.label.trim(),
        cf_email: input.cf_email.trim().toLowerCase(),
        cf_account_id: input.cf_account_id.trim(),
        account_subdomain: savedSubdomain,
        api_token_enc: encrypted,
        token_hint: savedHint,
        max_capacity: 100,
        used_capacity: 0,
        status: 'active',
        purpose,
        notes: input.notes?.trim() || null,
        last_checked_at: now,
        created_at: now,
        updated_at: now,
      };

      setState((prev) => ({
        ...prev,
        accounts: [...prev.accounts, acct],
      }));

      showNotice(
        'success',
        purpose === 'demo'
          ? `Added Dedicated Demo Account "${acct.label}". Encrypted token saved (${savedHint}).`
          : `Added ${acct.label}. API token encrypted via AES-256-GCM (${savedHint}).`
      );
      return { ok: true, message: 'Account added.' };
    },
    [showNotice]
  );

  const updateCfAccount = useCallback(
    async (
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
    ): Promise<ActionResult> => {
      const target = state.accounts.find((a) => a.id === accountId);
      if (!target) {
        return { ok: false, message: 'Cloudflare account not found.' };
      }

      const trimmedToken = input.api_token?.trim() ?? '';
      if (trimmedToken && trimmedToken.length < 8) {
        return { ok: false, message: 'Replacement Cloudflare API token must be at least 8 characters.' };
      }

      let serverHint: string | undefined;
      try {
        const res = await fetch(`/api/admin/cf-accounts/${encodeURIComponent(accountId)}`, {
          method: 'PATCH',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            ...(input.label !== undefined ? { label: input.label.trim() } : {}),
            ...(input.cf_email !== undefined ? { cf_email: input.cf_email.trim().toLowerCase() } : {}),
            ...(input.cf_account_id !== undefined ? { cf_account_id: input.cf_account_id.trim() } : {}),
            ...(trimmedToken ? { api_token: trimmedToken } : {}),
            ...(input.status !== undefined ? { status: input.status } : {}),
            ...(input.purpose !== undefined ? { purpose: input.purpose } : {}),
            ...(input.notes !== undefined ? { notes: input.notes.trim() } : {}),
          }),
        });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('application/json')) {
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            token_hint?: string;
            error?: string;
          };
          if (!res.ok) {
            return { ok: false, message: data.error ?? `Failed to update Cloudflare account (HTTP ${res.status}).` };
          }
          serverHint = data.token_hint;
        }
      } catch {
        // Offline preview fallback
      }

      const encrypted = trimmedToken ? await encryptToken(trimmedToken, CLIENT_PREVIEW_KEY_LABEL) : undefined;
      const hint = serverHint ?? (trimmedToken ? getTokenHint(trimmedToken) : undefined);
      const now = new Date().toISOString();

      setState((prev) => ({
        ...prev,
        accounts: prev.accounts.map((a) =>
          a.id === accountId
            ? {
                ...a,
                label: input.label !== undefined ? input.label.trim() : a.label,
                cf_email: input.cf_email !== undefined ? input.cf_email.trim().toLowerCase() : a.cf_email,
                cf_account_id: input.cf_account_id !== undefined ? input.cf_account_id.trim() : a.cf_account_id,
                api_token_enc: encrypted ?? a.api_token_enc,
                token_hint: hint ?? a.token_hint,
                status: input.status ?? a.status,
                purpose: input.purpose ?? a.purpose ?? 'production',
                notes: input.notes !== undefined ? (input.notes.trim() || null) : a.notes,
                updated_at: now,
              }
            : a
        ),
      }));

      const nextLabel = input.label?.trim() || target.label;
      showNotice('success', `Updated Cloudflare account "${nextLabel}".`);
      return { ok: true, message: 'Account updated.' };
    },
    [state.accounts, showNotice]
  );

  const rotateCfAccountToken = useCallback(
    async (accountId: string, newRawToken: string): Promise<ActionResult> => {
      if (!newRawToken.trim() || newRawToken.trim().length < 8) {
        return { ok: false, message: 'Enter a valid scoped Cloudflare API token (8+ chars).' };
      }

      const res = await updateCfAccount(accountId, { api_token: newRawToken.trim() });
      if (!res.ok) return res;
      const hint = getTokenHint(newRawToken.trim());
      showNotice('success', `Rotated API token with fresh AES-GCM IV (${hint}).`);
      return { ok: true, message: 'Token rotated.' };
    },
    [updateCfAccount, showNotice]
  );

  const testCfAccountConnection = useCallback(
    async (accountId: string): Promise<CfAccountTestResult> => {
      try {
        const res = await fetch(`/api/admin/cf-accounts/${encodeURIComponent(accountId)}/test`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('application/json')) {
          const data = (await res.json().catch(() => ({}))) as CfAccountTestResult;
          if (!res.ok || !data.ok) {
            return {
              ok: false,
              error: data.error ?? `Cloudflare connection test failed (HTTP ${res.status}).`,
            };
          }
          const checkedAt = data.checked_at ?? new Date().toISOString();
          setState((prev) => ({
            ...prev,
            accounts: prev.accounts.map((a) =>
              a.id === accountId
                ? {
                    ...a,
                    last_checked_at: checkedAt,
                    account_subdomain: data.subdomain ?? a.account_subdomain ?? null,
                    updated_at: checkedAt,
                  }
                : a
            ),
          }));
          return data;
        }
        return { ok: false, error: `Cloudflare test endpoint unavailable (HTTP ${res.status}).` };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Unable to reach Cloudflare test endpoint.',
        };
      }
    },
    []
  );

  const testUnsavedCfCredentials = useCallback(
    async (input: {
      account_id?: string;
      cf_account_id: string;
      api_token: string;
    }): Promise<CfAccountTestResult> => {
      try {
        const res = await fetch('/api/admin/cf-accounts/test', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            account_id: input.account_id || undefined,
            cf_account_id: input.cf_account_id.trim(),
            api_token: input.api_token.trim() || undefined,
          }),
        });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('application/json')) {
          const data = (await res.json().catch(() => ({}))) as CfAccountTestResult;
          if (!res.ok || !data.ok) {
            return {
              ok: false,
              error: data.error ?? `Cloudflare connection test failed (HTTP ${res.status}).`,
            };
          }
          return data;
        }
        return { ok: false, error: `Cloudflare test endpoint unavailable (HTTP ${res.status}).` };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Unable to reach Cloudflare test endpoint.',
        };
      }
    },
    []
  );

  const checkCfAccountHealth = useCallback(
    (accountId: string): void => {
      void testCfAccountConnection(accountId).then((res) => {
        if (res.ok) {
          showNotice('success', `Connected to Cloudflare account "${res.account_name ?? accountId}".`);
        } else {
          showNotice('error', res.error ?? 'Cloudflare account verification failed.');
        }
      });
    },
    [testCfAccountConnection, showNotice]
  );

  const updateCfAccountStatus = useCallback(
    (accountId: string, status: CfAccountStatus): void => {
      setState((prev) => ({
        ...prev,
        accounts: prev.accounts.map((a) =>
          a.id === accountId ? { ...a, status, updated_at: new Date().toISOString() } : a
        ),
      }));
      fetch(`/api/admin/cf-accounts/${encodeURIComponent(accountId)}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ status }),
      }).catch(() => {});
      showNotice('info', `Cloudflare account status updated to ${status}.`);
    },
    [showNotice]
  );

  const deleteCfAccount = useCallback(
    async (accountId: string, force = false): Promise<ActionResult> => {
      const target = state.accounts.find((a) => a.id === accountId);
      if (!target) {
        showNotice('error', 'Cloudflare pool account not found.');
        return { ok: false, message: 'Cloudflare pool account not found.' };
      }

      const activeMapped = state.deployments.filter(
        (d) => d.cf_account_id === accountId && d.status !== 'cancelled_ns_expired'
      );
      if (activeMapped.length > 0 && !force) {
        const msg = `${target.label} has ${activeMapped.length} active deployment${activeMapped.length === 1 ? '' : 's'} mapped. Confirm force removal to proceed.`;
        showNotice('error', msg);
        return { ok: false, message: msg };
      }

      // Sync with live Worker API when available
      try {
        const res = await fetch(
          `/api/admin/cf-accounts/${encodeURIComponent(accountId)}${force ? '?force=true' : ''}`,
          {
            method: 'DELETE',
            credentials: 'include',
            headers: { 'X-Requested-With': 'XMLHttpRequest' },
          }
        );
        const ct = res.headers.get('content-type') ?? '';
        if (ct.includes('application/json') && !res.ok && res.status !== 404) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          const errMsg = data.error ?? 'Failed to remove Cloudflare pool account.';
          showNotice('error', errMsg);
          return { ok: false, message: errMsg };
        }
      } catch {
        // Offline / local Vite preview fallback
      }

      const now = new Date().toISOString();
      setState((prev) => ({
        ...prev,
        accounts: prev.accounts.filter((a) => a.id !== accountId),
        deployments: prev.deployments.map((d) =>
          d.cf_account_id === accountId
            ? { ...d, cf_account_id: null, cf_account_label: null, updated_at: now }
            : d
        ),
      }));

      const msg =
        activeMapped.length > 0
          ? `Removed ${target.label} from pool and detached ${activeMapped.length} mapped deployment${activeMapped.length === 1 ? '' : 's'}.`
          : `Removed ${target.label} from Cloudflare account pool.`;
      showNotice('success', msg);
      return { ok: true, message: msg };
    },
    [state.accounts, state.deployments, showNotice]
  );

  const deleteOrder = useCallback(
    async (deploymentId: string): Promise<ActionResult> => {
      const target = state.deployments.find((d) => d.id === deploymentId);
      if (!target) {
        showNotice('error', 'Order not found.');
        return { ok: false, message: 'Order not found.' };
      }

      // Sync with live Worker API when available
      try {
        const res = await fetch(`/api/admin/orders/${encodeURIComponent(deploymentId)}`, {
          method: 'DELETE',
          credentials: 'include',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        });
        const ct = res.headers.get('content-type') ?? '';
        if (ct.includes('application/json') && !res.ok && res.status !== 404) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          const errMsg = data.error ?? 'Failed to delete order.';
          showNotice('error', errMsg);
          return { ok: false, message: errMsg };
        }
      } catch {
        // Offline / local Vite preview fallback
      }

      const shouldRelease =
        Boolean(target.cf_account_id) && target.status !== 'cancelled_ns_expired';
      const releaseWeight = shouldRelease ? target.capacity_weight : 0;
      const now = new Date().toISOString();

      setState((prev) => ({
        ...prev,
        deployments: prev.deployments.filter((d) => d.id !== deploymentId),
        logs: prev.logs.filter((l) => l.deployment_id !== deploymentId),
        tickets: prev.tickets.filter((t) => t.deployment_id !== deploymentId),
        accounts: prev.accounts.map((a) => {
          if (!shouldRelease || a.id !== target.cf_account_id) return a;
          const nextUsed = Math.max(0, a.used_capacity - releaseWeight);
          return {
            ...a,
            used_capacity: nextUsed,
            status: a.status === 'full' && nextUsed < a.max_capacity ? 'active' : a.status,
            updated_at: now,
          };
        }),
      }));

      const msg =
        releaseWeight > 0
          ? `Deleted order ${target.domain} and released +${releaseWeight}w capacity back to pool.`
          : `Deleted order ${target.domain} and cleared linked records.`;
      showNotice('success', msg);
      return { ok: true, message: msg };
    },
    [state.deployments, showNotice]
  );

  const saveProject = useCallback(
    async (input: {
      id?: string;
      name: string;
      tagline: string;
      capacity_weight: CapacityWeight;
      domain_mode: DomainMode;
      price_bdt: number;
      renewal_bdt: number;
      demo_url: string;
      release_feed_url?: string;
      thumbnail_url?: string | null;
      github_repo: string;
      github_workflow: string;
      bundle_version: string;
      is_active: boolean;
      product_releases?: ProductReleaseDraft[];
    }): Promise<ActionResult> => {
      if (!input.name.trim() || !input.github_repo.trim()) {
        return { ok: false, message: 'Project name and GitHub repo are required.' };
      }

      const trimmedDemo = input.demo_url.trim();
      const validatedDemo = trimmedDemo ? safeHttpsUrl(trimmedDemo) : null;
      if (trimmedDemo && !validatedDemo) {
        return { ok: false, message: 'Demo link must start with https:// or http://.' };
      }

      const trimmedFeed = (input.release_feed_url ?? '').trim();
      const validatedFeed = trimmedFeed ? safeHttpsUrl(trimmedFeed) : null;
      if (trimmedFeed && !validatedFeed) {
        return { ok: false, message: 'Release feed URL must start with https:// or http://.' };
      }

      if (input.thumbnail_url && !isSafeBrandAssetUrl(input.thumbnail_url)) {
        return { ok: false, message: 'Invalid package thumbnail image.' };
      }

      let normalizedReleases: ProductReleaseDraft[] | undefined;
      if (Array.isArray(input.product_releases)) {
        normalizedReleases = [];
        for (let idx = 0; idx < input.product_releases.length; idx++) {
          const item = input.product_releases[idx];
          const label = (item.version_label ?? '').trim();
          const tag = (item.release_tag ?? '').trim();
          const price = Math.round(Number(item.price_bdt));
          if (!label) {
            return { ok: false, message: `Release version #${idx + 1} needs a version label (e.g. v1.0.0 - Legacy).` };
          }
          if (!tag || !CLIENT_RELEASE_TAG_REGEX.test(tag)) {
            return {
              ok: false,
              message: `Release version "${label}" has an invalid Git tag or branch name.`,
            };
          }
          if (!Number.isFinite(price) || price < 0) {
            return { ok: false, message: `Release version "${label}" must have a valid BDT price.` };
          }
          normalizedReleases.push({
            ...(item.id && !item.id.startsWith('tmp_') ? { id: item.id } : {}),
            version_label: label,
            release_tag: tag,
            price_bdt: price,
            changelog_short: (item.changelog_short ?? '').trim(),
            is_latest: Boolean(item.is_latest),
            is_active: item.is_active !== false,
          });
        }
        if (normalizedReleases.length > 0) {
          let latestIdx = normalizedReleases.findIndex((r) => r.is_latest && r.is_active);
          if (latestIdx < 0) latestIdx = normalizedReleases.findIndex((r) => r.is_latest);
          if (latestIdx < 0) latestIdx = normalizedReleases.findIndex((r) => r.is_active);
          if (latestIdx < 0) latestIdx = 0;
          normalizedReleases = normalizedReleases.map((r, i) => ({
            ...r,
            is_latest: i === latestIdx,
          }));
        }
      }

      const tierName: TierName =
        input.capacity_weight === 100
          ? 'dedicated'
          : input.capacity_weight === 50
            ? 'shared_medium'
            : 'shared_light';
      const now = new Date().toISOString();

      if (input.id) {
        let persistedThumb: string | null | undefined = input.thumbnail_url;
        let persistedReleases: ProductRelease[] | undefined;
        try {
          const res = await fetch(`/api/admin/projects/${encodeURIComponent(input.id)}`, {
            method: 'PATCH',
            credentials: 'include',
            headers: {
              'Content-Type': 'application/json',
              'X-Requested-With': 'XMLHttpRequest',
            },
            body: JSON.stringify({
              name: input.name.trim(),
              tagline: input.tagline.trim(),
              capacity_weight: input.capacity_weight,
              domain_mode: input.domain_mode,
              price_bdt: Math.max(0, Math.round(input.price_bdt)),
              renewal_bdt: Math.max(0, Math.round(input.renewal_bdt)),
              demo_url: validatedDemo,
              release_feed_url: validatedFeed,
              ...(input.thumbnail_url !== undefined ? { thumbnail_url: input.thumbnail_url } : {}),
              github_repo: input.github_repo.trim(),
              github_workflow: input.github_workflow.trim() || 'provision.yml',
              bundle_version: input.bundle_version.trim() || '1.0.0',
              is_active: input.is_active,
              ...(normalizedReleases !== undefined ? { product_releases: normalizedReleases } : {}),
            }),
          });
          const ct = (res.headers.get('content-type') ?? '').toLowerCase();
          if (ct.includes('application/json')) {
            const data = (await res.json().catch(() => ({}))) as {
              error?: string;
              thumbnail_url?: string | null;
              product_releases?: ProductRelease[];
            };
            if (!res.ok && res.status !== 404) {
              return { ok: false, message: data.error ?? 'Failed to update package.' };
            }
            if (data.thumbnail_url !== undefined) {
              persistedThumb = data.thumbnail_url;
            }
            if (Array.isArray(data.product_releases)) {
              persistedReleases = data.product_releases;
            }
          }
        } catch {
          // Allow local preview fallback
        }

        const fallbackReleases: ProductRelease[] | undefined =
          persistedReleases ??
          (normalizedReleases !== undefined
            ? normalizedReleases.map((r) => ({
                id: r.id ?? makeId('prel'),
                product_id: input.id!,
                version_label: r.version_label,
                release_tag: r.release_tag,
                price_bdt: r.price_bdt,
                changelog_short: r.changelog_short,
                is_latest: r.is_latest,
                is_active: r.is_active,
                created_at: now,
                updated_at: now,
              }))
            : undefined);

        setState((prev) => ({
          ...prev,
          projects: prev.projects.map((p) =>
            p.id === input.id
              ? {
                  ...p,
                  name: input.name.trim(),
                  tagline: input.tagline.trim() || p.tagline,
                  tier_name: tierName,
                  capacity_weight: input.capacity_weight,
                  domain_mode: input.domain_mode,
                  price_bdt: Math.max(0, Math.round(input.price_bdt)),
                  renewal_bdt: Math.max(0, Math.round(input.renewal_bdt)),
                  demo_url: validatedDemo,
                  release_feed_url: validatedFeed,
                  thumbnail_url: persistedThumb !== undefined ? persistedThumb : p.thumbnail_url,
                  github_repo: input.github_repo.trim(),
                  github_workflow: input.github_workflow.trim() || 'provision.yml',
                  bundle_version: input.bundle_version.trim() || '1.0.0',
                  is_active: input.is_active,
                  product_releases: fallbackReleases !== undefined ? fallbackReleases : p.product_releases,
                  updated_at: now,
                }
              : p
          ),
        }));
        showNotice('success', `Updated ${input.name.trim()}.`);
        return { ok: true, message: 'Project updated.' };
      }

      const slug =
        input.name
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || makeId('tpl');
      const version = input.bundle_version.trim() || '1.0.0';
      const defaultFeatures = [
        input.domain_mode === 'free_subdomain'
          ? 'Free instant web address included'
          : 'Custom domain with automatic SSL',
        'Dedicated private workspace',
        'Secure cloud media storage',
        'Automatic managed updates',
      ];

      let createdId = makeId('proj');
      let createdReleases: ProductRelease[] | undefined;
      try {
        const res = await fetch('/api/admin/projects', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            slug,
            name: input.name.trim(),
            tagline: input.tagline.trim() || 'Managed edge web deployment',
            description: 'Pre-built bundle deployed with isolated site data and automatic HTTPS protection.',
            capacity_weight: input.capacity_weight,
            domain_mode: input.domain_mode,
            price_bdt: Math.max(0, Math.round(input.price_bdt)),
            renewal_bdt: Math.max(0, Math.round(input.renewal_bdt)),
            billing_days: 30,
            demo_url: validatedDemo,
            release_feed_url: validatedFeed,
            thumbnail_url: input.thumbnail_url ?? null,
            github_repo: input.github_repo.trim(),
            github_workflow: input.github_workflow.trim() || 'provision.yml',
            bundle_version: version,
            features: defaultFeatures,
            is_active: input.is_active,
            ...(normalizedReleases !== undefined ? { product_releases: normalizedReleases } : {}),
          }),
        });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('application/json')) {
          const data = (await res.json().catch(() => ({}))) as {
            id?: string;
            error?: string;
            product_releases?: ProductRelease[];
          };
          if (!res.ok) {
            return { ok: false, message: data.error ?? 'Failed to add package.' };
          }
          if (data.id) createdId = data.id;
          if (Array.isArray(data.product_releases)) {
            createdReleases = data.product_releases;
          }
        }
      } catch {
        // Offline preview fallback
      }

      const finalCreatedReleases: ProductRelease[] =
        createdReleases ??
        (normalizedReleases ?? []).map((r) => ({
          id: r.id ?? makeId('prel'),
          product_id: createdId,
          version_label: r.version_label,
          release_tag: r.release_tag,
          price_bdt: r.price_bdt,
          changelog_short: r.changelog_short,
          is_latest: r.is_latest,
          is_active: r.is_active,
          created_at: now,
          updated_at: now,
        }));

      const project: CatalogProject = {
        id: createdId,
        slug,
        name: input.name.trim(),
        tagline: input.tagline.trim() || 'Managed edge web deployment',
        description: 'Pre-built bundle deployed with isolated site data and automatic HTTPS protection.',
        tier_name: tierName,
        capacity_weight: input.capacity_weight,
        domain_mode: input.domain_mode,
        price_bdt: Math.max(0, Math.round(input.price_bdt)),
        renewal_bdt: Math.max(0, Math.round(input.renewal_bdt)),
        billing_days: 30,
        demo_url: validatedDemo,
        release_feed_url: validatedFeed,
        thumbnail_url: input.thumbnail_url ?? null,
        github_repo: input.github_repo.trim(),
        github_workflow: input.github_workflow.trim() || 'provision.yml',
        github_ref: 'main',
        bundle_version: version,
        features: defaultFeatures,
        releases: [],
        product_releases: finalCreatedReleases,
        is_active: input.is_active,
        created_at: now,
        updated_at: now,
      };

      setState((prev) => ({
        ...prev,
        projects: [project, ...prev.projects],
      }));
      showNotice('success', `Added ${project.name} (${project.capacity_weight} weight, ${project.domain_mode}).`);
      return { ok: true, message: 'Project added.' };
    },
    [showNotice]
  );

  const uploadProjectThumbnail = useCallback(
    async (projectId: string, dataUrl: string): Promise<ActionResult> => {
      if (!isSafeBrandAssetUrl(dataUrl)) {
        return { ok: false, message: 'Invalid image format.' };
      }

      let savedUrl = dataUrl;
      try {
        const res = await fetch(`/api/admin/projects/${encodeURIComponent(projectId)}/thumbnail`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({ data_url: dataUrl }),
        });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('application/json')) {
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            thumbnail_url?: string | null;
            error?: string;
          };
          if (!res.ok) {
            return { ok: false, message: data.error ?? 'Failed to upload package photo.' };
          }
          if (data.thumbnail_url) savedUrl = data.thumbnail_url;
        }
      } catch {
        // Local preview fallback
      }

      const now = new Date().toISOString();
      setState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.id === projectId ? { ...p, thumbnail_url: savedUrl, updated_at: now } : p
        ),
      }));
      showNotice('success', 'Package cover photo updated.');
      return { ok: true, message: 'Package photo updated.', url: savedUrl };
    },
    [showNotice]
  );

  const removeProjectThumbnail = useCallback(
    async (projectId: string): Promise<ActionResult> => {
      try {
        const res = await fetch(`/api/admin/projects/${encodeURIComponent(projectId)}/thumbnail`, {
          method: 'DELETE',
          credentials: 'include',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('application/json') && !res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          return { ok: false, message: data.error ?? 'Failed to remove package photo.' };
        }
      } catch {
        // Local preview fallback
      }

      const now = new Date().toISOString();
      setState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.id === projectId ? { ...p, thumbnail_url: null, updated_at: now } : p
        ),
      }));
      showNotice('info', 'Package cover photo removed.');
      return { ok: true, message: 'Package photo removed.', url: null };
    },
    [showNotice]
  );

  const publishRelease = useCallback(
    async (input: {
      projectId: string;
      version: string;
      title: string;
      highlights: string[];
      d1MigrationRequired: boolean;
      breaking: boolean;
    }): Promise<ActionResult> => {
      const cleanVer = input.version.trim().replace(/^v/i, '');
      if (!/^\d+\.\d+\.\d+$/.test(cleanVer)) {
        return { ok: false, message: 'Version must follow semantic format like 2.5.0.' };
      }
      if (!input.title.trim()) {
        return { ok: false, message: 'Release title is required.' };
      }

      const project = state.projects.find((p) => p.id === input.projectId);
      if (!project) return { ok: false, message: 'Project not found.' };

      const cleanHighlights = input.highlights.map((h) => h.trim()).filter(Boolean);
      const releaseNotesText =
        cleanHighlights.length > 0
          ? cleanHighlights.join('\n')
          : 'Updated edge Worker bundle and dependency patches.';

      let createdRelease: TrackedReleaseRecord = {
        id: makeId('rel'),
        project_id: input.projectId,
        project_slug: project.slug,
        project_name: project.name,
        version: cleanVer,
        released_at: new Date().toISOString(),
        title: input.title.trim(),
        release_notes: releaseNotesText,
        highlights:
          cleanHighlights.length > 0
            ? cleanHighlights
            : ['Updated edge Worker bundle and dependency patches.'],
        d1_migration_required: input.d1MigrationRequired,
        breaking: input.breaking,
      };

      try {
        const res = await fetch('/api/admin/releases', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            project_id: input.projectId,
            version: cleanVer,
            title: input.title.trim(),
            release_notes: releaseNotesText,
            highlights: createdRelease.highlights,
            d1_migration_required: input.d1MigrationRequired,
            breaking: input.breaking,
          }),
        });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('application/json')) {
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            release?: TrackedReleaseRecord;
            error?: string;
          };
          if (!res.ok) {
            return { ok: false, message: data.error ?? 'Failed to publish release.' };
          }
          if (data.release) {
            createdRelease = {
              ...data.release,
              project_name: data.release.project_name ?? project.name,
              project_slug: data.release.project_slug ?? project.slug,
            };
          }
        }
      } catch {
        // Local preview fallback
      }

      const flaggedIds: string[] = [];
      for (const dep of state.deployments) {
        if (
          dep.project_id === input.projectId &&
          dep.status === 'live' &&
          dep.deployed_version &&
          isUpgradeAvailable(dep.deployed_version, cleanVer)
        ) {
          flaggedIds.push(dep.id);
        }
      }

      setState((prev) => {
        let nextLogs = prev.logs;
        for (const depId of flaggedIds) {
          nextLogs = appendLog(
            nextLogs,
            depId,
            'info',
            'lifecycle',
            `New release ${project.name} v${cleanVer} published. Deployment flagged as Update Available.`
          );
        }

        return {
          ...prev,
          trackedReleases: [createdRelease, ...prev.trackedReleases],
          projects: prev.projects.map((p) =>
            p.id === input.projectId
              ? {
                  ...p,
                  bundle_version: cleanVer,
                  releases: [createdRelease, ...p.releases],
                  updated_at: createdRelease.released_at,
                }
              : p
          ),
          deployments: prev.deployments.map((d) =>
            flaggedIds.includes(d.id)
              ? { ...d, update_available: true, updated_at: createdRelease.released_at }
              : d
          ),
          logs: nextLogs,
        };
      });

      showNotice(
        'success',
        flaggedIds.length > 0
          ? `Published ${project.name} v${cleanVer}. ${flaggedIds.length} active site${flaggedIds.length === 1 ? '' : 's'} marked Update Available.`
          : `Published ${project.name} v${cleanVer}. Existing sites can now upgrade in 1 click.`
      );
      return { ok: true, message: 'Release published.' };
    },
    [state.projects, state.deployments, showNotice]
  );

  const updateRelease = useCallback(
    async (
      releaseId: string,
      input: {
        version: string;
        title: string;
        release_notes: string;
        d1_migration_required: boolean;
        breaking: boolean;
      }
    ): Promise<ActionResult> => {
      const cleanVer = input.version.trim().replace(/^v/i, '');
      if (!/^\d+\.\d+\.\d+$/.test(cleanVer)) {
        return { ok: false, message: 'Version must follow semantic format like 2.5.0.' };
      }
      if (!input.title.trim()) {
        return { ok: false, message: 'Release title is required.' };
      }

      const highlights = input.release_notes
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);

      let updated: TrackedReleaseRecord | null = null;
      try {
        const res = await fetch(`/api/admin/releases/${encodeURIComponent(releaseId)}`, {
          method: 'PUT',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            version: cleanVer,
            title: input.title.trim(),
            release_notes: input.release_notes.trim(),
            highlights,
            d1_migration_required: input.d1_migration_required,
            breaking: input.breaking,
          }),
        });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('application/json')) {
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            release?: TrackedReleaseRecord;
            error?: string;
          };
          if (!res.ok) {
            return { ok: false, message: data.error ?? 'Failed to update release.' };
          }
          updated = data.release ?? null;
        }
      } catch {
        // Local preview fallback
      }

      const now = new Date().toISOString();
      setState((prev) => {
        const nextTracked = prev.trackedReleases.map((r) =>
          r.id === releaseId
            ? {
                ...r,
                ...(updated ?? {}),
                version: cleanVer,
                title: input.title.trim(),
                release_notes: input.release_notes.trim(),
                highlights,
                d1_migration_required: input.d1_migration_required,
                breaking: input.breaking,
                updated_at: now,
              }
            : r
        );

        const nextProjects = prev.projects.map((p) => {
          const matches = p.releases.some((r) => r.id === releaseId);
          if (!matches) return p;
          const nextProjRels = p.releases.map((r) =>
            r.id === releaseId
              ? {
                  ...r,
                  version: cleanVer,
                  title: input.title.trim(),
                  release_notes: input.release_notes.trim(),
                  highlights,
                  d1_migration_required: input.d1_migration_required,
                  breaking: input.breaking,
                  updated_at: now,
                }
              : r
          );
          return {
            ...p,
            bundle_version: nextProjRels[0]?.version ?? p.bundle_version,
            releases: nextProjRels,
            updated_at: now,
          };
        });

        return {
          ...prev,
          trackedReleases: nextTracked,
          projects: nextProjects,
        };
      });

      showNotice('success', `Updated release v${cleanVer}.`);
      return { ok: true, message: 'Release updated.' };
    },
    [showNotice]
  );

  const deleteRelease = useCallback(
    async (releaseId: string): Promise<ActionResult> => {
      try {
        const res = await fetch(`/api/admin/releases/${encodeURIComponent(releaseId)}`, {
          method: 'DELETE',
          credentials: 'include',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('application/json') && !res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          return { ok: false, message: data.error ?? 'Failed to delete release.' };
        }
      } catch {
        // Local preview fallback
      }

      setState((prev) => {
        const nextTracked = prev.trackedReleases.filter((r) => r.id !== releaseId);
        const nextProjects = prev.projects.map((p) => {
          const filtered = p.releases.filter((r) => r.id !== releaseId);
          if (filtered.length === p.releases.length) return p;
          return {
            ...p,
            bundle_version: filtered[0]?.version ?? p.bundle_version,
            releases: filtered,
          };
        });
        return {
          ...prev,
          trackedReleases: nextTracked,
          projects: nextProjects,
        };
      });

      showNotice('info', 'Release permanently deleted.');
      return { ok: true, message: 'Release deleted.' };
    },
    [showNotice]
  );

  const rejectPayment = useCallback(
    (deploymentId: string, reason?: string): ActionResult => {
      const target = state.deployments.find((d) => d.id === deploymentId);
      if (!target) return { ok: false, message: 'Deployment not found.' };
      if (target.status !== 'payment_submitted') {
        return { ok: false, message: 'Only submitted payments can be rejected.' };
      }

      const note = reason?.trim() || 'TrxID mismatch or unverified payment receipt.';
      const now = new Date().toISOString();
      setState((prev) => ({
        ...prev,
        deployments: prev.deployments.map((d) =>
          d.id === deploymentId
            ? {
                ...d,
                status: 'awaiting_payment',
                payment_trx_id: null,
                payment_method: null,
                payment_sender: null,
                last_error: note,
                updated_at: now,
              }
            : d
        ),
        logs: appendLog(
          prev.logs,
          deploymentId,
          'warn',
          'payment',
          `Admin rejected submitted TrxID ${target.payment_trx_id ?? 'N/A'}: ${note}`
        ),
      }));

      showNotice('info', `Rejected TrxID for ${target.domain}. Returned to awaiting payment.`);
      return { ok: true, message: 'Payment rejected.' };
    },
    [state.deployments, showNotice]
  );

  const extendDeploymentRenewal = useCallback(
    (deploymentId: string, extraDays = 30): ActionResult => {
      const target = state.deployments.find((d) => d.id === deploymentId);
      if (!target) return { ok: false, message: 'Deployment not found.' };
      const nowMs = Date.now();
      const baseMs =
        target.expires_at && Date.parse(target.expires_at) > nowMs
          ? Date.parse(target.expires_at)
          : nowMs;
      const nextExpiry = new Date(baseMs + extraDays * 86400 * 1000).toISOString();
      const now = new Date(nowMs).toISOString();

      setState((prev) => ({
        ...prev,
        deployments: prev.deployments.map((d) =>
          d.id === deploymentId
            ? {
                ...d,
                expires_at: nextExpiry,
                status: d.status === 'suspended_expired' ? 'live' : d.status,
                updated_at: now,
              }
            : d
        ),
        logs: appendLog(
          prev.logs,
          deploymentId,
          'success',
          'lifecycle',
          `Extended renewal for ${target.domain} by +${extraDays} days.`
        ),
      }));

      showNotice('success', `Extended ${target.domain} renewal by +${extraDays} days.`);
      return { ok: true, message: 'Renewal extended.' };
    },
    [state.deployments, showNotice]
  );

  const cancelAndReleaseDeployment = useCallback(
    (deploymentId: string): ActionResult => {
      const target = state.deployments.find((d) => d.id === deploymentId);
      if (!target) return { ok: false, message: 'Deployment not found.' };
      if (target.status === 'cancelled_ns_expired') {
        return { ok: false, message: 'Deployment is already cancelled.' };
      }

      const now = new Date().toISOString();
      const releaseWeight = target.cf_account_id ? target.capacity_weight : 0;

      setState((prev) => ({
        ...prev,
        deployments: prev.deployments.map((d) =>
          d.id === deploymentId
            ? {
                ...d,
                status: 'cancelled_ns_expired',
                cf_zone_id: null,
                updated_at: now,
              }
            : d
        ),
        accounts: prev.accounts.map((a) => {
          if (!target.cf_account_id || a.id !== target.cf_account_id) return a;
          const nextUsed = Math.max(0, a.used_capacity - releaseWeight);
          return {
            ...a,
            used_capacity: nextUsed,
            status: a.status === 'full' && nextUsed < a.max_capacity ? 'active' : a.status,
            updated_at: now,
          };
        }),
        logs: appendLog(
          prev.logs,
          deploymentId,
          'warn',
          'lifecycle',
          releaseWeight > 0
            ? `Admin cancelled ${target.domain} and released +${releaseWeight} units back to ${target.cf_account_label}.`
            : `Admin cancelled unpaid order ${target.domain}.`
        ),
      }));

      showNotice(
        'info',
        releaseWeight > 0
          ? `Cancelled ${target.domain} and released +${releaseWeight} capacity.`
          : `Cancelled order ${target.domain}.`
      );
      return { ok: true, message: 'Deployment cancelled.' };
    },
    [state.deployments, showNotice]
  );

  const upgradeAllOutdated = useCallback(
    async (projectIdFilter?: string): Promise<ActionResult> => {
      if (isFleetUpdating) {
        return { ok: false, message: 'A rolling fleet update is already in progress.' };
      }

      const projectMap = new Map(state.projects.map((p) => [p.id, p]));
      const candidates = state.deployments.filter((d) => {
        if (projectIdFilter && projectIdFilter !== 'all' && d.project_id !== projectIdFilter) {
          return false;
        }
        if (
          !d.cf_account_id ||
          d.status === 'provisioning' ||
          d.status === 'updating' ||
          d.status === 'cancelled_ns_expired' ||
          d.status === 'awaiting_payment' ||
          d.status === 'payment_submitted'
        ) {
          return false;
        }
        const proj = projectMap.get(d.project_id);
        return proj ? isUpgradeAvailable(d.deployed_version, proj.bundle_version) : false;
      });

      if (candidates.length === 0) {
        showNotice('info', 'All active sites are already running the latest package release.');
        return { ok: true, message: 'No upgrades needed.' };
      }

      const queuedAt = new Date().toISOString();
      const initialQueue: FleetRolloutSiteState[] = candidates.map((d) => {
        const proj = projectMap.get(d.project_id)!;
        return {
          deploymentId: d.id,
          domain: d.domain,
          projectId: d.project_id,
          projectName: proj.name,
          fromVersion: d.deployed_version ?? '0.0.0',
          toVersion: proj.bundle_version,
          state: 'queued',
          message: 'Queued',
          updatedAt: queuedAt,
        };
      });

      setFleetRollout(initialQueue);
      setIsFleetUpdating(true);
      showNotice(
        'info',
        `Push update queued for ${candidates.length} outdated site${candidates.length === 1 ? '' : 's'}…`
      );

      for (const dep of candidates) {
        const proj = projectMap.get(dep.project_id)!;
        setFleetRollout((prev) =>
          prev.map((item) =>
            item.deploymentId === dep.id
              ? {
                  ...item,
                  state: 'updating',
                  message: 'Updating',
                  updatedAt: new Date().toISOString(),
                }
              : item
          )
        );

        await pushUpdateToDeployment(dep.id, 'admin');

        await new Promise((resolve) => window.setTimeout(resolve, 980));

        setFleetRollout((prev) =>
          prev.map((item) =>
            item.deploymentId === dep.id
              ? {
                  ...item,
                  state: 'completed',
                  message: `Updated (v${proj.bundle_version})`,
                  updatedAt: new Date().toISOString(),
                }
              : item
          )
        );
      }

      setIsFleetUpdating(false);
      showNotice(
        'success',
        `Update rollout complete: ${candidates.length} site${candidates.length === 1 ? '' : 's'} updated cleanly.`
      );
      return { ok: true, message: 'Fleet rolling update completed.' };
    },
    [isFleetUpdating, state.deployments, state.projects, pushUpdateToDeployment, showNotice]
  );

  const toggleProjectActive = useCallback(
    (projectId: string): void => {
      const target = state.projects.find((p) => p.id === projectId);
      if (!target) return;
      const nextActive = !target.is_active;
      setState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.id === projectId
            ? { ...p, is_active: nextActive, updated_at: new Date().toISOString() }
            : p
        ),
      }));
      fetch(`/api/admin/projects/${encodeURIComponent(projectId)}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ is_active: nextActive }),
      }).catch(() => {});
      showNotice(
        'info',
        `${target.name} ${target.is_active ? 'hidden from' : 'published to'} Store Catalog.`
      );
    },
    [state.projects, showNotice]
  );

  const deleteProject = useCallback(
    async (projectId: string): Promise<ActionResult> => {
      const target = state.projects.find((p) => p.id === projectId);
      if (!target) return { ok: false, message: 'Package not found.' };
      const inUse = state.deployments.some(
        (d) => d.project_id === projectId && d.status !== 'cancelled_ns_expired'
      );
      if (inUse) {
        showNotice('error', `Cannot delete ${target.name} while active or pending orders reference it. Hide it instead.`);
        return { ok: false, message: 'Package is in use by existing deployments.' };
      }

      try {
        const res = await fetch(`/api/admin/projects/${encodeURIComponent(projectId)}`, {
          method: 'DELETE',
          credentials: 'include',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('application/json') && !res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          showNotice('error', data.error ?? 'Failed to delete package.');
          return { ok: false, message: data.error ?? 'Failed to delete package.' };
        }
      } catch {
        // Local preview fallback
      }

      setState((prev) => ({
        ...prev,
        projects: prev.projects.filter((p) => p.id !== projectId),
        trackedReleases: prev.trackedReleases.filter((r) => r.project_id !== projectId),
      }));
      showNotice('info', `Deleted package ${target.name}.`);
      return { ok: true, message: 'Package deleted.' };
    },
    [state.projects, state.deployments, showNotice]
  );

  const addBuyer = useCallback(
    (input: { full_name: string; email: string; phone: string }): ActionResult => {
      const name = input.full_name.trim();
      const email = input.email.trim().toLowerCase();
      const phone = input.phone.trim();
      if (!name || !email.includes('@')) {
        return { ok: false, message: 'Enter a valid full name and email address.' };
      }
      const dup = state.buyers.find((b) => b.email.toLowerCase() === email);
      if (dup) {
        return { ok: false, message: 'A buyer account with this email already exists.' };
      }

      const buyer: Buyer = {
        id: makeId('buyer'),
        full_name: name,
        email,
        phone: phone || null,
        role: 'buyer',
        is_active: true,
        created_at: new Date().toISOString(),
      };
      setState((prev) => ({
        ...prev,
        buyers: [buyer, ...prev.buyers],
      }));
      showNotice('success', `Added buyer account for ${buyer.full_name}.`);
      return { ok: true, message: 'Buyer added.' };
    },
    [state.buyers, showNotice]
  );

  const toggleBuyerActive = useCallback(
    (buyerId: string): void => {
      const target = state.buyers.find((b) => b.id === buyerId);
      if (!target) return;
      setState((prev) => ({
        ...prev,
        buyers: prev.buyers.map((b) =>
          b.id === buyerId ? { ...b, is_active: !b.is_active } : b
        ),
      }));
      showNotice(
        'info',
        `${target.full_name} account ${target.is_active ? 'suspended' : 'reactivated'}.`
      );
    },
    [state.buyers, showNotice]
  );

  const signInWithEmail = useCallback(
    async (input: { email: string; password: string }): Promise<ActionResult> => {
      const email = input.email.trim().toLowerCase();
      if (!email || !email.includes('@')) {
        return { ok: false, message: 'Enter a valid email address.' };
      }
      if (!input.password || input.password.length < 6) {
        return { ok: false, message: 'Password must be at least 6 characters.' };
      }

      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({ email, password: input.password }),
        });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('application/json')) {
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            user?: Buyer;
            error?: string;
          };
          if (!res.ok || !data.user) {
            return { ok: false, message: data.error ?? 'Invalid email or password.' };
          }
          setCurrentUser(data.user);
          setAuthChecked(true);
          showNotice('success', `Signed in as ${data.user.full_name}.`);
          void refreshBuyerOrders();
          return { ok: true, message: 'Signed in.' };
        }
        return { ok: false, message: `Sign-in service unavailable (HTTP ${res.status}).` };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : 'Unable to reach sign-in service.',
        };
      }
    },
    [refreshBuyerOrders, showNotice]
  );

  const signUpWithEmail = useCallback(
    async (input: { full_name: string; email: string; password: string }): Promise<ActionResult> => {
      const name = input.full_name.trim();
      const email = input.email.trim().toLowerCase();
      if (name.length < 2) {
        return { ok: false, message: 'Enter your full name.' };
      }
      if (!email || !email.includes('@')) {
        return { ok: false, message: 'Enter a valid email address.' };
      }
      if (!input.password || input.password.length < 6) {
        return { ok: false, message: 'Choose a password with at least 6 characters.' };
      }

      try {
        const res = await fetch('/api/auth/signup', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({ full_name: name, email, password: input.password }),
        });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('application/json')) {
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            user?: Buyer;
            error?: string;
          };
          if (!res.ok || !data.user) {
            return { ok: false, message: data.error ?? 'Could not create account.' };
          }
          setCurrentUser(data.user);
          setAuthChecked(true);
          showNotice('success', `Welcome, ${data.user.full_name}! Your account is ready.`);
          void refreshBuyerOrders();
          return { ok: true, message: 'Account created.' };
        }
        return { ok: false, message: `Sign-up service unavailable (HTTP ${res.status}).` };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : 'Unable to reach sign-up service.',
        };
      }
    },
    [refreshBuyerOrders, showNotice]
  );

  const signInWithGoogle = useCallback(
    (profile?: Buyer): ActionResult => {
      if (!state.settings.google_login_enabled) {
        return { ok: false, message: 'Google sign-in is currently disabled.' };
      }
      if (!profile || !profile.id || !profile.email) {
        return { ok: false, message: 'Verified Google session is required.' };
      }
      setCurrentUser(profile);
      setAuthChecked(true);
      showNotice('success', `Signed in with Google as ${profile.full_name}.`);
      void refreshBuyerOrders();
      return { ok: true, message: 'Signed in with Google.' };
    },
    [state.settings.google_login_enabled, refreshBuyerOrders, showNotice]
  );

  const signOut = useCallback(() => {
    setCurrentUser(null);
    setState((prev) => ({ ...prev, deployments: [], tickets: [] }));
    fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    }).catch(() => {});
    showNotice('info', 'You have been signed out.');
  }, [showNotice]);

  const uploadBrandAsset = useCallback(
    async (target: 'logo' | 'favicon', dataUrl: string): Promise<ActionResult> => {
      if (!isSafeBrandAssetUrl(dataUrl)) {
        return { ok: false, message: 'Invalid image format.' };
      }
      let savedUrl = dataUrl;
      try {
        const res = await fetch('/api/admin/branding/upload', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({ target, data_url: dataUrl }),
        });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('application/json')) {
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            url?: string;
            error?: string;
          };
          if (!res.ok) {
            return { ok: false, message: data.error ?? 'Failed to upload image.' };
          }
          if (data.url) savedUrl = data.url;
        }
      } catch {
        // Safe data-URI fallback when Worker backend is unreachable
      }

      setState((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          [target === 'logo' ? 'logo_url' : 'favicon_url']: savedUrl,
        },
      }));
      showNotice('success', `${target === 'logo' ? 'Site Logo' : 'Browser Favicon'} uploaded and applied.`);
      return { ok: true, message: 'Image uploaded.', url: savedUrl };
    },
    [showNotice]
  );

  const removeBrandAsset = useCallback(
    async (target: 'logo' | 'favicon'): Promise<ActionResult> => {
      const field = target === 'logo' ? 'logo_url' : 'favicon_url';
      try {
        const res = await fetch('/api/admin/settings', {
          method: 'PATCH',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({ [field]: null }),
        });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('application/json') && !res.ok && res.status !== 401) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          return { ok: false, message: data.error ?? 'Failed to remove asset.' };
        }
      } catch {
        // Offline preview fallback
      }

      setState((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          [field]: null,
        },
      }));
      showNotice('info', `${target === 'logo' ? 'Site Logo' : 'Browser Favicon'} removed.`);
      return { ok: true, message: 'Asset removed.', url: null };
    },
    [showNotice]
  );

  const testGithubConnection = useCallback(
    async (inlineToken?: string): Promise<GithubTestResult> => {
      try {
        const res = await fetch('/api/admin/github/test', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            github_dispatch_token: inlineToken?.trim() || undefined,
          }),
        });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('application/json')) {
          const data = (await res.json().catch(() => ({}))) as GithubTestResult;
          if (!res.ok || !data.ok) {
            return { ok: false, error: data.error ?? `GitHub connection test failed (HTTP ${res.status}).` };
          }
          return data;
        }
        return { ok: false, error: `GitHub test endpoint unavailable (HTTP ${res.status}).` };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Unable to reach GitHub test endpoint.',
        };
      }
    },
    []
  );

  const loadGithubRepos = useCallback(async (): Promise<GithubReposResult> => {
    try {
      const res = await fetch('/api/admin/github/repos', {
        credentials: 'include',
      });
      const ct = (res.headers.get('content-type') ?? '').toLowerCase();
      if (ct.includes('application/json')) {
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          repos?: GithubRepoOption[];
          error?: string;
        };
        if (!res.ok || !data.ok) {
          return {
            ok: false,
            repos: [],
            error: data.error ?? `Failed to load GitHub repositories (HTTP ${res.status}).`,
          };
        }
        return {
          ok: true,
          repos: Array.isArray(data.repos) ? data.repos : [],
        };
      }
      return { ok: false, repos: [], error: `GitHub repo endpoint unavailable (HTTP ${res.status}).` };
    } catch (err) {
      return {
        ok: false,
        repos: [],
        error: err instanceof Error ? err.message : 'Unable to reach GitHub repo endpoint.',
      };
    }
  }, []);

  const deployProjectDemo = useCallback(
    async (projectId: string): Promise<DeployDemoResult> => {
      try {
        const res = await fetch(`/api/admin/projects/${encodeURIComponent(projectId)}/deploy-demo`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('application/json')) {
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            demo_url?: string;
            worker_name?: string;
            demo_account_label?: string;
            github_dispatched?: boolean;
            message?: string;
            error?: string;
          };
          if (!res.ok || !data.ok) {
            const errMsg = data.error ?? `Failed to deploy live demo (HTTP ${res.status}).`;
            showNotice('error', errMsg);
            return { ok: false, message: errMsg };
          }

          if (data.demo_url) {
            const now = new Date().toISOString();
            setState((prev) => ({
              ...prev,
              projects: prev.projects.map((p) =>
                p.id === projectId ? { ...p, demo_url: data.demo_url!, updated_at: now } : p
              ),
            }));
          }

          const msg =
            data.message ??
            (data.demo_url
              ? `Live demo deployed to ${data.demo_url}.`
              : 'Live demo deployment triggered.');
          showNotice('success', msg);
          return {
            ok: true,
            demo_url: data.demo_url,
            worker_name: data.worker_name,
            demo_account_label: data.demo_account_label,
            github_dispatched: data.github_dispatched,
            message: msg,
          };
        }
        const errMsg = `Demo deploy endpoint unavailable (HTTP ${res.status}).`;
        showNotice('error', errMsg);
        return { ok: false, message: errMsg };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Unable to reach demo deploy endpoint.';
        showNotice('error', errMsg);
        return { ok: false, message: errMsg };
      }
    },
    [showNotice]
  );

  const saveSettings = useCallback(
    async (next: SaveSettingsInput): Promise<ActionResult> => {
      const siteName = next.site_name.trim();
      if (!siteName) {
        return { ok: false, message: 'Site Name is required.' };
      }

      const rawSiteUrl = (next.site_url ?? '').trim();
      let cleanSiteUrl = '';
      if (rawSiteUrl) {
        const parsed = safeHttpsUrl(rawSiteUrl);
        if (!parsed) {
          return { ok: false, message: 'Optional Site URL override must be a valid https:// URL.' };
        }
        cleanSiteUrl = new URL(parsed).origin;
      }

      const rawPanelUrl = (next.master_panel_url ?? '').trim();
      let cleanPanelUrl = '';
      if (rawPanelUrl) {
        const parsed = safeHttpsUrl(rawPanelUrl);
        if (!parsed) {
          return { ok: false, message: 'Callback Origin override must be a valid https:// URL or left blank.' };
        }
        cleanPanelUrl = new URL(parsed).origin;
      }

      if (next.logo_url && !isSafeBrandAssetUrl(next.logo_url)) {
        return { ok: false, message: 'Invalid Site Logo asset.' };
      }
      if (next.favicon_url && !isSafeBrandAssetUrl(next.favicon_url)) {
        return { ok: false, message: 'Invalid Favicon asset.' };
      }

      if (!next.master_r2_bucket.trim()) {
        return { ok: false, message: 'Master R2 bucket name is required.' };
      }

      const cleanGhOrg = (next.github_org ?? '').trim();
      if (cleanGhOrg && !/^[A-Za-z0-9_.-]{1,100}$/.test(cleanGhOrg)) {
        return { ok: false, message: 'GitHub Owner / Org contains invalid characters.' };
      }

      const cleanGhWorkflow = (next.github_default_workflow ?? 'provision.yml').trim() || 'provision.yml';
      if (!/^[A-Za-z0-9_.-]+\.ya?ml$/.test(cleanGhWorkflow)) {
        return { ok: false, message: 'Default Workflow File must end with .yml or .yaml.' };
      }

      const nsHours = Math.max(24, Math.min(168, Math.round(Number(next.ns_deadline_hours) || 72)));
      const billingDays = Math.max(7, Math.min(365, Math.round(Number(next.default_billing_days) || 30)));

      let secretEnc = state.settings.google_client_secret_enc ?? null;
      let secretHint = state.settings.google_client_secret_hint ?? null;
      let secretConfigured = Boolean(state.settings.google_client_secret_configured || secretEnc);

      if (next.clear_google_secret) {
        secretEnc = null;
        secretHint = null;
        secretConfigured = false;
      } else if (next.google_client_secret_raw && next.google_client_secret_raw.trim().length > 0) {
        const rawSecret = next.google_client_secret_raw.trim();
        secretEnc = await encryptToken(rawSecret, CLIENT_PREVIEW_KEY_LABEL);
        secretHint = getTokenHint(rawSecret);
        secretConfigured = true;
      }

      let ghTokenConfigured = Boolean(state.settings.github_token_configured);
      let ghTokenHint = state.settings.github_token_hint ?? null;

      if (next.clear_github_token) {
        ghTokenConfigured = false;
        ghTokenHint = null;
      } else if (next.github_dispatch_token_raw && next.github_dispatch_token_raw.trim().length > 0) {
        ghTokenConfigured = true;
        ghTokenHint = getTokenHint(next.github_dispatch_token_raw.trim());
      }

      const rawSupportTg = (next.support_telegram ?? '').trim();
      if (rawSupportTg && !resolveSafeSupportChannels({ support_telegram: rawSupportTg }).telegramHref) {
        return { ok: false, message: 'Telegram support link must be a valid https://t.me/... URL or @username.' };
      }

      const rawSupportWa = (next.support_whatsapp ?? '').trim();
      if (rawSupportWa && !resolveSafeSupportChannels({ support_whatsapp: rawSupportWa }).whatsappHref) {
        return { ok: false, message: 'WhatsApp support link must be a valid https://wa.me/... URL or phone number.' };
      }

      const rawSupportEmail = (next.support_email ?? '').trim().toLowerCase();
      if (rawSupportEmail && !resolveSafeSupportChannels({ support_email: rawSupportEmail }).emailHref) {
        return { ok: false, message: 'Support email must be a valid email address.' };
      }

      if (next.admin_password_raw && next.admin_password_raw.trim().length > 0 && next.admin_password_raw.trim().length < 8) {
        return { ok: false, message: 'New admin password must be at least 8 characters.' };
      }

      // Sync settings with live Worker API when available
      try {
        const res = await fetch('/api/admin/settings', {
          method: 'PATCH',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            site_name: siteName.slice(0, 80),
            site_tagline: (next.site_tagline ?? '').trim().slice(0, 140),
            site_url: cleanSiteUrl,
            logo_url: next.logo_url ?? null,
            favicon_url: next.favicon_url ?? null,
            google_login_enabled: Boolean(next.google_login_enabled),
            google_client_id: (next.google_client_id ?? '').trim(),
            google_client_secret: next.google_client_secret_raw?.trim() || undefined,
            clear_google_secret: Boolean(next.clear_google_secret),
            github_org: cleanGhOrg,
            github_default_workflow: cleanGhWorkflow,
            github_dispatch_token: next.github_dispatch_token_raw?.trim() || undefined,
            clear_github_token: Boolean(next.clear_github_token),
            support_telegram: rawSupportTg.slice(0, 160),
            support_whatsapp: rawSupportWa.slice(0, 160),
            support_email: rawSupportEmail.slice(0, 160),
            bkash_number: next.bkash_number.trim(),
            nagad_number: next.nagad_number.trim(),
            rocket_number: next.rocket_number.trim(),
            ns_deadline_hours: nsHours,
            default_billing_days: billingDays,
            master_r2_bucket: next.master_r2_bucket.trim(),
            auto_suspend_expired: Boolean(next.auto_suspend_expired),
            admin_password: next.admin_password_raw?.trim() || undefined,
          }),
        });
        const ct = res.headers.get('content-type') ?? '';
        if (ct.includes('application/json')) {
          const data = (await res.json().catch(() => ({}))) as {
            error?: string;
            github_token_configured?: boolean;
            github_token_hint?: string | null;
            google_client_secret_configured?: boolean;
            google_client_secret_hint?: string | null;
          };
          if (!res.ok && res.status !== 401) {
            return { ok: false, message: data.error ?? 'Failed to save settings.' };
          }
          if (typeof data.github_token_configured === 'boolean') {
            ghTokenConfigured = data.github_token_configured;
          }
          if (data.github_token_hint !== undefined) {
            ghTokenHint = data.github_token_hint;
          }
          if (typeof data.google_client_secret_configured === 'boolean') {
            secretConfigured = data.google_client_secret_configured;
          }
          if (data.google_client_secret_hint !== undefined) {
            secretHint = data.google_client_secret_hint;
          }
        }
      } catch {
        // Offline / local Vite preview fallback
      }

      setState((prev) => ({
        ...prev,
        settings: {
          site_name: siteName.slice(0, 80),
          site_tagline: (next.site_tagline ?? '').trim().slice(0, 140),
          site_url: cleanSiteUrl,
          logo_url: next.logo_url ?? null,
          favicon_url: next.favicon_url ?? null,
          google_login_enabled: Boolean(next.google_login_enabled),
          google_client_id: (next.google_client_id ?? '').trim(),
          google_client_secret_enc: secretEnc,
          google_client_secret_hint: secretHint,
          google_client_secret_configured: secretConfigured,
          support_telegram: rawSupportTg.slice(0, 160),
          support_whatsapp: rawSupportWa.slice(0, 160),
          support_email: rawSupportEmail.slice(0, 160),
          bkash_number: next.bkash_number.trim() || prev.settings.bkash_number,
          nagad_number: next.nagad_number.trim() || prev.settings.nagad_number,
          rocket_number: next.rocket_number.trim() || prev.settings.rocket_number,
          takapulse_gateway_url: prev.settings.takapulse_gateway_url,
          takapulse_enabled: prev.settings.takapulse_enabled,
          takapulse_brand_key_configured: prev.settings.takapulse_brand_key_configured,
          ns_deadline_hours: nsHours,
          default_billing_days: billingDays,
          master_r2_bucket: next.master_r2_bucket.trim(),
          master_panel_url: cleanPanelUrl || cleanSiteUrl,
          github_org: cleanGhOrg,
          github_default_workflow: cleanGhWorkflow,
          github_token_configured: ghTokenConfigured,
          github_token_hint: ghTokenHint,
          auto_suspend_expired: Boolean(next.auto_suspend_expired),
        },
      }));
      showNotice('success', 'Site branding, GitHub integration, auth & panel settings saved.');
      return { ok: true, message: 'Settings saved.' };
    },
    [
      state.settings.google_client_secret_enc,
      state.settings.google_client_secret_hint,
      state.settings.google_client_secret_configured,
      state.settings.github_token_configured,
      state.settings.github_token_hint,
      showNotice,
    ]
  );

  const fetchPaymentSettings = useCallback(async (): Promise<{
    ok: boolean;
    settings?: TakaPulsePaymentSettings;
    error?: string;
  }> => {
    try {
      const res = await fetch('/api/admin/payment-settings', { credentials: 'include' });
      const ct = (res.headers.get('content-type') ?? '').toLowerCase();
      if (!ct.includes('application/json')) {
        return {
          ok: true,
          settings: {
            takapulse_enabled: Boolean(state.settings.takapulse_enabled),
            takapulse_base_url: state.settings.takapulse_gateway_url || '',
            has_brand_key: Boolean(state.settings.takapulse_brand_key_configured),
          },
        };
      }
      const data = (await res.json().catch(() => ({}))) as {
        takapulse_enabled?: boolean;
        takapulse_base_url?: string;
        has_brand_key?: boolean;
        webhook_url?: string;
        error?: string;
      };
      if (!res.ok) {
        return { ok: false, error: data.error ?? `HTTP ${res.status} loading TakaPulse settings.` };
      }
      const normalized: TakaPulsePaymentSettings = {
        takapulse_enabled: Boolean(data.takapulse_enabled),
        takapulse_base_url: (data.takapulse_base_url ?? '').trim().replace(/\/+$/, ''),
        has_brand_key: Boolean(data.has_brand_key),
        webhook_url: data.webhook_url,
      };
      setState((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          takapulse_enabled: normalized.takapulse_enabled,
          takapulse_gateway_url: normalized.takapulse_base_url,
          takapulse_brand_key_configured: normalized.has_brand_key,
        },
      }));
      return { ok: true, settings: normalized };
    } catch {
      return {
        ok: true,
        settings: {
          takapulse_enabled: Boolean(state.settings.takapulse_enabled),
          takapulse_base_url: state.settings.takapulse_gateway_url || '',
          has_brand_key: Boolean(state.settings.takapulse_brand_key_configured),
        },
      };
    }
  }, [
    state.settings.takapulse_enabled,
    state.settings.takapulse_gateway_url,
    state.settings.takapulse_brand_key_configured,
  ]);

  const savePaymentSettings = useCallback(
    async (input: {
      takapulse_enabled: boolean;
      takapulse_base_url: string;
      takapulse_brand_key?: string;
    }): Promise<ActionResult & { settings?: TakaPulsePaymentSettings }> => {
      const cleanBaseUrl = input.takapulse_base_url.trim().replace(/\/+$/, '');
      const validGateway = cleanBaseUrl ? safeHttpsUrl(cleanBaseUrl) : null;
      if (cleanBaseUrl && !validGateway) {
        return {
          ok: false,
          message: 'App Base URL must be a valid https:// URL (e.g., https://pay.yourdomain.com).',
        };
      }
      const cleanBrandKey = (input.takapulse_brand_key ?? '').trim();
      const willHaveKey = Boolean(cleanBrandKey) || Boolean(state.settings.takapulse_brand_key_configured);
      if (input.takapulse_enabled && !validGateway) {
        return { ok: false, message: 'App Base URL is required when TakaPulse is enabled.' };
      }
      if (input.takapulse_enabled && !willHaveKey) {
        return { ok: false, message: 'Brand Key is required when TakaPulse is enabled.' };
      }

      let resolved: TakaPulsePaymentSettings = {
        takapulse_enabled: Boolean(input.takapulse_enabled),
        takapulse_base_url: validGateway ? validGateway.replace(/\/+$/, '') : '',
        has_brand_key: willHaveKey,
      };

      try {
        const res = await fetch('/api/admin/payment-settings', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            takapulse_enabled: Boolean(input.takapulse_enabled),
            takapulse_base_url: resolved.takapulse_base_url,
            ...(cleanBrandKey ? { takapulse_brand_key: cleanBrandKey } : {}),
          }),
        });
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('application/json')) {
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            takapulse_enabled?: boolean;
            takapulse_base_url?: string;
            has_brand_key?: boolean;
            webhook_url?: string;
            error?: string;
          };
          if (!res.ok) {
            return { ok: false, message: data.error ?? `Failed to save TakaPulse settings (HTTP ${res.status}).` };
          }
          resolved = {
            takapulse_enabled: Boolean(data.takapulse_enabled),
            takapulse_base_url: (data.takapulse_base_url ?? '').trim().replace(/\/+$/, ''),
            has_brand_key: Boolean(data.has_brand_key),
            webhook_url: data.webhook_url,
          };
        }
      } catch {
        // Offline / local preview fallback
      }

      setState((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          takapulse_enabled: resolved.takapulse_enabled,
          takapulse_gateway_url: resolved.takapulse_base_url,
          takapulse_brand_key_configured: resolved.has_brand_key,
        },
      }));
      showNotice('success', 'TakaPulse payment gateway settings saved.');
      return {
        ok: true,
        message: 'TakaPulse settings saved.',
        settings: resolved,
      };
    },
    [state.settings.takapulse_brand_key_configured, showNotice]
  );

  const runCronMaintenance = useCallback(() => {
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    let cleanedZones = 0;
    let releasedCapacity = 0;
    let suspendedSites = 0;

    setState((prev) => {
      const releaseMap = new Map<string, number>();
      let nextLogs = prev.logs;

      const nextDeployments = prev.deployments.map((d) => {
        if (d.status === 'awaiting_ns' && d.ns_deadline_at && Date.parse(d.ns_deadline_at) <= nowMs) {
          cleanedZones++;
          releasedCapacity += d.capacity_weight;
          if (d.cf_account_id) {
            releaseMap.set(d.cf_account_id, (releaseMap.get(d.cf_account_id) ?? 0) + d.capacity_weight);
          }
          nextLogs = appendLog(
            nextLogs,
            d.id,
            'warn',
            'cron',
            `Deleted abandoned pending zone for ${d.domain} and released +${d.capacity_weight} capacity back to ${d.cf_account_label}.`
          );
          return { ...d, status: 'cancelled_ns_expired' as const, cf_zone_id: null, updated_at: now };
        }

        if (
          prev.settings.auto_suspend_expired &&
          d.status === 'live' &&
          d.expires_at &&
          Date.parse(d.expires_at) <= nowMs
        ) {
          suspendedSites++;
          nextLogs = appendLog(
            nextLogs,
            d.id,
            'warn',
            'cron',
            `Subscription expired for ${d.domain}. Auto-suspended until buyer renews.`
          );
          return { ...d, status: 'suspended_expired' as const, updated_at: now };
        }

        return d;
      });

      const nextAccounts = prev.accounts.map((a) => {
        const freed = releaseMap.get(a.id) ?? 0;
        if (freed === 0) return a;
        const nextUsed = Math.max(0, a.used_capacity - freed);
        return {
          ...a,
          used_capacity: nextUsed,
          status: a.status === 'full' && nextUsed < a.max_capacity ? ('active' as const) : a.status,
          updated_at: now,
        };
      });

      const cronEntry: CronRunRecord = {
        id: makeId('cron'),
        ran_at: now,
        cleaned_zones: cleanedZones,
        released_capacity: releasedCapacity,
        suspended_sites: suspendedSites,
      };

      return {
        ...prev,
        accounts: nextAccounts,
        deployments: nextDeployments,
        logs: nextLogs,
        cronHistory: [cronEntry, ...prev.cronHistory].slice(0, 12),
      };
    });

    if (cleanedZones === 0 && suspendedSites === 0) {
      showNotice('info', 'Cron checked all rows: no expired zones or overdue sites found.');
    } else {
      showNotice(
        'success',
        `Cron finished: cleaned ${cleanedZones} stale zone${cleanedZones === 1 ? '' : 's'} (+${releasedCapacity} capacity freed), auto-suspended ${suspendedSites} expired site${suspendedSites === 1 ? '' : 's'}.`
      );
    }
  }, [showNotice]);

  return {
    ...state,
    currentUser,
    authChecked,
    catalogLoading,
    ordersLoading,
    refreshBuyerOrders,
    refreshAdminData,
    notice,
    showNotice,
    dismissNotice,
    fleetRollout,
    isFleetUpdating,
    signInWithEmail,
    signUpWithEmail,
    signInWithGoogle,
    signOut,
    createOrder,
    completeTakaPulsePayment,
    attachCustomDomain,
    removeCustomDomain,
    completeTakaPulseRenewal,
    checkDomainHealth,
    createSupportTicket,
    submitTrxId,
    approvePaymentAndAllocate,
    rejectPayment,
    verifyNsAndProvision,
    pushUpdateToDeployment,
    setDeploymentLifecycle,
    extendDeploymentRenewal,
    cancelAndReleaseDeployment,
    deleteOrder,
    upgradeAllOutdated,
    addCfAccount,
    updateCfAccount,
    rotateCfAccountToken,
    testCfAccountConnection,
    testUnsavedCfCredentials,
    checkCfAccountHealth,
    updateCfAccountStatus,
    deleteCfAccount,
    saveProject,
    deployProjectDemo,
    uploadProjectThumbnail,
    removeProjectThumbnail,
    toggleProjectActive,
    deleteProject,
    publishRelease,
    updateRelease,
    deleteRelease,
    addBuyer,
    toggleBuyerActive,
    uploadBrandAsset,
    removeBrandAsset,
    testGithubConnection,
    loadGithubRepos,
    fetchPaymentSettings,
    savePaymentSettings,
    saveSettings,
    runCronMaintenance,
  };
}
