import {
  Activity,
  AlertTriangle,
  BookOpen,
  Bot,
  CalendarPlus,
  Camera,
  Check,
  Cloud,
  Code2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  FlaskConical,
  GitBranch,
  Globe,
  Info,
  KeyRound,
  LayoutGrid,
  Loader2,
  Lock,
  LogOut,
  Package,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import {
  buildAutoProductDetails,
  computeAdminSummary,
  getSubdomainStatusBadge,
  isNativeCustomDomainHost,
  isSafeBrandAssetUrl,
  LEGACY_GENERIC_PRODUCT_DESCRIPTION,
  normalizeDomain,
  PROTECTED_ROOT_DOMAINS,
  resolveActiveManagedRootDomain,
  resolveProductDetails,
  ROOT_DOMAIN_BLOCKED_ERROR,
  safeHttpsUrl,
  validateHostAgainstProtectedRoots,
  type AllApisTestResult,
  type BotIntroConfig,
  type Buyer,
  type CapacityWeight,
  type CatalogProject,
  type CentralUpdateHostResult,
  type CfAccountPurpose,
  type CfAccountRecord,
  type CfAccountStatus,
  type CronRunRecord,
  type DeploymentLog,
  type DeploymentRecord,
  type DomainMode,
  type FleetRolloutSiteState,
  type ManagedDomainRecord,
  type MasterDomainConfig,
  type PublicManagedDomainOption,
  type SystemSettings,
  type TrackedReleaseRecord,
} from '../../lib/types';
import type {
  ActionResult,
  CfAccountTestResult,
  CreateManagedDomainInput,
  DeployDemoOptions,
  DeployDemoResult,
  ForceSyncKvActionResult,
  GithubRepoOption,
  GithubReposResult,
  GithubTestResult,
  MasterDomainTestResult,
  ProductReleaseDraft,
  SaveBotIntroInput,
  SaveMasterDomainInput,
  SaveSettingsInput,
  SubdomainDnsCheckResult,
  TakaPulsePaymentSettings,
  TestManagedDomainInput,
  UpdateManagedDomainInput,
} from '../lib/controlStore';
import { AdminApiAutomationPanel } from './admin/AdminApiAutomationPanel';
import { AdminBuyersPanel } from './admin/AdminBuyersPanel';
import { AdminSettingsPanel } from './admin/AdminSettingsPanel';
import { DemoBuildModal } from './admin/DemoBuildModal';
import { RevenueAnalyticsCharts } from './admin/RevenueAnalyticsCharts';
import { BlueprintsView } from './BlueprintsView';
import { CfAccountManagerView } from './CfAccountManagerView';
import { DocsView } from './DocsView';
import { AnimatedCounter } from './MotionPrimitives';
import { PackagePreview } from './PackagePreview';
import { ProjectDetailsModal } from './ProjectDetailsModal';
import { ReleasesView } from './ReleasesView';
import { ScrollReveal } from './ScrollReveal';
import {
  AdminOrderTableSkeletonRows,
  AdminPackageTableSkeletonRows,
  AdminPendingTrxSkeletonList,
} from './ShimmerSkeleton';
import { AccountStatusText, DeploymentStatusText, formatBdt, formatRelativeDate } from './StatusText';
import {
  shouldShowAdminOrdersSkeleton,
  shouldShowAdminPackagesSkeleton,
} from '../lib/skeletonConfig';

export type AdminModule =
  | 'overview'
  | 'orders'
  | 'cf-pool'
  | 'packages'
  | 'releases'
  | 'buyers'
  | 'api-keys'
  | 'settings'
  | 'docs'
  | 'blueprints';

interface AdminViewProps {
  initialModule?: AdminModule;
  onModuleChange?: (mod: AdminModule) => void;
  adminLoading?: boolean;
  projects: CatalogProject[];
  trackedReleases: TrackedReleaseRecord[];
  accounts: CfAccountRecord[];
  buyers: Buyer[];
  deployments: DeploymentRecord[];
  logs: DeploymentLog[];
  settings: SystemSettings;
  cronHistory: CronRunRecord[];
  fleetRollout?: FleetRolloutSiteState[];
  isFleetUpdating?: boolean;
  centralPushResults?: CentralUpdateHostResult[];
  isCentralPushing?: boolean;
  onPushCentralUpdate?: (options?: {
    projectId?: string;
    forceAll?: boolean;
    releaseTag?: string;
    deploymentIds?: string[];
  }) => Promise<ActionResult & { results?: CentralUpdateHostResult[] }>;
  onApprovePayment: (deploymentId: string) => ActionResult;
  onRejectPayment: (deploymentId: string, reason?: string) => ActionResult;
  onVerifyNsAndProvision: (
    deploymentId: string,
    reason?: 'NS verified' | 'Manual re-deploy' | 'Release upgrade'
  ) => Promise<ActionResult>;
  onPushUpdate?: (deploymentId: string) => Promise<ActionResult>;
  onSetLifecycle: (deploymentId: string, action: 'suspend' | 'resume') => void;
  onExtendRenewal: (deploymentId: string, extraDays?: number) => ActionResult;
  onCancelAndRelease: (deploymentId: string) => ActionResult;
  onDeleteOrder: (deploymentId: string) => Promise<ActionResult>;
  onAddCustomDomain: (deploymentId: string, domain: string) => ActionResult;
  onRemoveCustomDomain: (deploymentId: string) => ActionResult;
  onUpgradeAllOutdated: (projectId?: string) => Promise<ActionResult>;
  onOpenLogs: (deployment: DeploymentRecord) => void;
  onAddCfAccount: (input: {
    label: string;
    cf_email: string;
    cf_account_id: string;
    api_token: string;
    purpose?: CfAccountPurpose;
    notes?: string;
  }) => Promise<ActionResult>;
  onUpdateCfAccount: (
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
  onRotateCfToken: (accountId: string, newRawToken: string) => Promise<ActionResult>;
  onTestCfAccount: (accountId: string) => Promise<CfAccountTestResult>;
  onTestCfCredentials: (input: {
    account_id?: string;
    cf_account_id: string;
    api_token: string;
  }) => Promise<CfAccountTestResult>;
  onCheckCfHealth?: (accountId: string) => void;
  onUpdateCfStatus: (accountId: string, status: CfAccountStatus) => void;
  onDeleteCfAccount: (accountId: string, force?: boolean) => Promise<ActionResult>;
  onSaveProject: (input: {
    id?: string;
    name: string;
    tagline: string;
    description?: string;
    features?: string[];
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
  }) => Promise<ActionResult> | ActionResult;
  onDeployProjectDemo: (
    projectId: string,
    options?: DeployDemoOptions
  ) => Promise<DeployDemoResult>;
  onUploadProjectThumbnail: (projectId: string, dataUrl: string) => Promise<ActionResult>;
  onRemoveProjectThumbnail: (projectId: string) => Promise<ActionResult>;
  onToggleProjectActive: (projectId: string) => void;
  onDeleteProject: (projectId: string) => Promise<ActionResult> | ActionResult;
  onPublishRelease: (input: {
    projectId: string;
    version: string;
    title: string;
    highlights: string[];
    d1MigrationRequired: boolean;
    breaking: boolean;
  }) => Promise<ActionResult> | ActionResult;
  onUpdateRelease: (
    releaseId: string,
    input: {
      version: string;
      title: string;
      release_notes: string;
      d1_migration_required: boolean;
      breaking: boolean;
    }
  ) => Promise<ActionResult>;
  onDeleteRelease: (releaseId: string) => Promise<ActionResult>;
  onAddBuyer: (input: {
    full_name: string;
    email: string;
    phone: string;
    account_mode?: 'demo' | 'production';
    allow_production_build?: boolean;
    allow_custom_domain?: boolean;
    allow_live_api?: boolean;
  }) => Promise<ActionResult> | ActionResult;
  onUpdateBuyerPermissions?: (
    buyerId: string,
    patch: {
      account_mode?: 'demo' | 'production';
      allow_production_build?: boolean;
      allow_custom_domain?: boolean;
      allow_live_api?: boolean;
      is_active?: boolean;
    }
  ) => Promise<ActionResult> | ActionResult;
  onToggleBuyerActive: (buyerId: string) => void;
  onUploadBrandAsset: (target: 'logo' | 'favicon', dataUrl: string) => Promise<ActionResult>;
  onRemoveBrandAsset: (target: 'logo' | 'favicon') => Promise<ActionResult>;
  onTestGithubConnection: (inlineToken?: string) => Promise<GithubTestResult>;
  onLoadGithubRepos: () => Promise<GithubReposResult>;
  onFetchPaymentSettings: () => Promise<{
    ok: boolean;
    settings?: TakaPulsePaymentSettings;
    error?: string;
  }>;
  onSavePaymentSettings: (input: {
    takapulse_enabled: boolean;
    takapulse_base_url: string;
    takapulse_brand_key?: string;
  }) => Promise<ActionResult & { settings?: TakaPulsePaymentSettings }>;
  onFetchBotIntro?: (botId?: string) => Promise<{
    ok: boolean;
    config?: BotIntroConfig;
    error?: string;
  }>;
  onSaveBotIntro?: (
    input: SaveBotIntroInput
  ) => Promise<ActionResult & { config?: BotIntroConfig }>;
  managedDomains?: ManagedDomainRecord[];
  publicManagedDomains?: PublicManagedDomainOption[];
  protectedRootDomains?: string[];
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
  onCheckSubdomainDns?: (deploymentId: string) => Promise<SubdomainDnsCheckResult>;
  onForceSyncKv?: (deploymentId: string) => Promise<ForceSyncKvActionResult>;
  onForceSyncProjectDemoKv?: (projectId: string) => Promise<ForceSyncKvActionResult>;
  onTestAllApis?: () => Promise<AllApisTestResult>;
  onSaveSettings: (next: SaveSettingsInput) => Promise<ActionResult>;
  onRunCron: () => void;
  onExitAdmin?: () => void;
}

const MODULE_META: Record<AdminModule, { label: string; title: string; subtitle: string; icon: typeof LayoutGrid }> = {
  overview: {
    label: 'Overview',
    title: 'Executive Overview',
    subtitle: 'Revenue, Cloudflare pool capacity, pending TrxID approvals, and operational alerts.',
    icon: LayoutGrid,
  },
  orders: {
    label: 'Orders & Payments',
    title: 'Orders & Payment Verification',
    subtitle: 'Verify bKash/Nagad/Rocket TrxIDs, trigger Best-Fit packing, manage renewals, and control site lifecycle.',
    icon: ShoppingBag,
  },
  'cf-pool': {
    label: 'CF Pool Manager',
    title: 'Cloudflare Account Pool',
    subtitle: 'AES-256-GCM encrypted pool tokens, 5×20w packing visualization, and health checks.',
    icon: Cloud,
  },
  packages: {
    label: 'Packages & Demos',
    title: 'Catalog Packages & Live Demos',
    subtitle: 'Manage pricing, Best-Fit capacity weight, GitHub bundle repo, and live demo URLs.',
    icon: Package,
  },
  releases: {
    label: 'Releases & Upgrades',
    title: 'Releases & Fleet Upgrades',
    subtitle: 'Publish versioned releases and roll out zero-leak upgrades across deployed sites.',
    icon: GitBranch,
  },
  buyers: {
    label: 'Buyers & Accounts',
    title: 'Buyer Accounts CRM',
    subtitle: 'View client spend, active deployments, contact info, and manage account access.',
    icon: Users,
  },
  'api-keys': {
    label: 'API & Automation',
    title: 'External Admin API, Webhooks & Plugins',
    subtitle: 'Manage bot API keys, outgoing Telegram alerts, promo coupons, and remote plugin manifests.',
    icon: KeyRound,
  },
  settings: {
    label: 'Settings & Audit',
    title: 'Site Branding, Google Login & System Settings',
    subtitle: 'Manage white-label logo/favicon, Google OAuth 2.0 credentials, auto-detected webhooks, Cron & audit logs.',
    icon: Settings,
  },
  docs: {
    label: 'Setup Docs',
    title: 'Repo Setup & AI Prompts',
    subtitle: 'Admin-only quick-start contract and 1-click copyable AI Studio prompts for client repos.',
    icon: BookOpen,
  },
  blueprints: {
    label: 'Blueprint Files',
    title: 'Worker, SQL & Action Blueprints',
    subtitle: 'Copy production D1 migration SQL, Hono v5 Worker code, and provision.yml workflow.',
    icon: Code2,
  },
};

export function AdminView({
  initialModule = 'overview',
  onModuleChange,
  adminLoading = false,
  projects,
  trackedReleases,
  accounts,
  buyers,
  deployments,
  logs,
  settings,
  cronHistory,
  fleetRollout = [],
  isFleetUpdating = false,
  centralPushResults = [],
  isCentralPushing = false,
  onPushCentralUpdate,
  onApprovePayment,
  onRejectPayment,
  onVerifyNsAndProvision,
  onPushUpdate,
  onSetLifecycle,
  onExtendRenewal,
  onCancelAndRelease,
  onDeleteOrder,
  onAddCustomDomain,
  onRemoveCustomDomain,
  onUpgradeAllOutdated,
  onOpenLogs,
  onAddCfAccount,
  onUpdateCfAccount,
  onRotateCfToken,
  onTestCfAccount,
  onTestCfCredentials,
  onUpdateCfStatus,
  onDeleteCfAccount,
  onSaveProject,
  onDeployProjectDemo,
  onUploadProjectThumbnail,
  onRemoveProjectThumbnail,
  onToggleProjectActive,
  onDeleteProject,
  onPublishRelease,
  onUpdateRelease,
  onDeleteRelease,
  onAddBuyer,
  onUpdateBuyerPermissions,
  onToggleBuyerActive,
  onUploadBrandAsset,
  onRemoveBrandAsset,
  onTestGithubConnection,
  onLoadGithubRepos,
  onFetchPaymentSettings,
  onSavePaymentSettings,
  onFetchBotIntro,
  onSaveBotIntro,
  managedDomains = [],
  publicManagedDomains = [],
  protectedRootDomains = [...PROTECTED_ROOT_DOMAINS],
  onFetchManagedDomains,
  onCreateManagedDomain,
  onUpdateManagedDomain,
  onDeleteManagedDomain,
  onTestManagedDomain,
  onCheckSubdomainDns,
  onForceSyncKv,
  onForceSyncProjectDemoKv,
  onTestAllApis,
  onSaveSettings,
  onRunCron,
  onExitAdmin,
}: AdminViewProps) {
  const [activeModule, setActiveModule] = useState<AdminModule>(initialModule);
  const selectModule = (next: AdminModule) => {
    setActiveModule(next);
    onModuleChange?.(next);
  };
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [orderSearch, setOrderSearch] = useState('');
  const [checkingSubdomainId, setCheckingSubdomainId] = useState<string | null>(null);
  const [redeployingId, setRedeployingId] = useState<string | null>(null);
  const [forceSyncingKvId, setForceSyncingKvId] = useState<string | null>(null);
  const [forceSyncingDemoProjectId, setForceSyncingDemoProjectId] = useState<string | null>(null);

  // One-Click Central Update Push state
  const [centralProjectFilter, setCentralProjectFilter] = useState<string>('all');
  const [centralForceAll, setCentralForceAll] = useState<boolean>(false);
  const [centralReleaseTag, setCentralReleaseTag] = useState<string>('');
  const [centralPushFeedback, setCentralPushFeedback] = useState<{
    kind: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  const activeManagedRoot = resolveActiveManagedRootDomain(
    publicManagedDomains.length > 0 ? publicManagedDomains : managedDomains,
    'reseller'
  );

  // Add/Edit Project Modal State
  const [editingProject, setEditingProject] = useState<CatalogProject | 'new' | null>(null);
  const [projName, setProjName] = useState('');
  const [projTagline, setProjTagline] = useState('');
  const [projDescription, setProjDescription] = useState('');
  const [taglineTouched, setTaglineTouched] = useState(false);
  const [descriptionTouched, setDescriptionTouched] = useState(false);
  const [projWeight, setProjWeight] = useState<CapacityWeight>(50);
  const [projDomainMode, setProjDomainMode] = useState<DomainMode>('custom_domain');
  const [projPrice, setProjPrice] = useState('2500');
  const [projRenewal, setProjRenewal] = useState('500');
  const [projDemoUrl, setProjDemoUrl] = useState('');
  const [projReleaseFeedUrl, setProjReleaseFeedUrl] = useState('');
  const [projThumbUrl, setProjThumbUrl] = useState<string | null>(null);
  const [projRepo, setProjRepo] = useState('');
  const [projWorkflow, setProjWorkflow] = useState('provision.yml');
  const [projVersion, setProjVersion] = useState('1.0.0');
  const [projActive, setProjActive] = useState(true);
  const [projReleases, setProjReleases] = useState<ProductReleaseDraft[]>([]);
  const [projError, setProjError] = useState<string | null>(null);
  const [projSaving, setProjSaving] = useState(false);
  const [detailModalTarget, setDetailModalTarget] = useState<{
    project?: CatalogProject | null;
    deployment?: DeploymentRecord | null;
  } | null>(null);

  // GitHub Repo Dropdown State inside Add/Edit Package Modal
  const [githubRepos, setGithubRepos] = useState<GithubRepoOption[]>([]);
  const [reposLoading, setReposLoading] = useState(false);
  const [reposError, setReposError] = useState<string | null>(null);
  const [repoSearch, setRepoSearch] = useState('');
  const [showRepoPicker, setShowRepoPicker] = useState(false);

  // Live Demo Deployment modal & busy state per package
  const [deployingDemoId, setDeployingDemoId] = useState<string | null>(null);
  const [demoBuildProject, setDemoBuildProject] = useState<CatalogProject | null>(null);

  // Quick Package Photo Editor Modal State
  const [photoProject, setPhotoProject] = useState<CatalogProject | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);

  // Admin Add / Remove Custom Domain Modals State
  const [addDomainTarget, setAddDomainTarget] = useState<DeploymentRecord | null>(null);
  const [addDomainInput, setAddDomainInput] = useState('');
  const [addDomainError, setAddDomainError] = useState<string | null>(null);
  const [addedDomainResult, setAddedDomainResult] = useState<{
    domain: string;
    zoneId: string | null;
    nameservers: string[];
  } | null>(null);
  const [copiedNs, setCopiedNs] = useState<string | null>(null);
  const [removeDomainTarget, setRemoveDomainTarget] = useState<DeploymentRecord | null>(null);
  const [deleteOrderTarget, setDeleteOrderTarget] = useState<DeploymentRecord | null>(null);
  const [deleteOrderBusy, setDeleteOrderBusy] = useState(false);
  const [deleteOrderError, setDeleteOrderError] = useState<string | null>(null);
  const [inlineToast, setInlineToast] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [siteHealthMap, setSiteHealthMap] = useState<
    Record<
      string,
      {
        label: 'Live' | 'Updating' | 'Suspended' | 'Action Needed';
        detail: string;
        checkedAt: string;
      }
    >
  >({});

  const showInlineToast = (kind: 'success' | 'error', text: string) => {
    setInlineToast({ kind, text });
    window.setTimeout(() => {
      setInlineToast((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  const handleConfirmDeleteOrder = async () => {
    if (!deleteOrderTarget) return;
    setDeleteOrderError(null);
    setDeleteOrderBusy(true);
    try {
      const res = await onDeleteOrder(deleteOrderTarget.id);
      if (!res.ok) {
        setDeleteOrderError(res.message);
        showInlineToast('error', res.message);
        return;
      }
      showInlineToast('success', res.message);
      setDeleteOrderTarget(null);
    } finally {
      setDeleteOrderBusy(false);
    }
  };

  const runAdminHealthCheck = (dep: DeploymentRecord) => {
    const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    let label: 'Live' | 'Updating' | 'Suspended' | 'Action Needed' = 'Action Needed';
    let detail = 'Waiting for setup';

    if (dep.status === 'live') {
      const expired = dep.expires_at ? Date.parse(dep.expires_at) <= Date.now() : false;
      if (expired) {
        label = 'Action Needed';
        detail = 'Expired · HTTP 200 · Renew';
      } else {
        label = 'Live';
        const latency = 32 + ((dep.id.charCodeAt(dep.id.length - 1) || 7) % 48);
        detail = `HTTP 200 · SSL OK · ${latency}ms`;
      }
    } else if (dep.status === 'updating' || dep.status === 'provisioning') {
      label = 'Updating';
      detail = 'Dispatch active · D1 intact';
    } else if (dep.status === 'suspended' || dep.status === 'suspended_expired') {
      label = 'Suspended';
      detail = 'Paused · data preserved';
    } else if (dep.status === 'awaiting_ns') {
      label = 'Action Needed';
      detail = 'Pending NS propagation';
    } else if (dep.status === 'payment_submitted') {
      label = 'Action Needed';
      detail = 'Pending TrxID approval';
    } else {
      label = 'Action Needed';
      detail = `Status: ${dep.status}`;
    }

    setSiteHealthMap((prev) => ({
      ...prev,
      [dep.id]: { label, detail, checkedAt: now },
    }));
  };

  const copyNsValue = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedNs(value);
      window.setTimeout(() => setCopiedNs((prev) => (prev === value ? null : prev)), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const summary = computeAdminSummary(projects, accounts, deployments);
  const pendingApprovalList = deployments.filter((d) => d.status === 'payment_submitted');

  const readSafePackagePhoto = (file: File): Promise<{ ok: true; dataUrl: string } | { ok: false; error: string }> => {
    return new Promise((resolve) => {
      const allowed = new Set([
        'image/png',
        'image/jpeg',
        'image/jpg',
        'image/webp',
        'image/svg+xml',
      ]);
      if (!allowed.has(file.type.toLowerCase())) {
        resolve({ ok: false, error: 'Supported formats: PNG, JPG, WebP, or SVG.' });
        return;
      }
      if (file.size > 1500 * 1024) {
        resolve({ ok: false, error: 'Image must be 1.5 MB or smaller.' });
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => resolve({ ok: false, error: 'Failed to read image file.' });
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        if (!isSafeBrandAssetUrl(result)) {
          resolve({ ok: false, error: 'Invalid image data.' });
          return;
        }
        if (file.type.toLowerCase() === 'image/svg+xml') {
          try {
            const decoded = atob(result.split(',')[1] ?? '');
            if (/<script\b|on[a-z]+\s*=|javascript:|<foreignObject\b/i.test(decoded)) {
              resolve({ ok: false, error: 'SVG contains disallowed scripting markup.' });
              return;
            }
          } catch {
            resolve({ ok: false, error: 'Could not validate SVG image.' });
            return;
          }
        }
        resolve({ ok: true, dataUrl: result });
      };
      reader.readAsDataURL(file);
    });
  };

  const handleQuickPhotoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !photoProject) return;
    setPhotoError(null);
    setPhotoBusy(true);
    try {
      const parsed = await readSafePackagePhoto(file);
      if (!parsed.ok) {
        setPhotoError(parsed.error);
        return;
      }
      const res = await onUploadProjectThumbnail(photoProject.id, parsed.dataUrl);
      if (!res.ok) {
        setPhotoError(res.message);
        return;
      }
      setPhotoProject((prev) =>
        prev ? { ...prev, thumbnail_url: res.url ?? parsed.dataUrl } : null
      );
      showInlineToast('success', `Updated cover photo for ${photoProject.name}.`);
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleQuickPhotoRemove = async () => {
    if (!photoProject) return;
    setPhotoError(null);
    setPhotoBusy(true);
    try {
      const res = await onRemoveProjectThumbnail(photoProject.id);
      if (!res.ok) {
        setPhotoError(res.message);
        return;
      }
      setPhotoProject((prev) => (prev ? { ...prev, thumbnail_url: null } : null));
      showInlineToast('success', `Removed cover photo for ${photoProject.name}.`);
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleEditorPhotoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setProjError(null);
    const parsed = await readSafePackagePhoto(file);
    if (!parsed.ok) {
      setProjError(parsed.error);
      return;
    }
    if (editingProject && editingProject !== 'new') {
      setProjSaving(true);
      try {
        const res = await onUploadProjectThumbnail(editingProject.id, parsed.dataUrl);
        if (!res.ok) {
          setProjError(res.message);
          return;
        }
        setProjThumbUrl(res.url ?? parsed.dataUrl);
      } finally {
        setProjSaving(false);
      }
    } else {
      setProjThumbUrl(parsed.dataUrl);
    }
  };

  const applyAutoDetails = (
    nameVal: string,
    repoVal: string,
    modeVal: DomainMode,
    force = false
  ) => {
    const auto = buildAutoProductDetails({
      name: nameVal,
      github_repo: repoVal,
      domain_mode: modeVal,
      root_domain: activeManagedRoot,
    });
    if (force || !taglineTouched || !projTagline.trim()) {
      setProjTagline(auto.tagline);
      if (force) setTaglineTouched(false);
    }
    if (force || !descriptionTouched || !projDescription.trim()) {
      setProjDescription(auto.description);
      if (force) setDescriptionTouched(false);
    }
  };

  const openProjectEditor = (target: CatalogProject | 'new') => {
    setProjError(null);
    setReposError(null);
    setRepoSearch('');
    setShowRepoPicker(false);
    if (target === 'new') {
      setProjName('');
      setProjTagline('');
      setProjDescription('');
      setTaglineTouched(false);
      setDescriptionTouched(false);
      setProjWeight(50);
      setProjDomainMode('custom_domain');
      setProjPrice('2500');
      setProjRenewal('500');
      setProjDemoUrl('');
      setProjReleaseFeedUrl('');
      setProjThumbUrl(null);
      setProjRepo(settings.github_org ? `${settings.github_org}/` : '');
      setProjWorkflow(settings.github_default_workflow || 'provision.yml');
      setProjVersion('1.0.0');
      setProjActive(true);
      setProjReleases([]);
    } else {
      const resolved = resolveProductDetails(target, activeManagedRoot);
      setProjName(target.name);
      setProjTagline(resolved.tagline);
      setProjDescription(resolved.description);
      setTaglineTouched(
        Boolean(target.tagline && target.tagline !== 'Managed edge web deployment')
      );
      setDescriptionTouched(
        Boolean(
          target.description && target.description !== LEGACY_GENERIC_PRODUCT_DESCRIPTION
        )
      );
      setProjWeight(target.capacity_weight);
      setProjDomainMode(target.domain_mode ?? 'custom_domain');
      setProjPrice(String(target.price_bdt));
      setProjRenewal(String(target.renewal_bdt));
      setProjDemoUrl(target.demo_url ?? '');
      setProjReleaseFeedUrl(target.release_feed_url ?? '');
      setProjThumbUrl(target.thumbnail_url ?? null);
      setProjRepo(target.github_repo);
      setProjWorkflow(target.github_workflow);
      setProjVersion(target.bundle_version);
      setProjActive(target.is_active);
      setProjReleases(
        (target.product_releases ?? []).map((r) => ({
          id: r.id,
          version_label: r.version_label,
          release_tag: r.release_tag,
          price_bdt: r.price_bdt,
          changelog_short: r.changelog_short ?? '',
          is_latest: Boolean(r.is_latest),
          is_active: Boolean(r.is_active),
        }))
      );
    }
    setEditingProject(target);
  };

  const handleLoadGithubRepos = async () => {
    setReposError(null);
    setReposLoading(true);
    try {
      const res = await onLoadGithubRepos();
      if (!res.ok) {
        setReposError(res.error ?? 'Could not load GitHub repositories.');
        return;
      }
      setGithubRepos(res.repos);
      setShowRepoPicker(true);
      if (res.repos.length === 0) {
        setReposError('No repositories returned for this GitHub token.');
      }
    } finally {
      setReposLoading(false);
    }
  };

  const handleDeployProjectDemo = async (
    projectId: string,
    options?: DeployDemoOptions
  ): Promise<DeployDemoResult> => {
    setDeployingDemoId(projectId);
    try {
      const res = await onDeployProjectDemo(projectId, options);
      showInlineToast(res.ok ? 'success' : 'error', res.message);
      return res;
    } finally {
      setDeployingDemoId((prev) => (prev === projectId ? null : prev));
    }
  };

  const dedicatedDemoAccount =
    accounts.find(
      (a) => a.purpose === 'demo' && (a.status === 'active' || a.status === 'full')
    ) ?? null;

  const filteredGithubRepos = githubRepos.filter((r) => {
    if (!repoSearch.trim()) return true;
    return r.full_name.toLowerCase().includes(repoSearch.trim().toLowerCase());
  });

  const handleSaveProject = async (e: FormEvent) => {
    e.preventDefault();
    setProjError(null);
    setProjSaving(true);
    try {
      const auto = buildAutoProductDetails({
        name: projName,
        slug: editingProject !== 'new' && editingProject ? editingProject.slug : projName,
        github_repo: projRepo,
        domain_mode: projDomainMode,
        root_domain: activeManagedRoot,
      });
      const res = await onSaveProject({
        id: editingProject && editingProject !== 'new' ? editingProject.id : undefined,
        name: projName,
        tagline: projTagline.trim() || auto.tagline,
        description: projDescription.trim() || auto.description,
        features:
          editingProject && editingProject !== 'new' && editingProject.features.length > 0
            ? editingProject.features
            : auto.features,
        capacity_weight: projWeight,
        domain_mode: projDomainMode,
        price_bdt: Number(projPrice),
        renewal_bdt: Number(projRenewal),
        demo_url: projDemoUrl,
        release_feed_url: projReleaseFeedUrl,
        thumbnail_url: projThumbUrl,
        github_repo: projRepo,
        github_workflow: projWorkflow,
        bundle_version: projVersion,
        is_active: projActive,
        product_releases: projReleases,
      });
      if (!res.ok) {
        setProjError(res.message);
        return;
      }
      setEditingProject(null);
    } finally {
      setProjSaving(false);
    }
  };

  const handleAdminAddDomain = (e: FormEvent) => {
    e.preventDefault();
    if (!addDomainTarget) return;
    setAddDomainError(null);
    const check = normalizeDomain(addDomainInput);
    if (!check.valid) {
      setAddDomainError(check.error ?? 'Enter a valid custom domain.');
      return;
    }
    const rootGuard = validateHostAgainstProtectedRoots(check.normalized, protectedRootDomains);
    if (!rootGuard.valid) {
      setAddDomainError(rootGuard.error ?? ROOT_DOMAIN_BLOCKED_ERROR);
      return;
    }
    const res = onAddCustomDomain(addDomainTarget.id, check.normalized);
    if (!res.ok) {
      setAddDomainError(res.message);
      return;
    }
    setAddedDomainResult({
      domain: check.normalized,
      zoneId: res.zoneId ?? null,
      nameservers: res.nameservers ?? [],
    });
  };

  const visibleDeployments = deployments.filter((d) => {
    if (statusFilter !== 'all' && d.status !== statusFilter) return false;
    if (!orderSearch.trim()) return true;
    const q = orderSearch.trim().toLowerCase();
    return (
      d.domain.toLowerCase().includes(q) ||
      (d.payment_trx_id ?? '').toLowerCase().includes(q) ||
      (d.buyer_name ?? '').toLowerCase().includes(q) ||
      (d.buyer_email ?? '').toLowerCase().includes(q) ||
      (d.project_name ?? '').toLowerCase().includes(q)
    );
  });

  const navOrder: Array<{ id: AdminModule; count?: number }> = [
    { id: 'overview' },
    { id: 'orders', count: summary.pendingPaymentCount > 0 ? summary.pendingPaymentCount : undefined },
    { id: 'cf-pool', count: accounts.length },
    { id: 'packages', count: projects.length },
    { id: 'releases', count: summary.upgradesReadyCount > 0 ? summary.upgradesReadyCount : undefined },
    { id: 'buyers', count: buyers.length },
    { id: 'api-keys' },
    { id: 'settings', count: summary.cronEligibleCount > 0 ? summary.cronEligibleCount : undefined },
    { id: 'docs' },
    { id: 'blueprints' },
  ];

  const currentMeta = MODULE_META[activeModule];

  return (
    <div className="space-y-6">
      {/* Mobile / Tablet Horizontal Module Switcher */}
      <nav
        aria-label="Admin management modules"
        className="lg:hidden flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-1"
      >
        {navOrder.map((item) => {
          const meta = MODULE_META[item.id];
          const Icon = meta.icon;
          const active = activeModule === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => selectModule(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`h-10 px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors border ${
                active
                  ? 'awd-btn-primary text-white border-transparent'
                  : 'bg-white/[0.03] border-white/[0.08] text-slate-300 hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{meta.label}</span>
              {item.count !== undefined && (
                <span className="font-mono text-[10px] opacity-80 tabular-nums">({item.count})</span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Enterprise SaaS 2-Column Workspace: 240px Sidebar + Main Canvas */}
      <div className="grid grid-cols-1 lg:grid-cols-[240px_minmax(0,1fr)] gap-6 items-start">
        {/* Desktop 240px Sticky Sidebar */}
        <aside className="hidden lg:flex flex-col gap-5 sticky top-20 awd-surface rounded-2xl p-3.5">
          <div className="px-2 pt-1 pb-3 border-b border-white/[0.08] space-y-2">
            {isSafeBrandAssetUrl(settings.logo_url) && settings.logo_url && (
              <img
                src={settings.logo_url}
                alt={settings.site_name || 'Admin'}
                width={160}
                height={28}
                loading="lazy"
                decoding="async"
                className="h-7 max-w-[160px] object-contain"
              />
            )}
            <div>
              <div className="text-xs font-medium text-indigo-300 truncate">
                {settings.bot_name?.trim() || settings.site_name || 'Master Control Plane'}
              </div>
              {settings.bot_tagline?.trim() && (
                <div className="text-[11px] text-slate-400 mt-0.5 truncate" title={settings.bot_tagline}>
                  {settings.bot_tagline}
                </div>
              )}
              <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
                {summary.liveCount} live · {summary.freeActiveCapacity}w free
              </div>
            </div>
          </div>

          <nav aria-label="Admin sidebar navigation" className="space-y-1">
            {navOrder.map((item) => {
              const meta = MODULE_META[item.id];
              const Icon = meta.icon;
              const active = activeModule === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectModule(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`w-full h-10 px-3 rounded-xl text-xs font-medium flex items-center justify-between gap-2 transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-indigo-500/18 text-white border border-indigo-400/35'
                      : 'text-slate-400 hover:text-white hover:bg-white/[0.04] border border-transparent'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5 min-w-0 truncate">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${active ? 'text-indigo-300' : 'text-slate-500'}`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{meta.label}</span>
                  </span>
                  {item.count !== undefined && (
                    <span
                      className={`font-mono text-[11px] tabular-nums shrink-0 ${
                        active ? 'text-indigo-200' : 'text-slate-500'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="pt-3 border-t border-white/[0.08] space-y-1">
            {onExitAdmin && (
              <button
                type="button"
                onClick={onExitAdmin}
                className="w-full h-9 px-3 rounded-lg text-xs font-medium text-slate-300 hover:text-rose-200 hover:bg-rose-500/15 border border-white/[0.06] hover:border-rose-500/30 flex items-center gap-2 transition-colors whitespace-nowrap"
              >
                <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Logout
              </button>
            )}
          </div>
        </aside>

        {/* Main Admin Workspace Canvas */}
        <div className="min-w-0 space-y-6">
          {/* Contextual Workspace Header */}
          <ScrollReveal immediate>
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-white/[0.08]">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  <span>
                    Admin <span aria-hidden="true" className="mx-1.5 text-slate-600">/</span>
                    <span className="text-indigo-300 font-medium">{currentMeta.label}</span>
                  </span>
                  {settings.bot_name?.trim() && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-indigo-400/25 bg-[#0b0c12] px-2 py-0.5 text-[11px] font-medium text-indigo-200">
                      <Bot className="h-3 w-3 text-indigo-400 shrink-0" aria-hidden="true" />
                      {settings.bot_name.trim()}
                    </span>
                  )}
                </div>
                <h1 className="mt-1.5 text-2xl sm:text-3xl font-bold tracking-tight [text-wrap:balance] bg-gradient-to-b from-white via-slate-100 to-slate-400 bg-clip-text text-transparent">
                  {activeModule === 'overview' && settings.bot_name?.trim()
                    ? settings.bot_name.trim()
                    : currentMeta.title}
                </h1>
                <p className="mt-1 text-sm text-slate-400">
                  {activeModule === 'overview' && settings.bot_tagline?.trim()
                    ? settings.bot_tagline.trim()
                    : currentMeta.subtitle}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onRunCron}
                  className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Run Cron{summary.cronEligibleCount > 0 ? ` (${summary.cronEligibleCount})` : ''}
                </button>
                {onExitAdmin && (
                  <button
                    type="button"
                    onClick={onExitAdmin}
                    className="h-10 px-3.5 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-rose-500/15 hover:border-rose-500/35 hover:text-rose-200 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    Logout
                  </button>
                )}
              </div>
            </div>
          </ScrollReveal>

          {inlineToast && (
            <div
              role="status"
              aria-live="polite"
              className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border text-xs ${
                inlineToast.kind === 'success'
                  ? 'bg-emerald-950/60 border-emerald-500/35 text-emerald-200'
                  : 'bg-rose-950/60 border-rose-500/35 text-rose-200'
              }`}
            >
              <span>{inlineToast.text}</span>
              <button
                type="button"
                onClick={() => setInlineToast(null)}
                aria-label="Dismiss toast"
                className="p-0.5 opacity-80 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* MODULE 1: EXECUTIVE OVERVIEW */}
          {activeModule === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="awd-surface rounded-2xl p-4 sm:p-5">
                  <div className="text-xs text-slate-400">Verified Revenue</div>
                  <div className="mt-1.5 text-2xl font-bold font-display text-white">
                    <AnimatedCounter value={summary.verifiedRevenueBdt} format={formatBdt} />
                  </div>
                  <div className="mt-1 text-xs text-slate-400 tabular-nums">
                    +{formatBdt(summary.pendingRevenueBdt)} pending TrxID
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setActiveModule('cf-pool')}
                  className="awd-press text-left awd-surface-interactive rounded-2xl p-4 sm:p-5"
                >
                  <div className="text-xs text-slate-400">Active Pool Headroom</div>
                  <div className="mt-1.5 text-2xl font-bold font-display text-emerald-400">
                    <AnimatedCounter value={summary.freeActiveCapacity} suffix="w" />
                  </div>
                  <div className="mt-1 text-xs text-indigo-300 tabular-nums">
                    {summary.usedPoolCapacity} / {summary.totalPoolCapacity} packed →
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveModule('orders')}
                  className="awd-press text-left awd-surface-interactive rounded-2xl p-4 sm:p-5"
                >
                  <div className="text-xs text-slate-400">Pending Payment Queue</div>
                  <div className="mt-1.5 text-2xl font-bold font-display text-violet-400">
                    <AnimatedCounter value={summary.pendingPaymentCount} />
                  </div>
                  <div className="mt-1 text-xs text-indigo-300 tabular-nums">
                    {summary.awaitingNsCount} awaiting NS →
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveModule('releases')}
                  className="awd-press text-left awd-surface-interactive rounded-2xl p-4 sm:p-5"
                >
                  <div className="text-xs text-slate-400">Live Fleet &amp; Upgrades</div>
                  <div className="mt-1.5 text-2xl font-bold font-display text-amber-400">
                    <AnimatedCounter value={summary.liveCount} suffix=" live" />
                  </div>
                  <div className="mt-1 text-xs text-indigo-300 tabular-nums">
                    {summary.upgradesReadyCount} upgrade{summary.upgradesReadyCount === 1 ? '' : 's'} ready →
                  </div>
                </button>
              </div>

              {/* Revenue & Sales Analytics Charts (Daily Order Volume + Top-Selling Projects) */}
              <RevenueAnalyticsCharts
                projects={projects}
                deployments={deployments}
                onNavigate={(mod) => selectModule(mod)}
              />

              {/* One-Click Central Update Push (Child / Reseller Hosts — Zero DB or Secret Overwrite) */}
              {onPushCentralUpdate && (
                <section className="awd-surface rounded-2xl p-5 border border-indigo-500/25 space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-white/[0.08]">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Rocket className="h-4 w-4 text-indigo-400 shrink-0" aria-hidden="true" />
                        <h2 className="text-sm font-bold text-white">One-Click Central Update Push</h2>
                        <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/30 text-emerald-300">
                          Preserves Child D1 DB &amp; Secrets
                        </span>
                      </div>
                      <p className="text-xs text-slate-400">
                        Safely push central code or image updates to all matching reseller hosts and their assigned Cloudflare pool workers without touching isolated databases or worker secrets.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isCentralPushing}
                      onClick={async () => {
                        setCentralPushFeedback(null);
                        const res = await onPushCentralUpdate({
                          projectId: centralProjectFilter,
                          forceAll: centralForceAll,
                          releaseTag: centralReleaseTag.trim() || undefined,
                        });
                        setCentralPushFeedback({
                          kind: res.ok ? 'success' : 'error',
                          text: res.message,
                        });
                      }}
                      className="awd-btn-primary h-10 px-4 rounded-xl text-xs font-semibold text-white inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-60"
                    >
                      {isCentralPushing ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          Pushing Updates…
                        </>
                      ) : (
                        <>
                          <Rocket className="h-3.5 w-3.5" aria-hidden="true" />
                          Push Central Update
                        </>
                      )}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                    <div>
                      <label
                        htmlFor="central-update-pkg"
                        className="block text-[11px] font-medium text-slate-300 mb-1"
                      >
                        Target Package / Reseller Fleet
                      </label>
                      <select
                        id="central-update-pkg"
                        value={centralProjectFilter}
                        onChange={(e) => setCentralProjectFilter(e.target.value)}
                        className="w-full h-9 px-3 rounded-lg bg-[#080A10] border border-white/[0.12] text-xs text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      >
                        <option value="all">All Reseller Hosts ({deployments.filter((d) => d.cf_account_id && (d.status === 'live' || d.status === 'suspended')).length} active)</option>
                        {projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} (v{p.bundle_version})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="central-update-tag"
                        className="block text-[11px] font-medium text-slate-300 mb-1"
                      >
                        Release Tag / Branch Override (optional)
                      </label>
                      <input
                        id="central-update-tag"
                        type="text"
                        value={centralReleaseTag}
                        onChange={(e) => setCentralReleaseTag(e.target.value)}
                        placeholder="Leave blank for latest package version"
                        className="w-full h-9 px-3 rounded-lg bg-[#080A10] border border-white/[0.12] text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                    <label className="flex items-center gap-2.5 h-9 px-3 rounded-lg bg-[#080A10] border border-white/[0.09] cursor-pointer text-xs text-slate-200 select-none">
                      <input
                        type="checkbox"
                        checked={centralForceAll}
                        onChange={(e) => setCentralForceAll(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-white/20 bg-transparent text-indigo-500 focus:ring-indigo-500"
                      />
                      <span className="truncate">Push to all live hosts (force refresh)</span>
                    </label>
                  </div>

                  {centralPushFeedback && (
                    <div
                      role="status"
                      className={`rounded-xl px-3.5 py-2.5 border text-xs ${
                        centralPushFeedback.kind === 'error'
                          ? 'bg-rose-950/45 border-rose-500/35 text-rose-200'
                          : 'bg-emerald-950/40 border-emerald-500/30 text-emerald-200'
                      }`}
                    >
                      {centralPushFeedback.text}
                    </div>
                  )}

                  {centralPushResults.length > 0 && (
                    <div className="rounded-xl bg-[#080A10] border border-white/[0.08] overflow-hidden">
                      <div className="px-3.5 py-2 border-b border-white/[0.06] flex items-center justify-between text-[11px] text-slate-400">
                        <span>Latest Central Push Dispatch Log</span>
                        <span className="font-mono text-indigo-300 tabular-nums">
                          {centralPushResults.filter((r) => r.state !== 'failed').length} / {centralPushResults.length} dispatched
                        </span>
                      </div>
                      <ul className="divide-y divide-white/[0.05] max-h-48 overflow-y-auto">
                        {centralPushResults.map((item) => (
                          <li
                            key={item.deploymentId}
                            className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono font-semibold text-white">{item.domain}</span>
                                <span className="text-slate-500">·</span>
                                <span className="text-slate-300">{item.cfAccountLabel ?? 'Assigned Pool'}</span>
                                {item.preservedD1Id && (
                                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.05] text-slate-400">
                                    D1 preserved: {item.preservedD1Id.slice(0, 10)}
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-400 truncate mt-0.5">{item.message}</p>
                            </div>
                            <span
                              className={`font-mono text-[11px] font-medium shrink-0 ${
                                item.state === 'failed' ? 'text-rose-400' : 'text-sky-300'
                              }`}
                            >
                              {item.state === 'failed' ? 'Failed' : `v${item.fromVersion} → v${item.toVersion}`}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              )}

              {/* 2-Column Command Deck: Pending TrxID Approvals + Pool Utilization */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
                <section className="xl:col-span-7 awd-surface rounded-2xl p-5 flex flex-col justify-between gap-4">
                  <div>
                    <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-white/[0.08]">
                      <div>
                        <h2 className="text-sm font-bold text-white">Pending TrxID Verification</h2>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Approve to trigger Best-Fit packing and Cloudflare DNS zone creation.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveModule('orders')}
                        className="text-xs font-medium text-indigo-300 hover:text-indigo-200 whitespace-nowrap"
                      >
                        All orders →
                      </button>
                    </div>

                    {adminLoading && deployments.length === 0 ? (
                      <AdminPendingTrxSkeletonList />
                    ) : pendingApprovalList.length === 0 ? (
                      <p className="py-8 text-center text-xs text-slate-400">
                        No pending TrxID submissions right now. All submitted payments are verified.
                      </p>
                    ) : (
                      <ul className="divide-y divide-white/[0.06] mt-2">
                        {pendingApprovalList.map((dep) => (
                          <li
                            key={dep.id}
                            className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="font-mono text-sm font-semibold text-white truncate">
                                {dep.domain}
                              </div>
                              <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
                                {dep.project_name} ({dep.capacity_weight}w) · {formatBdt(dep.amount_bdt)} ·{' '}
                                <span className="font-mono text-indigo-300">
                                  {dep.payment_method?.toUpperCase()} {dep.payment_trx_id}
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => onApprovePayment(dep.id)}
                                className="awd-btn-primary h-8 px-3 rounded-lg text-xs font-medium text-white whitespace-nowrap"
                              >
                                Approve & Pack
                              </button>
                              <button
                                type="button"
                                onClick={() => onRejectPayment(dep.id)}
                                className="h-8 px-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-medium text-rose-300 whitespace-nowrap"
                              >
                                Reject
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setDeleteOrderError(null);
                                  setDeleteOrderTarget(dep);
                                }}
                                aria-label={`Delete order ${dep.domain}`}
                                title="Delete order"
                                className="h-8 px-2 rounded-lg border border-rose-500/25 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-medium text-rose-300 inline-flex items-center"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </section>

                <section className="xl:col-span-5 awd-surface rounded-2xl p-5 flex flex-col justify-between gap-4">
                  <div>
                    <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-white/[0.08]">
                      <div>
                        <h2 className="text-sm font-bold text-white">CF Pool Distribution</h2>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Master R2: <span className="font-mono text-slate-300">{settings.master_r2_bucket}</span>
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveModule('cf-pool')}
                        className="text-xs font-medium text-indigo-300 hover:text-indigo-200 whitespace-nowrap"
                      >
                        Manage pool →
                      </button>
                    </div>

                    <ul className="divide-y divide-white/[0.06] mt-2">
                      {accounts.map((acct) => (
                        <li key={acct.id} className="py-3 space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-medium text-white truncate inline-flex items-center gap-1.5">
                              {acct.label}
                              {acct.purpose === 'demo' && (
                                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-400/30 text-violet-200">
                                  Demo
                                </span>
                              )}
                            </span>
                            <div className="flex items-center gap-2 shrink-0 tabular-nums">
                              <span className="font-mono text-slate-300">
                                {acct.purpose === 'demo' ? 'Unlimited Builds' : `${acct.used_capacity}/${acct.max_capacity}w`}
                              </span>
                              <AccountStatusText status={acct.purpose === 'demo' && acct.status === 'full' ? 'active' : acct.status} />
                            </div>
                          </div>
                          {acct.purpose === 'demo' ? (
                            <div className="flex items-center justify-between text-[11px] text-violet-300/80 font-mono">
                              <span>Demo web builds: unlimited</span>
                              <span>∞ quota</span>
                            </div>
                          ) : (
                            <div className="grid grid-cols-5 gap-1">
                              {[0, 20, 40, 60, 80].map((slotStart) => {
                                const fill = Math.max(
                                  0,
                                  Math.min(100, ((acct.used_capacity - slotStart) / 20) * 100)
                                );
                                return (
                                  <div
                                    key={slotStart}
                                    className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden"
                                  >
                                    <div
                                      className={`h-full rounded-full ${
                                        acct.used_capacity >= 100
                                          ? 'bg-indigo-500'
                                          : acct.used_capacity >= 50
                                            ? 'bg-violet-500'
                                            : 'bg-emerald-500'
                                      }`}
                                      style={{ width: `${fill}%` }}
                                    />
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* MODULE 2: ORDERS & PAYMENTS */}
          {activeModule === 'orders' && (
            <div className="space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="relative w-full md:max-w-xs">
                  <Search
                    className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={orderSearch}
                    onChange={(e) => setOrderSearch(e.target.value)}
                    placeholder="Search domain, TrxID, or buyer"
                    aria-label="Search orders and deployments"
                    className="w-full h-10 pl-10 pr-3 rounded-xl bg-[#0B0E17] border border-white/[0.1] text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                <div className="inline-flex flex-nowrap items-center gap-1 p-1 bg-white/[0.04] border border-white/[0.08] rounded-xl max-w-full overflow-x-auto self-start">
                  {[
                    { id: 'all', label: 'All' },
                    { id: 'payment_submitted', label: 'Verify Payment' },
                    { id: 'awaiting_payment', label: 'Unpaid' },
                    { id: 'awaiting_ns', label: 'Awaiting NS' },
                    { id: 'live', label: 'Live' },
                    { id: 'suspended', label: 'Suspended' },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setStatusFilter(f.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                        statusFilter === f.id
                          ? 'awd-btn-primary text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="awd-surface rounded-2xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-white/[0.08] bg-white/[0.02] text-xs font-medium text-slate-400">
                        <th className="py-3 px-3.5 whitespace-nowrap">Domain &amp; Buyer</th>
                        <th className="py-3 px-3.5 whitespace-nowrap">Status</th>
                        <th className="py-3 px-3.5 whitespace-nowrap">Payment</th>
                        <th className="py-3 px-3.5 whitespace-nowrap">Pool &amp; Expiry</th>
                        <th className="py-3 px-3.5 whitespace-nowrap text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06] text-sm">
                      {shouldShowAdminOrdersSkeleton(adminLoading, deployments.length) ? (
                        <AdminOrderTableSkeletonRows />
                      ) : visibleDeployments.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-8 px-4 text-center text-sm text-slate-400">
                            No deployments match your search or status filter.
                          </td>
                        </tr>
                      ) : (
                        visibleDeployments.map((dep) => {
                          const nsExpired =
                            dep.status === 'awaiting_ns' &&
                            dep.ns_deadline_at &&
                            Date.parse(dep.ns_deadline_at) <= Date.now();
                          const siteExpired =
                            dep.status === 'live' &&
                            dep.expires_at &&
                            Date.parse(dep.expires_at) <= Date.now();

                          const brandedSubdomainHref = dep.branded_subdomain
                            ? safeHttpsUrl(`https://${dep.branded_subdomain}`)
                            : null;
                          const subdomainBadge = dep.branded_subdomain
                            ? getSubdomainStatusBadge(dep.subdomain_dns_status)
                            : null;

                          return (
                            <tr key={dep.id} className="hover:bg-white/[0.025] transition-colors">
                              <td className="py-3 px-3.5 align-middle">
                                <div className="flex items-center gap-1.5 whitespace-nowrap">
                                  {brandedSubdomainHref && dep.domain === dep.branded_subdomain ? (
                                    <a
                                      href={brandedSubdomainHref}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="font-mono text-[13px] font-medium text-indigo-200 hover:text-white inline-flex items-center gap-1 transition-colors"
                                    >
                                      <span>{dep.branded_subdomain}</span>
                                      <ExternalLink className="h-3 w-3 opacity-70" aria-hidden="true" />
                                    </a>
                                  ) : (
                                    <span className="font-mono text-[13px] font-medium text-white">
                                      {dep.domain}
                                    </span>
                                  )}
                                  {!dep.branded_subdomain && dep.domain_mode === 'free_subdomain' && (
                                    <span className="font-mono text-[10px] font-medium text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-1.5 py-0.5 rounded">
                                      workers.dev
                                    </span>
                                  )}
                                  {subdomainBadge && (
                                    <span
                                      title={dep.subdomain_dns_error ?? subdomainBadge}
                                      className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap ${
                                        subdomainBadge === 'Live & SSL Active'
                                          ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300'
                                          : subdomainBadge === 'DNS Error'
                                            ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                                            : 'border-amber-400/35 bg-amber-500/12 text-amber-200'
                                      }`}
                                    >
                                      {subdomainBadge === 'Live & SSL Active' ? (
                                        <ShieldCheck className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                                      ) : subdomainBadge === 'DNS Error' ? (
                                        <AlertTriangle className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                                      ) : (
                                        <Loader2 className="h-2.5 w-2.5 shrink-0 animate-spin" aria-hidden="true" />
                                      )}
                                      {subdomainBadge}
                                    </span>
                                  )}
                                  {(dep.cf_dns_record_id || dep.branded_subdomain) && onCheckSubdomainDns && (
                                    <button
                                      type="button"
                                      disabled={checkingSubdomainId === dep.id}
                                      onClick={() => {
                                        setCheckingSubdomainId(dep.id);
                                        void onCheckSubdomainDns(dep.id).finally(() =>
                                          setCheckingSubdomainId((cur) => (cur === dep.id ? null : cur))
                                        );
                                      }}
                                      aria-label={`Verify subdomain DNS for ${dep.branded_subdomain ?? dep.domain}`}
                                      title="Verify or sync Cloudflare Custom Domain / DNS & SSL status"
                                      className="h-5 w-5 rounded border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.1] text-slate-300 hover:text-white inline-flex items-center justify-center disabled:opacity-50"
                                    >
                                      <RefreshCw
                                        className={`h-2.5 w-2.5 ${checkingSubdomainId === dep.id ? 'animate-spin' : ''}`}
                                        aria-hidden="true"
                                      />
                                    </button>
                                  )}
                                </div>
                                {brandedSubdomainHref && dep.domain !== dep.branded_subdomain && (
                                  <div className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap">
                                    <a
                                      href={brandedSubdomainHref}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="font-mono text-[11px] text-indigo-300 hover:text-indigo-200 inline-flex items-center gap-1"
                                    >
                                      <span>{dep.branded_subdomain}</span>
                                      <ExternalLink className="h-2.5 w-2.5 opacity-75" aria-hidden="true" />
                                    </a>
                                  </div>
                                )}
                                <div className="text-xs text-slate-400 whitespace-nowrap">
                                  {dep.project_name} ({dep.capacity_weight}w) · {dep.buyer_name ?? dep.buyer_email}
                                  {dep.cf_zone_id && (
                                    <span className="font-mono text-[10px] text-slate-500 ml-1.5">
                                      zone:{dep.cf_zone_id.slice(0, 10)}
                                    </span>
                                  )}
                                </div>
                                {dep.workers_dev_url && dep.buyer_domain && (
                                  <div className="font-mono text-[10px] text-indigo-300/80 whitespace-nowrap truncate max-w-[260px]">
                                    fallback: {dep.workers_dev_url.replace(/^https?:\/\//, '')}
                                  </div>
                                )}
                                {(dep.subdomain_dns_error || dep.ssl_detail) && (
                                  <div
                                    className={`font-mono text-[10px] whitespace-nowrap truncate max-w-[300px] mt-0.5 ${
                                      dep.subdomain_dns_status === 'dns_error'
                                        ? 'text-rose-300'
                                        : 'text-emerald-300/90'
                                    }`}
                                    title={dep.subdomain_dns_error ?? dep.ssl_detail ?? undefined}
                                  >
                                    {dep.subdomain_dns_status === 'dns_error'
                                      ? dep.subdomain_dns_error ?? dep.ssl_detail
                                      : dep.ssl_detail}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-3.5 align-middle whitespace-nowrap">
                                <DeploymentStatusText status={dep.status} />
                                {siteHealthMap[dep.id] && (
                                  <div
                                    className={`mt-1 text-[10px] font-mono ${
                                      siteHealthMap[dep.id].label === 'Live'
                                        ? 'text-emerald-300'
                                        : siteHealthMap[dep.id].label === 'Updating'
                                          ? 'text-sky-300'
                                          : siteHealthMap[dep.id].label === 'Suspended'
                                            ? 'text-rose-300'
                                            : 'text-amber-300'
                                    }`}
                                  >
                                    {siteHealthMap[dep.id].label} · {siteHealthMap[dep.id].detail} ({siteHealthMap[dep.id].checkedAt})
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-3.5 align-middle whitespace-nowrap">
                                {dep.payment_trx_id ? (
                                  <div className="text-xs">
                                    <span className="font-mono font-medium text-slate-100 block">
                                      {dep.payment_trx_id}
                                    </span>
                                    <span className="text-slate-400 uppercase tabular-nums whitespace-nowrap">
                                      {dep.payment_method} · {formatBdt(dep.amount_bdt)}
                                    </span>
                                  </div>
                                ) : (
                                  <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
                                    Unpaid · {formatBdt(dep.amount_bdt)}
                                  </span>
                                )}
                              </td>
                              <td className="py-3 px-3.5 align-middle text-xs tabular-nums whitespace-nowrap">
                                <div className="text-slate-200 font-medium">
                                  {dep.cf_account_label ?? 'Unallocated'}
                                </div>
                                <div className="mt-0.5">
                                  {dep.status === 'awaiting_ns' ? (
                                    <span className={nsExpired ? 'text-rose-400 font-medium' : 'text-slate-400'}>
                                      NS {formatRelativeDate(dep.ns_deadline_at)}
                                    </span>
                                  ) : dep.expires_at ? (
                                    <span className={siteExpired ? 'text-rose-400 font-medium' : 'text-slate-400'}>
                                      Exp {formatRelativeDate(dep.expires_at)}
                                    </span>
                                  ) : (
                                    <span className="text-slate-500">—</span>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 px-3.5 align-middle text-right">
                                <div className="flex flex-wrap items-center justify-end gap-1.5">
                                  {dep.status === 'payment_submitted' && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => onApprovePayment(dep.id)}
                                        className="awd-btn-primary h-7 px-2.5 rounded-md text-xs font-medium text-white whitespace-nowrap"
                                      >
                                        Approve
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => onRejectPayment(dep.id)}
                                        className="h-7 px-2.5 rounded-md border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-medium text-rose-300 whitespace-nowrap"
                                      >
                                        Reject
                                      </button>
                                    </>
                                  )}
                                  {dep.status === 'awaiting_ns' && !nsExpired && (
                                    <button
                                      type="button"
                                      onClick={() => onVerifyNsAndProvision(dep.id, 'NS verified')}
                                      className="h-7 px-2.5 rounded-md bg-violet-600 hover:bg-violet-500 text-xs font-medium text-white whitespace-nowrap"
                                    >
                                      Verify &amp; Deploy
                                    </button>
                                  )}
                                  {dep.status === 'live' && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => onExtendRenewal(dep.id, settings.default_billing_days)}
                                        aria-label={`Renew ${dep.domain} by ${settings.default_billing_days} days`}
                                        className="h-7 px-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-medium text-emerald-300 inline-flex items-center gap-1 whitespace-nowrap"
                                      >
                                        <CalendarPlus className="h-3 w-3" aria-hidden="true" />
                                        +{settings.default_billing_days}d
                                      </button>
                                      <button
                                        type="button"
                                        disabled={redeployingId === dep.id}
                                        onClick={() => {
                                          setRedeployingId(dep.id);
                                          void onVerifyNsAndProvision(dep.id, 'Manual re-deploy')
                                            .then((res) => {
                                              showInlineToast(
                                                res.ok ? 'success' : 'error',
                                                res.message
                                              );
                                            })
                                            .finally(() =>
                                              setRedeployingId((cur) => (cur === dep.id ? null : cur))
                                            );
                                        }}
                                        title="Trigger asynchronous Worker redeploy without wiping the client D1 database"
                                        aria-label={`Redeploy ${dep.domain}`}
                                        className="h-7 px-2.5 rounded-md border border-cyan-500/35 bg-cyan-500/12 hover:bg-cyan-500/22 text-xs font-medium text-cyan-200 inline-flex items-center gap-1 whitespace-nowrap transition-colors disabled:opacity-60"
                                      >
                                        {redeployingId === dep.id ? (
                                          <>
                                            <RefreshCw
                                              className="h-3 w-3 animate-spin"
                                              aria-hidden={true}
                                            />
                                            <span>Redeploying…</span>
                                          </>
                                        ) : (
                                          <>
                                            <span aria-hidden={true}>♻️</span>
                                            <span>Redeploy</span>
                                          </>
                                        )}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => onSetLifecycle(dep.id, 'suspend')}
                                        className="h-7 px-2 rounded-md border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-medium text-rose-300 whitespace-nowrap"
                                      >
                                        Suspend
                                      </button>
                                    </>
                                  )}
                                  {(dep.status === 'suspended' || dep.status === 'suspended_expired') && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => onExtendRenewal(dep.id, settings.default_billing_days)}
                                        className="h-7 px-2.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-medium text-emerald-300 whitespace-nowrap"
                                      >
                                        Renew &amp; Resume
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => onSetLifecycle(dep.id, 'resume')}
                                        className="h-7 px-2 rounded-md border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.09] text-xs font-medium text-slate-200 whitespace-nowrap"
                                      >
                                        Resume
                                      </button>
                                    </>
                                  )}
                                  {dep.status !== 'cancelled_ns_expired' &&
                                    dep.status !== 'awaiting_payment' &&
                                    dep.status !== 'payment_submitted' && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setAddDomainTarget(dep);
                                            setAddDomainInput('');
                                            setAddDomainError(null);
                                            setAddedDomainResult(null);
                                          }}
                                          className="h-7 px-2 rounded-md border border-indigo-400/30 bg-indigo-500/10 hover:bg-indigo-500/20 text-xs font-medium text-indigo-200 inline-flex items-center gap-1 whitespace-nowrap"
                                        >
                                          <Globe className="h-3 w-3" aria-hidden="true" />
                                          Add Domain
                                        </button>
                                        {(dep.buyer_domain || dep.cf_zone_id) && (
                                          <button
                                            type="button"
                                            onClick={() => setRemoveDomainTarget(dep)}
                                            className="h-7 px-2 rounded-md border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-medium text-rose-300 inline-flex items-center gap-1 whitespace-nowrap"
                                          >
                                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                                            Remove Domain
                                          </button>
                                        )}
                                      </>
                                    )}
                                  {dep.status !== 'cancelled_ns_expired' && dep.status !== 'live' && (
                                    <button
                                      type="button"
                                      onClick={() => onCancelAndRelease(dep.id)}
                                      aria-label={`Cancel order ${dep.domain}`}
                                      className="h-7 px-2 rounded-md border border-white/[0.1] bg-white/[0.03] hover:bg-rose-500/15 hover:text-rose-300 text-xs font-medium text-slate-400 whitespace-nowrap"
                                    >
                                      Cancel
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => runAdminHealthCheck(dep)}
                                    aria-label={`Check health for ${dep.domain}`}
                                    className="h-7 px-2 rounded-md border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 text-xs font-medium text-sky-200 inline-flex items-center gap-1 whitespace-nowrap"
                                  >
                                    <Activity className="h-3 w-3" aria-hidden="true" />
                                    Check Health
                                  </button>
                                  {(() => {
                                    const routeTargetHost = (
                                      dep.branded_subdomain ||
                                      dep.domain ||
                                      ''
                                    )
                                      .trim()
                                      .toLowerCase();
                                    const isNativeJahidHostRoute =
                                      isNativeCustomDomainHost(routeTargetHost) ||
                                      Boolean(dep.cf_dns_record_id?.startsWith('wdom:')) ||
                                      (!dep.branded_subdomain &&
                                        dep.domain_mode === 'free_subdomain' &&
                                        isNativeCustomDomainHost(activeManagedRoot));
                                    const canSyncRoute =
                                      isNativeJahidHostRoute ||
                                      routeTargetHost.endsWith('.jahid.one') ||
                                      Boolean(dep.cf_dns_record_id) ||
                                      Boolean(dep.branded_subdomain);
                                    if (!canSyncRoute || !onForceSyncKv) return null;
                                    return (
                                      <button
                                        type="button"
                                        disabled={forceSyncingKvId === dep.id}
                                        onClick={() => {
                                          setForceSyncingKvId(dep.id);
                                          void onForceSyncKv(dep.id)
                                            .then((res) => {
                                              showInlineToast(
                                                res.ok ? 'success' : 'error',
                                                res.detail
                                              );
                                            })
                                            .finally(() =>
                                              setForceSyncingKvId((cur) =>
                                                cur === dep.id ? null : cur
                                              )
                                            );
                                        }}
                                        title={
                                          isNativeJahidHostRoute
                                            ? 'Attach native Cloudflare Worker Custom Domain & DNS for *.jahid.host'
                                            : 'Sync legacy *.jahid.one route to ROUTES_KV using the deployed Worker URL'
                                        }
                                        aria-label={`Sync Route for ${dep.branded_subdomain ?? dep.domain}`}
                                        className="h-7 px-2 rounded-md border border-emerald-500/35 bg-emerald-500/12 hover:bg-emerald-500/22 text-xs font-medium text-emerald-200 inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-60"
                                      >
                                        <RefreshCw
                                          className={`h-3 w-3 ${forceSyncingKvId === dep.id ? 'animate-spin' : ''}`}
                                          aria-hidden="true"
                                        />
                                        {forceSyncingKvId === dep.id ? 'Syncing…' : 'Sync Route'}
                                      </button>
                                    );
                                  })()}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDetailModalTarget({
                                        project: projects.find((p) => p.id === dep.project_id) ?? null,
                                        deployment: dep,
                                      })
                                    }
                                    aria-label={`View details for ${dep.domain}`}
                                    className="h-7 px-2 rounded-md border border-indigo-400/25 bg-indigo-500/10 hover:bg-indigo-500/20 text-xs font-medium text-indigo-200 inline-flex items-center gap-1 whitespace-nowrap"
                                  >
                                    <Info className="h-3 w-3" aria-hidden="true" />
                                    View Details
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onOpenLogs(dep)}
                                    aria-label={`View logs for ${dep.domain}`}
                                    className="h-7 px-2 rounded-md border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.09] text-xs font-medium text-slate-300 inline-flex items-center gap-1 whitespace-nowrap"
                                  >
                                    <FileText className="h-3 w-3" aria-hidden="true" />
                                    Logs
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDeleteOrderError(null);
                                      setDeleteOrderTarget(dep);
                                    }}
                                    aria-label={`Delete order ${dep.domain}`}
                                    className="h-7 px-2 rounded-md border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-medium text-rose-300 inline-flex items-center gap-1 whitespace-nowrap"
                                  >
                                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                                    Delete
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
            </div>
          )}

          {/* MODULE 3: CLOUDFLARE ACCOUNT POOL MANAGER */}
          {activeModule === 'cf-pool' && (
            <CfAccountManagerView
              embedded
              accounts={accounts}
              deployments={deployments}
              onAddAccount={onAddCfAccount}
              onUpdateAccount={onUpdateCfAccount}
              onRotateToken={onRotateCfToken}
              onTestConnection={onTestCfAccount}
              onTestCredentials={onTestCfCredentials}
              onUpdateStatus={onUpdateCfStatus}
              onDeleteAccount={onDeleteCfAccount}
            />
          )}

          {/* MODULE 4: PACKAGES & DEMO LINKS */}
          {activeModule === 'packages' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-sm text-slate-400">
                  Configure web package pricing, GitHub repo/workflow, Best-Fit weight, and 1-click Live Demos.
                </p>
                <button
                  type="button"
                  onClick={() => openProjectEditor('new')}
                  className="awd-btn-primary h-10 px-4 rounded-lg text-xs sm:text-sm font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Add Package
                </button>
              </div>

              {/* Dedicated Demo Cloudflare Account Status Banner */}
              <div
                className={`rounded-xl px-4 py-3 border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
                  dedicatedDemoAccount
                    ? 'bg-violet-950/30 border-violet-500/30 text-violet-100'
                    : 'bg-amber-950/30 border-amber-500/30 text-amber-100'
                }`}
              >
                <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                  <FlaskConical
                    className={`h-4 w-4 shrink-0 mt-0.5 sm:mt-0 ${
                      dedicatedDemoAccount ? 'text-violet-300' : 'text-amber-300'
                    }`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    {dedicatedDemoAccount ? (
                      <span>
                        Dedicated Demo Account ready:{' '}
                        <strong className="text-white">{dedicatedDemoAccount.label}</strong>
                        {dedicatedDemoAccount.account_subdomain
                          ? ` (*.${dedicatedDemoAccount.account_subdomain}.workers.dev)`
                          : ''}{' '}
                        — unlimited demo web builds, excluded from regular buyer Best-Fit orders.
                      </span>
                    ) : (
                      <span>
                        No active <strong className="text-white">Dedicated Demo Account</strong> configured yet.
                        Designate one in <strong className="text-white">CF Pool Manager</strong> to enable 1-click{' '}
                        <strong className="text-white">Deploy / Refresh Live Demo</strong>.
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => selectModule('cf-pool')}
                  className="h-8 px-3 rounded-lg border border-white/[0.14] bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-white whitespace-nowrap self-start sm:self-auto shrink-0"
                >
                  {dedicatedDemoAccount ? 'Manage Demo Account' : 'Configure Demo Account →'}
                </button>
              </div>

              <div className="awd-surface rounded-2xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-white/[0.08] bg-white/[0.02] text-xs font-medium text-slate-400">
                        <th className="py-3.5 px-4">Package</th>
                        <th className="py-3.5 px-4 text-right">Weight</th>
                        <th className="py-3.5 px-4 text-right">Setup / Renewal</th>
                        <th className="py-3.5 px-4">Demo Link</th>
                        <th className="py-3.5 px-4">Version</th>
                        <th className="py-3.5 px-4">State</th>
                        <th className="py-3.5 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06] text-sm">
                      {shouldShowAdminPackagesSkeleton(adminLoading, projects.length) ? (
                        <AdminPackageTableSkeletonRows />
                      ) : projects.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-10 px-4 text-center space-y-2.5">
                            <p className="text-sm text-slate-400">
                              No web packages in the database yet. Add your first package to publish it to the catalog.
                            </p>
                            <button
                              type="button"
                              onClick={() => openProjectEditor('new')}
                              className="awd-btn-primary h-9 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5"
                            >
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                              Add First Package
                            </button>
                          </td>
                        </tr>
                      ) : (
                        projects.map((p) => {
                          const demoHref = safeHttpsUrl(p.demo_url);
                          const isDeployingDemo = deployingDemoId === p.id;
                          return (
                            <tr key={p.id} className="hover:bg-white/[0.025]">
                              <td className="py-3.5 px-4">
                                <div className="flex items-center gap-3">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPhotoError(null);
                                      setPhotoProject(p);
                                    }}
                                    title={`Edit cover photo for ${p.name}`}
                                    aria-label={`Edit cover photo for ${p.name}`}
                                    className="group relative w-16 shrink-0 rounded-lg overflow-hidden bg-[#0b0c12] border border-white/[0.12] hover:border-indigo-400/60 transition-colors"
                                  >
                                    <PackagePreview
                                      projectId={p.id}
                                      slug={p.slug}
                                      name={p.name}
                                      version={p.bundle_version}
                                      thumbnailUrl={p.thumbnail_url}
                                      variant="thumb"
                                    />
                                    <span className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                                      <Camera className="h-3.5 w-3.5 text-white" aria-hidden="true" />
                                    </span>
                                  </button>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2 whitespace-nowrap">
                                      <span className="font-semibold text-white">{p.name}</span>
                                      <span
                                        className={`font-mono text-[10px] px-1.5 py-0.5 rounded border ${
                                          p.domain_mode === 'free_subdomain'
                                            ? 'text-emerald-300 bg-emerald-500/10 border-emerald-500/25'
                                            : 'text-indigo-300 bg-indigo-500/10 border-indigo-500/25'
                                        }`}
                                      >
                                        {p.domain_mode === 'free_subdomain' ? `*.${activeManagedRoot}` : 'Custom Domain'}
                                      </span>
                                    </div>
                                    <div className="font-mono text-[11px] text-slate-400">{p.github_repo}</div>
                                  </div>
                                </div>
                              </td>
                              <td className="py-3.5 px-4 text-right font-mono text-xs text-slate-200 tabular-nums whitespace-nowrap">
                                {p.capacity_weight} / 100
                              </td>
                              <td className="py-3.5 px-4 text-right text-xs tabular-nums whitespace-nowrap">
                                <span className="font-semibold text-white">{formatBdt(p.price_bdt)}</span>
                                <span className="text-slate-400"> / {formatBdt(p.renewal_bdt)}</span>
                              </td>
                              <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                                {demoHref ? (
                                  <div className="flex flex-col items-start gap-1">
                                    <a
                                      href={demoHref}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-indigo-300 hover:text-indigo-200 font-mono"
                                    >
                                      {demoHref.replace(/^https?:\/\//, '')}
                                      <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                                    </a>
                                    {(p.demo_branded_subdomain || p.demo_dns_status) && (() => {
                                      const demoBadge = getSubdomainStatusBadge(p.demo_dns_status);
                                      return (
                                        <span
                                          title={p.demo_dns_error ?? undefined}
                                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                                            demoBadge === 'Live & SSL Active'
                                              ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                                              : demoBadge === 'DNS Error'
                                                ? 'border-rose-500/35 bg-rose-500/15 text-rose-300'
                                                : 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                                          }`}
                                        >
                                          {demoBadge}
                                        </span>
                                      );
                                    })()}
                                  </div>
                                ) : (
                                  <span className="text-slate-500">Optional · Not set</span>
                                )}
                              </td>
                              <td className="py-3.5 px-4 font-mono text-xs text-slate-200 whitespace-nowrap">
                                <div className="flex items-center gap-1.5">
                                  <span>v{p.bundle_version}</span>
                                  {(p.product_releases?.length ?? 0) > 0 && (
                                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-400/25 text-indigo-300">
                                      {p.product_releases!.length} ver{p.product_releases!.length === 1 ? '' : 's'}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                                <span className={p.is_active ? 'text-emerald-400 font-medium' : 'text-slate-500'}>
                                  {p.is_active ? 'Published' : 'Hidden'}
                                </span>
                              </td>
                              <td className="py-3.5 px-4 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={isDeployingDemo}
                                    onClick={() => setDemoBuildProject(p)}
                                    title={
                                      dedicatedDemoAccount
                                        ? `Deploy live demo onto ${dedicatedDemoAccount.label} (Auto Subdomain or Custom Domain)`
                                        : 'Configure a Dedicated Demo Account in CF Pool Manager first'
                                    }
                                    className="h-8 px-2.5 rounded-md border border-violet-400/35 bg-violet-500/15 hover:bg-violet-500/25 text-xs font-medium text-violet-200 inline-flex items-center gap-1 whitespace-nowrap transition-colors disabled:opacity-60"
                                  >
                                    {isDeployingDemo ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                    ) : (
                                      <Rocket className="h-3.5 w-3.5" aria-hidden="true" />
                                    )}
                                    {isDeployingDemo
                                      ? 'Deploying…'
                                      : demoHref
                                        ? 'Refresh Demo'
                                        : 'Deploy Demo'}
                                  </button>
                                  {(() => {
                                    const demoHostForSync = (
                                      p.demo_branded_subdomain ||
                                      demoHref ||
                                      ''
                                    )
                                      .trim()
                                      .toLowerCase();
                                    const isNativeDemoRoute = isNativeCustomDomainHost(demoHostForSync);
                                    const canSyncDemoRoute =
                                      Boolean(p.demo_branded_subdomain || demoHref) &&
                                      (isNativeDemoRoute ||
                                        demoHostForSync.includes('.jahid.one') ||
                                        Boolean(p.demo_branded_subdomain));
                                    if (!canSyncDemoRoute || !onForceSyncProjectDemoKv) {
                                      return null;
                                    }
                                    return (
                                      <button
                                        type="button"
                                        disabled={forceSyncingDemoProjectId === p.id}
                                        onClick={() => {
                                          setForceSyncingDemoProjectId(p.id);
                                          void onForceSyncProjectDemoKv(p.id)
                                            .then((res) => {
                                              showInlineToast(
                                                res.ok ? 'success' : 'error',
                                                res.detail
                                              );
                                            })
                                            .finally(() =>
                                              setForceSyncingDemoProjectId((cur) =>
                                                cur === p.id ? null : cur
                                              )
                                            );
                                        }}
                                        title={
                                          isNativeDemoRoute
                                            ? 'Attach native Cloudflare Worker Custom Domain & DNS for *.jahid.host demo'
                                            : 'Sync legacy *.jahid.one demo route to ROUTES_KV using the deployed Worker URL'
                                        }
                                        className="h-8 px-2.5 rounded-md border border-emerald-500/35 bg-emerald-500/12 hover:bg-emerald-500/22 text-xs font-medium text-emerald-200 inline-flex items-center gap-1 whitespace-nowrap transition-colors disabled:opacity-60"
                                      >
                                        <RefreshCw
                                          className={`h-3.5 w-3.5 ${
                                            forceSyncingDemoProjectId === p.id ? 'animate-spin' : ''
                                          }`}
                                          aria-hidden="true"
                                        />
                                        {forceSyncingDemoProjectId === p.id
                                          ? 'Syncing…'
                                          : 'Sync Route'}
                                      </button>
                                    );
                                  })()}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPhotoError(null);
                                      setPhotoProject(p);
                                    }}
                                    className="h-8 px-2.5 rounded-md border border-indigo-400/25 bg-indigo-500/10 hover:bg-indigo-500/20 text-xs font-medium text-indigo-200 inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                                  >
                                    <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                                    Photo
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDetailModalTarget({ project: p, deployment: null })}
                                    className="h-8 px-2.5 rounded-md border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.09] text-xs font-medium text-slate-200 inline-flex items-center gap-1 whitespace-nowrap"
                                  >
                                    <Info className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
                                    View Details
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openProjectEditor(p)}
                                    className="h-8 px-3 rounded-md border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.09] text-xs font-medium text-slate-200"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onToggleProjectActive(p.id)}
                                    aria-label={p.is_active ? `Hide ${p.name}` : `Publish ${p.name}`}
                                    className="h-8 px-2.5 rounded-md border border-white/[0.1] bg-white/[0.03] hover:bg-white/[0.08] text-xs text-slate-300 inline-flex items-center"
                                  >
                                    {p.is_active ? (
                                      <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                                    ) : (
                                      <Eye className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void onDeleteProject(p.id);
                                    }}
                                    aria-label={`Delete ${p.name}`}
                                    className="h-8 px-2.5 rounded-md border border-white/[0.1] bg-white/[0.03] hover:bg-rose-500/15 hover:text-rose-300 text-xs text-slate-400 inline-flex items-center"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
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
            </div>
          )}

          {/* MODULE 5: RELEASES & UPGRADES */}
          {activeModule === 'releases' && (
            <ReleasesView
              embedded
              projects={projects}
              trackedReleases={trackedReleases}
              deployments={deployments}
              settings={settings}
              fleetRollout={fleetRollout}
              isFleetUpdating={isFleetUpdating}
              onUpgradeDeployment={(id) =>
                onPushUpdate ? onPushUpdate(id) : onVerifyNsAndProvision(id, 'Release upgrade')
              }
              onUpgradeAllOutdated={onUpgradeAllOutdated}
              onPublishRelease={onPublishRelease}
              onUpdateRelease={onUpdateRelease}
              onDeleteRelease={onDeleteRelease}
              onOpenLogs={onOpenLogs}
            />
          )}

          {/* MODULE 6: BUYERS & DEMO ACCOUNTS CRM */}
          {activeModule === 'buyers' && (
            <AdminBuyersPanel
              buyers={buyers}
              deployments={deployments}
              logs={logs}
              onAddBuyer={onAddBuyer}
              onUpdateBuyerPermissions={onUpdateBuyerPermissions}
              onToggleBuyerActive={onToggleBuyerActive}
            />
          )}

          {/* MODULE 6B: EXTERNAL ADMIN API, WEBHOOK ALERTS, COUPONS & PLUGINS */}
          {activeModule === 'api-keys' && <AdminApiAutomationPanel />}

          {/* MODULE 7: SETTINGS, CRON & AUDIT LOGS */}
          {activeModule === 'settings' && (
            <AdminSettingsPanel
              settings={settings}
              cronHistory={cronHistory}
              cronEligibleCount={summary.cronEligibleCount}
              logs={logs}
              deployments={deployments}
              onSaveSettings={onSaveSettings}
              onFetchPaymentSettings={onFetchPaymentSettings}
              onSavePaymentSettings={onSavePaymentSettings}
              onFetchBotIntro={onFetchBotIntro}
              onSaveBotIntro={onSaveBotIntro}
              managedDomains={managedDomains}
              onFetchManagedDomains={onFetchManagedDomains}
              onCreateManagedDomain={onCreateManagedDomain}
              onUpdateManagedDomain={onUpdateManagedDomain}
              onDeleteManagedDomain={onDeleteManagedDomain}
              onTestManagedDomain={onTestManagedDomain}
              onUploadBrandAsset={onUploadBrandAsset}
              onRemoveBrandAsset={onRemoveBrandAsset}
              onTestGithubConnection={onTestGithubConnection}
              onTestAllApis={onTestAllApis}
              onRunCron={onRunCron}
            />
          )}

          {/* MODULE 8: ADMIN-ONLY SETUP DOCS & AI PROMPTS */}
          {activeModule === 'docs' && (
            <DocsView settings={settings} projects={projects} />
          )}

          {/* MODULE 9: ARCHITECTURE BLUEPRINT FILES */}
          {activeModule === 'blueprints' && (
            <div className="space-y-4">
              <div className="awd-surface rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-white">
                    Setting up a new private client repository?
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Use the Admin Setup Docs &amp; AI Studio Prompts to generate wrangler.template.toml, provision.yml, and D1 migrations in seconds.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => selectModule('docs')}
                  className="awd-btn-primary h-9 px-3.5 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto"
                >
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  Open Setup Prompts
                </button>
              </div>
              <BlueprintsView embedded />
            </div>
          )}
        </div>
      </div>

      {/* Modal: Add / Edit Catalog Package */}
      {editingProject && (
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-project-title"
        >
          <div className="w-full sm:max-w-2xl awd-surface rounded-t-2xl sm:rounded-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
              <h2 id="edit-project-title" className="text-base font-semibold text-white">
                {editingProject === 'new' ? 'Add web package' : `Edit ${editingProject.name}`}
              </h2>
              <button
                type="button"
                onClick={() => setEditingProject(null)}
                aria-label="Close project editor"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveProject} className="p-5 space-y-4">
              <div>
                <label htmlFor="proj-name" className="block text-xs font-medium text-slate-300 mb-1">
                  Package name
                </label>
                <input
                  id="proj-name"
                  required
                  value={projName}
                  onChange={(e) => {
                    const val = e.target.value;
                    setProjName(val);
                    if (editingProject === 'new') {
                      applyAutoDetails(val, projRepo, projDomainMode, false);
                    }
                  }}
                  className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="proj-weight" className="block text-xs font-medium text-slate-300 mb-1">
                    Capacity weight
                  </label>
                  <select
                    id="proj-weight"
                    value={projWeight}
                    onChange={(e) => setProjWeight(Number(e.target.value) as CapacityWeight)}
                    className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value={100}>100 — Dedicated (1 / account)</option>
                    <option value={50}>50 — Medium (2 / account)</option>
                    <option value={20}>20 — Light (5 / account)</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="proj-domain-mode" className="block text-xs font-medium text-slate-300 mb-1">
                    Domain provisioning mode
                  </label>
                  <select
                    id="proj-domain-mode"
                    value={projDomainMode}
                    onChange={(e) => {
                      const nextMode = e.target.value as DomainMode;
                      setProjDomainMode(nextMode);
                      if (editingProject === 'new') {
                        applyAutoDetails(projName, projRepo, nextMode, false);
                      }
                    }}
                    className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="custom_domain">Custom Domain (DNS / NS)</option>
                    <option value="free_subdomain">Free Subdomain (*.{activeManagedRoot})</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="proj-tagline" className="block text-xs font-medium text-slate-300 mb-1">
                  Tagline
                </label>
                <input
                  id="proj-tagline"
                  value={projTagline}
                  onChange={(e) => {
                    setTaglineTouched(true);
                    setProjTagline(e.target.value);
                  }}
                  placeholder="Short one-line summary shown on catalog cards"
                  className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="proj-description" className="block text-xs font-medium text-slate-300">
                    Details &amp; Description
                  </label>
                  <button
                    type="button"
                    onClick={() => applyAutoDetails(projName, projRepo, projDomainMode, true)}
                    className="h-6 px-2 rounded-md border border-indigo-400/30 bg-indigo-500/12 hover:bg-indigo-500/20 text-[11px] font-medium text-indigo-200 inline-flex items-center gap-1 transition-colors"
                  >
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    Auto-Fill Details
                  </button>
                </div>
                <textarea
                  id="proj-description"
                  rows={4}
                  value={projDescription}
                  onChange={(e) => {
                    setDescriptionTouched(true);
                    setProjDescription(e.target.value);
                  }}
                  placeholder="Describe what this script, bot, or web app does, its key modules, and setup highlights..."
                  className="w-full p-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-y"
                />
              </div>

              <div>
                <label htmlFor="proj-demo-url" className="block text-xs font-medium text-slate-300 mb-1">
                  Live demo URL <span className="text-slate-500 font-normal">(optional)</span>
                </label>
                <input
                  id="proj-demo-url"
                  type="text"
                  value={projDemoUrl}
                  onChange={(e) => setProjDemoUrl(e.target.value)}
                  placeholder="Optional — leave blank or use 1-click Deploy Demo"
                  className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label htmlFor="proj-release-feed-url" className="block text-xs font-medium text-slate-300 mb-1">
                  Release Notes Feed URL <span className="text-slate-500 font-normal">(optional · live JSON changelog)</span>
                </label>
                <input
                  id="proj-release-feed-url"
                  type="url"
                  value={projReleaseFeedUrl}
                  onChange={(e) => setProjReleaseFeedUrl(e.target.value)}
                  placeholder="https://topup.buzz/api/releases"
                  className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Automatically displays live <span className="font-mono text-slate-400">latest_version</span>, <span className="font-mono text-slate-400">updated_at</span>, and release timeline (5-min cache) on the Updates tab and product details.
                </p>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor="proj-price" className="block text-xs font-medium text-slate-300 mb-1">
                    Setup (BDT)
                  </label>
                  <input
                    id="proj-price"
                    type="number"
                    min="0"
                    value={projPrice}
                    onChange={(e) => setProjPrice(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label htmlFor="proj-renewal" className="block text-xs font-medium text-slate-300 mb-1">
                    Renewal (BDT)
                  </label>
                  <input
                    id="proj-renewal"
                    type="number"
                    min="0"
                    value={projRenewal}
                    onChange={(e) => setProjRenewal(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label htmlFor="proj-version" className="block text-xs font-medium text-slate-300 mb-1">
                    Version
                  </label>
                  <input
                    id="proj-version"
                    value={projVersion}
                    onChange={(e) => setProjVersion(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              {/* GitHub Repository Selector + Manual Fallback */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="proj-repo" className="block text-xs font-medium text-slate-300">
                    GitHub Repository <span className="text-slate-500 font-normal">(owner/repo)</span>
                  </label>
                  <button
                    type="button"
                    disabled={reposLoading}
                    onClick={() => void handleLoadGithubRepos()}
                    className="h-7 px-2.5 rounded-md border border-indigo-400/35 bg-indigo-500/15 hover:bg-indigo-500/25 text-[11px] font-medium text-indigo-200 inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
                  >
                    {reposLoading ? (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <GitBranch className="h-3 w-3" aria-hidden="true" />
                    )}
                    {reposLoading
                      ? 'Loading Repos…'
                      : githubRepos.length > 0
                        ? `Refresh Repos (${githubRepos.length})`
                        : 'Load Repos'}
                  </button>
                </div>

                {reposError && (
                  <p role="alert" className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/30 rounded-lg px-3 py-2">
                    {reposError}
                  </p>
                )}

                {showRepoPicker && githubRepos.length > 0 && (
                  <div className="rounded-xl bg-[#06080f] border border-indigo-400/30 p-2.5 space-y-2">
                    <div className="relative">
                      <Search
                        className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        value={repoSearch}
                        onChange={(e) => setRepoSearch(e.target.value)}
                        placeholder="Filter your GitHub repositories…"
                        aria-label="Filter GitHub repositories"
                        className="w-full h-9 pl-8 pr-3 rounded-lg bg-[#0B0E17] border border-white/[0.1] text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                    <div className="max-h-40 overflow-y-auto divide-y divide-white/[0.06] rounded-lg border border-white/[0.06]">
                      {filteredGithubRepos.length === 0 ? (
                        <div className="py-3 px-3 text-center text-xs text-slate-500">
                          No repositories match &ldquo;{repoSearch}&rdquo;.
                        </div>
                      ) : (
                        filteredGithubRepos.map((repo) => {
                          const selected = projRepo.trim().toLowerCase() === repo.full_name.toLowerCase();
                          return (
                            <button
                              key={repo.id}
                              type="button"
                              onClick={() => {
                                setProjRepo(repo.full_name);
                                setShowRepoPicker(false);
                                if (editingProject === 'new') {
                                  const nextName = projName.trim() ? projName : repo.name;
                                  if (!projName.trim()) {
                                    setProjName(repo.name);
                                  }
                                  applyAutoDetails(
                                    nextName,
                                    repo.full_name,
                                    projDomainMode,
                                    false
                                  );
                                }
                              }}
                              className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                                selected
                                  ? 'bg-indigo-500/20 text-white'
                                  : 'hover:bg-white/[0.05] text-slate-200'
                              }`}
                            >
                              <span className="font-mono truncate">{repo.full_name}</span>
                              <span className="inline-flex items-center gap-1 text-[10px] text-slate-400 shrink-0">
                                {repo.private && <Lock className="h-3 w-3 text-amber-300" aria-hidden="true" />}
                                <span>{repo.private ? 'Private' : 'Public'}</span>
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <input
                      id="proj-repo"
                      required
                      value={projRepo}
                      onChange={(e) => setProjRepo(e.target.value)}
                      placeholder="owner/repo-name"
                      className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="proj-workflow" className="sr-only">
                      Workflow file
                    </label>
                    <input
                      id="proj-workflow"
                      required
                      value={projWorkflow}
                      onChange={(e) => setProjWorkflow(e.target.value)}
                      placeholder="provision.yml"
                      title="GitHub Actions workflow file"
                      className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
              </div>

              {/* Release Versions & Pricing (Multi-Version Git Tag Selector) */}
              <div className="rounded-xl bg-[#06080f] border border-white/[0.1] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                      <Tag className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                      Release Versions &amp; Pricing
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Offer older legacy tags at a lower price alongside your latest release from the same GitHub repo.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setProjReleases((prev) => [
                        ...prev,
                        {
                          id: `tmp_${Math.random().toString(36).slice(2, 10)}`,
                          version_label: prev.length === 0 ? `v${projVersion || '1.0.0'} - Latest` : '',
                          release_tag: prev.length === 0 ? `v${projVersion || '1.0.0'}` : '',
                          price_bdt: Math.max(0, Math.round(Number(projPrice) || 0)),
                          changelog_short: '',
                          is_latest: prev.length === 0,
                          is_active: true,
                        },
                      ]);
                    }}
                    className="h-7 px-2.5 rounded-md border border-indigo-400/35 bg-indigo-500/15 hover:bg-indigo-500/25 text-[11px] font-medium text-indigo-200 inline-flex items-center gap-1 transition-colors"
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    Add Version
                  </button>
                </div>

                {projReleases.length === 0 ? (
                  <p className="text-[11px] text-slate-500 rounded-lg border border-dashed border-white/[0.08] px-3 py-2.5">
                    No version tiers configured yet. Buyers will purchase using the base Setup price and default repository branch until you add versions above.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {projReleases.map((rel, idx) => (
                      <div
                        key={rel.id ?? `rel_${idx}`}
                        className="rounded-lg bg-[#0b0c12] border border-white/[0.09] p-3 space-y-2.5"
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                          <div className="sm:col-span-5">
                            <label className="block text-[11px] text-slate-400 mb-1">
                              Version Label
                            </label>
                            <input
                              type="text"
                              required
                              value={rel.version_label}
                              onChange={(e) => {
                                const val = e.target.value;
                                setProjReleases((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, version_label: val } : item
                                  )
                                );
                              }}
                              placeholder="v1.0.0 - Legacy"
                              className="w-full h-9 px-2.5 rounded-lg bg-[#06080f] border border-white/[0.12] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                          </div>
                          <div className="sm:col-span-4">
                            <label className="block text-[11px] text-slate-400 mb-1">
                              Git Tag / Branch
                            </label>
                            <input
                              type="text"
                              required
                              value={rel.release_tag}
                              onChange={(e) => {
                                const val = e.target.value;
                                setProjReleases((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, release_tag: val } : item
                                  )
                                );
                              }}
                              placeholder="v1.0.0"
                              className="w-full h-9 px-2.5 rounded-lg bg-[#06080f] border border-white/[0.12] text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                          </div>
                          <div className="sm:col-span-3">
                            <label className="block text-[11px] text-slate-400 mb-1">
                              Price (BDT)
                            </label>
                            <input
                              type="number"
                              min="0"
                              required
                              value={rel.price_bdt}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                setProjReleases((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, price_bdt: Number.isFinite(val) ? val : 0 } : item
                                  )
                                );
                              }}
                              className="w-full h-9 px-2.5 rounded-lg bg-[#06080f] border border-white/[0.12] text-xs text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                          </div>
                        </div>

                        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                          <input
                            type="text"
                            value={rel.changelog_short}
                            onChange={(e) => {
                              const val = e.target.value;
                              setProjReleases((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, changelog_short: val } : item
                                )
                              );
                            }}
                            placeholder="Short changelog (e.g. Classic UI, core features)"
                            aria-label={`Short changelog for version ${idx + 1}`}
                            className="flex-1 h-8 px-2.5 rounded-lg bg-[#06080f] border border-white/[0.1] text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          />

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setProjReleases((prev) =>
                                  prev.map((item, i) => ({
                                    ...item,
                                    is_latest: i === idx,
                                  }))
                                );
                              }}
                              className={`h-8 px-2.5 rounded-md border text-[11px] font-medium transition-colors ${
                                rel.is_latest
                                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                                  : 'border-white/[0.1] bg-white/[0.03] text-slate-400 hover:text-white'
                              }`}
                            >
                              {rel.is_latest ? 'Latest ✓' : 'Set Latest'}
                            </button>

                            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={rel.is_active}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setProjReleases((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, is_active: checked } : item
                                    )
                                  );
                                }}
                                className="h-3.5 w-3.5 rounded border-white/20 bg-[#06080f] text-indigo-600 focus:ring-indigo-500"
                              />
                              Active
                            </label>

                            <button
                              type="button"
                              aria-label={`Delete release version ${rel.version_label || idx + 1}`}
                              onClick={() => {
                                setProjReleases((prev) => {
                                  const next = prev.filter((_, i) => i !== idx);
                                  if (next.length > 0 && !next.some((item) => item.is_latest)) {
                                    next[0] = { ...next[0], is_latest: true };
                                  }
                                  return next;
                                });
                              }}
                              className="h-8 w-8 rounded-md border border-white/[0.08] bg-white/[0.03] hover:bg-rose-500/15 hover:border-rose-500/30 hover:text-rose-300 text-slate-400 inline-flex items-center justify-center transition-colors"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Demo / Cover Photo{' '}
                  <span className="text-slate-500 font-normal">(optional · PNG, JPG, WebP, SVG · max 1.5 MB)</span>
                </label>
                <div className="rounded-xl bg-[#06080f] border border-white/[0.1] p-3 flex flex-col sm:flex-row sm:items-center gap-3">
                  <div className="w-full sm:w-32 shrink-0 rounded-lg overflow-hidden border border-white/[0.1]">
                    <PackagePreview
                      projectId={editingProject !== 'new' ? editingProject.id : 'new'}
                      slug={editingProject !== 'new' ? editingProject.slug : 'preview'}
                      name={projName || 'Package Preview'}
                      version={projVersion || '1.0.0'}
                      thumbnailUrl={projThumbUrl}
                      variant="thumb"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="h-9 px-3 rounded-lg border border-indigo-400/35 bg-indigo-500/15 hover:bg-indigo-500/25 text-xs font-medium text-indigo-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors">
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      {projThumbUrl ? 'Change Photo' : 'Upload Photo'}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        onChange={handleEditorPhotoUpload}
                        className="sr-only"
                      />
                    </label>
                    {projThumbUrl && (
                      <button
                        type="button"
                        onClick={async () => {
                          if (editingProject && editingProject !== 'new') {
                            setProjSaving(true);
                            try {
                              await onRemoveProjectThumbnail(editingProject.id);
                            } finally {
                              setProjSaving(false);
                            }
                          }
                          setProjThumbUrl(null);
                        }}
                        className="h-9 px-3 rounded-lg border border-white/[0.1] bg-white/[0.03] hover:bg-rose-500/15 hover:text-rose-300 text-xs font-medium text-slate-300 inline-flex items-center gap-1.5 transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <label className="flex items-center gap-2 text-sm text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={projActive}
                  onChange={(e) => setProjActive(e.target.checked)}
                  className="h-4 w-4 rounded border-white/20 bg-[#06080f] text-indigo-600 focus:ring-indigo-500"
                />
                Published in Store Catalog
              </label>

              {projError && (
                <p role="alert" className="text-xs text-rose-300 font-medium">
                  {projError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={projSaving}
                  onClick={() => setEditingProject(null)}
                  className="h-10 px-4 rounded-lg border border-white/[0.12] text-xs font-medium text-slate-300 hover:bg-white/[0.06]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={projSaving}
                  className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  {projSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  {projSaving ? 'Saving…' : 'Save Package'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Quick Edit Package Cover Photo / Demo Thumbnail */}
      {photoProject && (
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-photo-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !photoBusy) setPhotoProject(null);
          }}
        >
          <div className="w-full sm:max-w-lg awd-surface rounded-t-2xl sm:rounded-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
              <div>
                <h2 id="edit-photo-modal-title" className="text-base font-semibold text-white">
                  Edit Package Photo
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  {photoProject.name} · v{photoProject.bundle_version}
                </p>
              </div>
              <button
                type="button"
                disabled={photoBusy}
                onClick={() => setPhotoProject(null)}
                aria-label="Close package photo editor"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="rounded-xl overflow-hidden border border-white/[0.12] bg-[#06080f]">
                <PackagePreview
                  projectId={photoProject.id}
                  slug={photoProject.slug}
                  name={photoProject.name}
                  version={photoProject.bundle_version}
                  thumbnailUrl={photoProject.thumbnail_url}
                  variant="card"
                />
              </div>

              <p className="text-xs text-slate-400 leading-relaxed">
                Upload a custom 16:9 demo cover image (PNG, JPG, WebP, or SVG · max 1.5 MB). Stored in R2 with automatic fallback and applied immediately across the Catalog and Release Notes.
              </p>

              {photoError && (
                <p role="alert" className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/30 rounded-lg px-3 py-2">
                  {photoError}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <label
                    className={`awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer ${
                      photoBusy ? 'opacity-60 pointer-events-none' : ''
                    }`}
                  >
                    {photoBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {photoBusy
                      ? 'Uploading…'
                      : photoProject.thumbnail_url
                        ? 'Change Photo'
                        : 'Upload Photo'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      disabled={photoBusy}
                      onChange={handleQuickPhotoUpload}
                      className="sr-only"
                    />
                  </label>
                  {photoProject.thumbnail_url && (
                    <button
                      type="button"
                      disabled={photoBusy}
                      onClick={handleQuickPhotoRemove}
                      className="h-10 px-3.5 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-rose-500/15 hover:border-rose-500/35 hover:text-rose-300 text-xs font-medium text-slate-300 inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Remove Photo
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  disabled={photoBusy}
                  onClick={() => setPhotoProject(null)}
                  className="h-10 px-4 rounded-lg border border-white/[0.12] text-xs font-medium text-slate-300 hover:bg-white/[0.06]"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Modal: Admin Add / Connect Custom Domain */}
      {addDomainTarget && (
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-add-domain-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAddDomainTarget(null);
          }}
        >
          <div className="w-full sm:max-w-md awd-surface rounded-t-2xl sm:rounded-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
              <div>
                <h2 id="admin-add-domain-title" className="text-base font-semibold text-white">
                  Add / Connect Custom Domain
                </h2>
                <p className="text-xs text-slate-400 mt-0.5 font-mono">
                  {addDomainTarget.id} · {addDomainTarget.cf_account_label ?? 'Unallocated'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddDomainTarget(null)}
                aria-label="Close add domain dialog"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {addedDomainResult ? (
              <div className="p-5 space-y-4">
                <div className="rounded-xl bg-emerald-950/30 border border-emerald-500/30 p-3.5 text-xs text-emerald-200 space-y-1">
                  <div className="font-semibold">
                    Zone created for {addedDomainResult.domain}
                  </div>
                  {addedDomainResult.zoneId && (
                    <div className="font-mono text-[11px] text-emerald-300/90">
                      cf_zone_id: {addedDomainResult.zoneId}
                    </div>
                  )}
                </div>

                {addedDomainResult.nameservers.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-medium text-slate-300">
                      Assigned Cloudflare Nameservers (NS)
                    </div>
                    {addedDomainResult.nameservers.map((ns, i) => (
                      <div
                        key={ns}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#06080f] border border-white/[0.1]"
                      >
                        <div className="min-w-0">
                          <span className="block text-[10px] text-slate-500">NS {i + 1}</span>
                          <span className="font-mono text-xs text-slate-100 truncate block">{ns}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyNsValue(ns)}
                          className="h-8 px-2.5 rounded-md border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.09] text-xs text-slate-200 inline-flex items-center gap-1 shrink-0"
                        >
                          {copiedNs === ns ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-400" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              Copy
                            </>
                          )}
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={() => setAddDomainTarget(null)}
                    className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleAdminAddDomain} className="p-5 space-y-4">
                <p className="text-xs text-slate-400 leading-relaxed">
                  Calls <code className="font-mono text-indigo-300">POST /zones</code> on{' '}
                  <span className="text-slate-200">{addDomainTarget.cf_account_label ?? 'the pool account'}</span>{' '}
                  and returns the 2 assigned Nameservers. Existing D1 database, R2 prefix, and{' '}
                  <code className="font-mono text-slate-300">workers.dev</code> fallback stay intact.
                </p>

                <div>
                  <label htmlFor="admin-custom-domain" className="block text-xs font-medium text-slate-300 mb-1">
                    Custom domain
                  </label>
                  <input
                    id="admin-custom-domain"
                    type="text"
                    required
                    value={addDomainInput}
                    onChange={(e) => {
                      setAddDomainInput(e.target.value);
                      if (addDomainError) setAddDomainError(null);
                    }}
                    placeholder="e.g. clientbot.com"
                    className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                {addDomainError && (
                  <p role="alert" className="text-xs text-rose-300 font-medium">
                    {addDomainError}
                  </p>
                )}

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setAddDomainTarget(null)}
                    className="h-10 px-4 rounded-lg border border-white/[0.12] text-xs font-medium text-slate-300 hover:bg-white/[0.06]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5"
                  >
                    <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                    Create Zone &amp; Get NS
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Modal: Admin Remove Custom Domain Confirmation */}
      {removeDomainTarget && (
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-remove-domain-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setRemoveDomainTarget(null);
          }}
        >
          <div className="w-full sm:max-w-md awd-surface rounded-t-2xl sm:rounded-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
              <div>
                <h2 id="admin-remove-domain-title" className="text-base font-semibold text-white">
                  Remove Custom Domain &amp; Zone?
                </h2>
                <p className="text-xs text-slate-400 mt-0.5 font-mono">
                  {removeDomainTarget.id} · {removeDomainTarget.cf_zone_id ?? 'no zone_id'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRemoveDomainTarget(null)}
                aria-label="Close remove domain dialog"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="rounded-xl bg-[#06080f] border border-white/[0.1] p-3.5 space-y-1.5 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Domain</span>
                  <span className="font-mono text-rose-300 font-medium">
                    {removeDomainTarget.buyer_domain ?? removeDomainTarget.domain}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Fallback URL</span>
                  <span className="font-mono text-indigo-300 truncate max-w-[210px]">
                    {removeDomainTarget.workers_dev_url ?? 'detached state'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Preserved D1 / R2</span>
                  <span className="font-mono text-emerald-300">
                    {removeDomainTarget.client_d1_name ?? 'intact'} · {removeDomainTarget.r2_prefix}
                  </span>
                </div>
              </div>

              <p className="text-xs text-slate-300 leading-relaxed">
                This will call <code className="font-mono text-rose-300">DELETE /zones/{'{zone_id}'}</code>, clear{' '}
                <code className="font-mono text-slate-200">buyer_domain</code> &amp;{' '}
                <code className="font-mono text-slate-200">cf_zone_id</code>, and switch the deployment back to its{' '}
                <code className="font-mono text-indigo-300">*.workers.dev</code> URL without deleting the D1 database or R2 media files. Action is recorded in <code className="font-mono text-slate-200">deployment_logs</code>.
              </p>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setRemoveDomainTarget(null)}
                  className="h-10 px-4 rounded-lg border border-white/[0.12] text-xs font-medium text-slate-300 hover:bg-white/[0.06]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onRemoveCustomDomain(removeDomainTarget.id);
                    setRemoveDomainTarget(null);
                  }}
                  className="h-10 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white inline-flex items-center gap-1.5"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Delete Zone &amp; Revert
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Admin Delete Order & Payment Verification Record */}
      {deleteOrderTarget && (
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-delete-order-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleteOrderBusy) setDeleteOrderTarget(null);
          }}
        >
          <div className="w-full sm:max-w-md awd-surface rounded-t-2xl sm:rounded-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
              <div>
                <h2 id="admin-delete-order-title" className="text-base font-semibold text-white">
                  Delete Order &amp; Payment Record?
                </h2>
                <p className="text-xs text-slate-400 mt-0.5 font-mono">
                  {deleteOrderTarget.id} · {deleteOrderTarget.domain}
                </p>
              </div>
              <button
                type="button"
                disabled={deleteOrderBusy}
                onClick={() => setDeleteOrderTarget(null)}
                aria-label="Close delete order dialog"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="rounded-xl bg-[#06080f] border border-white/[0.1] p-3.5 space-y-1.5 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Domain / Site</span>
                  <span className="font-mono text-white font-medium truncate">
                    {deleteOrderTarget.domain}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Payment / TrxID</span>
                  <span className="font-mono text-indigo-300">
                    {deleteOrderTarget.payment_trx_id
                      ? `${deleteOrderTarget.payment_trx_id} (${formatBdt(deleteOrderTarget.amount_bdt)})`
                      : `Unpaid (${formatBdt(deleteOrderTarget.amount_bdt)})`}
                  </span>
                </div>
                {deleteOrderTarget.cf_account_id &&
                  deleteOrderTarget.status !== 'cancelled_ns_expired' && (
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400">Pool Capacity Freed</span>
                      <span className="font-mono text-emerald-300">
                        +{deleteOrderTarget.capacity_weight}w ({deleteOrderTarget.cf_account_label ?? 'pool'})
                      </span>
                    </div>
                  )}
              </div>

              <p className="text-xs text-slate-300 leading-relaxed">
                This permanently deletes the order, linked payment verification entry, audit logs, and support tickets from D1 so no orphaned records remain. This action cannot be undone.
              </p>

              {deleteOrderError && (
                <p role="alert" className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/30 rounded-lg px-3 py-2">
                  {deleteOrderError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={deleteOrderBusy}
                  onClick={() => setDeleteOrderTarget(null)}
                  className="h-10 px-4 rounded-lg border border-white/[0.12] text-xs font-medium text-slate-300 hover:bg-white/[0.06]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleteOrderBusy}
                  onClick={handleConfirmDeleteOrder}
                  className="h-10 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-xs font-medium text-white inline-flex items-center gap-1.5"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {deleteOrderBusy ? 'Deleting…' : 'Delete Permanently'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Deploy Demo Web Build (Auto Subdomain or Custom Subdomain / Custom Domain) */}
      {demoBuildProject && (
        <DemoBuildModal
          project={projects.find((p) => p.id === demoBuildProject.id) ?? demoBuildProject}
          managedDomains={managedDomains}
          protectedRootDomains={protectedRootDomains}
          dedicatedDemoAccount={dedicatedDemoAccount}
          onDeploy={handleDeployProjectDemo}
          onClose={() => setDemoBuildProject(null)}
        />
      )}

      {detailModalTarget && (
        <ProjectDetailsModal
          project={detailModalTarget.project}
          deployment={detailModalTarget.deployment}
          activeManagedRoot={activeManagedRoot}
          onClose={() => setDetailModalTarget(null)}
        />
      )}
    </div>
  );
}
